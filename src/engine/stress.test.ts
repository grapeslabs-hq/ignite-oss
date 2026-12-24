import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { simulate } from './simulate.ts'
import { monteCarlo, blockSample, recentred } from './montecarlo.ts'
import { applyPatch, historicalReplay, historicalReplays, historyVsPlan, levers, sensitivity, shock, LITTLE_EFFECT } from './stress.ts'
import { BONDS_REAL, STOCKS_REAL, INFLATION, HISTORY_FIRST_YEAR, HISTORY_YEARS, blendedReal } from './history.ts'
import type { Scenario } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const mk = (over: Partial<Scenario['assumptions']> = {}): Scenario => ({
  id: 's', name: 'S', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-01', startAssets: 1_000_000, birthYear: 1985, horizonAge: 70,
    inflation: 0.025, returnRate: 0.05, volatility: 0.12, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', ...over,
  },
  flows: { removed: [], items: [
    { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 3000, frequency: 'monthly', currency: 'SGD', indexed: true },
    { id: 'trip', name: 'Trips', category: 'Travel', kind: 'expense', amount: 1500, frequency: 'monthly', currency: 'SGD', indexed: true },
    { id: 'job', name: 'Job', category: 'Income', kind: 'income', amount: 5000, frequency: 'monthly', currency: 'SGD', indexed: false, end: '2032-12' },
  ] },
  oneOffs: { removed: [], items: [{ id: 'car', name: 'Car', category: 'Transport', kind: 'expense', amount: 60000, currency: 'SGD', date: '2030-06', indexed: false }] },
})
const R = (over = {}) => resolveScenario([mk(over)], 's')

test('history data: 1928 onward, sane ranges, known years', () => {
  assert.equal(HISTORY_FIRST_YEAR, 1928)
  assert.equal(STOCKS_REAL.length, BONDS_REAL.length)
  assert.equal(STOCKS_REAL.length, INFLATION.length)
  assert.ok(HISTORY_YEARS >= 95)
  const at = (y: number) => y - HISTORY_FIRST_YEAR
  assert.ok(STOCKS_REAL[at(2008)] < -0.3 && STOCKS_REAL[at(2008)] > -0.45)
  assert.ok(STOCKS_REAL[at(1954)] > 0.4)
  assert.ok(STOCKS_REAL.every((x) => x > -0.7 && x < 1))
})

test('yearInflation equal to the scalar inflation gives the same result exactly', () => {
  const r = R()
  const years = 60
  const a = simulate(r)
  const b = simulate(r, { yearInflation: Array(years).fill(r.assumptions.inflation) })
  assert.equal(b.endBalance.toFixed(4), a.endBalance.toFixed(4))
  assert.equal(b.endReal.toFixed(4), a.endReal.toFixed(4))
  assert.deepEqual(b.years.map((y) => y.end.toFixed(3)), a.years.map((y) => y.end.toFixed(3)))
})

test('replay for a fixed start matches a hand-computed fixture', () => {
  // A tiny plan: no flows, so the balance is just compounded returns.
  const s = mk({ inflation: 0, horizonAge: 45, birthYear: 1985, startDate: '2027-01', compounding: 'yearly', volatility: 0.17 })
  s.flows.items = []; s.oneOffs.items = []
  const r = resolveScenario([s], 's')
  const rep = historicalReplay(r, 1929)
  // equityShare = 0.17/0.17 = 1, inflation 0 => nominal = real stock return of 1929, 1930, 1931...
  const exp = [STOCKS_REAL[1], STOCKS_REAL[2], STOCKS_REAL[3]]
  let bal = 1_000_000
  exp.forEach((x, i) => { bal *= 1 + x; assert.ok(Math.abs(rep.path[i] - bal) < 1, `${i}: ${rep.path[i]} vs ${bal}`) })
  assert.equal(rep.label, 'Great Depression')
  assert.ok(rep.trough.pct < -0.4)
})

test('partial windows are flagged and fall back to the expected return', () => {
  const r = R()
  const rep = historicalReplay(r, 2020)
  assert.equal(rep.partial, true)
  assert.ok(rep.dataYears < rep.returns.length)
  const expectedReal = (1 + r.assumptions.returnRate) / (1 + r.assumptions.inflation) - 1
  assert.ok(Math.abs(rep.returns[rep.returns.length - 1] - expectedReal) < 1e-12)
  const full = historicalReplay(R({ horizonAge: 60 }), 1950)
  assert.equal(full.partial, false)
})

test('replay summary only counts starting years with enough history', () => {
  const sum = historicalReplays(R({ horizonAge: 80 }))
  assert.equal(sum.replays.length, HISTORY_YEARS)
  assert.ok(sum.counted > 0 && sum.counted < sum.replays.length)
  assert.ok(sum.survived <= sum.counted)
})

