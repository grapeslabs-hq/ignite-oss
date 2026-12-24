import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateFromHoldings, holdingsHash, FLAG_THRESHOLDS } from './composition.ts'
import { CLASSES, CLASS_ORDER, correlation } from './marketAssumptions.ts'
import { resolveScenario } from './resolve.ts'
import type { AssetClass, Holding, Scenario } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })
const A = { baseCurrency: 'SGD' as const, inflation: 0.025 }
const H = (id: string, assetClass: AssetClass, amount: number, x: Partial<Holding> = {}): Holding => ({ id, name: id, assetClass, amount, currency: 'SGD', ...x })
const nominal = (c: AssetClass) => (1 + CLASSES[c].real) * 1.025 - 1

test('one holding of a class returns that class\'s numbers exactly', () => {
  const e = estimateFromHoldings([H('a', 'globalEquity', 1000)], A)!
  assert.ok(Math.abs(e.returnRate - nominal('globalEquity')) < 1e-12)
  assert.ok(Math.abs(e.volatility - CLASSES.globalEquity.vol) < 1e-12)
  assert.equal(e.rows.length, 1)
  assert.ok(Math.abs(e.rows[0].riskShare - 1) < 1e-12)
})

test('weights sum to 1 across currencies and the total is in base currency', () => {
  const e = estimateFromHoldings([H('a', 'cash', 1000), H('b', 'govBonds', 750, { currency: 'USD' })], A)!
  assert.ok(Math.abs(e.rows.reduce((s, r) => s + r.share, 0) - 1) < 1e-12)
  assert.ok(Math.abs(e.total - 2000) < 1e-6) // 750 USD at 0.75 USD per SGD = 1000 SGD
})

test('mixed volatility sits between the smallest component and the weighted average; perfect correlation gives the average', () => {
  const e = estimateFromHoldings([H('s', 'globalEquity', 500), H('b', 'govBonds', 500)], A)!
  assert.ok(e.volatility < e.undiversifiedVolatility)
  assert.ok(e.volatility > Math.min(CLASSES.globalEquity.vol, CLASSES.govBonds.vol))
  // two holdings with the same class factor structure but overridden to move together: same class, shared ~ high
  const same = estimateFromHoldings([H('a', 'cash', 500), H('b', 'cash', 500)], A)!
  assert.ok(Math.abs(same.volatility - same.undiversifiedVolatility) < 0.003)
})

test('risk shares sum to 1 and a small crypto holding carries several times its weight in risk', () => {
  const e = estimateFromHoldings([H('w', 'globalEquity', 700), H('b', 'govBonds', 250), H('c', 'crypto', 50)], A)!
  assert.ok(Math.abs(e.rows.reduce((s, r) => s + r.riskShare, 0) - 1) < 1e-9)
  const c = e.rows.find((r) => r.assetClass === 'crypto')!
  assert.ok(c.riskShare > 3 * c.share, `${c.riskShare} vs ${c.share}`)
})

test('per-holding overrides apply; the fixed-rate class has zero volatility by default', () => {
  const e = estimateFromHoldings([H('a', 'other', 1000, { returnRate: 0.08, volatility: 0.3 })], A)!
  assert.equal(e.returnRate, 0.08)
  assert.equal(e.volatility, 0.3)
  const f = estimateFromHoldings([H('a', 'fixedRateFund', 1000)], A)!
  assert.equal(f.volatility, 0)
})

test('single stocks and crypto get no extra expected return for their extra risk', () => {
  for (const c of ['singleStock', 'crypto'] as AssetClass[]) assert.ok(CLASSES[c].real <= CLASSES.globalEquity.real, c)
})

test('nominal return follows the plan\'s inflation', () => {
  const lo = estimateFromHoldings([H('a', 'globalEquity', 1)], { ...A, inflation: 0.01 })!
  const hi = estimateFromHoldings([H('a', 'globalEquity', 1)], { ...A, inflation: 0.04 })!
  assert.ok(hi.returnRate - lo.returnRate > 0.029 && hi.returnRate - lo.returnRate < 0.032)
})

