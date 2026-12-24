// Goals and kept plans (GOALS=true): what the server accepts of them (shape and limits), that new ones are made only
// while the setting is on, that what exists is never blocked, and what the monthly email says about Track.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goalsRefusal, goalsShapeOk, made } from './goals.js'
import { createCheckin, trackParts } from './checkin.js'
import { computeScore } from './score.js'
import { translatorFor } from './i18n.js'
import { seedWorkspace } from '../src/engine/seed.ts'
import { changedAreas } from './activity.js'
import { prefsOf } from './prefs.js'
import { validPlan } from './sharing.js'
import { client, idOf, signIn, startIgnite } from '../test/harness.js'

const goal = (id = 'g1', over = {}) => ({ id, name: 'Half-way', kind: 'amount', amount: 500_000, currency: 'SGD', createdAt: '2026-12', ...over })
const line = (n) => Array.from({ length: n }, (_, i) => 1_000_000 + i)
const baseline = (id = 'b1', over = {}) => ({
  id, name: 'Plan on Dec 2026', scenarioId: 'base', takenAt: '2026-12', currency: 'SGD', start: '2026-12', path: line(120), success: 0.82,
  range: { p10: line(11), p25: line(11), p50: line(11), p75: line(11), p90: line(11) }, ...over,
})

test('shape: well-formed goals and kept plans pass; wrong types, limits and duplicates do not', () => {
  assert.equal(goalsShapeOk({}), true)
  assert.equal(goalsShapeOk({ goals: [goal(), goal('g2', { kind: 'fire', amount: undefined, currency: undefined }), goal('g3', { by: '2030-06', real: true })], baselines: [baseline()], trackAgainst: 'b1' }), true)
  const bad = [
    { goals: 'x' }, { goals: [null] }, { goals: [goal('g', { name: '' })] }, { goals: [goal('g', { name: 'x'.repeat(61) })] },
    { goals: [goal('g', { amount: 0 })] }, { goals: [goal('g', { amount: Infinity })] }, { goals: [goal('g', { amount: '5' })] }, { goals: [goal('g', { currency: 'sgd' })] },
    { goals: [goal('g', { kind: 'other' })] }, { goals: [goal('g', { by: 'soon' })] }, { goals: [goal('g', { real: 'yes' })] }, { goals: [goal('g', { createdAt: 5 })] },
    { goals: [goal('a'), goal('a')] }, { goals: Array.from({ length: 11 }, (_, i) => goal(`g${i}`)) },
    { baselines: [baseline('b', { path: [] })] }, { baselines: [baseline('b', { path: line(1201) })] }, { baselines: [baseline('b', { path: [1, NaN] })] },
    { baselines: [baseline('b', { success: 2 })] }, { baselines: [baseline('b', { range: { p10: [1] } })] }, { baselines: [baseline('b', { range: null })] },
    { baselines: [baseline('b', { currency: 'X' })] }, { baselines: [1, 2, 3, 4].map((i) => baseline(`b${i}`)) }, { baselines: [baseline('a'), baseline('a')] },
    { trackAgainst: '' }, { trackAgainst: 'x'.repeat(65) }, { trackAgainst: 7 },
  ]
  for (const doc of bad) assert.equal(goalsShapeOk(doc), false, JSON.stringify(doc).slice(0, 80))
  assert.equal(goalsShapeOk({ baselines: [baseline('b', { path: line(1200) })] }), true, 'a hundred years is the longest')
})

test('what a save makes is what the saved plan does not have by id', () => {
  const current = { goals: [goal('g1')], baselines: [baseline('b1')] }
  assert.deepEqual(made(current, { goals: [goal('g1', { name: 'Renamed' })], baselines: [] }), { goals: [], baselines: [] })
  assert.deepEqual(made(current, { goals: [goal('g1'), goal('g2')], baselines: [baseline('b1'), baseline('b2')] }), { goals: [goal('g2')], baselines: [baseline('b2')] })
  assert.deepEqual(made(null, { goals: [goal('g1')] }).goals.length, 1)
  assert.deepEqual(made(undefined, {}), { goals: [], baselines: [] })

  const run = (doc, on = true) => goalsRefusal({ current, doc, on })
  assert.equal(run({ goals: [goal('g1', { name: 'Edited' })] }, false), null, 'editing needs no setting')
  assert.equal(run({ goals: [] }, false), null, 'nor does deleting')
  assert.equal(run({ goals: [goal('g1'), goal('g2')] }), null)
  assert.equal(run({ goals: [goal('g1'), goal('g2')] }, false), 'switch')
  assert.equal(run({ goals: [goal('g1', { amount: -1 })] }), 'shape')
  assert.equal(run({ baselines: [baseline('b1'), baseline('b2')] }, false), 'switch')
})

