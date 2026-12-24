// Goal tracking : where real net worth sits among the plan's simulated markets,
// milestones, plans kept as they were, and what moved between two check-ins. Pure functions on top of tracking.ts: the
// browser and the server (the monthly email) run the same ones. Plain TypeScript that Node strips.
import type { Actual, Assumptions, Baseline, Goal, Range, Resolved, YM } from './types.ts'
import type { Band } from './montecarlo.ts'
import { indexToYm, simulate, toBase, ymToIndex, yearOneSpend } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'
import { compareActuals, fromCheckIn, trackingView, type CheckInRow, type Tracking } from './tracking.ts'

export const MAX_GOALS = 10
export const MAX_BASELINES = 3
/** The longest plan a baseline keeps, in months. */
export const MAX_BASELINE_MONTHS = 1200
export const MAX_NAME = 60

const PCTS = ['p10', 'p25', 'p50', 'p75', 'p90'] as const
const LEVELS = [10, 25, 50, 75, 90]

// ---------------------------------------------------------------- the range

/** The range from a Monte Carlo run: the opening balance (no spread yet), then each simulated year's end. */
export function rangeOf(bands: Band[], startAssets: number): Range {
  const out: Range = { p10: [startAssets], p25: [startAssets], p50: [startAssets], p75: [startAssets], p90: [startAssets] }
  for (const b of bands) for (const k of PCTS) out[k].push(b[k])
  return out
}

/** A range as whole units, for a baseline. */
export const roundRange = (r: Range): Range => ({
  p10: r.p10.map(Math.round), p25: r.p25.map(Math.round), p50: r.p50.map(Math.round), p75: r.p75.map(Math.round), p90: r.p90.map(Math.round),
})

/** One percentile line at a number of months after the range's opening month: between yearly points, on a log scale while both are positive. */
function at(line: number[], months: number): number {
  const i = Math.min(Math.floor(months / 12), line.length - 1)
  const j = Math.min(i + 1, line.length - 1)
  if (i === j) return line[i]
  const f = (months - i * 12) / 12
  const a = line[i]
  const b = line[j]
  return a > 0 && b > 0 ? Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * f) : a + (b - a) * f
}

export interface Placement {
  /** Share of simulated markets (0 to 100) in which the balance would have been lower, from 10 to 90. */
  pct: number
  /** Lower than the 10th percentile: said as such, never extrapolated. */
  below10: boolean
  /** Higher than the 90th percentile. */
  above90: boolean
  /** The 10th and 90th percentile at that month, for drawing. */
  low: number
  high: number
}

/** Months from the range's opening month to `ym`, if it is inside the range. */
function offsetOf(range: Range, start: YM, ym: YM): number | null {
  const m = ymToIndex(ym) - ymToIndex(start)
  return m >= 0 && m <= (range.p50.length - 1) * 12 ? m : null
}

/**
 * Where `value` sits among the simulated balances at month `ym`. `start` is the range's opening month (the month before
 * the plan starts). Null before it, after its last year, and at the opening month itself (no spread yet).
 */
export function placeInRange(range: Range, start: YM, ym: YM, value: number): Placement | null {
  const m = offsetOf(range, start, ym)
  if (m === null || m === 0) return null
  const pts = PCTS.map((k) => at(range[k], m))
  const low = pts[0]
  const high = pts[4]
  if (value < low) return { pct: 10, below10: true, above90: false, low, high }
  if (value > high) return { pct: 90, below10: false, above90: true, low, high }
  for (let i = 0; i < 4; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    if (value <= b) {
      const f = b > a ? (value - a) / (b - a) : 1
      return { pct: LEVELS[i] + (LEVELS[i + 1] - LEVELS[i]) * f, below10: false, above90: false, low, high }
    }
  }
  return { pct: 90, below10: false, above90: false, low, high }
}

/** The range line to draw: [low, high] by month index, for months inside the range. */
export function rangeLine(range: Range, start: YM): { ym: YM; low: number; high: number }[] {
  const out: { ym: YM; low: number; high: number }[] = []
  const first = ymToIndex(start)
  const last = (range.p50.length - 1) * 12
  for (let m = 0; m <= last; m++) out.push({ ym: indexToYm(first + m), low: at(range.p10, m), high: at(range.p90, m) })
  return out
}

// ---------------------------------------------------------------- goals

