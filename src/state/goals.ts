import { useMemo } from 'react'
import type { Baseline, Goal, Range, Resolved } from '../engine/types.ts'
import { baselineRate, compareWithBaseline, goalProgress, nearestGoal, placeInRange, scaleRange, type GoalProgress, type Placement } from '../engine/goals.ts'
import { type Tracking } from '../engine/tracking.ts'
import { indexToYm, ymToIndex } from '../engine/simulate.ts'
import { useActive } from './derived.ts'
import { useStore, useViewOnly } from './store.ts'
import { useTracking } from './tracking.ts'
import { useTrackRange } from './range.ts'

const NO_GOALS: Goal[] = []
const NO_BASELINES: Baseline[] = []

export interface GoalsAccess {
  /** Goals are turned on (GOALS): Track shows goals, the range and kept plans. */
  on: boolean
  /** Something new may be made here (a goal, a kept plan): not by a viewer of a shared plan. */
  canMake: boolean
  /** What exists may be edited and deleted: not by a viewer. */
  canEdit: boolean
}

/** What the person may do with goals, the range and kept plans. */
export function useGoalsAccess(): GoalsAccess {
  const on = useStore((s) => s.features.goals)
  const viewOnly = useViewOnly()
  return { on, canMake: on && !viewOnly, canEdit: on && !viewOnly }
}

export const useGoals = () => useStore((s) => s.ws.goals) ?? NO_GOALS
export const useBaselines = () => useStore((s) => s.ws.baselines) ?? NO_BASELINES

/** The kept plan Track compares with, when one is chosen and still there. */
export function useAgainst(): Baseline | null {
  const baselines = useBaselines()
  const id = useStore((s) => s.ws.trackAgainst)
  const { on } = useGoalsAccess()
  return useMemo(() => (on && id ? baselines.find((b) => b.id === id) ?? null : null), [on, id, baselines])
}

/** The plan's opening month: the month before it starts, where its simulated range begins. */
export const openingOf = (r: Resolved) => indexToYm(ymToIndex(r.assumptions.startDate) - 1)

export interface TrackModel {
  /** What the hero, the chart and the table compare check-ins with: the plan as it is now, or the kept plan chosen. */
  tk: Tracking
  /** The plan as it is now (goals and what moved always read this). */
  own: Tracking
  against: Baseline | null
  /** The simulated range of the line compared with, and the month it opens at; null until it is in, or off. */
  range: { range: Range; start: string } | null
  /** The plan's own range and odds, for keeping it as a baseline. */
  planRange: { range: Range; success: number } | null
  /** Where the latest comparable check-in sits in that range. */
  placement: Placement | null
  progress: { goal: Goal; progress: GoalProgress }[]
}

/** Everything Track and the Overview strip read about the goals layer. Computes nothing while the layer is off. */
export function useTrackModel(): TrackModel {
  const r = useActive()
  const own = useTracking()
  const access = useGoalsAccess()
  const against = useAgainst()
  const goals = useGoals()
  const actuals = useStore((s) => s.ws.actuals)
  const wantLatest = access.on && goals.some((g) => !!g.by)
  const latest = own.latest ? { date: own.latest.actual.date, value: own.latest.value } : null
  const rg = useTrackRange(r, latest, access.on && own.rows.length > 0, wantLatest)
  const tk = useMemo(() => (against ? compareWithBaseline(against, actuals ?? [], r.assumptions) : own), [against, own, actuals, r])
  const range = useMemo(() => (against ? { range: scaleRange(against.range, baselineRate(against, r.assumptions)), start: against.start } : rg.plan ? { range: rg.plan.range, start: openingOf(r) } : null), [against, rg.plan, r])
  const placement = useMemo(() => {
    const row = tk.latestComparable
    return access.on && row && range ? placeInRange(range.range, range.start, row.actual.date, row.value) : null
  }, [access.on, tk, range])
  const progress = useMemo(() => (access.on ? goals.map((goal) => ({ goal, progress: goalProgress(goal, r, own, rg.fromLatest) })) : []), [access.on, goals, r, own, rg.fromLatest])
  return { tk, own, against, range, planRange: rg.plan, placement, progress }
}

export { nearestGoal }

/** The last month that has ended, as 'YYYY-MM': the one a check-in made now is about (the balance at its end). */
export function lastMonth(now = new Date()): string {
  const i = now.getFullYear() * 12 + now.getMonth() - 1
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

/** The month to ask a check-in for: last month, when the newest check-in is older than that. Nothing for someone who never checked in (Track says what it is). */
export function nudgeMonth(newest: string | undefined, now = new Date()): string | null {
  if (!newest) return null
  const last = lastMonth(now)
  return newest < last ? last : null
}

/** `#/track?add=YYYY-MM` (the monthly email, the nudge): the month a new check-in is asked for. */
export function addRoute(hash: string): string | null {
  const m = /^#\/track\?(.*)$/.exec(hash)
  const ym = m ? new URLSearchParams(m[1]).get('add') : null
  return ym && /^\d{4}-(0[1-9]|1[0-2])$/.test(ym) ? ym : null
}
