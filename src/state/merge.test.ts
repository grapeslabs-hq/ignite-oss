import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeWorkspaces } from './merge.ts'
import type { Scenario, Workspace } from '../engine/types.ts'

const sc = (id: string, name: string, x: Partial<Scenario> = {}): Scenario => ({
  id, name, description: '', color: '#fff', parentId: null, createdAt: 1, assumptions: {},
  flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] }, ...x,
})
const ws = (scenarios: Scenario[], x: Partial<Workspace> = {}): Workspace => ({
  version: 1, scenarios, activeId: scenarios[0]?.id ?? '', compareIds: scenarios.map((s) => s.id),
  displayCurrency: 'SGD', realTerms: false, updatedAt: 1, actuals: [], ...x,
})
let n = 0
const newId = () => `copy${++n}`

test('edits to different scenarios on two devices are both kept', () => {
  const base = ws([sc('a', 'A'), sc('b', 'B')])
  const local = ws([sc('a', 'A', { description: 'mine' }), sc('b', 'B')])
  const remote = ws([sc('a', 'A'), sc('b', 'B', { description: 'theirs' })], { updatedAt: 5 })
  const m = mergeWorkspaces(base, local, remote, newId)
  assert.equal(m.ws.scenarios.find((s) => s.id === 'a')!.description, 'mine')
  assert.equal(m.ws.scenarios.find((s) => s.id === 'b')!.description, 'theirs')
  assert.deepEqual(m.conflicts, [])
  assert.equal(m.tookRemote, true)
  assert.equal(m.ws.updatedAt, 5)
})

test('the same scenario edited on both sides keeps both versions', () => {
  const base = ws([sc('a', 'Plan')])
  const local = ws([sc('a', 'Plan', { assumptions: { returnRate: 0.04 } })])
  const remote = ws([sc('a', 'Plan', { assumptions: { returnRate: 0.06 } })])
  const m = mergeWorkspaces(base, local, remote, newId)
  assert.equal(m.ws.scenarios.length, 2)
  assert.equal(m.ws.scenarios.find((s) => s.id === 'a')!.assumptions.returnRate, 0.06)
  const copy = m.ws.scenarios.find((s) => s.id !== 'a')!
  assert.equal(copy.name, 'Plan (my edits)')
  assert.equal(copy.assumptions.returnRate, 0.04)
  assert.deepEqual(m.conflicts, ['Plan'])
})

test('deletes on one side win unless the other side edited it', () => {
  const base = ws([sc('a', 'A'), sc('b', 'B')])
  // local deleted A; remote untouched -> A gone
  let m = mergeWorkspaces(base, ws([sc('b', 'B')]), ws([sc('a', 'A'), sc('b', 'B')]), newId)
  assert.deepEqual(m.ws.scenarios.map((s) => s.id), ['b'])
  // local deleted A; remote edited A -> keep remote's edit
  m = mergeWorkspaces(base, ws([sc('b', 'B')]), ws([sc('a', 'A2'), sc('b', 'B')]), newId)
  assert.ok(m.ws.scenarios.some((s) => s.name === 'A2'))
})

test('new scenarios from both devices are combined, and orphans are re-rooted', () => {
  const base = ws([sc('a', 'A')])
  const local = ws([sc('a', 'A'), sc('l', 'Mine', { parentId: 'a' })])
  const remote = ws([sc('r', 'Theirs')]) // remote deleted A and added R
  const m = mergeWorkspaces(base, local, remote, newId)
  assert.deepEqual(m.ws.scenarios.map((s) => s.id).sort(), ['l', 'r'])
  assert.equal(m.ws.scenarios.find((s) => s.id === 'l')!.parentId, null)
  assert.ok(m.ws.scenarios.some((s) => s.id === m.ws.activeId))
})

test('check-ins merge by id; a check-in edited on both sides keeps ours', () => {
  const ci = (id: string, date: string, netWorth: number) => ({ id, date, netWorth, currency: 'SGD' as const })
  const base = ws([sc('a', 'A')], { actuals: [ci('1', '2027-01', 100)] })
  const local = ws([sc('a', 'A')], { actuals: [ci('1', '2027-01', 110), ci('2', '2027-02', 120)] })
  const remote = ws([sc('a', 'A')], { actuals: [ci('1', '2027-01', 105), ci('3', '2027-03', 130)] })
  const m = mergeWorkspaces(base, local, remote, newId)
  assert.deepEqual(m.ws.actuals!.map((x) => [x.id, x.netWorth]), [['1', 110], ['2', 120], ['3', 130]])
})

test('nothing changed remotely: local wins untouched', () => {
  const base = ws([sc('a', 'A')])
  const local = ws([sc('a', 'A', { name: 'Renamed' })])
  const m = mergeWorkspaces(base, local, base, newId)
  assert.equal(m.tookRemote, false)
  assert.equal(m.ws.scenarios[0].name, 'Renamed')
})

