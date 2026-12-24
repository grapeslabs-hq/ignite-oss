// Goals and kept plans in the store: the actions, the limits, what a refused save
// takes back, the merge of two devices, and the small pure helpers of the Track view.
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'

const mem = new Map<string, string>()
;(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, String(v)), removeItem: (k: string) => mem.delete(k),
}
type Reply = { status: number; body?: unknown }
let putReply: Reply = { status: 200 }
const puts: Record<string, unknown>[] = []
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const reply = (status: number, body: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(status >= 400 ? { type: 'about:blank', title: 'Error', status, ...(body as object) } : body),
    { status, headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json' } })
  if (url === '/api/auth/login') return reply(200, { user: { id: 'u1', email: 'tester@example.com', name: null, createdAt: 0 } })
  if (url === '/api/workspace' && (init.method ?? 'GET') === 'GET') return reply(204)
  if (url === '/api/workspace' && init.method === 'PUT') {
    puts.push(JSON.parse(String(init.body)))
    return reply(putReply.status, putReply.body ?? { updatedAt: Date.now() })
  }
  throw new TypeError('offline')
}) as typeof fetch
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

const s = await import('./store.ts')
const { addRoute, lastMonth, nudgeMonth } = await import('./goals.ts')
const { mergeWorkspaces, samePlan } = await import('./merge.ts')
const { MAX_BASELINES, MAX_GOALS } = await import('../engine/goals.ts')
import type { Baseline, Currency, Goal, Workspace } from '../engine/types.ts'

const blank = { name: 'Base', description: '', assumptions: {}, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }
const goal = (id: string, over: Partial<Goal> = {}): Goal => ({ id, name: `Goal ${id}`, kind: 'amount', amount: 100_000, currency: 'SGD', createdAt: '2026-12', ...over })
const baseline = (id: string, over: Partial<Baseline> = {}): Baseline => ({
  id, name: `Plan ${id}`, scenarioId: 's', takenAt: '2026-12', currency: 'SGD', start: '2026-12', path: [1, 2, 3], success: 0.8,
  range: { p10: [1, 1], p25: [1, 1], p50: [1, 1], p75: [1, 1], p90: [1, 1] }, ...over,
})

test('a goal is added, replaced by id, deleted; the list is never longer than the limit', () => {
  s.addScenario(blank)
  s.saveGoal(goal('a'))
  s.saveGoal(goal('b'))
  s.saveGoal(goal('a', { name: 'Renamed' }))
  assert.deepEqual(s.getState().ws.goals?.map((g) => g.name), ['Renamed', 'Goal b'])
  for (let i = 0; i < MAX_GOALS + 3; i++) s.saveGoal(goal(`x${i}`))
  assert.equal(s.getState().ws.goals?.length, MAX_GOALS)
  s.undo()
  s.deleteGoal('a')
  assert.ok(!s.getState().ws.goals?.some((g) => g.id === 'a'))
  for (const g of [...(s.getState().ws.goals ?? [])]) s.deleteGoal(g.id)
  assert.equal(s.getState().ws.goals, undefined, 'an empty list is not kept in the plan')
})

test('kept plans: at most three (the oldest goes), renamed (never to nothing), deleted with the choice that pointed at them', () => {
  for (const id of ['1', '2', '3', '4']) s.saveBaseline(baseline(id))
  assert.equal(s.getState().ws.baselines?.length, MAX_BASELINES)
  assert.deepEqual(s.getState().ws.baselines?.map((b) => b.id), ['2', '3', '4'])
  s.renameBaseline('3', '  Before the move  ')
  assert.equal(s.getState().ws.baselines?.find((b) => b.id === '3')?.name, 'Before the move')
  s.renameBaseline('3', '   ')
  assert.equal(s.getState().ws.baselines?.find((b) => b.id === '3')?.name, 'Before the move')
  s.renameBaseline('3', 'x'.repeat(200))
  assert.equal(s.getState().ws.baselines?.find((b) => b.id === '3')?.name.length, 60)
  s.setTrackAgainst('3')
  assert.equal(s.getState().ws.trackAgainst, '3')
  s.deleteBaseline('3')
  assert.equal(s.getState().ws.trackAgainst, undefined)
  s.deleteBaseline('2'); s.deleteBaseline('4')
  assert.equal(s.getState().ws.baselines, undefined)
})

test('the line Track compares with is a view preference: no undo step, like switching scenario', () => {
  s.saveBaseline(baseline('k'))
  const before = s.getState().past.length
  s.setTrackAgainst('k')
  assert.equal(s.getState().past.length, before)
  s.setTrackAgainst(null)
  assert.equal(s.getState().ws.trackAgainst, undefined)
  s.deleteBaseline('k')
})

test('re-basing can keep the plan as it was, in the same undo step', () => {
  const id = s.getState().ws.scenarios[0].id
  const start = s.getState().ws.scenarios[0].assumptions.startDate
  const before = s.getState().past.length
  s.rebaseFromActual(id, '2027-06', 123_456, baseline('r'))
  assert.equal(s.getState().past.length, before + 1)
  assert.equal(s.getState().ws.baselines?.[0].id, 'r')
  assert.equal(s.getState().ws.scenarios[0].assumptions.startDate, '2027-06')
  s.undo()
  assert.equal(s.getState().ws.baselines, undefined)
  assert.equal(s.getState().ws.scenarios[0].assumptions.startDate, start)
  s.rebaseFromActual(id, '2027-07', 1)
  assert.equal(s.getState().ws.baselines, undefined, 'without the plan to keep, nothing is kept')
})