test('goals and kept plans are part of the plan: the partner path checks them, the activity names them, the view preference is kept', () => {
  const scenario = { id: 'a', name: 'A', assumptions: {}, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }
  assert.equal(validPlan({ scenarios: [scenario], goals: [goal()] }, null), true)
  assert.equal(validPlan({ scenarios: [scenario], goals: [goal('g', { amount: 'lots' })] }, null), false)
  assert.equal(validPlan({ scenarios: [scenario], baselines: [baseline('b', { path: [] })] }, null), false)
  const before = { scenarios: [scenario], actuals: [] }
  assert.deepEqual(changedAreas(before, { ...before, goals: [goal()] }), ['goals'])
  assert.deepEqual(changedAreas({ ...before, goals: [goal()] }, { ...before, goals: [goal()] }), [])
  assert.deepEqual(changedAreas(before, { ...before, baselines: [baseline()] }), ['goals'])
  assert.deepEqual(prefsOf({ trackAgainst: 'b1', activeId: 'a' }), { activeId: 'a', trackAgainst: 'b1' })
  assert.deepEqual(prefsOf({ trackAgainst: '' }), {})
})

// ---------- the email ----------

// Each text as its key and what it was given, so the test reads which one was chosen.
const t = (key, p = {}) => [key.replace('mail.checkin.track.', ''), ...Object.entries(p).map(([k, v]) => `${k}=${v}`)].join(' ')
const format = { money: (v) => `$${Math.round(v)}`, month: (ym) => `<${ym}>`, monthName: (ym) => `(${ym})`, percent: (v, d = 0) => `${(v * 100).toFixed(d)}%` }
const parts = (track, period = '2026-12') => trackParts({ t, track, period, format, appUrl: 'https://app.example/' })

test('the email: the last check-in against the plan, where it sits, the closest goal, and a link for last month', () => {
  const at = (latest, goal = null) => parts({ latest: { date: '2026-11', value: 91_000, diffPct: 0, placement: null, ...latest }, goal })
  const behind = at({ diffPct: -0.038, placement: { pct: 38.4, below10: false, above90: false } }, { name: 'Half', share: 0.62, planReaches: '2031-03' })
  const words = 'month=<2026-11> amount=$91000 diff=3.8%'
  assert.deepEqual(behind.balance, { title: 'title', figure: '$91000', text: `behind ${words}`, caption: `behind_caption ${words}`, range: 'range_within count=38' })
  assert.deepEqual(behind.goal, { title: 'Half', share: 0.62, text: 'goal_date percent=62% month=<2031-03>' })
  assert.equal(behind.add, null, 'last month is recorded: nothing more to ask')

  const ahead = at({ date: '2026-10', diffPct: 0.05, placement: { pct: 90, below10: false, above90: true } })
  assert.equal(ahead.balance.text, 'ahead month=<2026-10> amount=$91000 diff=5.0%')
  assert.equal(ahead.balance.range, 'range_above')
  assert.equal(ahead.goal, null)
  assert.deepEqual(ahead.add, { label: 'add month=(2026-11)', href: 'https://app.example/#/track?add=2026-11' })

  const on = at({ placement: { pct: 3, below10: true, above90: false } }, { name: 'X', share: 0.999, planReaches: null })
  assert.match(on.balance.text, /^on month/)
  assert.equal(on.balance.range, 'range_below')
  assert.match(on.goal.text, /^goal_never percent=99%/, 'not 100% while it is not reached')
  assert.equal(at({}, { name: 'X', share: 1.4, planReaches: null }).goal.text, 'goal_reached')
  const outside = at({ diffPct: null }).balance
  assert.match(outside.text, /^outside month/)
  assert.equal(outside.range, undefined)

  const none = parts({ latest: null, goal: null }, '2027-01')
  assert.deepEqual([none.balance.figure, none.balance.text], [undefined, 'none'])
  assert.equal(none.add.href, 'https://app.example/#/track?add=2026-12', 'January asks for December')
})

