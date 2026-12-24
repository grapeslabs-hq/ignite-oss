import { test } from 'node:test'
import assert from 'node:assert/strict'
import { APPROX_PER_USD, currentRates, rateOf, setRates, toBase, fromBase, currenciesInUse } from './currency.ts'
import { resolveScenario } from './resolve.ts'
import { simulate } from './simulate.ts'
import type { Scenario } from './types.ts'

const close = (a: number, b: number, msg: string, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`)
const RATES = { ...APPROX_PER_USD, SGD: 1.3, EUR: 0.9, GBP: 0.8, JPY: 150 }
setRates({ perUsd: RATES, date: '2026-11-26', source: 'test' })

test('rates are quoted per USD and cross through it', () => {
  assert.equal(rateOf({ baseCurrency: 'SGD' }, 'SGD'), 1)
  close(rateOf({ baseCurrency: 'SGD' }, 'USD'), 1.3, '1 USD in SGD')
  close(rateOf({ baseCurrency: 'SGD' }, 'EUR'), 1.3 / 0.9, '1 EUR in SGD')
  close(toBase(1_000_000, 'JPY', { baseCurrency: 'EUR' }), 6000, 'JPY -> EUR')
  close(fromBase(6000, 'JPY', { baseCurrency: 'EUR' }), 1_000_000, 'EUR -> JPY', 1)
})

test('invalid or incomplete rate tables are ignored', () => {
  const before = currentRates()
  setRates({ perUsd: { ...RATES, GBP: 0 }, date: 'x', source: 'bad' })
  setRates({ perUsd: { USD: 1 } as never, date: 'y', source: 'partial' })
  assert.equal(currentRates(), before)
})

const plan = (x: Partial<Scenario['assumptions']> = {}): Scenario => ({
  id: 'p', name: 'P', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-01', startAssets: 90_000, startAssetsCurrency: 'EUR', birthYear: 1980, horizonAge: 60,
    inflation: 0, returnRate: 0, volatility: 0.1, swr: 0.04, compounding: 'monthly', baseCurrency: 'SGD', ...x,
  },
  flows: { removed: [], items: [{ id: 'f', name: 'Rent', category: 'Housing', kind: 'expense', amount: 800, frequency: 'monthly', currency: 'GBP', indexed: false }] },
  oneOffs: { removed: [], items: [] },
})

test('starting assets in another currency are converted, and kept as entered for editing', () => {
  const r = resolveScenario([plan()], 'p')
  close(r.assumptions.startAssets, 130_000, 'EUR 90k = USD 100k = SGD 130k')
  assert.deepEqual(r.startAssetsInput, { amount: 90_000, currency: 'EUR' })
  close(simulate(r).months[0].balance, 130_000 - 1300, 'minus GBP 800 = USD 1000 = SGD 1300')
  assert.deepEqual(currenciesInUse(r), ['EUR', 'GBP'])
})

test('the projection is the same whatever the base currency', () => {
  const inSgd = simulate(resolveScenario([plan()], 'p')).endBalance
  const inEur = simulate(resolveScenario([plan({ baseCurrency: 'EUR' })], 'p')).endBalance
  close(toBase(inEur, 'EUR', { baseCurrency: 'SGD' }), inSgd, 'end balance in SGD terms', 0.5)
})

test('legacy plans (usdPerSgd field) still load and use the shared rates', () => {
  const r = resolveScenario([plan({ usdPerSgd: 0.5, startAssetsCurrency: undefined, startAssets: 1000 })], 'p')
  assert.equal(r.assumptions.startAssets, 1000)
  close(toBase(100, 'USD', r.assumptions), 130, 'shared rate, not the legacy field')
})
