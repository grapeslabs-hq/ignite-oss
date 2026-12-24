import type { Resolved } from './types.ts'
import { horizonMonths, simulate } from './simulate.ts'
import { blendedReal, inferEquityShare } from './history.ts'

/** Deterministic PRNG so the fan chart doesn't jitter between renders. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gaussian(rand: () => number) {
  let u = 0
  while (u === 0) u = rand()
  const v = rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

export interface Band {
  year: number
  p10: number
  p25: number
  p50: number
  p75: number
  p90: number
}

export interface MonteCarloResult {
  bands: Band[]
  /** Same runs, in today's money (inflation removed). */
  bandsReal: Band[]
  /** Share of runs that never run out of money before the horizon. */
  success: number
  runs: number
  /** Year-end balances of the first `keepPaths` runs (for illustrating individual market histories). */
  paths: { values: number[]; ok: boolean; /** Per year: spending was reduced by the rule. */ lean: boolean[] }[]
  /** Median / 90th percentile of years-with-reduced-spending per run. 0 without a rule. */
  leanYearsMedian: number
  leanYearsP90: number
  /** Share of all simulated years with reduced spending. */
  leanShare: number
  /** Age at which the money ran out, one entry per simulation that failed (sorted). Successful runs are not listed. */
  runOutAges: number[]
  /** Real (today's money) recurring spending excluding taxes, per year: what the household would actually spend. */
  spendBands: Band[]
}

/** Historical real returns of the plan's stock/bond mix, shifted to average the plan's expected real return. */
export function recentred(a: Resolved['assumptions']): number[] {
  const mix = blendedReal(a.equityShare ?? inferEquityShare(a.volatility))
  const target = (1 + a.returnRate) / (1 + a.inflation) - 1
  const mean = mix.reduce((s, x) => s + x, 0) / mix.length
  return mix.map((x) => Math.max(-0.95, x + (target - mean)))
}

/** `years` returns made of contiguous `block`-year slices of the source series at random starting points. */
export function blockSample(series: number[], years: number, rand: () => number, block = 5): number[] {
  const out: number[] = []
  while (out.length < years) {
    const start = Math.floor(rand() * (series.length - block + 1))
    for (let j = 0; j < block && out.length < years; j++) out.push(series[start + j])
  }
  return out
}

const q = (sorted: number[], p: number) => {
  const i = (sorted.length - 1) * p
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
}

/**
 * Lognormal annual returns with the configured arithmetic mean and volatility.
 * Values are reported in nominal terms, or real if `real` is set.
 */
export function monteCarlo(r: Resolved, opts: { runs?: number; spendFactor?: number; real?: boolean; keepPaths?: number } = {}): MonteCarloResult {
  const runs = opts.runs ?? 400
  const a = r.assumptions
  const years = Math.ceil(horizonMonths(a) / 12)
  const rand = mulberry32(0x5eed)
  const m = 1 + a.returnRate
  const sigma2 = Math.log(1 + (a.volatility * a.volatility) / (m * m))
  const mu = Math.log(m) - sigma2 / 2
  const sigma = Math.sqrt(sigma2)

  const perYear: number[][] = Array.from({ length: years }, () => [])
  const perYearReal: number[][] = Array.from({ length: years }, () => [])
  const paths: MonteCarloResult['paths'] = []
  const perYearSpend: number[][] = Array.from({ length: years }, () => [])
  const leanCounts: number[] = []
  const runOutAges: number[] = []
  let leanTotal = 0
  let yearTotal = 0
  const rule = a.spendingRule
  const ruleOn = !!rule && rule.kind !== 'fixed'
  // The deterministic projection is the "plan" the rule compares each replay against.
  const reference = ruleOn ? simulate(r, { spendFactor: opts.spendFactor, lean: true }).years.map((y) => y.end) : undefined
  let ok = 0
  // Historical mode: 5-year blocks of real stock/bond returns, re-centred so the series averages the plan's expected
  // real return (the whole series is shifted, so replays keep their natural spread around that average).
  const series = a.marketModel === 'bootstrap' ? recentred(a) : null
  for (let k = 0; k < runs; k++) {
    const rets = series ? blockSample(series, years, rand).map((x) => (1 + x) * (1 + a.inflation) - 1) : Array.from({ length: years }, () => Math.exp(mu + sigma * gaussian(rand)) - 1)
    const res = simulate(r, { yearReturns: rets, spendFactor: opts.spendFactor, lean: true, reference })
    if (!res.depletedAt) ok++
    else if (res.depletedAge !== null) runOutAges.push(res.depletedAge)
    leanCounts.push(res.leanYears)
    leanTotal += res.leanYears
    yearTotal += res.years.length
    res.years.forEach((y, i) => {
      perYearSpend[i]?.push((y.recurringExpense - y.recurringTax) / Math.pow(1 + a.inflation, i))
      perYear[i]?.push(Math.max(0, opts.real ? y.endReal : y.end))
      perYearReal[i]?.push(Math.max(0, y.endReal))
    })
    if (k < (opts.keepPaths ?? 0)) paths.push({ values: res.years.map((y) => Math.max(0, opts.real ? y.endReal : y.end)), ok: !res.depletedAt, lean: res.years.map((y) => y.flexFactor < 1) })
  }
  const startYear = Number(a.startDate.slice(0, 4))
  const toBands = (rows: number[][]) => rows.map((vals, i) => {
    const s = vals.sort((x, y) => x - y)
    return { year: startYear + i, p10: q(s, 0.1), p25: q(s, 0.25), p50: q(s, 0.5), p75: q(s, 0.75), p90: q(s, 0.9) }
  })
  leanCounts.sort((x, y) => x - y)
  return {
    bands: toBands(perYear), bandsReal: toBands(perYearReal), success: ok / runs, runs, paths, runOutAges: runOutAges.sort((x, y) => x - y),
    leanYearsMedian: q(leanCounts, 0.5), leanYearsP90: q(leanCounts, 0.9), leanShare: yearTotal ? leanTotal / yearTotal : 0,
    spendBands: toBands(perYearSpend),
  }
}
