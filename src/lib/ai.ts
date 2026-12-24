import type { Resolved } from '../engine/types.ts'

/**
 * Are this scenario's expected return and volatility the numbers of an AI opinion the user applied?
 * True only while they still match (editing either by hand, or following holdings, removes the mark). Looks through parent scenarios.
 */
export function aiApplied(r: Resolved): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 1e-4
  return r.chain.some((s) => s.aiOpinion?.applied && near(r.assumptions.returnRate, s.aiOpinion.returnRate) && near(r.assumptions.volatility, s.aiOpinion.volatility))
}