// ---------- two people on a shared plan ----------

const flow = (id: string, amount: number, kind: 'expense' | 'income' = 'expense') => ({ id, name: id, category: 'Housing', kind, amount, frequency: 'monthly' as const, currency: 'SGD' as const, indexed: true })
const flows = (items: ReturnType<typeof flow>[], removed: string[] = []) => ({ items, removed })

test('two people changing different parts of one scenario are combined, without a copy', () => {
  const base = ws([sc('a', 'Plan', { assumptions: { returnRate: 0.05, inflation: 0.02 }, flows: flows([flow('rent', 3000), flow('food', 800)]) })])
  const local = ws([sc('a', 'Plan', { assumptions: { returnRate: 0.04, inflation: 0.02 }, flows: flows([flow('rent', 3000), flow('food', 900), flow('gym', 100)]) })])
  const remote = ws([sc('a', 'Our plan', { assumptions: { returnRate: 0.05, inflation: 0.03 }, flows: flows([flow('rent', 3500), flow('food', 800)], ['car']) })], { updatedAt: 5 })
  const m = mergeWorkspaces(base, local, remote, newId, 'Ana')
  assert.deepEqual(m.conflicts, [])
  assert.equal(m.ws.scenarios.length, 1)
  const [s] = m.ws.scenarios
  assert.equal(s.name, 'Our plan')
  assert.deepEqual(s.assumptions, { returnRate: 0.04, inflation: 0.03 })
  assert.deepEqual(s.flows.items.map((f) => [f.id, f.amount]), [['rent', 3500], ['food', 900], ['gym', 100]])
  assert.deepEqual(s.flows.removed, ['car'])
  assert.equal(s.holdings, undefined)
  assert.equal(m.tookRemote, true)
})

test('two people changing the same item keep both, the copy named after who made it', () => {
  const base = ws([sc('a', 'Plan', { flows: flows([flow('rent', 3000)]) })])
  const local = ws([sc('a', 'Plan', { flows: flows([flow('rent', 3200)]) })])
  const remote = ws([sc('a', 'Plan', { flows: flows([flow('rent', 3500)]) })])
  const m = mergeWorkspaces(base, local, remote, newId, 'Ana')
  assert.deepEqual(m.conflicts, ['Plan'])
  assert.equal(m.ws.scenarios[0].flows.items[0].amount, 3500)
  assert.equal(m.ws.scenarios[1].flows.items[0].amount, 3200)
  assert.match(m.ws.scenarios[1].name, /Ana/)
})

test('a what-if added to a plan the other person deleted keeps the numbers it inherited', () => {
  const root = sc('a', 'A', { assumptions: { startAssets: 123456 }, flows: flows([flow('rent', 3000)]) })
  const base = ws([root, sc('b', 'B')])
  const local = ws([root, sc('b', 'B'), sc('w', 'What if', { parentId: 'a', assumptions: { horizonAge: 99 } })])
  const remote = ws([sc('b', 'B')])
  const m = mergeWorkspaces(base, local, remote, newId, 'Ana')
  const w = m.ws.scenarios.find((s) => s.id === 'w')!
  assert.equal(w.parentId, null)
  assert.equal(w.assumptions.startAssets, 123456)
  assert.equal(w.assumptions.horizonAge, 99)
  assert.deepEqual(w.flows.items.map((f) => f.id), ['rent'])
})

test('both recording the same month keeps one check-in', () => {
  const ci = (id: string, netWorth: number) => ({ id, date: '2027-01', netWorth, currency: 'SGD' as const })
  const base = ws([sc('a', 'A')])
  const m = mergeWorkspaces(base, ws([sc('a', 'A')], { actuals: [ci('mine', 1)] }), ws([sc('a', 'A')], { actuals: [ci('theirs', 2)] }), newId, 'Ana')
  assert.deepEqual(m.ws.actuals!.map((x) => x.id), ['mine'])
})

test('a month recorded again elsewhere is kept when this device still holds the old check-in', () => {
  const ci = (id: string, date: string, netWorth: number) => ({ id, date, netWorth, currency: 'SGD' as const })
  const base = ws([sc('a', 'A')], { actuals: [ci('old', '2027-01', 100), ci('feb', '2027-02', 200)] })
  // The other side recorded January again: saveActual gives the month a new record. Nothing about check-ins changed here.
  const remote = ws([sc('a', 'A')], { actuals: [ci('again', '2027-01', 150), ci('feb', '2027-02', 200)] })
  const local = ws([sc('a', 'A', { name: 'Renamed' })], { actuals: base.actuals })
  for (const mine of [base, local]) {
    const m = mergeWorkspaces(base, mine, remote, newId)
    assert.deepEqual(m.ws.actuals!.map((x) => [x.id, x.netWorth]), [['again', 150], ['feb', 200]])
  }
})
