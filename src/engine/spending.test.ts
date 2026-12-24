import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { simulate, isFlexible, nextFlex } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'
import type { Scenario, SpendingRule } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const mk = (rule?: SpendingRule): Scenario => ({
  id: 's', name: 'S', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-01', startAssets: 1_000_000, birthYear: 1980, horizonAge: 70,
    inflation: 0, returnRate: 0.04, volatility: 0.15, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', usdPerSgd: 0.75, spendingRule: rule,
  },
  flows: { removed: [], items: [
    { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 2000, frequency: 'monthly', currency: 'SGD', indexed: false },
    { id: 'trip', name: 'Trip', category: 'Travel', kind: 'expense', amount: 2000, frequency: 'monthly', currency: 'SGD', indexed: false },
    { id: 'tax', name: 'Tax', category: 'Taxes', kind: 'expense', amount: 500, frequency: 'monthly', currency: 'SGD', indexed: false },
  ] },
  oneOffs: { removed: [], items: [{ id: 'car', name: 'Car', category: 'Travel', kind: 'expense', amount: 10000, currency: 'SGD', date: '2030-03', indexed: false }] },
})
const guard: SpendingRule = { kind: 'guardrails', cut: 0.25, trigger: 0.15, restore: 0.05 }
const R = (rule?: SpendingRule) => resolveScenario([mk(rule)], 's')

test('flexible defaults by category; taxes never; income never', () => {
  assert.equal(isFlexible({ category: 'Travel', kind: 'expense' }), true)
  assert.equal(isFlexible({ category: 'Housing', kind: 'expense' }), false)
  assert.equal(isFlexible({ category: 'Housing', kind: 'expense', flexible: true }), true)
  assert.equal(isFlexible({ category: 'Travel', kind: 'expense', flexible: false }), false)
  assert.equal(isFlexible({ category: 'Taxes', kind: 'expense', flexible: true }), false)
  assert.equal(isFlexible({ category: 'Travel', kind: 'income' }), false)
})

test('fixed rule or no reference is identical to no rule', () => {
  const base = simulate(R())
  assert.deepEqual(simulate(R({ kind: 'fixed' }), { reference: base.years.map((y) => y.end) }).years.map((y) => y.end), base.years.map((y) => y.end))
  assert.deepEqual(simulate(R(guard)).years.map((y) => y.end), base.years.map((y) => y.end)) // deterministic path is the plan
  assert.equal(simulate(R(guard)).leanYears, 0)
})

test('guardrails cut flexible spending only, then restore with hysteresis', () => {
  const r = R(guard)
  const ref = simulate(r).years.map((y) => y.end)
  const rets = [-0.3, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]
  const res = simulate(r, { yearReturns: rets, reference: ref })
  assert.equal(res.years[0].flexFactor, 1)
  assert.equal(res.years[1].flexFactor, 0.75) // year 2 enters the cut state
  assert.ok(res.leanYears >= 1)
  const y = res.years[1]
  assert.ok(Math.abs(y.flexibleExpense - 2000 * 12 * 0.75 - 0) < 1e-6) // only the trip is flexible (the one-off is never cut)
  assert.ok(Math.abs(y.recurringExpense - (2000 * 12 + 2000 * 12 * 0.75 + 500 * 12)) < 1e-6) // rent and tax untouched
  assert.ok(Math.abs(y.oneOffOut - 10000) < 1e-6 || y.year !== 2030)
  const last = res.years[res.years.length - 1]
  assert.equal(last.flexFactor, 1) // strong recovery restores spending
})

test('hysteresis: between restore and trigger the state does not flip', () => {
  const f = (ratio: number, c: boolean) => { let s = c; const v = nextFlex(guard, ratio, c, (x) => { s = x }); return [v, s] as const }
  assert.deepEqual(f(0.9, false), [1, false]) // 10% below: not enough to trigger
  assert.deepEqual(f(0.8, false), [0.75, true])
  assert.deepEqual(f(0.9, true), [0.75, true]) // still cutting: not yet within 5%
  assert.deepEqual(f(0.96, true), [1, false])
})

test('band rule clamps at floor and ceiling and scales in between', () => {
  const band: SpendingRule = { kind: 'band', floor: 0.5, ceiling: 1.2, sensitivity: 1 }
  const g = (ratio: number) => nextFlex(band, ratio, false, () => {})
  assert.equal(g(0.1), 0.5)
  assert.equal(g(3), 1.2)
  assert.ok(Math.abs(g(0.8) - 0.8) < 1e-12)
})

test('a plan that already runs out still triggers cuts (no division by zero)', () => {
  const r = resolveScenario([{ ...mk(guard), assumptions: { ...mk(guard).assumptions, startAssets: 100_000 } }], 's')
  const ref = simulate(r).years.map((y) => y.end)
  assert.ok(ref.some((v) => v <= 0))
  const res = simulate(r, { reference: ref })
  assert.ok(res.years.every((y) => Number.isFinite(y.end) && Number.isFinite(y.flexFactor)))
  assert.ok(res.leanYears > 0)
})

