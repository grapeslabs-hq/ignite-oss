// Read-only links for an adviser: the store (server/links.js) and, against the real server, who may make, open, renew and
// revoke one, exactly what an opened link shows, and that Reset and account deletion remove it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLinks, hashToken, LIFETIME_MS, MAX_LIVE } from './links.js'
import { PASSWORD, client, emailOf, idOf, signIn, startIgnite } from '../test/harness.js'

test('a link is a random secret of which only the hash is kept; revoked, expired and wrong ones open nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ignite-links-'))
  let at = 1_800_000_000_000
  const links = createLinks({ dir, now: () => at })
  const made = await links.create('owner1', { scenarioIds: ['a'], label: 'Jane' })
  assert.match(made.token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(made.link.expiresAt, at + LIFETIME_MS)
  const stored = await readFile(join(dir, 'owner1.json'), 'utf8')
  assert.ok(stored.includes(hashToken(made.token)) && !stored.includes(made.token), 'the hash, never the secret')
  assert.ok(!JSON.stringify(await links.list('owner1')).includes(hashToken(made.token)), 'the owner is not shown the hash')

  assert.equal((await links.open(made.token)).owner, 'owner1')
  assert.equal((await links.list('owner1'))[0].lastOpenedAt, at)
  for (const wrong of [undefined, '', 'x', made.token.slice(1), `${made.token}x`, 'A'.repeat(43), hashToken(made.token)]) assert.equal(await links.open(wrong), null, String(wrong))

  // Another person cannot renew or revoke it.
  assert.equal(await links.renew('owner2', made.link.id), null)
  assert.equal(await links.revoke('owner2', made.link.id), false)

  // Expiry after 90 days, and renewing starts 90 days again.
  at += LIFETIME_MS
  assert.equal(await links.open(made.token), null)
  assert.equal((await links.list('owner1'))[0].expired, true)
  await links.renew('owner1', made.link.id)
  assert.equal((await links.open(made.token)).owner, 'owner1')

  // At most five working links.
  for (let i = 1; i < MAX_LIVE; i++) assert.ok((await links.create('owner1', { scenarioIds: ['a'] })).token)
  assert.deepEqual(await links.create('owner1', { scenarioIds: ['a'] }), { full: true })

  // The index is rebuilt from the files.
  const again = createLinks({ dir, now: () => at })
  await again.load()
  assert.equal((await again.open(made.token)).owner, 'owner1')
  assert.equal(await again.revoke('owner1', made.link.id), true)
  assert.equal(await again.open(made.token), null)
  assert.ok((await again.create('owner1', { scenarioIds: ['a'] })).token, 'a revoked link makes room')

  await again.removeOwner('owner1')
  assert.deepEqual(await readdir(dir), [])

  // A revoked or expired record goes 30 days later, without anyone touching the links.
  const old = await again.create('owner3', { scenarioIds: ['a'], label: 'old' })
  await again.revoke('owner3', old.link.id)
  at += 29 * 86_400_000
  await again.sweep()
  assert.deepEqual(await readdir(dir), ['owner3.json'])
  at += 2 * 86_400_000
  await again.sweep()
  assert.deepEqual(await readdir(dir), [])
  await rm(dir, { recursive: true, force: true })
})