test('history vs plan compares the real return of the same mix with the assumed one', () => {
  const lo = historyVsPlan(R({ returnRate: 0.03, inflation: 0.03, equityShare: 0.6 }))
  assert.ok(Math.abs(lo.planReal) < 1e-9)
  assert.equal(lo.equityShare, 0.6)
  const stocks = historyVsPlan(R({ equityShare: 1 })).historyReal
  const bonds = historyVsPlan(R({ equityShare: 0 })).historyReal
  assert.ok(stocks > bonds && bonds > -0.02 && stocks < 0.1, `${stocks} ${bonds}`)
})

test('historical inflation matters for indexed spending', () => {
  const r = R()
  const flat = historicalReplay(r, 1966)
  const hist = historicalReplay(r, 1966, { withInflation: true })
  assert.ok(hist.endBalance !== flat.endBalance)
})

test('crash at the start never ends higher than the baseline; lost decade and inflation spike hurt too', () => {
  const r = R()
  const base = simulate(r)
  for (const k of ['crash', 'lostDecade', 'inflationSpike'] as const) {
    const s = shock(r, k)
    assert.ok(s.sim.endBalance <= base.endBalance + 1e-6, `${k}: ${s.sim.endBalance} vs ${base.endBalance}`)
  }
  assert.ok(shock(r, 'live100').plan.assumptions.horizonAge >= 100)
})

test('levers: sorted by gain, little effect flagged, and each patch reproduces its success as a real fork', () => {
  const r = R({ startAssets: 700_000 })
  const { base, levers: list } = levers(r)
  assert.ok(list.length >= 3)
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].delta >= list[i].delta)
  for (const l of list) {
    assert.equal(l.little, l.delta < LITTLE_EFFECT)
    // "Save as scenario" = a fork holding exactly this patch: resolving it must give the same number the table shows.
    const fork: Scenario = {
      ...mk(), id: 'f', parentId: 's', assumptions: { ...(l.patch.assumptions ?? {}) },
      flows: { items: l.patch.flows ?? [], removed: [] }, oneOffs: { items: l.patch.oneOffs ?? [], removed: [] },
    }
    const rr = resolveScenario([mk({ startAssets: 700_000 }), fork], 'f')
    assert.equal(monteCarlo(rr, { runs: 400 }).success, l.success, l.label)
  }
  assert.ok(base.success >= 0 && base.success <= 1)
  assert.ok(list.some((l) => l.id.startsWith('spend')))
  assert.ok(list.some((l) => l.id.startsWith('work')))
  assert.ok(list.some((l) => l.id === 'guardrails'))
  assert.ok(list.some((l) => l.id === 'delay-car'))
})

test('applyPatch leaves the original untouched and can add or replace items', () => {
  const r = R()
  const p = applyPatch(r, { assumptions: { horizonAge: 60 }, flows: [{ ...r.flows[0], amount: 1 } as never] })
  assert.equal(r.assumptions.horizonAge, 70)
  assert.equal(p.assumptions.horizonAge, 60)
  assert.equal(p.flows.find((f) => f.id === 'rent')!.amount, 1)
  assert.equal(r.flows.find((f) => f.id === 'rent')!.amount, 3000)
})

test('sensitivity rows are sorted by width and the downside is never better than the upside', () => {
  const { base, rows } = sensitivity(R({ startAssets: 800_000 }), 120)
  assert.equal(rows.length, 5)
  const w = (x: (typeof rows)[number]) => Math.max(Math.abs(x.up.success - base), Math.abs(x.down.success - base))
  for (let i = 1; i < rows.length; i++) assert.ok(w(rows[i - 1]) >= w(rows[i]))
  for (const x of rows.filter((x) => x.label !== 'Volatility')) assert.ok(x.down.success <= x.up.success + 0.02, x.label)
})

test('bootstrap: series is re-centred, blocks are contiguous slices, same seed same draw', () => {
  const a = R({ marketModel: 'bootstrap', volatility: 0.17 }).assumptions
  const series = recentred(a)
  const mean = series.reduce((s, x) => s + x, 0) / series.length
  const target = (1 + a.returnRate) / (1 + a.inflation) - 1
  assert.ok(Math.abs(mean - target) < 0.002, `${mean} vs ${target}`) // tiny deviation only from the -95% floor
  const seq = (seed: number) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647 } }
  const d1 = blockSample(series, 23, seq(7))
  const d2 = blockSample(series, 23, seq(7))
  assert.deepEqual(d1, d2)
  for (let b = 0; b < 4; b++) {
    const start = series.findIndex((_, i) => series[i] === d1[b * 5])
    for (let j = 1; j < 5; j++) assert.equal(d1[b * 5 + j], series[start + j])
  }
  const mcBoot = monteCarlo(R({ marketModel: 'bootstrap', volatility: 0.17 }), { runs: 200 })
  const mcBoot2 = monteCarlo(R({ marketModel: 'bootstrap', volatility: 0.17 }), { runs: 200 })
  assert.equal(mcBoot.success, mcBoot2.success)
  assert.ok(blendedReal(1).length === HISTORY_YEARS)
})
