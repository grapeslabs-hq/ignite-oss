import type { Actual, Resolved } from './types.ts'
import { simulate, toBase, ymToIndex, indexToYm, perMonth, TAX } from './simulate.ts'

export interface CheckInRow {
  actual: Actual
  /** Actual net worth in base currency. */
  value: number
  /** Planned balance at the end of that month, or null if the month is outside the plan. */
  planned: number | null
  diff: number | null
  diffPct: number | null
  /** Planned recurring spending that month (excl. taxes), base currency. */
  plannedSpend: number | null
  /** Actual spending in base currency, if recorded. */
  spend: number | null
  /** Position relative to the plan's start: before the plan began, inside it, or after the horizon. */
  where: 'before' | 'inside' | 'after'
}

export interface Tracking {
  rows: CheckInRow[] // newest first
  latest: CheckInRow | null
  /** Most recent check-in that can be compared with the plan. */
  latestComparable: CheckInRow | null
  /** Monthly plan line used for comparisons (balance at end of each month). */
  plan: { ym: string; planned: number }[]
}

/**
 * Plans that apply growth once a year would make every mid-year check-in look "ahead" (real portfolios
 * grow all year). Comparisons therefore use the same plan with growth accruing monthly.
 */
export function trackingView(r: Resolved): Resolved {
  if (r.assumptions.compounding === 'monthly') return r
  return { ...r, assumptions: { ...r.assumptions, compounding: 'monthly' } }
}

/** Planned recurring living costs (excl. taxes) in a given month, in base currency. */
export function plannedSpendAt(r: Resolved, ym: string): number {
  const a = r.assumptions
  const start = ymToIndex(a.startDate)
  const idx = ymToIndex(ym)
  if (idx < start) return 0
  const infl = Math.pow(1 + a.inflation, Math.floor((idx - start) / 12))
  let total = 0
  for (const f of r.flows) {
    if (f.kind !== 'expense' || f.category === TAX) continue
    if (f.start && idx < ymToIndex(f.start)) continue
    if (f.end && idx > ymToIndex(f.end)) continue
    const monthly = toBase(perMonth(f), f.currency, a)
    total += monthly * (f.indexed ? infl : 1)
  }
  return total
}

export function compareActuals(r: Resolved, actuals: Actual[]): Tracking {
  const a = r.assumptions
  const view = trackingView(r)
  const sim = simulate(view, { lean: false })
  const byYm = new Map(sim.months.map((m) => [m.ym, m.balance]))
  const start = ymToIndex(a.startDate)
  const lastYm = sim.months[sim.months.length - 1]?.ym ?? a.startDate
  // The month before the plan starts is the plan's opening balance.
  const opening = indexToYm(start - 1)

  const rows: CheckInRow[] = [...actuals]
    .sort((x, y) => y.date.localeCompare(x.date))
    .map((actual) => {
      const value = toBase(actual.netWorth, actual.currency, a)
      const planned = actual.date === opening ? a.startAssets : byYm.get(actual.date) ?? null
      const where: CheckInRow['where'] = ymToIndex(actual.date) < start - 1 ? 'before' : actual.date > lastYm ? 'after' : 'inside'
      const diff = planned === null ? null : value - planned
      const spend = actual.spending === undefined || actual.spending === null ? null : toBase(actual.spending, actual.currency, a)
      return {
        actual, value, planned, diff,
        diffPct: diff === null || !planned ? null : diff / Math.abs(planned),
        plannedSpend: where === 'inside' && actual.date !== opening ? plannedSpendAt(r, actual.date) : null,
        spend, where,
      }
    })

  return {
    rows,
    latest: rows[0] ?? null,
    latestComparable: rows.find((x) => x.planned !== null) ?? null,
    plan: [{ ym: opening, planned: a.startAssets }, ...sim.months.map((m) => ({ ym: m.ym, planned: m.balance }))],
  }
}

/** The month after a check-in: where a re-based plan starts. */
export const monthAfter = (ym: string) => indexToYm(ymToIndex(ym) + 1)

/** The plan restarted from a real number: it starts the month after the check-in, with the balance recorded (in base currency). */
export function fromCheckIn(r: Resolved, checkInYm: string, balanceBase: number): Resolved {
  return { ...r, assumptions: { ...r.assumptions, startDate: monthAfter(checkInYm), startAssets: balanceBase, startAssetsCurrency: undefined } }
}
