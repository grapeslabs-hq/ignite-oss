import type { Resolved } from './types.ts'
import { simulate, maxSpendFactor, yearOneSpend } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'

/** Cheap (~1 ms): the deterministic projection and headline numbers. Safe to run on every keystroke. */
export function quickAnalysis(r: Resolved, spendFactor = 1) {
  const sim = simulate(r, { spendFactor })
  const spend = yearOneSpend(r)
  const lifestyle = spend.monthly * spendFactor
  const fireNumber = (lifestyle * 12) / r.assumptions.swr
  return { sim, lifestyle, fireNumber, fiRatio: r.assumptions.startAssets / fireNumber, spendMonthly: spend.monthly }
}

/** Expensive (tens to hundreds of ms): Monte Carlo and the sustainable-spend solver. Runs in a Web Worker. */
export function heavyAnalysis(r: Resolved, spendFactor = 1, mcRuns = 400) {
  const maxFactor = maxSpendFactor(r)
  const mc = monteCarlo(r, { runs: mcRuns, spendFactor })
  return {
    maxFactor,
    /** Max sustainable monthly recurring spend (today's money). */
    sustainableMonthly: yearOneSpend(r).monthly * maxFactor,
    mc,
    mcReal: { ...mc, bands: mc.bandsReal },
  }
}

export function analyse(r: Resolved, spendFactor = 1, mcRuns = 400) {
  return { ...quickAnalysis(r, spendFactor), ...heavyAnalysis(r, spendFactor, mcRuns) }
}
export type Analysis = ReturnType<typeof analyse>
export type HeavyAnalysis = ReturnType<typeof heavyAnalysis>
