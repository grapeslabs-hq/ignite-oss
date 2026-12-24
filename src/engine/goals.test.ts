import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { compareActuals, fromCheckIn } from './tracking.ts'
import { monteCarlo } from './montecarlo.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'
import { simulate } from './simulate.ts'
import {
  compareWithBaseline, scaleRange, goalProgress, goalTarget, nearestGoal, placeInRange, rangeOf, reachedAt, takeBaseline, whatMoved,
} from './goals.ts'
import type { Actual, Goal, Range, Scenario } from './types.ts'

setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const plan: Scenario = {
  id: 'p', name: 'Plan', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-04', startAssets: 1_000_000, birthYear: 1980, horizonAge: 60,
    inflation: 0.02, returnRate: 0.05, volatility: 0.12, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', usdPerSgd: 0.75,
  },
  flows: { removed: [], items: [{ id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 4000, frequency: 'monthly', currency: 'SGD', indexed: true }] },
  oneOffs: { removed: [], items: [] },
}
const r = resolveScenario([plan], 'p')
const act = (date: string, netWorth: number, x: Partial<Actual> = {}): Actual => ({ id: date, date, netWorth, currency: 'SGD', ...x })
const goal = (x: Partial<Goal> = {}): Goal => ({ id: 'g', name: 'Half-way', kind: 'amount', amount: 1_200_000, currency: 'SGD', createdAt: '2027-04', ...x })
const close = (a: number, b: number, tol: number, msg: string) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`)

// A hand-made range: 100 at the start, spreading to 50 / 80 / 100 / 120 / 150 a year later.
const range: Range = { p10: [100, 50], p25: [100, 80], p50: [100, 100], p75: [100, 120], p90: [100, 150] }

test('a value is placed between the percentiles of its month, never beyond the ends', () => {
  const at12 = (v: number) => placeInRange(range, '2027-03', '2028-03', v)!
  assert.equal(at12(100).pct, 50)
  assert.equal(at12(80).pct, 25)
  assert.equal(at12(110).pct, 62.5)
  assert.deepEqual([at12(40).below10, at12(40).pct], [true, 10])
  assert.deepEqual([at12(200).above90, at12(200).pct], [true, 90])
  assert.equal(at12(50).below10, false, 'exactly the 10th percentile is inside')
})

test('between yearly points the range is interpolated, and it is nothing before, at, or after its span', () => {
  const half = placeInRange(range, '2027-03', '2027-09', 100)! // six months in
  close(half.low, Math.sqrt(100 * 50), 1e-9, 'geometric midpoint of the 10th percentile')
  assert.equal(placeInRange(range, '2027-03', '2027-03', 100), null, 'no spread at the opening month')
  assert.equal(placeInRange(range, '2027-03', '2027-02', 100), null)
  assert.equal(placeInRange(range, '2027-03', '2028-04', 100), null)
})

test('ties in the range do not divide by zero', () => {
  const flat: Range = { p10: [5, 0], p25: [5, 0], p50: [5, 0], p75: [5, 0], p90: [5, 0] }
  const p = placeInRange(flat, '2027-03', '2028-03', 0)!
  assert.ok(Number.isFinite(p.pct))
})

test('the range from a run starts at the opening balance and adds each simulated year', () => {
  const mc = monteCarlo(r, { runs: 50 })
  const rg = rangeOf(mc.bands, 1_000_000)
  assert.equal(rg.p50.length, mc.bands.length + 1)
  assert.deepEqual(rg.p10[0], 1_000_000)
  assert.equal(rg.p90[1], mc.bands[0].p90)
})

test('the range lines up with a simulated year: the plan starting in April ends its first year in March', () => {
  const mc = monteCarlo(r, { runs: 200 })
  const rg = rangeOf(mc.bands, r.assumptions.startAssets)
  // The deterministic balance at the end of March 2028 (12 months after the opening) sits near the median.
  const view = { ...r, assumptions: { ...r.assumptions, compounding: 'monthly' as const } }
  const month12 = simulate(view, { lean: false }).months[11]
  assert.equal(month12.ym, '2028-03')
  const placed = placeInRange(rg, '2027-03', '2028-03', month12.balance)!
  assert.ok(placed.pct > 30 && placed.pct < 70, `plan's own path is mid-range: ${placed.pct}`)
})

test('goal targets: amounts convert, "today\'s money" grows with inflation, FIRE is the plan\'s number grown from its start', () => {
  assert.equal(goalTarget(goal(), r, '2030-01'), 1_200_000)
  close(goalTarget(goal({ amount: 900_000, currency: 'USD' }), r, '2030-01')!, 1_200_000, 0.01, 'USD to base')
  close(goalTarget(goal({ real: true }), r, '2028-04')!, 1_200_000 * 1.02, 1e-6, 'a year of inflation')
  assert.equal(goalTarget(goal({ real: true }), r, '2026-01'), 1_200_000, 'never below what was set')
  const fire = goalTarget(goal({ kind: 'fire' }), r, '2027-04')!
  close(fire, (4000 * 12) / 0.04, 1e-6, 'FIRE number at the plan start')
  close(goalTarget(goal({ kind: 'fire' }), r, '2029-04')!, fire * 1.02 ** 2, 1e-6, 'grown with inflation')
  assert.equal(goalTarget(goal({ kind: 'fire' }), { ...r, assumptions: { ...r.assumptions, swr: 0 } }, '2027-04'), null)
  assert.equal(goalTarget(goal({ amount: 0 }), r, '2027-04'), null)
})