test('the email says how Track stands while goals are on, keeps no amount or goal in the scores it stores, and goes without it when it cannot be worked out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ignite-track-mail-'))
  const at = (iso) => Date.parse(iso)
  let clock = at('2027-02-01T01:00:00Z')
  let goalsOn = true
  let failTrack = false
  const sent = []
  const logs = []
  const workspace = seedWorkspace()
  workspace.actuals = [{ id: 'c1', date: '2027-01', netWorth: 2_600_000, currency: 'SGD' }]
  workspace.goals = [goal('g1', { name: 'SECRET-GOAL-NAME', amount: 3_000_000 })]
  const user = { id: 'u1', name: 'Ana Example' }
  const checkin = createCheckin({
    dir,
    mailer: { enabled: true, send: async (message) => { sent.push(message); return { status: 'sent' } } },
    publicUrl: 'https://ignite.example/', enabled: () => true, goalsOn: () => goalsOn,
    userById: (id) => (id === user.id ? user : undefined), workspaceOf: async () => workspace,
    rates: () => null, withSwr: () => true, translatorFor, now: () => clock,
    score: async (input) => { const out = await computeScore(input); return failTrack && input.track ? { ...out, track: undefined, trackFailed: true } : out },
    log: { info: (m, f) => logs.push([m, f]), warn: (m, f) => logs.push([m, f]), error: (m, f) => logs.push([m, f]) },
  })
  try {
    checkin.enable('u1', { email: 'ana@mail.example', language: 'en' })
    clock = at('2027-03-01T01:00:00Z')
    await checkin.tick()
    assert.equal(sent.length, 1)
    const text = sent[0].text
    assert.match(text, /Your last check-in, January 2027: SGD\s?2,600,000, which is [\d.]+% (ahead of|behind) the plan\./)
    assert.match(text, /Your balance is (within the usual range: in \d+ of 100 simulated markets you would have less|lower than in 9 of 10 simulated markets|higher than in 9 of 10)/)
    assert.match(text, /SECRET-GOAL-NAME\n\d+% of the way\./)
    assert.match(text, /Add February’s number: https:\/\/ignite\.example\/#\/track\?add=2027-02/)
    const stored = await readFile(join(dir, 'scores', 'u1.json'), 'utf8')
    assert.doesNotMatch(stored, /SECRET-GOAL-NAME|2600000|track/, 'the scores kept for next month hold no check-in and no goal')
    assert.doesNotMatch(JSON.stringify(logs), /SECRET-GOAL-NAME|2600000/)

    // The next month: the Track part cannot be worked out: today's email, a line in the log.
    clock = at('2027-04-01T01:00:00Z')
    failTrack = true
    await checkin.tick()
    assert.equal(sent.length, 2)
    assert.doesNotMatch(sent[1].text, /last check-in|SECRET-GOAL-NAME/)
    assert.match(sent[1].text, /Open Ignite:/)
    assert.ok(logs.some(([, f]) => f?.event === 'checkin.tracking_failed'))

    // Switched off: nothing about Track at all.
    clock = at('2027-05-01T01:00:00Z')
    failTrack = false
    goalsOn = false
    await checkin.tick()
    assert.equal(sent.length, 3)
    assert.doesNotMatch(sent[2].text, /last check-in|SECRET-GOAL-NAME|track\?add/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ---------- against the real server ----------

const scenario = (id) => ({ id, parentId: null, name: 'Our plan', description: '', color: '#e76624', createdAt: 1,
  assumptions: { startDate: '2027-01', startAssets: 500000, birthYear: 1985, horizonAge: 90, baseCurrency: 'SGD' }, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } })
const plan = (extra = {}) => ({ version: 1, activeId: 'base', compareIds: [], displayCurrency: 'SGD', realTerms: false, scenarios: [scenario('base')], ...extra })
const put = (api, doc, base = doc.updatedAt ?? 0, owner) => api(owner ? `/api/workspace?plan=${owner}` : '/api/workspace', { method: 'PUT', body: doc, headers: { 'if-match-updated': String(base) } })
const get = (api, owner) => api(owner ? `/api/workspace?plan=${owner}` : '/api/workspace')
/** Ignite with goals on or off; `restart` keeps the data, so the setting can change in between. */
async function setup({ goals = true, env = {} } = {}) {
  let ignite = await startIgnite({ GOALS: String(goals), ...env })
  const dir = ignite.dir
  const app = {
    dir, goals,
    get out() { return ignite.out() },
    as: async (name) => { const api = client(ignite.base, await signIn(ignite.base, name)); api.id = await idOf(api); return api },
    async restart() {
      await ignite.exit()
      ignite = await startIgnite({ GOALS: String(app.goals), ...env }, { dataDir: dir })
    },
    async stop() { await ignite.exit(); await rm(dir, { recursive: true, force: true }) },
  }
  return app
}

test('a goal or a kept plan is made, edited and deleted; a wrong one is refused', async () => {
  const app = await setup()
  try {
    const ann = await app.as('ann')
    assert.equal((await ann('/api/auth/me')).json.features.goals, true)
    await put(ann, plan(), 0)
    const first = (await get(ann)).json
    const made1 = await put(ann, { ...first, goals: [goal('g1'), goal('g2', { kind: 'fire', amount: undefined, currency: undefined, by: '2032-01', name: 'SECRET-NAME' })], baselines: [baseline('b1')], trackAgainst: 'b1' })
    assert.equal(made1.status, 200, made1.text)
    const stored = (await get(ann)).json
    assert.deepEqual([stored.goals.length, stored.baselines.length, stored.trackAgainst], [2, 1, 'b1'])
    assert.ok(!app.out.includes('SECRET-NAME'), 'no name in the log')

    // A shape that is wrong, or too many: 400.
    assert.equal((await put(ann, { ...stored, goals: [goal('g1', { amount: 'a lot' })] })).status, 400)
    assert.equal((await put(ann, { ...stored, goals: Array.from({ length: 11 }, (_, i) => goal(`m${i}`)) })).status, 400)
  } finally {
    await app.stop()
  }
})

test('switched off, nothing new is made and nothing that exists is touched', async () => {
  const app = await setup({ goals: false })
  try {
    let ann = await app.as('ann')
    assert.equal((await ann('/api/auth/me')).json.features.goals, false)
    await put(ann, plan(), 0)
    const doc = (await get(ann)).json
    const refused = await put(ann, { ...doc, goals: [goal('g1')] })
    assert.deepEqual([refused.status, refused.json.kind, refused.json.reason], [403, 'goals_refused', 'switch'])
    assert.match(app.out, /"event":"goals.refused"[^\n]*"reason":"switch"/)
    assert.equal((await put(ann, { ...doc, displayCurrency: 'EUR' })).status, 200, 'the same save without the goal goes through')
    // Written while it was on: kept as it is, and saves of the rest keep it.
    app.goals = true
    await app.restart()
    ann = await app.as('ann')
    assert.equal((await put(ann, { ...(await get(ann)).json, goals: [goal('g1')] })).status, 200)
    app.goals = false
    await app.restart()
    ann = await app.as('ann')
    const kept = (await get(ann)).json
    assert.equal(kept.goals.length, 1)
    assert.equal((await put(ann, { ...kept, displayCurrency: 'SGD' })).status, 200)
    assert.equal((await get(ann)).json.goals.length, 1)
  } finally {
    await app.stop()
  }
})

test('on a shared plan an editor may make goals, a viewer never', async () => {
  const app = await setup({ env: { SHARING: 'true' } })
  try {
    const owner = await app.as('owner')
    const editor = await app.as('editor')
    const viewer = await app.as('viewer')
    await put(owner, plan(), 0)
    for (const [who, role] of [[editor, 'editor'], [viewer, 'viewer']]) {
      const { token } = (await owner('/api/invites', { method: 'POST', body: { role } })).json
      assert.equal((await who('/api/invites/accept', { method: 'POST', body: { token } })).status, 200)
    }
    const doc = (await get(editor, owner.id)).json
    const ok = await put(editor, { ...doc, goals: [goal('g1')], baselines: [baseline('b1')] }, undefined, owner.id)
    assert.equal(ok.status, 200, ok.text)
    assert.equal((await get(owner)).json.goals.length, 1, 'the goal is in the owner’s plan')
    const refused = await put(viewer, { ...(await get(viewer, owner.id)).json, goals: [goal('g1'), goal('g2')] }, undefined, owner.id)
    assert.equal(refused.status, 403)
    const bad = await put(editor, { ...(await get(editor, owner.id)).json, goals: [goal('g1', { amount: 0 })] }, undefined, owner.id)
    assert.equal(bad.status, 400, 'a partner’s goal is checked like the rest of their save')
  } finally {
    await app.stop()
  }
})

test('the adviser link never shows goals or kept plans', async () => {
  const app = await setup({ env: { ADVISER_LINKS: 'true' } })
  try {
    const ann = await app.as('ann')
    await put(ann, plan({ goals: [goal('g1', { name: 'SECRET-GOAL' })], baselines: [baseline('b1', { name: 'SECRET-BASELINE' })] }), 0)
    const made1 = await ann('/api/links', { method: 'POST', body: { scenarioIds: ['base'] } })
    assert.equal(made1.status, 201, made1.text)
    const base = /Ignite on (http:\/\/[\w.-]+:\d+)/.exec(app.out)[1]
    const opened = await client(base)('/api/r', { method: 'POST', body: { token: made1.json.token } })
    assert.equal(opened.status, 200, opened.text)
    assert.doesNotMatch(opened.text, /SECRET|goals|baselines|trackAgainst|Half-way/)
  } finally {
    await app.stop()
  }
})
