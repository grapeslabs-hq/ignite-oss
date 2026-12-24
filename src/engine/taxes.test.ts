import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { simulate } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'
import type { Assumptions, Scenario } from './types.ts'

const close = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`)

function plan(extra: Partial<Assumptions> = {}, opts: { taxFreeVest?: boolean } = {}): Scenario {
  return {
    id: 'p', name: 'P', description: '', color: '#fff', parentId: null, createdAt: 0,
    assumptions: {
      startDate: '2027-01', startAssets: 1_000_000, birthYear: 1980, horizonAge: 50,
      inflation: 0.02, returnRate: 0, volatility: 0.1, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', ...extra,
    },
    flows: {
      removed: [],
      items: [
        { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 2000, frequency: 'monthly', currency: 'SGD', indexed: false },
        { id: 'salary', name: 'Salary', category: 'Income', kind: 'income', amount: 10_000, frequency: 'monthly', currency: 'SGD', indexed: false },
        { id: 'itax', name: 'Income tax', category: 'Taxes', kind: 'expense', amount: 12_000, frequency: 'yearly', currency: 'SGD', indexed: false },
      ],
    },
    oneOffs: {
      removed: [],
      items: [
        { id: 'vest', name: 'Vest', category: 'Income', kind: 'income', amount: 50_000, currency: 'SGD', date: '2027-06', indexed: false, ...(opts.taxFreeVest ? { taxFree: true } : {}) },
        { id: 'bill', name: 'Final bill', category: 'Taxes', kind: 'expense', amount: 5_000, currency: 'SGD', date: '2027-04', indexed: false },
      ],
    },
  }
}
const year1 = (s: Scenario) => simulate(resolveScenario([s], s.id)).years[0]

test('amounts (the default): the entered recurring tax and the one-time bill count, nothing is computed', () => {
  const y = year1(plan())
  close(y.recurringTax, 12_000, 'recurring tax as entered')
  close(y.oneOffTax, 5_000, 'one-time bill')
})

test('a share of income: the rate applies to recurring income and one-time inflows; fixed taxes are left out, one-time bills stay', () => {
  const y = year1(plan({ taxMode: 'rate', incomeTaxRate: 0.2 }))
  close(y.recurringTax, 0.2 * (120_000 + 50_000), 'tax on salary and the vest')
  close(y.oneOffTax, 5_000, 'the one-time bill is still paid on top')
  close(y.recurringExpense - y.recurringTax, 24_000, 'spending excluding tax is unchanged')
  close(y.end, 1_000_000 + 120_000 + 50_000 - 24_000 - 34_000 - 5_000, 'year-end balance')
})

test('an inflow marked tax-free is not taxed', () => {
  close(year1(plan({ taxMode: 'rate', incomeTaxRate: 0.2 }, { taxFreeVest: true })).recurringTax, 24_000, 'only the salary is taxed')
})

test('gains are taxed only above inflation, at the end of the year', () => {
  // No flows, 5% return, 2% inflation, yearly compounding: real gain = 1M x (5% - 2%) = 30k, taxed at 30%.
  const s: Scenario = { ...plan({ taxMode: 'rate', incomeTaxRate: 0, gainsTaxRate: 0.3, returnRate: 0.05 }), flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }
  const y = year1(s)
  close(y.gain, 50_000, 'nominal gain')
  close(y.recurringTax, 9_000, 'tax on 30k of real gain')
  close(y.end, 1_041_000, 'balance after the tax')
  // Returns below inflation: no real gain, no tax.
  close(year1({ ...s, assumptions: { ...s.assumptions, returnRate: 0.01 } }).recurringTax, 0, 'no tax when returns trail inflation')
})

test('switching to a share of income changes the outcome, and Monte Carlo sees it', () => {
  const amounts = resolveScenario([plan({ returnRate: 0.04 })], 'p')
  const rate = resolveScenario([plan({ returnRate: 0.04, taxMode: 'rate', incomeTaxRate: 0.4, gainsTaxRate: 0.5 })], 'p')
  assert.ok(simulate(rate).endBalance < simulate(amounts).endBalance)
  assert.ok(monteCarlo(rate, { runs: 200 }).bands.at(-1)!.p50 < monteCarlo(amounts, { runs: 200 }).bands.at(-1)!.p50)
})