test('a goal is reached at the first check-in at or above it, and deleting that check-in takes it back', () => {
  const g = goal({ amount: 1_000_000 })
  const rows = compareActuals(r, [act('2027-06', 990_000), act('2027-09', 1_010_000), act('2027-12', 1_050_000)]).rows
  assert.equal(reachedAt(g, r, rows), '2027-09')
  assert.equal(reachedAt(g, r, rows.filter((x) => x.actual.date !== '2027-09' && x.actual.date !== '2027-12')), null)
})

test('progress: share of the target, and the month the plan restarted from the latest check-in gets there', () => {
  const grows = { ...r, assumptions: { ...r.assumptions, returnRate: 0.09 } }
  const tk = compareActuals(grows, [act('2027-06', 1_000_000)])
  const g = goal({ amount: 1_100_000 })
  const p = goalProgress(g, grows, tk, null)
  close(p.share!, 1_000_000 / 1_100_000, 1e-9, 'share')
  assert.equal(p.reachedAt, null)
  assert.ok(p.planReaches && p.planReaches > '2027-06', `reaches later: ${p.planReaches}`)
  // It equals the first month of the deterministic restart that is at or above the target.
  const sim = simulate(fromCheckIn({ ...grows, assumptions: { ...grows.assumptions, compounding: 'monthly' } }, '2027-06', 1_000_000), { lean: false })
  assert.equal(p.planReaches, sim.months.find((m) => m.balance >= 1_100_000)!.ym)
  const done = goalProgress(goal({ amount: 900_000 }), grows, tk, null)
  assert.equal(done.planReaches, null, 'already there: nothing to wait for')
  assert.equal(done.reachedAt, '2027-06')
  assert.equal(goalProgress(g, grows, compareActuals(grows, []), null).share, null, 'no check-in, no progress')
})

test('a plan that never gets there says null', () => {
  const dry = { ...r, assumptions: { ...r.assumptions, returnRate: 0 } }
  const p = goalProgress(goal({ amount: 5_000_000 }), dry, compareActuals(dry, [act('2027-06', 1_000_000)]), null)
  assert.equal(p.planReaches, null)
})

test('odds fall as the target rises, and say "more than" and "fewer than" at the ends', () => {
  const tk = compareActuals(r, [act('2027-06', 1_000_000)])
  const view = fromCheckIn({ ...r, assumptions: { ...r.assumptions, compounding: 'monthly' } }, '2027-06', 1_000_000)
  const rg = rangeOf(monteCarlo(view, { runs: 200 }).bands, 1_000_000)
  const odds = (amount: number) => goalProgress(goal({ amount, by: '2032-06' }), r, tk, rg).odds!
  const [a, b, c] = [odds(900_000), odds(1_300_000), odds(1_800_000)]
  assert.ok(a.share >= b.share && b.share >= c.share, `${a.share} ${b.share} ${c.share}`)
  assert.equal(odds(1).high, true)
  assert.equal(odds(1e12).low, true)
  assert.equal(goalProgress(goal({ by: '2027-01' }), r, tk, rg).odds, null, 'a month in the past has no odds')
  assert.equal(goalProgress(goal({ by: '2032-06' }), r, tk, null).odds, null)
})

test('the nearest goal is the closest one still to reach', () => {
  const tk = compareActuals(r, [act('2027-06', 1_000_000)])
  const items = [goal({ id: 'a', amount: 500_000 }), goal({ id: 'b', amount: 2_000_000 }), goal({ id: 'c', amount: 1_250_000 })]
    .map((g) => ({ g, progress: goalProgress(g, r, tk, null) }))
  assert.equal(nearestGoal(items)!.g.id, 'c')
  assert.equal(nearestGoal([items[0]]), null)
})

test('what moved: the parts add up to the change exactly, and are all "other" when real life follows the plan', () => {
  const view = { ...r, assumptions: { ...r.assumptions, compounding: 'monthly' as const } }
  const months = simulate(view, { lean: false }).months
  const rows = compareActuals(r, [act('2027-06', months[2].balance), act('2027-12', months[8].balance)]).rows
  const m = whatMoved(r, rows[1], rows[0])!
  close(m.other, 0, 1e-6, 'on plan: nothing else')
  close(m.plannedFlows + m.expectedGrowth + m.other, m.change, 1e-6, 'sum')
  assert.ok(m.plannedFlows < 0 && m.expectedGrowth > 0)
  const worse = compareActuals(r, [act('2027-06', months[2].balance), act('2027-12', months[8].balance - 30_000)]).rows
  const w = whatMoved(r, worse[1], worse[0])!
  close(w.other, -30_000, 1e-6, 'a shortfall is "everything else"')
  close(w.plannedFlows + w.expectedGrowth + w.other, w.change, 1e-6, 'sum')
})

