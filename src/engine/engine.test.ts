import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { simulate, maxSpendFactor } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'
import { seedWorkspace } from './seed.ts'
import type { Scenario } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

// Fixed rates for deterministic tests: 1 SGD = 0.75 USD.
setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const close = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`)

const root: Scenario = {
  id: 'root', name: 'Root', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-01', startAssets: 1_000_000, birthYear: 1980, horizonAge: 60,
    inflation: 0.03, returnRate: 0.04, volatility: 0.1, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', usdPerSgd: 0.75,
  },
  flows: {
    removed: [],
    items: [
      { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 3000, frequency: 'monthly', currency: 'SGD', indexed: true },
      { id: 'trip', name: 'Trip', category: 'Travel', kind: 'expense', amount: 1500, frequency: 'yearly', currency: 'USD', indexed: true },
      { id: 'job', name: 'Job', category: 'Income', kind: 'income', amount: 5000, frequency: 'monthly', currency: 'SGD', indexed: false, start: '2027-04', end: '2027-09' },
    ],
  },
  oneOffs: {
    removed: [],
    items: [
      { id: 'tax', name: 'Tax', category: 'Taxes', kind: 'expense', amount: 20000, currency: 'SGD', date: '2028-05', indexed: true },
      { id: 'vest', name: 'Vest', category: 'Income', kind: 'income', amount: 50000, currency: 'SGD', date: '2027-06', indexed: true },
    ],
  },
}
const child: Scenario = {
  id: 'child', name: 'Child', description: '', color: '#fff', parentId: 'root', createdAt: 1,
  assumptions: { returnRate: 0.05 },
  flows: { items: [{ ...root.flows.items[2], end: '2027-12' }], removed: ['trip'] },
  oneOffs: { items: [], removed: [] },
}
const all = [root, child]

test('yearly compounding follows the spreadsheet method', () => {
  const sim = simulate(resolveScenario(all, 'root'))
  // Year 1: 12×3000 rent + 1500 USD trip (÷0.75 → 2000 SGD) − 6×5000 job + 50k vest, then 4% on the year-end balance.
  const y1NoGain = 1_000_000 - 36_000 - 2_000 + 30_000 + 50_000
  close(sim.years[0].recurringExpense, 38_000, 'year 1 spend')
  close(sim.years[0].end, y1NoGain * 1.04, 'year 1 end')
  // Year 2: indexed spend × 1.03, tax indexed × 1.03, no job.
  const y2NoGain = y1NoGain * 1.04 - 38_000 * 1.03 - 20_000 * 1.03
  close(sim.years[1].end, y2NoGain * 1.04, 'year 2 end')
})

test('child inherits, overrides and removes', () => {
  const r = resolveScenario(all, 'child')
  assert.equal(r.assumptions.returnRate, 0.05)
  assert.equal(r.assumptionOrigin.returnRate, 'overridden')
  assert.equal(r.assumptionOrigin.inflation, 'inherited')
  assert.equal(r.flows.find((f) => f.id === 'job')!.origin, 'overridden')
  assert.equal(r.flows.find((f) => f.id === 'rent')!.origin, 'inherited')
  assert.ok(!r.flows.some((f) => f.id === 'trip'))
  assert.equal(r.removedFlows[0].id, 'trip')
  const sim = simulate(r)
  close(sim.years[0].recurringIncome, 45_000, 'job extended to December')
})

test('monthly compounding and depletion', () => {
  const s = structuredClone(root)
  s.assumptions = { ...s.assumptions, compounding: 'monthly', returnRate: 0, startAssets: 100_000 }
  const sim = simulate(resolveScenario([s], 'root'))
  assert.ok(sim.depletedAt, 'runs out')
  assert.equal(sim.months[0].balance, 100_000 - 3000 - 2000 / 12)
})

test('solver finds the edge of sustainability', () => {
  const r = resolveScenario(all, 'root')
  const f = maxSpendFactor(r)
  assert.ok(f > 0 && f < 10)
  assert.equal(simulate(r, { spendFactor: f * 0.98, lean: true }).depletedAt, null)
  assert.notEqual(simulate(r, { spendFactor: f * 1.02, lean: true }).depletedAt, null)
})

test('monte carlo is deterministic and ordered', () => {
  const r = resolveScenario(all, 'root')
  const a = monteCarlo(r, { runs: 200 })
  const b = monteCarlo(r, { runs: 200 })
  assert.deepEqual(a, b)
  for (const band of a.bands) assert.ok(band.p10 <= band.p50 && band.p50 <= band.p90)
})

test('starter workspace resolves', () => {
  const ws = seedWorkspace()
  for (const s of ws.scenarios) assert.ok(simulate(resolveScenario(ws.scenarios, s.id)).years.length > 10)
})

test('taxes are tracked separately, recurring or one-off, and ignore the spend what-if', () => {
  const s = structuredClone(root)
  s.flows.items.push({ id: 'ptax', name: 'Property tax', category: 'Taxes', kind: 'expense', amount: 2400, frequency: 'yearly', currency: 'SGD', indexed: false })
  const r = resolveScenario([s], 'root')
  const y1 = simulate(r).years[0]
  close(y1.recurringTax, 2400, 'recurring tax')
  close(simulate(r).years[1].oneOffTax, 20_000 * 1.03, 'one-off tax (indexed)')
  close(simulate(r, { spendFactor: 0.5 }).years[0].recurringTax, 2400, 'tax not scaled by what-if')
})
