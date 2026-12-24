import type { Assumptions } from './types.ts'
import { ymToIndex, type YearRow } from './simulate.ts'
import { t } from '../i18n.ts'
import { pctText } from './text.ts'

// The plan score: one number from 0 to 10 for "how solid is this plan", built from everything Ignite measures.
// Pure and cheap; the inputs come from the deterministic projection and the Monte Carlo run the Overview already has.

export interface ScoreInput {
  /** Share of simulated markets in which the money lasts to the horizon, 0..1. */
  success: number
  /** The smooth projection at the expected return: does the money last, and if not, at what age does it run out. */
  lasts: boolean
  depletedAge: number | null
  startAge: number
  horizonAge: number
  /** Year-one spending x 12 over starting assets, and the plan's safe-withdrawal rate. */
  withdrawalRate: number
  swr: number
  /**
   * Whether the safe-withdrawal-rate part counts (the WITHDRAWAL_RATE setting). Without it the score
   * rests on what the plan's own flows do: the simulations, the expected path and bad markets.
   */
  withSwr?: boolean
  /** Share of the horizon (0..1) for which the 10th-percentile simulated path still has money. 1 = never runs out. */
  badMarketSurvival: number
}

export interface ScorePart {
  key: 'simulations' | 'expected' | 'withdrawal' | 'badMarkets'
  label: string
  /** Share of the total score this part decides. */
  weight: number
  /** The part on its own scale, 0..10. */
  value: number
  note: string
}

export interface PlanScore {
  /** 0..10, one decimal. */
  score: number
  label: 'Excellent' | 'Strong' | 'Fair' | 'Weak' | 'Critical'
  tone: 'good' | 'warning' | 'critical'
  parts: ScorePart[]
}

const clamp = (x: number, lo = 0, hi = 10) => Math.min(hi, Math.max(lo, x))
/** Piecewise-linear interpolation through (x, y) points sorted by x. */
function curve(x: number, pts: [number, number][]): number {
  if (x <= pts[0][0]) return pts[0][1]
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1]
      const [x1, y1] = pts[i]
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return pts[pts.length - 1][1]
}

/** Success rate to points. Deliberately steep around the 85% "robust" line: a plan that fails one time in three is not a 7. */
export const successPoints = (s: number) => curve(s, [[0, 0], [0.2, 1.5], [0.4, 3.2], [0.6, 5], [0.75, 6.8], [0.85, 8.3], [0.95, 9.6], [1, 10]])

export const WEIGHTS = { simulations: 0.55, expected: 0.15, withdrawal: 0.15, badMarkets: 0.15 } as const
/** Without the withdrawal-rate part: the simulations still decide most of it. */
export const WEIGHTS_NO_SWR = { simulations: 0.6, expected: 0.2, withdrawal: 0, badMarkets: 0.2 } as const

export function planScore(i: ScoreInput): PlanScore {
  const span = Math.max(1, i.horizonAge - i.startAge)
  const sims = successPoints(i.success)
  const expected = i.lasts ? 10 : clamp((((i.depletedAge ?? i.startAge) - i.startAge) / span) * 8, 0, 8)
  const ratio = i.swr > 0 ? i.withdrawalRate / i.swr : 3
  const withdrawal = curve(ratio, [[1, 10], [1.5, 6], [2.5, 0]])
  const bad = i.badMarketSurvival >= 1 ? 10 : clamp(i.badMarketSurvival * 8, 0, 8)

  const w = i.withSwr === false ? WEIGHTS_NO_SWR : WEIGHTS
  const parts: ScorePart[] = [
    { key: 'simulations', label: t('score.part.simulations.label'), weight: w.simulations, value: sims, note: t('score.part.simulations.note', { pct: pctText(i.success) }) },
    { key: 'expected', label: t('score.part.expected.label'), weight: w.expected, value: expected, note: i.lasts ? t('score.part.expected.note_lasts') : t('score.part.expected.note_runs_out', { age: i.depletedAge ?? '' }) },
    { key: 'withdrawal', label: t('score.part.withdrawal.label'), weight: w.withdrawal, value: withdrawal, note: t('score.part.withdrawal.note', { rate: pctText(i.withdrawalRate, 1), safe: pctText(i.swr, 1) }) },
    { key: 'badMarkets', label: t('score.part.bad_markets.label'), weight: w.badMarkets, value: bad, note: i.badMarketSurvival >= 1 ? t('score.part.bad_markets.note_lasts', { worst: pctText(0.1) }) : t('score.part.bad_markets.note_runs_dry', { worst: pctText(0.1), pct: pctText(i.badMarketSurvival) }) },
  ].filter((p) => p.weight > 0) as ScorePart[]
  const raw = parts.reduce((s, p) => s + p.weight * p.value, 0)
  // A friendly expected path must not lift a plan that fails often in the simulations.
  const score = Math.round(clamp(Math.min(raw, sims + 3)) * 10) / 10
  const label = gradeOf(score)
  const tone = score >= 7 ? 'good' : score >= 4 ? 'warning' : 'critical'
  return { score, label, tone, parts }
}