test('what moved needs two check-ins, at most two years apart, inside the plan', () => {
  const rows = compareActuals(r, [act('2027-06', 1), act('2027-07', 1), act('2030-06', 1)]).rows // newest first
  assert.equal(whatMoved(r, rows[2], rows[1]) !== null, true)
  assert.equal(whatMoved(r, rows[2], rows[0]), null, 'three years')
  assert.equal(whatMoved(r, rows[1], rows[2]), null, 'wrong order')
  assert.equal(whatMoved(r, rows[0], rows[0]), null, 'the same month')
})

test('a baseline is the plan as it was: monthly path, range, odds; it survives changes to the plan', () => {
  const mc = monteCarlo({ ...r, assumptions: { ...r.assumptions, compounding: 'monthly' } }, { runs: 100 })
  const kept = { range: rangeOf(mc.bands, 1_000_000), success: mc.success }
  const b = takeBaseline(r, kept, '2027-05', '  Plan on May  ', 'b1')
  assert.deepEqual([b.id, b.name, b.start, b.currency, b.scenarioId], ['b1', 'Plan on May', '2027-03', 'SGD', 'p'])
  assert.equal(b.path[0], 1_000_000)
  assert.ok(b.path.length > 12 && b.path.every(Number.isInteger))
  assert.equal(b.range.p50.length, mc.bands.length + 1)
  assert.equal(takeBaseline(r, kept, '2027-05', '   ', 'b2').name, '2027-05')
  assert.equal(takeBaseline(r, kept, '2027-05', 'x'.repeat(200), 'b3').name.length, 60)
  // JSON round trip: it is what the plan file holds.
  assert.deepEqual(JSON.parse(JSON.stringify(b)), b)
})

test('a baseline taken now compares like the plan itself, to the unit', () => {
  const mc = monteCarlo({ ...r, assumptions: { ...r.assumptions, compounding: 'monthly' } }, { runs: 50 })
  const b = takeBaseline(r, { range: rangeOf(mc.bands, 1_000_000), success: mc.success }, '2027-05', 'x', 'b')
  const actuals = [act('2027-03', 990_000), act('2027-09', 1_020_000, { spending: 3900 }), act('2027-05', 1_001_000), act('2020-01', 5), act('2090-01', 5)]
  const own = compareActuals(r, actuals)
  const kept = compareWithBaseline(b, actuals, r.assumptions)
  assert.deepEqual(kept.rows.map((x) => x.actual.date), own.rows.map((x) => x.actual.date))
  for (const [i, x] of kept.rows.entries()) {
    assert.equal(x.where, own.rows[i].where)
    if (x.planned === null) assert.equal(own.rows[i].planned, null)
    else close(x.planned, own.rows[i].planned!, 0.5, `planned ${x.actual.date}`)
  }
  assert.equal(kept.latest!.actual.date, '2090-01')
  assert.equal(kept.latestComparable!.actual.date, own.latestComparable!.actual.date)
  assert.equal(kept.rows.find((x) => x.actual.date === '2027-09')!.spend, 3900)
})

test('after the plan changes, a baseline still compares with the old line; a new base currency converts the check-ins', () => {
  const mc = monteCarlo({ ...r, assumptions: { ...r.assumptions, compounding: 'monthly' } }, { runs: 50 })
  const b = takeBaseline(r, { range: rangeOf(mc.bands, 1_000_000), success: mc.success }, '2027-05', 'x', 'b')
  const changed = { ...r.assumptions, startAssets: 5, returnRate: 0.2 }
  const before = compareWithBaseline(b, [act('2027-09', 1_000_000)], r.assumptions).rows[0].planned
  assert.equal(compareWithBaseline(b, [act('2027-09', 1_000_000)], changed).rows[0].planned, before)
  const usd = compareWithBaseline(b, [act('2027-09', 750_000, { currency: 'USD' })], { ...r.assumptions, baseCurrency: 'USD' }).rows[0]
  close(usd.value, 750_000, 0.01, 'a USD check-in is in USD')
  close(usd.planned!, before! * 0.75, 1, 'the kept SGD plan, in USD at today\'s rate')
  close(scaleRange(b.range, 0.75).p50[1], b.range.p50[1] * 0.75, 1e-9, 'range scaled')
})

test('a baseline caps a very long plan', () => {
  const long = { ...r, assumptions: { ...r.assumptions, birthYear: 1900, horizonAge: 300 } }
  const mc = { range: rangeOf([], 1_000_000), success: 1 }
  assert.equal(takeBaseline(long, mc, '2027-05', 'x', 'b').path.length, 1200)
})