const flows = (items, removed = []) => ({ items, removed })
const rent = { id: 'f1', name: 'Rent', category: 'Housing', kind: 'expense', amount: 3000, frequency: 'monthly', currency: 'SGD', indexed: true, secretExtra: 'SECRET-EXTRA' }
const boat = { id: 'f2', name: 'SECRET-REMOVED-BOAT', category: 'Misc', kind: 'expense', amount: 500, frequency: 'monthly', currency: 'SGD', indexed: true }
const WORKSPACE = {
  version: 1, activeId: 'base', compareIds: [], displayCurrency: 'EUR', realTerms: true,
  actuals: [{ id: 'c1', date: '2026-11', netWorth: 987654321, currency: 'SGD', note: 'SECRET-CHECK-IN' }],
  scenarios: [
    { id: 'base', parentId: null, name: 'SECRET-UNCHOSEN-BASE', description: 'SECRET-DESCRIPTION', color: '#e76624', createdAt: 1,
      assumptions: { startDate: '2027-01', startAssets: 900000, birthYear: 1985, horizonAge: 90, baseCurrency: 'SGD' }, flows: flows([rent, boat]), oneOffs: flows([]),
      holdings: flows([{ id: 'h1', name: 'Index fund', assetClass: 'globalEquity', amount: 900000, currency: 'SGD', notes: 'SECRET-NOTE' }]),
      aiOpinion: { source: 'ai', rationale: 'SECRET-AI' } },
    { id: 'fork', parentId: 'base', name: 'Shared fork', description: 'SECRET-DESCRIPTION-2', color: '#338ced', createdAt: 2, assumptions: { horizonAge: 95 }, flows: flows([], ['f2']), oneOffs: flows([]), aiIdea: { label: 'SECRET-IDEA', reason: 'SECRET-REASON' } },
  ],
}

const save = (api, updatedAt = 0) => api('/api/workspace', { method: 'PUT', body: WORKSPACE, headers: { 'if-match-updated': String(updatedAt) } })

test('switched off (the default), there are no links: every address answers 404', async () => {
  const ignite = await startIgnite()
  try {
    const owner = client(ignite.base, await signIn(ignite.base, 'olive'))
    await save(owner)
    assert.equal((await owner('/api/auth/me')).json.features.adviserLinks, false)
    for (const [path, method] of [['/api/links', 'GET'], ['/api/links', 'POST'], ['/api/links/abc', 'DELETE'], ['/api/links/abc/renew', 'POST']]) {
      assert.equal((await owner(path, { method, body: method === 'GET' ? undefined : { scenarioIds: ['fork'] } })).status, 404, `${method} ${path}`)
    }
    assert.equal((await client(ignite.base)('/api/r', { method: 'POST', body: { token: 'A'.repeat(43) } })).status, 404)
    assert.equal((await fetch(`${ignite.base}/r`)).status, 404)
    assert.ok(!(await readdir(ignite.dir)).includes('links'), 'nothing is stored')
  } finally {
    await ignite.stop()
  }
})

