import type { FinderTarget, Resolved } from './types.ts'
import { applyStopWork } from './resolve.ts'
import { indexToYm, maxSpendFactor, simulate, yearOneSpend, ymToIndex } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'
import { fromCheckIn } from './tracking.ts'

/** The app's "robust plan" threshold; also the finder's default target. */
export const ROBUST = 0.85
export const DEFAULT_TARGET: FinderTarget = { kind: 'success', min: ROBUST }

export interface FinderPoint {
  date: string
  age: number
  success: number
  /** The deterministic projection never runs out. */
  lasts: boolean
  /** Highest steady monthly spend (today's money) the plan sustains with this stop date. */
  sustainableMonthly: number
}

export interface FinderResult {
  points: FinderPoint[]
  earliest: FinderPoint | null
  status: 'found' | 'already' | 'unreachable'
  /** Months between the solved date and the plan's current stop-work date (negative = earlier). */
  deltaMonths: number | null
  capAge: number
}

export const meets = (p: FinderPoint, t: FinderTarget) => (t.kind === 'deterministic' ? p.lasts : p.success >= t.min)

/** Evaluate one candidate stop-work date. */
export function evaluateStop(r: Resolved, date: string, runs: number, needMc = true): FinderPoint {
  const c = applyStopWork(r, date)
  const a = c.assumptions
  const lasts = simulate(c, { lean: true }).depletedAt === null
  const success = needMc ? monteCarlo(c, { runs }).success : lasts ? 1 : 0
  const sustainableMonthly = yearOneSpend(c).monthly * maxSpendFactor(c)
  return { date, age: Number(date.slice(0, 4)) - a.birthYear, success, lasts, sustainableMonthly }
}

/**
 * Earliest stop-work date that meets the target.
 * Coarse curve every `stepMonths` with few runs, then a month-by-month scan (full runs) inside the bracket that
 * contains the first pass. Scanning instead of bisecting keeps it correct when the curve isn't monotone.
 */
export function findStopWorkDate(
  r: Resolved,
  target: FinderTarget = DEFAULT_TARGET,
  opts: { capAge?: number; stepMonths?: number; coarseRuns?: number; runs?: number; onPoint?: (p: FinderPoint) => void } = {},
): FinderResult {
  const a = r.assumptions
  const capAge = opts.capAge ?? 70
  const step = opts.stepMonths ?? 6
  const coarseRuns = opts.coarseRuns ?? 150
  const runs = opts.runs ?? 400
  const needMc = target.kind === 'success'
  const first = ymToIndex(a.startDate)
  const last = Math.max(first, capAge * 12 + a.birthYear * 12) // January of the year reaching capAge
  const idxs: number[] = []
  for (let i = first; i < last; i += step) idxs.push(i)
  idxs.push(last)

  const points: FinderPoint[] = []
  for (const i of idxs) {
    const p = evaluateStop(r, indexToYm(i), coarseRuns, needMc)
    points.push(p)
    opts.onPoint?.(p)
  }
  const current = a.stopWorkDate ? ymToIndex(a.stopWorkDate) : null
  const delta = (p: FinderPoint) => (current === null ? null : ymToIndex(p.date) - current)

  let earliest: FinderPoint | null = null
  for (let k = 0; k < points.length && !earliest; k++) {
    if (!meets(points[k], target)) continue
    const from = k === 0 ? idxs[0] : idxs[k - 1] // the previous coarse point is re-checked with full runs
    for (let i = from; i <= idxs[k]; i++) {
      const p = evaluateStop(r, indexToYm(i), runs, needMc)
      if (meets(p, target)) { earliest = p; break }
    }
  }
  if (!earliest) return { points, earliest: null, status: 'unreachable', deltaMonths: null, capAge }
  return { points, earliest, status: earliest.date === indexToYm(first) ? 'already' : 'found', deltaMonths: delta(earliest), capAge }
}

/**
 * The finder re-run from a real check-in: starts the month after it with the balance you actually had.
 * `balanceBase` is in the plan's base currency.
 */
export function findFromCheckIn(r: Resolved, checkInYm: string, balanceBase: number, target: FinderTarget = r.assumptions.finderTarget ?? DEFAULT_TARGET) {
  return findStopWorkDate(fromCheckIn(r, checkInYm, balanceBase), target, { capAge: 70, stepMonths: 12, coarseRuns: 80, runs: 200 })
}