/** The grade of a score (0..10, one decimal): the only place with its limits, for the app and the monthly email. */
export const gradeOf = (score: number): PlanScore['label'] =>
  score >= 8.5 ? 'Excellent' : score >= 7 ? 'Strong' : score >= 5 ? 'Fair' : score >= 3 ? 'Weak' : 'Critical'

/** The grade (planScore's English identifier) as people read it, in the page's language. */
export const scoreGradeLabel = (label: PlanScore['label']): string => gradeWord(t, label)

/** The same, in the language of `t` (the monthly email is written in its reader's). */
export function gradeWord(t: (key: string) => string, label: PlanScore['label']): string {
  switch (label) {
    case 'Excellent': return t('score.grade.excellent')
    case 'Strong': return t('score.grade.strong')
    case 'Fair': return t('score.grade.fair')
    case 'Weak': return t('score.grade.weak')
    case 'Critical': return t('score.grade.critical')
  }
}

/** What the score is made of, in words, for the info tips. */
export function scoreExplainer(withSwr: boolean): string {
  const w = withSwr ? WEIGHTS : WEIGHTS_NO_SWR
  const params = { simulations: pctText(w.simulations), expected: pctText(w.expected), withdrawal: pctText(w.withdrawal), bad: pctText(w.badMarkets), worst: pctText(0.1) }
  return withSwr ? t('score.explainer.with_swr', params) : t('score.explainer.without_swr', params)
}

/** Share of the horizon for which a percentile path still has money. `p10` is one balance per simulated year. */
export function survivalShare(p10: number[]): number {
  if (!p10.length) return 1
  const dry = p10.findIndex((v) => v <= 0)
  return dry < 0 ? 1 : dry / p10.length
}

/** Recurring spending (taxes aside) in any year of the plan: an expense dated before it starts or after it ends is none. */
export const spends = (sim: { years: Pick<YearRow, 'recurringExpense' | 'recurringTax'>[] }): boolean =>
  sim.years.some((y) => y.recurringExpense - y.recurringTax > 0.005)

/**
 * Nothing to score yet: no recurring spending, and no simulated market breaks the plan. Any score would read 10,
 * "Excellent". A plan that can fail without spending (a large one-off, say) keeps its score.
 */
export const untested = (sim: Parameters<typeof spends>[0], success: number): boolean => success >= 1 && !spends(sim)

/** The slice of an analysis (quick + Monte Carlo) the score needs. */
export interface ScoreAnalysis {
  sim: { depletedAt: string | null; depletedAge: number | null }
  lifestyle: number
  mc: { success: number; bandsReal: { p10: number }[] }
}

/** The plan score for a scenario's assumptions and its analysis. */
export function scoreOf(a: Pick<Assumptions, 'startDate' | 'birthYear' | 'horizonAge' | 'startAssets' | 'swr'>, an: ScoreAnalysis, withSwr = true): PlanScore {
  return planScore({
    success: an.mc.success,
    lasts: an.sim.depletedAt === null,
    depletedAge: an.sim.depletedAge ?? null,
    startAge: Number(a.startDate.slice(0, 4)) - a.birthYear,
    horizonAge: a.horizonAge,
    withdrawalRate: a.startAssets > 0 ? (an.lifestyle * 12) / a.startAssets : 1,
    swr: a.swr,
    withSwr,
    badMarketSurvival: survivalShare(an.mc.bandsReal.map((b) => b.p10)),
  })
}

/**
 * How many months before the end of the plan the money ran out (0 if it never does). The plan runs to the end of the year you
 * reach the horizon age, so "runs out at age 90" can be only a few months short, or even a single month.
 */
export function monthsShort(depletedAt: string | null, birthYear: number, horizonAge: number): number {
  if (!depletedAt) return 0
  return Math.max(0, (birthYear + horizonAge) * 12 + 11 - ymToIndex(depletedAt))
}