/** The target in base currency at month `ym`. The FIRE number is the plan's, grown with inflation from the plan's start; null when it has no meaning. */
export function goalTarget(goal: Goal, r: Resolved, ym: YM): number | null {
  const a = r.assumptions
  if (goal.kind === 'fire') {
    if (!(a.swr > 0)) return null
    const monthly = yearOneSpend(r).monthly
    if (!(monthly > 0)) return null
    const grown = Math.pow(1 + a.inflation, Math.max(0, ymToIndex(ym) - ymToIndex(a.startDate)) / 12)
    return ((monthly * 12) / a.swr) * grown
  }
  if (!(goal.amount !== undefined && goal.amount > 0) || !goal.currency) return null
  const base = toBase(goal.amount, goal.currency, a)
  return goal.real ? base * Math.pow(1 + a.inflation, Math.max(0, ymToIndex(ym) - ymToIndex(goal.createdAt)) / 12) : base
}

/** The first check-in (by date) at or above the goal's target then, or null. Not stored: deleting that check-in takes it back. */
export function reachedAt(goal: Goal, r: Resolved, rows: CheckInRow[]): YM | null {
  for (const row of [...rows].sort((x, y) => x.actual.date.localeCompare(y.actual.date))) {
    const target = goalTarget(goal, r, row.actual.date)
    if (target !== null && row.value >= target) return row.actual.date
  }
  return null
}

export interface Odds {
  /** Share of simulated markets in which the goal is reached by its month, 0 to 1. */
  share: number
  /** Above 9 in 10 / under 1 in 10: said at the ends, never a made-up number. */
  high: boolean
  low: boolean
}

export interface GoalProgress {
  /** The target at the latest check-in's month, base currency (null: it cannot be worked out). */
  target: number | null
  /** The latest check-in over the target, from 0 up (1 and over: reached). */
  share: number | null
  reachedAt: YM | null
  /** The first month the plan, restarted from the latest check-in, is at or above the target; null: not within the plan. */
  planReaches: YM | null
  /** Odds by `goal.by`, from a simulation started at the latest check-in (`fromLatest`); null without a date, or past it, or outside the plan. */
  odds: Odds | null
}

/**
 * Where a goal stands. `fromLatest` is the range of simulated markets from the latest check-in on (opening month: the
 * check-in's own), needed only for the odds of a goal with a month.
 */
export function goalProgress(goal: Goal, r: Resolved, tracking: Tracking, fromLatest: Range | null): GoalProgress {
  const latest = tracking.latest
  const reached = reachedAt(goal, r, tracking.rows)
  if (!latest) return { target: null, share: null, reachedAt: reached, planReaches: null, odds: null }
  const target = goalTarget(goal, r, latest.actual.date)
  const share = target && target > 0 ? latest.value / target : null
  let planReaches: YM | null = null
  if (target !== null && latest.value < target) {
    const sim = simulate(fromCheckIn(trackingView(r), latest.actual.date, latest.value), { lean: false })
    for (const m of sim.months) {
      const t = goalTarget(goal, r, m.ym)
      if (t !== null && m.balance >= t) { planReaches = m.ym; break }
    }
  }
  let odds: Odds | null = null
  if (goal.by && fromLatest && target !== null && goal.by > latest.actual.date) {
    const need = goalTarget(goal, r, goal.by)
    const placed = need === null ? null : placeInRange(fromLatest, latest.actual.date, goal.by, need)
    if (placed) odds = { share: 1 - placed.pct / 100, high: placed.below10, low: placed.above90 }
  }
  return { target, share, reachedAt: reached, planReaches, odds }
}

/** The goal still to reach that is closest (the largest share below 1), for the Overview and the email. */
export function nearestGoal<T extends { progress: GoalProgress }>(items: T[]): T | null {
  let best: T | null = null
  for (const it of items) {
    const s = it.progress.share
    if (s === null || s >= 1) continue
    if (!best || s > best.progress.share!) best = it
  }
  return best
}

// ---------------------------------------------------------------- what moved

export interface Moved {
  /** Net worth now minus then. */
  change: number
  /** What the plan expected to come in minus go out over the months between (saving, if positive). */
  plannedFlows: number
  /** What the plan expected the balance to earn. */
  expectedGrowth: number
  /** The rest: markets doing something else, and everything the plan did not know. Exactly change minus the other two. */
  other: number
}

/** The widest gap between two check-ins `whatMoved` explains, in months. */
export const MOVED_MAX_MONTHS = 24

/** Splits the change between two check-ins. Null when they are too far apart, the same month, or the plan does not cover the months between. */
export function whatMoved(r: Resolved, earlier: CheckInRow, later: CheckInRow): Moved | null {
  const gap = ymToIndex(later.actual.date) - ymToIndex(earlier.actual.date)
  if (gap < 1 || gap > MOVED_MAX_MONTHS) return null
  const sim = simulate(fromCheckIn(trackingView(r), earlier.actual.date, earlier.value), { lean: false })
  const months = sim.months.filter((m) => m.ym > earlier.actual.date && m.ym <= later.actual.date)
  if (months.length !== gap) return null
  let plannedFlows = 0
  let expectedGrowth = 0
  for (const m of months) {
    plannedFlows += m.income - m.expense + m.oneOffNet
    expectedGrowth += m.gain
  }
  const change = later.value - earlier.value
  return { change, plannedFlows, expectedGrowth, other: change - plannedFlows - expectedGrowth }
}