test('a save the server refuses for goals takes back only what was added, tells the person, and sends the rest', async () => {
  await s.authenticate('login', { email: 'tester@example.com', password: 'x' })
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    putReply = { status: 200 }
    s.saveGoal(goal('old'))
    mock.timers.tick(700); await settle(); await settle()
    assert.equal(s.getState().status, 'saved')
    puts.length = 0

    putReply = { status: 403, body: { error: 'x', kind: 'goals_refused', reason: 'switch' } }
    s.saveGoal(goal('new'))
    s.saveBaseline(baseline('nb'))
    s.setDisplay({ displayCurrency: 'EUR' })
    mock.timers.tick(700); await settle()
    // The first try carried the new ones; the refusal removes them and the next try carries the rest.
    putReply = { status: 200 }
    mock.timers.tick(5000); await settle(); await settle()
    assert.deepEqual((puts[0].goals as Goal[]).map((g) => g.id), ['old', 'new'])
    const last = puts[puts.length - 1]
    assert.deepEqual((last.goals as Goal[]).map((g) => g.id), ['old'], 'the goal that existed stays')
    assert.equal(last.baselines, undefined)
    assert.equal(last.displayCurrency, 'EUR', 'the rest of the edit is sent')
    assert.deepEqual(s.getState().ws.goals?.map((g) => g.id), ['old'])
    assert.match(s.getState().notice?.text ?? '', /turned off on this server/)
    assert.equal(s.getState().status, 'saved')
  } finally {
    mock.timers.reset()
    putReply = { status: 200 }
  }
})

test('two devices: goals and kept plans merge by id, a limit holds, and a change counts as a change of the plan', () => {
  const ws = (over: Partial<Workspace> = {}): Workspace => ({ version: 1, scenarios: [], activeId: '', compareIds: [], displayCurrency: 'SGD' as Currency, realTerms: false, updatedAt: 1, ...over })
  const base = ws({ goals: [goal('a'), goal('b')], baselines: [baseline('k')] })
  const local = ws({ goals: [goal('a', { name: 'Mine' }), goal('b'), goal('c')], baselines: [baseline('k')] })
  const remote = ws({ goals: [goal('a'), goal('d')], baselines: [baseline('k'), baseline('m')], updatedAt: 5 })
  const merged = mergeWorkspaces(base, local, remote, () => 'new')
  assert.deepEqual(merged.ws.goals?.map((g) => [g.id, g.name]).sort(), [['a', 'Mine'], ['c', 'Goal c'], ['d', 'Goal d']], 'b was deleted on the other device, a edited here, c and d new')
  assert.deepEqual(merged.ws.baselines?.map((b) => b.id).sort(), ['k', 'm'])
  assert.equal(merged.tookRemote, true)
  const many = mergeWorkspaces(ws(), ws({ goals: Array.from({ length: 8 }, (_, i) => goal(`l${i}`)) }), ws({ goals: Array.from({ length: 8 }, (_, i) => goal(`r${i}`)), updatedAt: 2 }), () => 'n')
  assert.equal(many.ws.goals?.length, MAX_GOALS)
  assert.equal(mergeWorkspaces(ws(), ws(), ws({ updatedAt: 3 }), () => 'n').ws.goals, undefined, 'nothing added where there was nothing')
  assert.equal(samePlan(ws(), ws({ goals: [goal('a')] })), false)
  assert.equal(samePlan(ws({ trackAgainst: 'k' }), ws()), true, 'the choice of line is a view preference')
  assert.equal(samePlan(ws({ baselines: [baseline('k')] }), ws({ baselines: [baseline('k', { name: 'x' })] })), false)
})

test('the month a check-in is asked for: last month, and only when the newest is older', () => {
  const dec = new Date(2026, 11, 18)
  assert.equal(lastMonth(dec), '2026-11')
  assert.equal(lastMonth(new Date(2027, 0, 2)), '2026-12')
  assert.equal(nudgeMonth('2026-11', dec), null)
  assert.equal(nudgeMonth('2026-12', dec), null, 'a check-in for this month stands for last month too')
  assert.equal(nudgeMonth('2026-10', dec), '2026-11')
  assert.equal(nudgeMonth(undefined, dec), null, 'someone who never checked in is told by Track itself')
})

test('#/track?add=YYYY-MM opens a new check-in for that month; anything else does not', () => {
  assert.equal(addRoute('#/track?add=2026-11'), '2026-11')
  assert.equal(addRoute('#/track?x=1&add=2027-01'), '2027-01')
  for (const h of ['#/track', '#/track?add=2026-13', '#/track?add=2026-1', '#/overview?add=2026-11', '#/track?add=<b>', '', '#/track?add=2026-11-02']) assert.equal(addRoute(h), null, h)
})