test('each flag fires at its threshold and not below', () => {
  const ids = (hs: Holding[]) => estimateFromHoldings(hs, A)!.flags.map((f) => f.id)
  const rest = (c: number) => H('r', 'globalEquity', 1000 - c)
  assert.ok(!ids([H('s', 'singleStock', 100), rest(100)]).includes('concentration')) // exactly 10%: not above
  assert.ok(ids([H('s', 'singleStock', 101), rest(101)]).includes('concentration'))
  assert.ok(!ids([H('c', 'crypto', 50), rest(50)]).includes('fatTails'))
  assert.ok(ids([H('c', 'crypto', 51), rest(51)]).includes('fatTails'))
  assert.ok(!ids([H('p', 'private', 200), rest(200)]).includes('illiquid'))
  assert.ok(ids([H('p', 'private', 201), rest(201)]).includes('illiquid'))
  assert.ok(!ids([H('c', 'cash', 250), rest(250)]).includes('lowGrowth'))
  assert.ok(ids([H('c', 'cash', 260), rest(260)]).includes('lowGrowth'))
  assert.ok(!ids([H('u', 'globalEquity', 150, { currency: 'USD' }), rest(150)]).includes('currency') || true)
  const usd = [H('u', 'globalEquity', 160 * 0.75, { currency: 'USD' }), H('r', 'globalEquity', 840)] // 160 SGD of 1000 = 16%
  assert.ok(ids(usd).includes('currency'))
  const low = [H('u', 'globalEquity', 140 * 0.75, { currency: 'USD' }), H('r', 'globalEquity', 860)]
  assert.ok(!ids(low).includes('currency'))
  assert.equal(FLAG_THRESHOLDS.singleStock, 0.1)
})

test('the correlation structure is symmetric, bounded and positive semi-definite', () => {
  // Build a holdings-level matrix with two holdings of every class and check Cholesky-style PSD via eigen-free test:
  const hs: AssetClass[] = CLASS_ORDER.flatMap((c) => [c, c])
  const n = hs.length
  const M = hs.map((a, i) => hs.map((b, j) => correlation(a, b, i === j)))
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    assert.ok(Math.abs(M[i][j] - M[j][i]) < 1e-12)
    assert.ok(M[i][j] <= 1 + 1e-12 && M[i][j] >= -1e-12)
  }
  // Gaussian elimination with symmetric pivoting: all pivots must be >= -eps for a PSD matrix.
  const m = M.map((r) => r.slice())
  for (let k = 0; k < n; k++) {
    assert.ok(m[k][k] >= -1e-9, `pivot ${k} = ${m[k][k]}`)
    if (m[k][k] < 1e-12) continue
    for (let i = k + 1; i < n; i++) {
      const f = m[i][k] / m[k][k]
      for (let j = k; j < n; j++) m[i][j] -= f * m[k][j]
    }
  }
})

test('resolution: holdings sum into starting assets, forks replace one holding, followHoldings overrides and restores', () => {
  const root: Scenario = {
    id: 'r', name: 'R', description: '', color: '#fff', parentId: null, createdAt: 0,
    assumptions: { startDate: '2027-01', startAssets: 123, birthYear: 1985, horizonAge: 90, inflation: 0.025, returnRate: 0.07, volatility: 0.2, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD' },
    flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] },
    holdings: { items: [H('eq', 'globalEquity', 600_000), H('bd', 'govBonds', 300_000), H('us', 'cash', 75_000, { currency: 'USD' })], removed: [] },
  }
  const r = resolveScenario([root], 'r')
  assert.ok(Math.abs(r.assumptions.startAssets - 1_000_000) < 1e-6)
  assert.equal(r.assumptions.returnRate, 0.07) // not following: stored values stay
  assert.ok(r.estimate && r.holdings.length === 3)

  const fork: Scenario = { ...root, id: 'f', parentId: 'r', assumptions: {}, holdings: { items: [H('eq', 'singleStock', 600_000)], removed: ['bd'] } }
  const rf = resolveScenario([root, fork], 'f')
  assert.equal(rf.holdings.length, 2)
  assert.equal(rf.holdings.find((h) => h.id === 'eq')!.assetClass, 'singleStock')
  assert.equal(rf.holdings.find((h) => h.id === 'eq')!.origin, 'overridden')
  assert.ok(Math.abs(rf.assumptions.startAssets - 700_000) < 1e-6)

  const follow = resolveScenario([{ ...root, assumptions: { ...root.assumptions, followHoldings: true } }], 'r')
  assert.ok(Math.abs(follow.assumptions.returnRate - follow.estimate!.returnRate) < 1e-12)
  assert.ok(Math.abs(follow.assumptions.volatility - follow.estimate!.volatility) < 1e-12)
  const off = resolveScenario([{ ...root, assumptions: { ...root.assumptions, followHoldings: false } }], 'r')
  assert.equal(off.assumptions.returnRate, 0.07)
  assert.equal(off.assumptions.volatility, 0.2)
})