test('an adviser link shows the chosen scenarios and nothing else; only its owner manages it', async () => {
  let ignite = await startIgnite({ ADVISER_LINKS: 'true' })
  const dir = ignite.dir
  try {
    const plusCookie = await signIn(ignite.base, 'olive')
    const plus = client(ignite.base, plusCookie)
    const empty = client(ignite.base, await signIn(ignite.base, 'eve'))
    const other = client(ignite.base, await signIn(ignite.base, 'other'))
    const anyone = client(ignite.base)
    const ownerId = await idOf(plus)
    await save(plus)

    // Signed out, cross-site or with scenarios that are not one's own: nothing is made.
    assert.equal((await anyone('/api/links', { method: 'POST', body: { scenarioIds: ['fork'] } })).status, 401)
    assert.equal((await plus('/api/links', { method: 'POST', body: JSON.stringify({ scenarioIds: ['fork'] }), headers: { 'Content-Type': 'text/plain' } })).status, 403)
    assert.equal((await plus('/api/links', { method: 'POST', body: { scenarioIds: ['nope'] } })).status, 400)
    assert.equal((await empty('/api/links', { method: 'POST', body: { scenarioIds: ['fork'] } })).status, 400, 'no plan of their own holds it')

    const made = await plus('/api/links', { method: 'POST', body: { scenarioIds: ['fork', 'nope'], label: 'SECRET-LABEL' } })
    assert.equal(made.status, 201, made.text)
    const { token, link } = made.json
    assert.deepEqual(link.scenarioIds, ['fork'])
    assert.ok(!ignite.out().includes(token), 'the secret is never logged')

    const list = await plus('/api/links')
    assert.ok(!list.text.includes(token) && !list.text.includes(hashToken(token)))
    assert.equal(list.json.links.length, 1)

    // The visitor: no account, the secret in the body.
    const page = await fetch(`${ignite.base}/r`)
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(page.headers.get('cache-control'), 'no-store')
    assert.ok(!(await page.text()).includes('landing-static'))

    const opened = await anyone('/api/r', { method: 'POST', body: { token } })
    assert.equal(opened.status, 200, opened.text)
    assert.equal(opened.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.equal(opened.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(opened.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Object.keys(opened.json).sort(), ['displayCurrency', 'expiresAt', 'fx', 'realTerms', 'scenarios', 'withSwr'])
    assert.deepEqual(opened.json.scenarios.map((s) => [s.id, s.name, s.parentId]), [['s1', 'Shared fork', null]])
    const [s] = opened.json.scenarios
    assert.equal(s.assumptions.horizonAge, 95)
    assert.equal(s.assumptions.birthYear, 1985, 'what it inherits is written into it')
    assert.deepEqual(s.flows.items.map((f) => f.name), ['Rent'])
    assert.deepEqual(s.holdings.items.map((h) => h.name), ['Index fund'])
    assert.doesNotMatch(opened.text, /SECRET|987654321|olive|Person|example\.com|aiOpinion|aiIdea|notes|actuals/)

    // Wrong, revoked: the same answer.
    const wrong = await anyone('/api/r', { method: 'POST', body: { token: 'B'.repeat(43) } })
    assert.equal(wrong.status, 404)

    // Only the owner renews or revokes.
    assert.equal((await other(`/api/links/${link.id}`, { method: 'DELETE', body: {} })).status, 404)
    assert.equal((await other(`/api/links/${link.id}/renew`, { method: 'POST', body: {} })).status, 404)
    assert.equal((await plus(`/api/links/${link.id}/renew`, { method: 'POST', body: {} })).status, 200)

    // A link outlives a restart.
    await ignite.exit()
    ignite = await startIgnite({ ADVISER_LINKS: 'true' }, { dataDir: dir })
    const owner = client(ignite.base, await signIn(ignite.base, 'olive'))
    const visitor = client(ignite.base)
    assert.equal((await visitor('/api/r', { method: 'POST', body: { token } })).status, 200)
    assert.equal((await owner(`/api/links/${link.id}`, { method: 'DELETE', body: {} })).status, 200)
    const revoked = await visitor('/api/r', { method: 'POST', body: { token } })
    assert.equal(revoked.status, 404)
    assert.deepEqual(revoked.json, wrong.json, 'revoked and never existed look the same')

    // Reset Ignite and account deletion remove the links file.
    const second = client(ignite.base, await signIn(ignite.base, 'other'))
    await save(second)
    const kept = (await second('/api/links', { method: 'POST', body: { scenarioIds: ['fork'] } })).json
    assert.deepEqual((await readdir(join(dir, 'links'))).length, 2)
    assert.equal((await second('/api/account/reset', { method: 'POST', body: { confirm: emailOf('other'), password: PASSWORD } })).status, 200)
    assert.deepEqual(await readdir(join(dir, 'links')), [`${ownerId}.json`], 'the first owner\'s revoked record is kept 30 days')
    assert.equal((await visitor('/api/r', { method: 'POST', body: { token: kept.token } })).status, 404)
    await save(second)
    const last = (await second('/api/links', { method: 'POST', body: { scenarioIds: ['fork'] } })).json
    assert.equal((await second('/api/account/delete', { method: 'POST', body: { confirm: emailOf('other'), password: PASSWORD } })).status, 200)
    assert.deepEqual(await readdir(join(dir, 'links')), [`${ownerId}.json`])
    assert.equal((await visitor('/api/r', { method: 'POST', body: { token: last.token } })).status, 404)
  } finally {
    await ignite.stop()
  }
})

test('opening links is rate limited per address', async () => {
  const ignite = await startIgnite({ ADVISER_LINKS: 'true' })
  try {
    const anyone = client(ignite.base)
    const statuses = []
    for (let i = 0; i < 61; i++) statuses.push((await anyone('/api/r', { method: 'POST', body: { token: 'C'.repeat(43) } })).status)
    assert.deepEqual([...new Set(statuses.slice(0, 60))], [404])
    assert.equal(statuses[60], 429)
  } finally {
    await ignite.stop()
  }
})