test('Monte Carlo: guardrails never reduce success; lean stats are zero for fixed', () => {
  const fixed = monteCarlo(R(), { runs: 300 })
  const g = monteCarlo(R(guard), { runs: 300 })
  assert.ok(g.success >= fixed.success, `${g.success} vs ${fixed.success}`)
  assert.equal(fixed.leanShare, 0)
  assert.equal(fixed.leanYearsMedian, 0)
  assert.ok(g.leanShare > 0 && g.leanShare < 1)
  assert.equal(g.spendBands.length, g.bands.length)
  assert.ok(g.spendBands.every((b) => b.p10 <= b.p50 && b.p50 <= b.p90))
  assert.ok(g.paths.length === 0 || g.paths[0].lean.length > 0)
})

test('forks inherit the spending rule, can override it, and a flexible flag follows flow overrides', () => {
  const parent = mk(guard)
  const inherit: Scenario = { ...mk(), id: 'c1', parentId: 's', assumptions: {}, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }
  const r1 = resolveScenario([parent, inherit], 'c1')
  assert.deepEqual(r1.assumptions.spendingRule, guard)
  assert.equal(r1.assumptionOrigin.spendingRule, 'inherited')

  const band: SpendingRule = { kind: 'band', floor: 0.6, ceiling: 1.1, sensitivity: 1 }
  const own: Scenario = { ...inherit, id: 'c2', assumptions: { spendingRule: band } }
  const r2 = resolveScenario([parent, own], 'c2')
  assert.deepEqual(r2.assumptions.spendingRule, band)
  assert.equal(r2.assumptionOrigin.spendingRule, 'overridden')

  const fixed: Scenario = { ...inherit, id: 'c3', assumptions: { spendingRule: { kind: 'fixed' } } }
  assert.equal(monteCarlo(resolveScenario([parent, fixed], 'c3'), { runs: 50 }).leanShare, 0)

  // a fork that marks rent flexible overrides only that flow
  const flex: Scenario = { ...inherit, id: 'c4', flows: { items: [{ ...parent.flows.items[0], flexible: true }], removed: [] } }
  const r4 = resolveScenario([parent, flex], 'c4')
  assert.equal(isFlexible(r4.flows.find((f) => f.id === 'rent')!), true)
  assert.equal(isFlexible(r4.flows.find((f) => f.id === 'trip')!), true)
})

test('weekly flows: 52 weeks a year, equal to the same money spread monthly or yearly', async () => {
  const { perMonth } = await import('./simulate.ts')
  const base = { amount: 100 }
  assert.ok(Math.abs(perMonth({ ...base, frequency: 'weekly' }) - (100 * 52) / 12) < 1e-9)
  assert.equal(perMonth({ ...base, frequency: 'monthly' }), 100)
  assert.equal(perMonth({ ...base, frequency: 'yearly' }), 100 / 12)
  const mk2 = (frequency: 'weekly' | 'monthly' | 'yearly', amount: number) => {
    const s = mk(); s.flows.items = [{ id: 'x', name: 'x', category: 'Misc', kind: 'expense', amount, frequency, currency: 'SGD', indexed: false }]; s.oneOffs.items = []
    return simulate(resolveScenario([s], 's'))
  }
  const weekly = mk2('weekly', 120), monthly = mk2('monthly', (120 * 52) / 12), yearly = mk2('yearly', 120 * 52)
  // same money, so the first year's spending is identical whichever way it is entered
  assert.ok(Math.abs(weekly.years[0].recurringExpense - 120 * 52) < 1e-6, String(weekly.years[0].recurringExpense))
  assert.ok(Math.abs(weekly.years[0].recurringExpense - monthly.years[0].recurringExpense) < 1e-6)
  assert.ok(Math.abs(weekly.years[0].recurringExpense - yearly.years[0].recurringExpense) < 1e-6)
  const r = resolveScenario([(() => { const s = mk(); s.flows.items = [{ id: 'x', name: 'x', category: 'Misc', kind: 'expense', amount: 120, frequency: 'weekly', currency: 'SGD', indexed: false }]; return s })()], 's')
  const { yearOneSpend } = await import('./simulate.ts')
  assert.ok(Math.abs(yearOneSpend(r).monthly - (120 * 52) / 12) < 1e-9, 'the "spending per month" figures use the same conversion')
})

test('monte carlo lists the age each failed simulation ran out, so the outcome spread adds up to 100%', () => {
  const r = R()
  const mc = monteCarlo(r, { runs: 200 })
  assert.equal(mc.runOutAges.length, Math.round((1 - mc.success) * mc.runs))
  assert.ok(mc.runOutAges.every((x) => x > 0 && x <= r.assumptions.horizonAge))
  assert.deepEqual([...mc.runOutAges].sort((a, b) => a - b), mc.runOutAges)
})