// ---------------------------------------------------------------- baselines

const clean = (name: string, fallback: string) => name.trim().slice(0, MAX_NAME) || fallback

/** The plan as it is now, kept: its monthly path and its range, so later edits and re-bases do not move it. */
export function takeBaseline(r: Resolved, mc: { range: Range; success: number }, now: YM, name: string, id: string): Baseline {
  const a = r.assumptions
  const sim = simulate(trackingView(r), { lean: false })
  const start = indexToYm(ymToIndex(a.startDate) - 1)
  const path = [a.startAssets, ...sim.months.map((m) => m.balance)].slice(0, MAX_BASELINE_MONTHS).map(Math.round)
  return {
    id, name: clean(name, now), scenarioId: r.scenario.id, takenAt: now, currency: a.baseCurrency, start, path,
    range: roundRange(mc.range), success: mc.success,
  }
}

/** What a kept plan's amounts are worth in the plan's base currency now (1 when it is the same one). */
export const baselineRate = (b: Baseline, a: Assumptions) => (b.currency === a.baseCurrency ? 1 : toBase(1, b.currency, a))

/** A range in another currency. */
export const scaleRange = (r: Range, k: number): Range => (k === 1 ? r : { p10: r.p10.map((v) => v * k), p25: r.p25.map((v) => v * k), p50: r.p50.map((v) => v * k), p75: r.p75.map((v) => v * k), p90: r.p90.map((v) => v * k) })

/**
 * Check-ins against a kept plan, in the shape `compareActuals` gives (what the plan spent is not kept: those fields are
 * null). Everything is in the plan's base currency now, the kept plan's amounts at today's rates.
 */
export function compareWithBaseline(b: Baseline, actuals: Actual[], a: Assumptions): Tracking {
  const k = baselineRate(b, a)
  const first = ymToIndex(b.start)
  const last = first + b.path.length - 1
  const rows: CheckInRow[] = [...actuals]
    .sort((x, y) => y.date.localeCompare(x.date))
    .map((actual) => {
      const value = toBase(actual.netWorth, actual.currency, a)
      const i = ymToIndex(actual.date)
      const planned = i >= first && i <= last ? b.path[i - first] * k : null
      const diff = planned === null ? null : value - planned
      const spend = actual.spending === undefined || actual.spending === null ? null : toBase(actual.spending, actual.currency, a)
      return {
        actual, value, planned, diff, diffPct: diff === null || !planned ? null : diff / Math.abs(planned), plannedSpend: null, spend,
        where: (i < first ? 'before' : i > last ? 'after' : 'inside') as CheckInRow['where'],
      }
    })
  return {
    rows, latest: rows[0] ?? null, latestComparable: rows.find((x) => x.planned !== null) ?? null,
    plan: b.path.map((planned, i) => ({ ym: indexToYm(first + i), planned: planned * k })),
  }
}

// ---------------------------------------------------------------- the monthly email

export interface TrackSummary {
  /** The newest check-in, in base currency, against the plan; null without one. */
  latest: { date: YM; value: number; diffPct: number | null; placement: Pick<Placement, 'pct' | 'below10' | 'above90'> | null } | null
  /** The closest goal still to reach. */
  goal: { name: string; share: number; planReaches: YM | null } | null
}

/** What the monthly email says about Track: where the last check-in stands, and the closest goal. Never throws for a plan Track can show. */
export function trackSummary(r: Resolved, actuals: Actual[], goals: Goal[], runs = 200): TrackSummary {
  const tk = compareActuals(r, actuals)
  const row = tk.latest
  let placement: Pick<Placement, 'pct' | 'below10' | 'above90'> | null = null
  if (row && row.where === 'inside') {
    const view = trackingView(r)
    const range = rangeOf(monteCarlo(view, { runs }).bands, view.assumptions.startAssets)
    const p = placeInRange(range, indexToYm(ymToIndex(view.assumptions.startDate) - 1), row.actual.date, row.value)
    placement = p && { pct: p.pct, below10: p.below10, above90: p.above90 }
  }
  const near = nearestGoal(goals.map((goal) => ({ goal, progress: goalProgress(goal, r, tk, null) })))
  return {
    latest: row && { date: row.actual.date, value: row.value, diffPct: row.diffPct, placement },
    goal: near && { name: near.goal.name, share: near.progress.share!, planReaches: near.progress.planReaches },
  }
}
