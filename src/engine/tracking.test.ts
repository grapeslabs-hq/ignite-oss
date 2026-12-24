import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { compareActuals, plannedSpendAt, monthAfter } from './tracking.ts'
import type { Actual, Scenario } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

// Fixed rates for deterministic tests: 1 SGD = 0.75 USD.
setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const close = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`)

const plan: Scenario = {
  id: 'p', name: 'Plan', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-01', startAssets: 1_000_000, birthYear: 1980, horizonAge: 60,
    inflation: 0.03, returnRate: 0, volatility: 0.1, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', usdPerSgd: 0.75,
  },
  flows: {
    removed: [],
    items: [
      { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 4000, frequency: 'monthly', currency: 'SGD', indexed: true },
      { id: 'tax', name: 'Property tax', category: 'Taxes', kind: 'expense', amount: 1200, frequency: 'yearly', currency: 'SGD', indexed: false },
      { id: 'school', name: 'School', category: 'Other', kind: 'expense', amount: 2000, frequency: 'monthly', currency: 'SGD', indexed: false, end: '2027-06' },
    ],
  },
  oneOffs: { removed: [], items: [] },
}
const r = resolveScenario([plan], 'p')
const act = (date: string, netWorth: number, x: Partial<Actual> = {}): Actual => ({ id: date, date, netWorth, currency: 'SGD', ...x })

test('check-ins are compared with the end-of-month plan balance', () => {
  // With 0% return: each month spends 4000 + 100 tax + 2000 school (until June).
  const t = compareActuals(r, [act('2027-03', 990_000)])
  const row = t.rows[0]
  close(row.planned!, 1_000_000 - 3 * 6100, 'planned March balance')
  close(row.diff!, 990_000 - (1_000_000 - 3 * 6100), 'diff')
  assert.ok(row.diff! > 0)
  assert.equal(row.where, 'inside')
})

test('the month before the plan starts compares with the starting assets', () => {
  const row = compareActuals(r, [act('2026-12', 995_000)]).rows[0]
  assert.equal(row.planned, 1_000_000)
  assert.equal(row.plannedSpend, null)
})

test('check-ins before the plan, and newest-first ordering', () => {
  const t = compareActuals(r, [act('2026-06', 900_000), act('2027-02', 1_000_000), act('2027-05', 980_000)])
  assert.deepEqual(t.rows.map((x) => x.actual.date), ['2027-05', '2027-02', '2026-06'])
  assert.equal(t.rows[2].where, 'before')
  assert.equal(t.rows[2].planned, null)
  assert.equal(t.latestComparable?.actual.date, '2027-05')
})

test('USD check-ins convert to base currency', () => {
  const row = compareActuals(r, [act('2027-01', 750_000, { currency: 'USD' })]).rows[0]
  close(row.value, 1_000_000, 'converted')
})

test('yearly-growth plans are compared with growth accruing monthly', () => {
  const withGrowth = { ...r, assumptions: { ...r.assumptions, returnRate: 0.06 } }
  const june = compareActuals(withGrowth, [act('2027-06', 1)]).rows[0].planned!
  const noGrowth = compareActuals(r, [act('2027-06', 1)]).rows[0].planned!
  // Half a year of 6% should already show up by June (it would not with year-end growth).
  assert.ok(june - noGrowth > 20_000, `growth accrued by June: ${june - noGrowth}`)
})

test('planned spending excludes taxes, respects end dates and inflation', () => {
  close(plannedSpendAt(r, '2027-03'), 6000, 'rent + school, no tax')
  close(plannedSpendAt(r, '2027-07'), 4000, 'school ended')
  close(plannedSpendAt(r, '2028-03'), 4000 * 1.03, 'rent indexed in year 2')
  const row = compareActuals(r, [act('2027-03', 990_000, { spending: 5500 })]).rows[0]
  close(row.spend!, 5500, 'actual spend')
  close(row.plannedSpend!, 6000, 'planned spend')
})

test('re-base starts the month after the check-in', () => {
  assert.equal(monthAfter('2026-12'), '2027-01')
  assert.equal(monthAfter('2027-05'), '2027-06')
})
