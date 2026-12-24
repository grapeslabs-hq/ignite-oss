// Shared plans: the stores (server/shares.js, prefs.js, activity.js) and, against the real server, what every person may
// do with a plan: its owner, an editor, a viewer, a stranger and nobody signed in, with sharing on and off.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createShares, hashInvite, INVITE_MS, MAX_PEOPLE } from './shares.js'
import { changedAreas, createActivity, MAX_ENTRIES, SAME_ENTRY_MS } from './activity.js'
import { withPrefs } from './prefs.js'
import { validPlan } from './sharing.js'
import { seedWorkspace } from '../src/engine/seed.ts'
import { PASSWORD, client, emailOf, idOf, signIn, startIgnite } from '../test/harness.js'

const temp = () => mkdtemp(join(tmpdir(), 'ignite-shares-'))
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const files = async (dir) => (await readdir(dir).catch(() => [])).sort()

// ---------- the stores ----------

test('an invite is a secret of which only the hash is kept: it works once, for 7 days, and can be withdrawn', async () => {
  const dir = await temp()
  const file = join(dir, 'shares.json')
  let at = 1_800_000_000_000
  const shares = createShares({ file, now: () => at })
  await shares.load()
  const made = await shares.invite('owner', 'viewer')
  assert.match(made.token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(made.invite.expiresAt, at + INVITE_MS)
  const stored = await readFile(file, 'utf8')
  assert.ok(stored.includes(hashInvite(made.token)) && !stored.includes(made.token), 'the hash, never the secret')
  assert.ok(!JSON.stringify(shares.invites('owner')).includes(hashInvite(made.token)), 'the owner is not shown the hash')

  for (const wrong of [undefined, null, '', 'x', 'A'.repeat(43), hashInvite(made.token), `${made.token}x`]) assert.equal(shares.peek(wrong), null, String(wrong))
  assert.deepEqual(shares.peek(made.token), { planOwnerId: 'owner', role: 'viewer' })
  assert.deepEqual(await shares.accept(made.token, 'owner'), { own: true }, 'the owner does not use it up')
  assert.deepEqual(await shares.accept(made.token, 'ann'), { ownerId: 'owner', role: 'viewer', added: true })
  assert.equal(shares.peek(made.token), null, 'once')
  assert.equal(await shares.accept(made.token, 'bob'), null)
  assert.equal(shares.roleOf('owner', 'ann'), 'viewer')
  assert.equal(shares.roleOf('ann', 'owner'), null, 'one way only')

  // Another invite changes the role of someone who is already there.
  const again = await shares.invite('owner', 'editor')
  assert.deepEqual(await shares.accept(again.token, 'ann'), { ownerId: 'owner', role: 'editor', added: false })
  assert.equal(shares.members('owner').length, 1)

  // Expired and withdrawn ones open nothing, and only their owner withdraws them.
  const old = await shares.invite('owner', 'editor')
  const gone = await shares.invite('owner', 'editor')
  assert.equal(await shares.withdraw('someone', gone.invite.id), false)
  assert.equal(await shares.withdraw('owner', gone.invite.id), true)
  assert.equal(await shares.accept(gone.token, 'bob'), null)
  at += INVITE_MS
  assert.equal(shares.peek(old.token), null)
  assert.equal(await shares.accept(old.token, 'bob'), null)
  assert.deepEqual(shares.invites('owner'), [])
  await shares.sweep()
  assert.deepEqual((await json(file)).invites, [])

  // Three people, pending invites included.
  const tokens = []
  for (let i = 0; i < MAX_PEOPLE - 1; i++) tokens.push((await shares.invite('owner', 'viewer')).token)
  assert.deepEqual(await shares.invite('owner', 'viewer'), { full: true })
  for (const [i, t] of tokens.entries()) await shares.accept(t, `p${i}`)
  assert.equal(shares.members('owner').length, MAX_PEOPLE)
  assert.deepEqual(await shares.invite('owner', 'viewer'), { full: true })

  // It survives a restart, and account deletion takes both sides.
  await shares.invite('ann', 'viewer')
  const later = createShares({ file, now: () => at })
  await later.load()
  assert.equal(later.roleOf('owner', 'ann'), 'editor')
  assert.deepEqual(await later.removeUser('ann'), { partners: [], owners: ['owner'] })
  assert.equal(later.roleOf('owner', 'ann'), null)
  assert.deepEqual(later.invites('ann'), [])
  assert.deepEqual((await later.removeUser('owner')).partners.sort(), ['p0', 'p1'])
  assert.deepEqual(await json(file), { members: [], invites: [] })
  await rm(dir, { recursive: true, force: true })
})

test('a damaged shares file opens nothing and is never overwritten', async () => {
  const dir = await temp()
  const file = join(dir, 'shares.json')
  await writeFile(file, '{ not json')
  const shares = createShares({ file })
  let reported
  await shares.load((e) => { reported = e })
  assert.ok(reported)
  assert.equal(shares.roleOf('a', 'b'), null)
  assert.equal(shares.isShared('a'), false)
  await assert.rejects(shares.invite('a', 'viewer'))
  await assert.rejects(shares.removeUser('a'))
  assert.equal(await readFile(file, 'utf8'), '{ not json')
  await rm(dir, { recursive: true, force: true })
})

const list = (items = [], removed = []) => ({ items, removed })
const scenario = (id, over = {}) => ({ id, parentId: null, name: id, description: '', color: '#e76624', createdAt: 1, assumptions: {}, flows: list(), oneOffs: list(), ...over })
const flow = (id, kind, amount) => ({ id, name: id, category: 'Misc', kind, amount, frequency: 'monthly', currency: 'SGD', indexed: true })

test('the activity log names parts of the plan, joins quick saves and keeps the last 20', async () => {
  const before = { scenarios: [scenario('a', { flows: list([flow('rent', 'expense', 1), flow('pay', 'income', 2)]) })] }
  const change = (over, actuals) => changedAreas(before, { scenarios: [{ ...before.scenarios[0], ...over }], actuals })
  assert.deepEqual(change({}), [])
  assert.deepEqual(change({ name: 'New' }), ['scenarios'])
  assert.deepEqual(change({ flows: list([flow('rent', 'expense', 9), flow('pay', 'income', 2)]) }), ['spending'])
  assert.deepEqual(change({ flows: list([flow('rent', 'expense', 1), flow('pay', 'income', 3)]) }), ['income'])
  assert.deepEqual(change({ flows: list(before.scenarios[0].flows.items, ['x']) }), ['spending'])
  assert.deepEqual(change({ assumptions: { horizonAge: 99 }, oneOffs: list([{ id: 'o' }]), holdings: list([{ id: 'h' }]) }, [{ id: 'c' }]), ['events', 'holdings', 'assumptions', 'checkins'])
  assert.deepEqual(changedAreas(before, { scenarios: [] }), ['scenarios'])

  const dir = await temp()
  let at = 1_800_000_000_000
  const activity = createActivity({ dir, now: () => at })
  await activity.record('o', 'ann', [])
  assert.deepEqual(await files(dir), [])
  await activity.record('o', 'ann', ['spending'])
  at += 1000
  await activity.record('o', 'ann', ['income'])
  assert.deepEqual(await activity.list('o'), [{ userId: 'ann', at, areas: ['spending', 'income'] }])
  await activity.record('o', 'bob', ['events'])
  assert.equal((await activity.list('o'))[0].userId, 'bob')
  for (let i = 0; i < MAX_ENTRIES + 5; i++) { at += SAME_ENTRY_MS; await activity.record('o', 'ann', ['holdings']) }
  assert.equal((await activity.list('o')).length, MAX_ENTRIES)
  await activity.record('bob', 'bob', ['events'])
  await activity.record('o', 'bob', ['events'])
  await activity.removeUser('bob')
  assert.ok((await activity.list('o')).every((e) => e.userId === 'ann'))
  assert.deepEqual(await files(dir), ['o.json'])
  await rm(dir, { recursive: true, force: true })
})

test('view preferences never point at a scenario that is not there, and a partner save must be a plan', () => {
  const doc = { scenarios: [{ id: 'a' }, { id: 'b' }], activeId: 'gone', compareIds: ['b', 'gone'] }
  assert.deepEqual(withPrefs(doc, {}), { ...doc, activeId: 'a', compareIds: ['b'] })
  assert.deepEqual(withPrefs({ scenarios: [] }, { activeId: 'x' }), { scenarios: [], activeId: '', compareIds: [] })

  assert.ok(validPlan({ scenarios: [scenario('a')], actuals: [{ id: 'c', date: '2026-11', netWorth: 1, currency: 'SGD' }] }))
  for (const bad of [
    { scenarios: [null] }, { scenarios: [{ id: 'a' }] }, { scenarios: [scenario('a', { flows: null })] },
    { scenarios: [scenario('a', { flows: { items: 'x', removed: [] } })] }, { scenarios: [scenario('a', { flows: { items: [null], removed: [] } })] },
    { scenarios: [scenario('a', { assumptions: [] })] }, { scenarios: [scenario('a', { id: '' })] },
    { scenarios: [], actuals: 'no' }, { scenarios: [], actuals: [{ id: 'c' }] },
  ]) assert.equal(validPlan(bad), false, JSON.stringify(bad))
})

test('a partner cannot save values the owner\'s app cannot open; what the owner already has refuses nothing', () => {
  const change = (x) => ({ scenarios: [scenario('a', x)] })
  const flows = (f) => ({ flows: { items: [{ id: 'f', kind: 'expense', amount: 1, currency: 'SGD', ...f }], removed: [] } })
  for (const bad of [
    change(flows({ start: 5 })), change(flows({ end: 'soon' })), change(flows({ currency: 'x' })), change(flows({ amount: 'much' })),
    change(flows({ name: { a: 1 } })), change({ description: { a: 1 } }), change({ assumptions: { startDate: null } }), change({ assumptions: { baseCurrency: 'x' } }),
    change({ assumptions: { horizonAge: 1e9 } }), change({ oneOffs: { items: [{ id: 'o', amount: 1 }], removed: [] } }),
    change({ holdings: { items: [{ id: 'h', amount: 1, currency: 'SGD', assetClass: 'constructor' }], removed: [] } }),
    { scenarios: [], actuals: [{ id: 'c', date: 'May', netWorth: 1 }] },
  ]) assert.equal(validPlan(bad), false, JSON.stringify(bad))
  // What the app writes, the example plan and an emptied number field included.
  assert.ok(validPlan(seedWorkspace()))
  assert.ok(validPlan(change({ ...flows({ amount: null, end: '' }), assumptions: { startDate: '2027-01', returnRate: null } })))
  // An odd value already saved does not refuse a partner's change elsewhere.
  const saved = { scenarios: [scenario('a', flows({ start: 'long ago' })), scenario('b')] }
  assert.ok(validPlan({ scenarios: [saved.scenarios[0], scenario('b', { name: 'Renamed' })] }, saved))
  assert.equal(validPlan({ scenarios: [{ ...saved.scenarios[0], name: 'Renamed' }, scenario('b')] }, saved), false, 'but changing that scenario is checked')
})

// ---------- against the server ----------

/** A plan as Ignite saves it, with what a partner must not be able to reach elsewhere. */
const plan = () => ({
  version: 1, activeId: 'base', compareIds: ['base', 'fork'], displayCurrency: 'EUR', realTerms: true,
  actuals: [{ id: 'c1', date: '2026-11', netWorth: 500000, currency: 'SGD' }],
  scenarios: [
    scenario('base', { name: 'Our plan', assumptions: { startDate: '2027-01', startAssets: 500000, birthYear: 1985, horizonAge: 90, baseCurrency: 'SGD' }, flows: list([flow('rent', 'expense', 3000)]) }),
    scenario('fork', { name: 'What if', parentId: 'base', assumptions: { horizonAge: 95 } }),
  ],
})

/** Ignite with sharing on or off; `restart` keeps the data, so the setting can change in between. */
async function setup({ sharing = true } = {}) {
  let ignite = await startIgnite({ SHARING: String(sharing) })
  const dir = ignite.dir
  const cookies = new Map()
  const app = {
    dir,
    sharing,
    get base() { return ignite.base },
    get out() { return ignite.out() },
    async as(name) {
      if (!cookies.has(name)) cookies.set(name, await signIn(ignite.base, name))
      const api = client(ignite.base, cookies.get(name))
      api.id = await idOf(api)
      return api
    },
    async restart() {
      await ignite.exit()
      ignite = await startIgnite({ SHARING: String(app.sharing) }, { dataDir: dir })
    },
    async stop() { await ignite.exit(); await rm(dir, { recursive: true, force: true }) },
  }
  return app
}

const get = (api, owner) => api(owner ? `/api/workspace?plan=${owner}` : '/api/workspace')
const put = (api, doc, base, owner) => api(owner ? `/api/workspace?plan=${owner}` : '/api/workspace', { method: 'PUT', body: doc, headers: { 'if-match-updated': String(base ?? doc.updatedAt ?? 0) } })
const invite = async (owner, role) => {
  const made = await owner('/api/invites', { method: 'POST', body: { role } })
  assert.equal(made.status, 201, made.text)
  return made.json
}
const accept = (who, token) => who('/api/invites/accept', { method: 'POST', body: { token } })
async function join_(owner, partner, role) {
  const { token } = await invite(owner, role)
  const done = await accept(partner, token)
  assert.equal(done.status, 200, done.text)
}

/** Every route that names another person's plan. */
const planRoutes = (id) => [
  ['GET', `/api/workspace?plan=${id}`], ['PUT', `/api/workspace?plan=${id}`], ['GET', `/api/workspace/activity?plan=${id}`],
  ['GET', `/api/workspace/versions?plan=${id}`], ['GET', `/api/workspace/versions/2026-12-16?plan=${id}`],
  ['POST', `/api/workspace/restore?plan=${id}`], ['DELETE', `/api/plans/${id}`],
]
const statuses = async (api, routes, doc) => Promise.all(routes.map(async ([method, path]) =>
  [method, path, (await api(path, { method, body: method === 'GET' ? undefined : method === 'PUT' ? doc : { name: '2026-12-16' } })).status]))

test('switched off (the default), sharing does not exist and saving is as before', async () => {
  const app = await setup({ sharing: false })
  try {
    const owner = await app.as('sub-owner')
    const other = await app.as('sub-other')
    assert.equal((await owner('/api/auth/me')).json.features.sharing, false)
    assert.equal((await put(owner, plan(), 0)).status, 200)
    const routes = [
      ...planRoutes(owner.id), ['GET', '/api/plans'], ['GET', '/api/shares'], ['POST', '/api/invites'], ['DELETE', '/api/invites/abc'],
      ['DELETE', '/api/shares/abc'], ['POST', '/api/invites/open'], ['POST', '/api/invites/accept'], ['GET', '/api/workspace/activity'],
    ]
    for (const who of [owner, other]) {
      for (const [method, path, status] of await statuses(who, routes.filter(([, p]) => who !== owner || !p.includes(`versions?plan=${owner.id}`) && !p.includes(`/2026-12-16?plan=${owner.id}`) && !p.includes(`restore?plan=${owner.id}`)), plan())) {
        assert.equal(status, 404, `${method} ${path}`)
      }
    }
    assert.equal((await fetch(`${app.base}/join`)).status, 404)

    // A view change is saved in the plan and moves its version, as before; nothing is kept per person.
    const first = (await get(owner)).json
    const res = await get(owner)
    assert.equal(res.headers.get('etag'), null)
    const saved = await put(owner, { ...first, activeId: 'fork' })
    assert.equal(saved.status, 200)
    assert.ok(saved.json.updatedAt > first.updatedAt)
    assert.equal((await get(owner)).json.activeId, 'fork')
    assert.deepEqual((await files(app.dir)).filter((f) => ['shares.json', 'prefs', 'activity'].includes(f)), [])
  } finally {
    await app.stop()
  }
})

test('each role does what it may; anyone without one gets the same 404 as for a plan that does not exist', async () => {
  const app = await setup()
  try {
    const owner = await app.as('sub-owner')
    const editor = await app.as('sub-editor')
    const viewer = await app.as('sub-viewer')
    const stranger = await app.as('sub-stranger')
    const nobody = client(app.base)
    assert.equal((await put(owner, plan(), 0)).status, 200)
    assert.equal((await put(stranger, { ...plan(), scenarios: [scenario('mine')] }, 0)).status, 200)
    await join_(owner, editor, 'editor')
    await join_(owner, viewer, 'viewer')

    // Stranger and signed out: nothing, for this plan, one that does not exist and IDs that are not IDs.
    const doc = (await get(owner)).json
    for (const id of [owner.id, 'nobody123', '..%2Fusers', '..%2F..%2Fusers', '__proto__', 'constructor', 'toString']) {
      for (const [method, path, status] of await statuses(stranger, planRoutes(id), doc)) assert.equal(status, 404, `${method} ${path}`)
    }
    for (const [method, path, status] of await statuses(nobody, planRoutes(owner.id), doc)) assert.equal(status, 401, `${method} ${path}`)
    // The invite's page asks before signing in: only "sign in first", whatever the token.
    assert.deepEqual((await nobody('/api/invites/open', { method: 'POST', body: { token: 'whatever' } })).json, { signIn: true })
    for (const [method, path] of [['GET', '/api/plans'], ['GET', '/api/shares'], ['POST', '/api/invites'], ['POST', '/api/invites/accept']]) {
      assert.equal((await nobody(path, { method, body: method === 'GET' ? undefined : {} })).status, 401, path)
    }
    assert.deepEqual((await stranger('/api/plans')).json, { plans: [], shared: false })
    assert.equal((await readdir(join(app.dir, 'prefs'))).includes(`${stranger.id}.json`), true, 'only for their own plan')
    assert.deepEqual(Object.keys((await json(join(app.dir, 'prefs', `${stranger.id}.json`))).plans), [stranger.id])
    assert.deepEqual((await get(stranger, stranger.id)).json.scenarios.map((s) => s.id), ['mine'], '?plan= of my own plan is my plan')

    // The partners see who and what.
    assert.deepEqual((await editor('/api/plans')).json, { plans: [{ id: owner.id, name: 'Person sub-owner', role: 'editor' }], shared: false })
    assert.equal((await owner('/api/plans')).json.shared, true)
    for (const who of [editor, viewer]) {
      const seen = await get(who, owner.id)
      assert.equal(seen.status, 200)
      assert.deepEqual(seen.json.scenarios.map((s) => s.name), ['Our plan', 'What if'])
      assert.equal(seen.json.displayCurrency, 'EUR', 'starting from the owner’s view')
      assert.equal(seen.headers.get('plan-role'), who === editor ? 'editor' : 'viewer')
      assert.doesNotMatch(seen.text, /example\.com|sub-owner/)
    }

    // A viewer changes nothing but their own view.
    const theirs = (await get(viewer, owner.id)).json
    const onDisk = await readFile(join(app.dir, 'workspaces', `${owner.id}.json`), 'utf8')
    for (const changed of [
      { ...theirs, scenarios: theirs.scenarios.map((s) => ({ ...s, name: 'Hacked' })) },
      { ...theirs, scenarios: [] },
      { ...theirs, actuals: [] },
    ]) {
      const refused = await put(viewer, changed, undefined, owner.id)
      assert.deepEqual([refused.status, refused.json.kind], [403, 'read_only'])
    }
    const looked = await put(viewer, { ...theirs, activeId: 'fork', displayCurrency: 'USD', realTerms: false }, undefined, owner.id)
    assert.deepEqual([looked.status, looked.json.updatedAt], [200, theirs.updatedAt], 'not an edit')
    assert.equal(await readFile(join(app.dir, 'workspaces', `${owner.id}.json`), 'utf8'), onDisk)
    assert.deepEqual([(await get(viewer, owner.id)).json.activeId, (await get(viewer, owner.id)).json.displayCurrency], ['fork', 'USD'])
    assert.deepEqual([(await get(owner)).json.activeId, (await get(editor, owner.id)).json.displayCurrency], ['base', 'EUR'], 'each their own')

    // Version history and restore are the owner's.
    for (const who of [editor, viewer]) {
      for (const [method, path] of planRoutes(owner.id).slice(3, 6)) {
        const refused = await who(path, { method, body: method === 'GET' ? undefined : { name: '2026-12-16' } })
        assert.deepEqual([refused.status, refused.json.kind], [403, 'owner_only'], path)
      }
    }

    // An editor changes the plan; the owner sees it, and what kind of change it was.
    const edit = (await get(editor, owner.id)).json
    edit.scenarios[0].flows.items[0].amount = 2500
    edit.activeId = 'fork'
    edit.displayCurrency = 'GBP'
    const saved = await put(editor, edit, undefined, owner.id)
    assert.equal(saved.status, 200, saved.text)
    const after = (await get(owner)).json
    assert.equal(after.scenarios[0].flows.items[0].amount, 2500)
    assert.deepEqual([after.activeId, after.displayCurrency], ['base', 'EUR'], 'the owner’s view is theirs')
    assert.equal((await json(join(app.dir, 'workspaces', `${owner.id}.json`))).displayCurrency, 'EUR')
    const line = (await viewer(`/api/workspace/activity?plan=${owner.id}`)).json.entries
    assert.deepEqual(line.map((e) => [e.name, e.mine, e.areas]), [['Person sub-editor', false, ['spending']]])
    assert.equal((await editor(`/api/workspace/activity?plan=${owner.id}`)).json.entries[0].mine, true)
    assert.doesNotMatch(await readFile(join(app.dir, 'activity', `${owner.id}.json`), 'utf8'), /rent|2500|Our plan/)

    // Two people: an old version is refused with the newer one, in the asker's own view.
    const stale = await put(owner, { ...doc, scenarios: doc.scenarios.map((s) => ({ ...s, description: 'mine' })) })
    assert.equal(stale.status, 409)
    assert.deepEqual([stale.json.scenarios[0].flows.items[0].amount, stale.json.activeId], [2500, 'base'])
    // An old version with the same data is no conflict.
    assert.equal((await put(owner, { ...after, activeId: 'fork' }, 1)).status, 200)
    assert.equal((await get(owner)).json.activeId, 'fork')
    assert.equal((await json(join(app.dir, 'workspaces', `${owner.id}.json`))).activeId, 'fork', 'the plan keeps the owner’s view too')

    // What an editor may not do: empty the plan, break it, or add fields to the owner's file.
    const now = (await get(editor, owner.id)).json
    const empty = await put(editor, { ...now, scenarios: [] }, undefined, owner.id)
    assert.deepEqual([empty.status, empty.json.kind], [403, 'owner_only'])
    assert.equal((await put(editor, { ...now, scenarios: [{ id: 'x' }] }, undefined, owner.id)).status, 400)
    const extra = await put(editor, { ...now, injected: 'x', actuals: [] }, undefined, owner.id)
    assert.equal(extra.status, 200)
    const file = await json(join(app.dir, 'workspaces', `${owner.id}.json`))
    assert.equal(file.injected, undefined)
    assert.deepEqual(file.actuals, [])

    // Nothing else of the owner's: every other route answers about the caller's own account, whatever it names.
    const links = await editor(`/api/links?plan=${owner.id}`)
    assert.equal(links.status, 404, 'adviser links are off here')
    assert.deepEqual((await editor(`/api/shares?plan=${owner.id}`)).json.members, [])
    assert.equal((await editor(`/api/shares/${viewer.id}`, { method: 'DELETE', body: {} })).status, 404, 'not their plan')
    const pending = await invite(owner, 'viewer')
    assert.equal((await editor(`/api/invites/${pending.invite.id}`, { method: 'DELETE', body: {} })).status, 404)
    const own = await editor(`/api/invites?plan=${owner.id}`, { method: 'POST', body: { role: 'editor' } })
    assert.deepEqual([own.status, own.json.kind], [409, 'no_plan'], 'their own plan, of which they have none')
    assert.equal((await editor('/api/account/reset', { method: 'POST', body: { confirm: emailOf('sub-owner'), password: PASSWORD } })).status, 400)

    // The owner sees the people, removes one; the other leaves. Both take effect on the next request.
    const people = (await owner('/api/shares')).json
    assert.deepEqual(people.members.map((m) => [m.userId, m.name, m.role]), [[editor.id, 'Person sub-editor', 'editor'], [viewer.id, 'Person sub-viewer', 'viewer']])
    assert.equal(people.invites.length, 1)
    assert.doesNotMatch(JSON.stringify(people), /tokenHash|example\.com/)
    assert.equal((await owner(`/api/shares/${editor.id}`, { method: 'DELETE', body: {} })).status, 200)
    for (const [method, path, status] of await statuses(editor, planRoutes(owner.id), now)) assert.equal(status, 404, `removed: ${method} ${path}`)
    assert.equal((await viewer(`/api/plans/${owner.id}`, { method: 'DELETE', body: {} })).status, 200)
    assert.equal((await get(viewer, owner.id)).status, 404)
    assert.deepEqual(Object.keys((await json(join(app.dir, 'prefs', `${viewer.id}.json`)).catch(() => ({ plans: {} }))).plans).filter((p) => p === owner.id), [])
    // With nobody and no invite left, the log goes.
    assert.equal((await owner(`/api/invites/${pending.invite.id}`, { method: 'DELETE', body: {} })).status, 200)
    assert.deepEqual(await files(join(app.dir, 'activity')), [])
    assert.equal((await owner('/api/plans')).json.shared, false)

  } finally {
    await app.stop()
  }
})

test('invites: one use; the same answer for every dead one', async () => {
  const app = await setup()
  try {
    const owner = await app.as('sub-owner')
    const ann = await app.as('sub-ann')
    const bob = await app.as('sub-bob')
    const open = (who, token) => who('/api/invites/open', { method: 'POST', body: { token } })

    const early = await owner('/api/invites', { method: 'POST', body: { role: 'viewer' } })
    assert.deepEqual([early.status, early.json.kind], [409, 'no_plan'])
    await put(owner, plan(), 0)
    for (const role of ['owner', 'admin', '', undefined]) assert.equal((await owner('/api/invites', { method: 'POST', body: { role } })).status, 400, String(role))
    assert.equal((await owner('/api/invites', { method: 'POST', body: JSON.stringify({ role: 'editor' }), headers: { 'Content-Type': 'text/plain' } })).status, 403, 'a cross-site form')
    assert.equal((await owner('/api/invites', { method: 'POST', body: { role: 'editor' }, headers: { Origin: 'https://evil.example' } })).status, 403)

    const page = await fetch(`${app.base}/join`)
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(page.headers.get('cache-control'), 'no-store')
    assert.ok(!(await page.text()).includes('landing-static'))

    const { token, invite: made } = await invite(owner, 'viewer')
    assert.ok(!(await readFile(join(app.dir, 'shares.json'), 'utf8')).includes(token), 'only the hash is kept')
    assert.ok(!app.out.includes(token), 'never logged')
    assert.equal((await owner('/api/shares')).text.includes(token), false)

    const looked = await open(ann, token)
    assert.deepEqual(looked.json, { ownerName: 'Person sub-owner', role: 'viewer' })
    assert.equal((await open(ann, token)).status, 200, 'looking does not use it')
    for (const who of [await open(owner, token), await accept(owner, token)]) assert.deepEqual([who.status, who.json.kind], [409, 'own_invite'])
    assert.equal((await accept(ann, token)).status, 200)

    // Used, withdrawn, wrong, a hash and nothing at all: one answer.
    const withdrawn = await invite(owner, 'editor')
    assert.equal((await owner(`/api/invites/${withdrawn.invite.id}`, { method: 'DELETE', body: {} })).status, 200)
    const answers = []
    for (const t of [token, withdrawn.token, 'B'.repeat(43), hashInvite(token), made.id, undefined, { $ne: null }]) {
      for (const res of [await open(bob, t), await accept(bob, t)]) answers.push([res.status, res.json])
    }
    assert.equal(answers[0][0], 404)
    for (const a of answers) assert.deepEqual(a, answers[0])

    // Three people besides the owner.
    await invite(owner, 'viewer')
    await invite(owner, 'viewer')
    const full = await owner('/api/invites', { method: 'POST', body: { role: 'viewer' } })
    assert.deepEqual([full.status, full.json.kind], [409, 'share_limit'])

    // Guessing is rate limited.
    let limited = null
    for (let i = 0; i < 40 && !limited; i++) { const r = await open(bob, 'C'.repeat(43)); if (r.status === 429) limited = i }
    assert.ok(limited !== null, 'tries are limited')
  } finally {
    await app.stop()
  }
})

test('a workspace from before sharing: preferences move out without touching the plan, which is kept in history', async () => {
  const app = await setup({ sharing: false })
  try {
    let owner = await app.as('sub-owner')
    const id = owner.id
    const wsPath = join(app.dir, 'workspaces', `${id}.json`)
    // Files as older versions wrote them: no compareIds or realTerms, an activeId whose scenario is gone, no actuals.
    const old = { version: 1, scenarios: [scenario('first'), scenario('second')], activeId: 'deleted-long-ago', displayCurrency: 'CHF', updatedAt: 1_700_000_000_000 }
    await mkdir(join(app.dir, 'workspaces'), { recursive: true })
    const bytes = JSON.stringify(old)
    await writeFile(wsPath, bytes)

    app.sharing = true
    await app.restart()
    owner = await app.as('sub-owner')
    const seen = (await get(owner)).json
    assert.deepEqual([seen.activeId, seen.compareIds, seen.displayCurrency, seen.updatedAt], ['first', [], 'CHF', old.updatedAt])
    assert.deepEqual(seen.scenarios, old.scenarios)
    assert.equal(await readFile(wsPath, 'utf8'), bytes, 'loading rewrites nothing')
    const history = await files(join(app.dir, 'backups', id))
    assert.equal(history.length, 1)
    assert.match(history[0], /-before-sharing\.json$/)
    assert.equal(await readFile(join(app.dir, 'backups', id, history[0]), 'utf8'), bytes)
    assert.deepEqual(await json(join(app.dir, 'prefs', `${id}.json`)), { plans: { [id]: { activeId: 'deleted-long-ago', displayCurrency: 'CHF' } } })
    assert.equal((await owner('/api/workspace/versions')).json.versions.length, 1)
    await get(owner)
    assert.equal((await files(join(app.dir, 'backups', id))).length, 1, 'once')

    // A view change is saved without a new version, and the plan file keeps a copy of it.
    const saved = await put(owner, { ...seen, activeId: 'second', realTerms: true })
    assert.deepEqual([saved.status, saved.json.updatedAt], [200, old.updatedAt])
    const file = await json(wsPath)
    assert.deepEqual([file.activeId, file.realTerms, file.updatedAt], ['second', true, old.updatedAt])
    assert.deepEqual(file.scenarios, old.scenarios)

    // Switched off again, the plan has the owner's latest view; a save then drops the moved copy.
    app.sharing = false
    await app.restart()
    owner = await app.as('sub-owner')
    const off = (await get(owner)).json
    assert.equal(off.activeId, 'second')
    assert.equal((await put(owner, { ...off, activeId: 'first', displayCurrency: 'JPY' })).status, 200)
    assert.deepEqual(await files(join(app.dir, 'prefs')), [])

    // And on again: taken from the file, not from what was stored before.
    app.sharing = true
    await app.restart()
    owner = await app.as('sub-owner')
    const back = (await get(owner)).json
    assert.deepEqual([back.activeId, back.displayCurrency], ['first', 'JPY'])

    // A version from before sharing (after a rollback) writes the view into the plan file only: that one counts.
    await writeFile(wsPath, JSON.stringify({ ...await json(wsPath), displayCurrency: 'GBP', realTerms: false, activeId: 'second' }))
    await app.restart()
    owner = await app.as('sub-owner')
    const later = (await get(owner)).json
    assert.deepEqual([later.displayCurrency, later.realTerms, later.activeId], ['GBP', false, 'second'])

    // A new person with no plan yet.
    const fresh = await app.as('sub-fresh')
    assert.equal((await get(fresh)).status, 204)
    assert.equal((await put(fresh, plan(), 0)).status, 200)
    assert.equal((await get(fresh)).json.activeId, 'base')

    // A restored version brings its view back.
    await put(owner, { ...back, scenarios: [scenario('first')] })
    const before = (await owner('/api/workspace/versions')).json.versions.find((v) => v.name.endsWith('-before-sharing'))
    assert.ok(before)
    assert.equal((await owner('/api/workspace/restore', { method: 'POST', body: { name: before.name } })).status, 200)
    assert.equal((await get(owner)).json.scenarios.length, 2)

    // A plan that cannot be read is reported, not replaced.
    await writeFile(wsPath, '{ broken')
    assert.equal((await get(owner)).status, 500)
    assert.equal((await put(owner, plan(), 0)).status, 500)
    assert.equal(await readFile(wsPath, 'utf8'), '{ broken')
  } finally {
    await app.stop()
  }
})

test('unchanged plans answer 304 to If-None-Match, per person and role', async () => {
  const app = await setup()
  try {
    const owner = await app.as('sub-owner')
    const ann = await app.as('sub-ann')
    await put(owner, plan(), 0)
    await join_(owner, ann, 'editor')
    const first = await get(ann, owner.id)
    const tag = first.headers.get('etag')
    assert.match(tag, /^W\//)
    const again = () => ann(`/api/workspace?plan=${owner.id}`, { headers: { 'If-None-Match': tag } })
    assert.equal((await again()).status, 304)
    const doc = (await get(owner)).json
    doc.scenarios[0].name = 'Changed'
    await put(owner, doc)
    assert.equal((await again()).status, 200)
    await owner(`/api/shares/${ann.id}`, { method: 'DELETE', body: {} })
    assert.equal((await again()).status, 404, 'removed: not a 304')
  } finally {
    await app.stop()
  }
})

test('Reset and account deletion clean up both sides, also while sharing is switched off', async () => {
  const app = await setup()
  try {
    let owner = await app.as('sub-owner')
    let ann = await app.as('sub-ann')
    const reset = (who, name) => who('/api/account/reset', { method: 'POST', body: { confirm: emailOf(name), password: PASSWORD } })
    const remove = (who, name) => who('/api/account/delete', { method: 'POST', body: { confirm: emailOf(name), password: PASSWORD } })
    const stored = async () => {
      const texts = [JSON.stringify(await json(join(app.dir, 'shares.json')))]
      for (const d of ['prefs', 'activity']) for (const f of await files(join(app.dir, d))) texts.push(`${d}/${f} ${await readFile(join(app.dir, d, f), 'utf8')}`)
      return texts.join('\n')
    }
    /** Both own a plan; each has the other as an editor, and each edits the other's. */
    const share = async () => {
      for (const [who, other] of [[owner, ann], [ann, owner]]) {
        const current = await get(who)
        await put(who, { ...plan(), updatedAt: current.json?.updatedAt ?? 0 })
        await join_(who, other, 'editor')
        const doc = (await get(other, who.id)).json
        doc.scenarios[0].name = `Edited ${doc.updatedAt}`
        assert.equal((await put(other, doc, undefined, who.id)).status, 200)
        await invite(who, 'viewer')
      }
    }

    await share()
    assert.equal((await reset(owner, 'sub-owner')).status, 200)
    assert.equal((await get(ann, owner.id)).status, 404, 'the owner’s plan and shares are gone')
    assert.equal((await get(owner, ann.id)).status, 404, 'and they left the others’')
    assert.deepEqual((await ann('/api/plans')).json, { plans: [], shared: true }, 'ann’s own invite stays')
    assert.ok(!(await stored()).includes(owner.id), await stored())
    assert.equal((await ann('/api/shares')).json.invites.length, 1)

    await share()
    assert.equal((await remove(ann, 'sub-ann')).status, 200)
    assert.ok(!(await stored()).includes(ann.id), await stored())
    assert.deepEqual((await owner('/api/plans')).json.plans, [])
    assert.deepEqual((await owner('/api/shares')).json.members, [])
    assert.ok(!(await files(join(app.dir, 'prefs'))).includes(`${ann.id}.json`))

    // Switched off, the shares are kept but closed; Reset still removes them.
    await app.restart()
    owner = await app.as('sub-owner'); ann = await app.as('sub-bob')
    await share()
    app.sharing = false
    await app.restart()
    owner = await app.as('sub-owner'); ann = await app.as('sub-bob')
    assert.equal((await get(ann, owner.id)).status, 404)
    assert.equal((await reset(owner, 'sub-owner')).status, 200)
    assert.ok(!(await stored()).includes(owner.id), await stored())
  } finally {
    await app.stop()
  }
})

test('with shares.json damaged, another plan is "not available", never "not yours"', async () => {
  const app = await setup()
  try {
    let owner = await app.as('sub-owner')
    let editor = await app.as('sub-editor')
    await put(owner, plan(), 0)
    await join_(owner, editor, 'editor')
    const theirs = (await get(editor, owner.id)).json
    const shared = () => [...planRoutes(owner.id).filter(([, path]) => !/versions|restore/.test(path)), ['GET', '/api/plans']]
    const unavailable = async () => {
      for (const [method, path] of shared()) {
        const res = await editor(path, { method, body: method === 'GET' ? undefined : method === 'PUT' ? theirs : {} })
        assert.deepEqual([res.status, res.json.kind], [503, 'sharing_unavailable'], `${method} ${path}`)
      }
      for (const path of ['/api/shares', '/api/plans']) assert.equal((await owner(path)).status, 503, path)
      assert.equal((await owner('/api/invites', { method: 'POST', body: { role: 'viewer' } })).status, 503)
      // The owner's own plan is not part of this: it opens and saves.
      const mine = (await get(owner)).json
      assert.equal((await put(owner, mine, mine.updatedAt)).status, 200)
    }

    const file = join(app.dir, 'shares.json')
    const intact = await readFile(file, 'utf8')
    await writeFile(file, '{ damaged')
    await app.restart()
    owner = await app.as('sub-owner'); editor = await app.as('sub-editor')
    await unavailable()
    assert.equal(await readFile(file, 'utf8'), '{ damaged', 'left for repair')
    await writeFile(file, intact)
    await app.restart()
    owner = await app.as('sub-owner'); editor = await app.as('sub-editor')

    // Only a removal says "not shared"; switched off deliberately says nothing about who may.
    app.sharing = false
    await app.restart()
    owner = await app.as('sub-owner'); editor = await app.as('sub-editor')
    for (const res of [await get(editor, owner.id), await put(editor, theirs, undefined, owner.id), await editor(`/api/plans/${owner.id}`, { method: 'DELETE', body: {} })]) {
      assert.deepEqual([res.status, res.json.kind], [404, undefined])
    }
    app.sharing = true
    await app.restart()
    owner = await app.as('sub-owner'); editor = await app.as('sub-editor')
    assert.equal((await owner(`/api/shares/${editor.id}`, { method: 'DELETE', body: {} })).status, 200)
    for (const res of [await get(editor, owner.id), await put(editor, theirs, undefined, owner.id), await editor(`/api/plans/${owner.id}`, { method: 'DELETE', body: {} }), await get(editor, 'nobody')]) {
      assert.deepEqual([res.status, res.json.kind], [404, 'not_shared'])
    }
  } finally {
    await app.stop()
  }
})