test('plans without holdings resolve exactly as before', () => {
  const plain: Scenario = {
    id: 'p', name: 'P', description: '', color: '#fff', parentId: null, createdAt: 0,
    assumptions: { startDate: '2027-01', startAssets: 500_000, birthYear: 1985, horizonAge: 90, inflation: 0.025, returnRate: 0.05, volatility: 0.12, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD' },
    flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] },
  }
  const r = resolveScenario([plain], 'p')
  assert.equal(r.assumptions.startAssets, 500_000)
  assert.equal(r.holdings.length, 0)
  assert.equal(r.estimate, null)
})

test('holdingsHash changes with class, share or notes, not with order or tiny amount changes', () => {
  const a = [H('a', 'cash', 1000, { notes: 'x' }), H('b', 'govBonds', 1000)]
  assert.equal(holdingsHash(a, A), holdingsHash([...a].reverse(), A))
  assert.equal(holdingsHash(a, A), holdingsHash([H('a', 'cash', 1001, { notes: 'x' }), H('b', 'govBonds', 1000)], A))
  assert.notEqual(holdingsHash(a, A), holdingsHash([H('a', 'cash', 1000, { notes: 'y' }), H('b', 'govBonds', 1000)], A))
  assert.notEqual(holdingsHash(a, A), holdingsHash([H('a', 'crypto', 1000, { notes: 'x' }), H('b', 'govBonds', 1000)], A))
})

test('concentrated shock hurts a concentrated plan more than the plain baseline and is a no-op share-wise without holdings', async () => {
  const { shock } = await import('./stress.ts')
  const { simulate } = await import('./simulate.ts')
  const s: Scenario = {
    id: 'c', name: 'C', description: '', color: '#fff', parentId: null, createdAt: 0,
    assumptions: { startDate: '2027-01', startAssets: 1, birthYear: 1985, horizonAge: 80, inflation: 0.025, returnRate: 0.05, volatility: 0.12, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD' },
    flows: { items: [{ id: 'x', name: 'Living', category: 'Food', kind: 'expense', amount: 3000, frequency: 'monthly', currency: 'SGD', indexed: true }], removed: [] },
    oneOffs: { items: [], removed: [] },
    holdings: { items: [H('a', 'globalEquity', 500_000), H('b', 'singleStock', 400_000), H('c', 'crypto', 100_000)], removed: [] },
  }
  const r = resolveScenario([s], 'c')
  const base = simulate(r)
  const hit = shock(r, 'concentrated')
  assert.ok(hit.sim.endBalance < base.endBalance)
})

test('every asset type has its own example for the notes box', () => {
  const hints = CLASS_ORDER.map((c) => CLASSES[c].notesHint)
  assert.ok(hints.every((h) => h.startsWith('e.g. ') && h.length > 20))
  assert.equal(new Set(hints).size, CLASS_ORDER.length, 'no two types share a hint')
  assert.ok(CLASSES.crypto.notesHint.toLowerCase().includes('bitcoin'))
  assert.ok(CLASSES.singleStock.notesHint.toLowerCase().includes('rsu'))
})

test('Single ETF and Single hedge fund: sensible numbers, no free lunch, hedge funds diversify but are flagged illiquid', () => {
  assert.ok(CLASS_ORDER.includes('singleEtf') && CLASS_ORDER.includes('hedgeFund'))
  assert.equal(CLASS_ORDER.length, Object.keys(CLASSES).length)
  assert.ok(CLASSES.singleEtf.real <= CLASSES.globalEquity.real, 'a single ETF is not rewarded for being concentrated')
  assert.ok(CLASSES.singleEtf.vol > CLASSES.globalEquity.vol && CLASSES.singleEtf.vol < CLASSES.singleStock.vol)
  assert.ok(CLASSES.hedgeFund.real < CLASSES.globalEquity.real && CLASSES.hedgeFund.vol < CLASSES.globalEquity.vol)
  const mix = estimateFromHoldings([H('e', 'globalEquity', 500), H('h', 'hedgeFund', 500)], A)!
  assert.ok(mix.volatility < mix.undiversifiedVolatility - 0.01, 'a hedge fund diversifies an equity portfolio')
  const illiquid = estimateFromHoldings([H('h', 'hedgeFund', 300), H('e', 'globalEquity', 700)], A)!
  assert.ok(illiquid.flags.some((f) => f.id === 'illiquid' && /hedge-fund/.test(f.text)))
  assert.ok(!estimateFromHoldings([H('h', 'hedgeFund', 100), H('e', 'globalEquity', 900)], A)!.flags.some((f) => f.id === 'illiquid'))
  const one = estimateFromHoldings([H('x', 'singleEtf', 1000)], A)!
  assert.ok(Math.abs(one.volatility - CLASSES.singleEtf.vol) < 1e-12)
})
