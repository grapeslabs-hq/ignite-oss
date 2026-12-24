import type { Assumptions, Flow, OneOff, Resolved } from './types.ts'
import { applyStopWork } from './resolve.ts'
import { TAX, DEFAULT_GUARDRAILS, indexToYm, horizonMonths, perMonth, simulate, toBase, ymToIndex, type SimResult } from './simulate.ts'
import { monteCarlo } from './montecarlo.ts'
import { EPISODES, HISTORY_FIRST_YEAR, HISTORY_YEARS, INFLATION, blendedReal, inferEquityShare } from './history.ts'
import { ROBUST } from './finder.ts'
import { concentratedShare } from './composition.ts'
import { t } from '../i18n.ts'
import { listText, numText, pctText } from './text.ts'

export const addMonths = (ym: string, n: number) => indexToYm(ymToIndex(ym) + n)
const horizonYears = (r: Resolved) => Math.ceil(horizonMonths(r.assumptions) / 12)
const equityShareOf = (a: Assumptions) => a.equityShare ?? inferEquityShare(a.volatility)

// ------------------------------------------------------------------ patches (what a lever or what-if changes)

/** A set of changes in the shape a fork stores: assumption overrides plus flows / one-offs that are replaced by id or added. */
export interface ScenarioPatch {
  assumptions?: Partial<Assumptions>
  flows?: Flow[]
  oneOffs?: OneOff[]
  /** Ids of flows / one-offs to remove (AI suggestions can propose removals). */
  removeFlows?: string[]
  removeOneOffs?: string[]
}

const plain = <T extends object>(x: T): T => { const { origin: _o, ...rest } = x as T & { origin?: unknown }; void _o; return rest as T }

/** Apply a patch to a resolved scenario without touching the store (used for unsaved what-ifs and for scoring levers). */
export function applyPatch(r: Resolved, p?: ScenarioPatch): Resolved {
  if (!p) return r
  const byId = <T extends { id: string; origin: Resolved['flows'][number]['origin'] }>(list: T[], upserts?: Omit<T, 'origin'>[]): T[] => {
    if (!upserts?.length) return list
    const map = new Map(upserts.map((u) => [u.id, u]))
    const out = list.map((x) => (map.has(x.id) ? { ...x, ...map.get(x.id)! } : x))
    for (const u of upserts) if (!list.some((x) => x.id === u.id)) out.push({ ...u, origin: 'own' } as T)
    return out
  }
  const next: Resolved = {
    ...r,
    assumptions: { ...r.assumptions, ...p.assumptions },
    flows: byId(p.removeFlows?.length ? r.flows.filter((f) => !p.removeFlows!.includes(f.id)) : r.flows, p.flows),
    oneOffs: byId(p.removeOneOffs?.length ? r.oneOffs.filter((o) => !p.removeOneOffs!.includes(o.id)) : r.oneOffs, p.oneOffs),
  }
  return applyStopWork(next)
}

// ------------------------------------------------------------------ historical replays

export interface Replay {
  start: number
  label?: string
  /** Years of real data used (the rest of the horizon uses the plan's expected return). */
  dataYears: number
  partial: boolean
  lasts: boolean
  depletedAge: number | null
  /** Largest fall from a previous peak, and the age it bottomed out. */
  trough: { pct: number; age: number }
  endBalance: number
  endReal: number
  /** Year-end nominal balances, one per simulated year. */
  path: number[]
  /** Real return of the mix for each simulated year (the plan's expected real return where history ran out). */
  returns: number[]
}

export interface ReplayOptions {
  /** Apply the period's actual inflation to indexed flows too. */
  withInflation?: boolean
}

export function historicalReplay(r: Resolved, start: number, opts: ReplayOptions = {}): Replay {
  const a = r.assumptions
  const N = horizonYears(r)
  const mix = blendedReal(equityShareOf(a))
  const expectedReal = (1 + a.returnRate) / (1 + a.inflation) - 1
  const rets: number[] = []
  const real: number[] = []
  const infl: number[] = []
  let dataYears = 0
  for (let i = 0; i < N; i++) {
    const k = start - HISTORY_FIRST_YEAR + i
    const known = k >= 0 && k < HISTORY_YEARS
    if (known) dataYears++
    const rr = known ? mix[k] : expectedReal
    const ii = known && opts.withInflation ? INFLATION[k] : a.inflation
    real.push(rr)
    infl.push(ii)
    rets.push((1 + rr) * (1 + ii) - 1)
  }
  const sim = simulate(r, { yearReturns: rets, yearInflation: opts.withInflation ? infl : undefined, lean: true })
  const path = sim.years.map((y) => y.end)
  let peak = a.startAssets
  let worst = 0
  let worstAge = sim.years[0]?.age ?? 0
  sim.years.forEach((y) => {
    if (y.end > peak) peak = y.end
    const dd = peak > 0 ? y.end / peak - 1 : 0
    if (dd < worst) { worst = dd; worstAge = y.age }
  })
  return {
    start, label: EPISODES[start], dataYears, partial: dataYears < N, lasts: sim.depletedAt === null, depletedAge: sim.depletedAge,
    trough: { pct: Math.max(-1, worst), age: worstAge }, endBalance: sim.endBalance, endReal: sim.endReal, path, returns: real,
  }
}

export interface ReplaySummary {
  replays: Replay[]
  /** Starting years with enough data to be a fair test (all of the horizon, or at least 30 years). */
  counted: number
  survived: number
}

export function historicalReplays(r: Resolved, opts: ReplayOptions = {}): ReplaySummary {
  const N = horizonYears(r)
  const need = Math.min(N, 30)
  const replays: Replay[] = []
  for (let y = HISTORY_FIRST_YEAR; y < HISTORY_FIRST_YEAR + HISTORY_YEARS; y++) replays.push(historicalReplay(r, y, opts))
  const fair = replays.filter((x) => x.dataYears >= need)
  return { replays, counted: fair.length, survived: fair.filter((x) => x.lasts).length }
}

/**
 * Average yearly real return (geometric) that history gave the plan's stock/bond mix, next to the real return the plan
 * assumes. When replays and simulations disagree, this is usually why: the simulations use the plan's assumption.
 */
export function historyVsPlan(r: Resolved): { equityShare: number; historyReal: number; planReal: number } {
  const a = r.assumptions
  const equityShare = equityShareOf(a)
  const mix = blendedReal(equityShare)
  const growth = mix.reduce((g, x) => g * (1 + x), 1)
  return { equityShare, historyReal: growth ** (1 / mix.length) - 1, planReal: (1 + a.returnRate) / (1 + a.inflation) - 1 }
}

// ------------------------------------------------------------------ shocks

export type ShockKind = 'crash' | 'lostDecade' | 'inflationSpike' | 'live100' | 'concentrated'
// Titles and descriptions are getters: read when shown, in the language in use (not when this module loads).
export const SHOCKS: { kind: ShockKind; readonly title: string; readonly desc: string }[] = [
  { kind: 'crash', get title() { return t('shock.crash.title') }, get desc() { return t('shock.crash.desc', { fall: pctText(0.35) }) } },
  { kind: 'lostDecade', get title() { return t('shock.lost_decade.title') }, get desc() { return t('shock.lost_decade.desc') } },
  { kind: 'inflationSpike', get title() { return t('shock.inflation_spike.title') }, get desc() { return t('shock.inflation_spike.desc') } },
  { kind: 'live100', get title() { return t('shock.live100.title') }, get desc() { return t('shock.live100.desc') } },
]
/** Only offered when holdings include single stocks or crypto. */
export const CONCENTRATED_SHOCK = {
  kind: 'concentrated' as ShockKind,
  get title() { return t('shock.concentrated.title', { fall: pctText(0.7) }) },
  get desc() { return t('shock.concentrated.desc', { fall: pctText(0.7) }) },
}

export interface ShockResult {
  kind: ShockKind
  sim: SimResult
  /** The plan the shock was run on (differs from the input only for 'live100'). */
  plan: Resolved
}

export function shock(r: Resolved, kind: ShockKind): ShockResult {
  const a = r.assumptions
  let plan = r
  let yearReturns: number[] | undefined
  let yearInflation: number[] | undefined
  if (kind === 'live100') plan = applyPatch(r, { assumptions: { horizonAge: Math.max(100, a.horizonAge + 5) } })
  const N = horizonYears(plan)
  if (kind === 'concentrated') {
    const conc = concentratedShare(r.estimate)
    yearReturns = Array.from({ length: N }, (_, i) => (i === 0 ? conc * -0.7 + (1 - conc) * a.returnRate : a.returnRate))
  }
  if (kind === 'crash') yearReturns = Array.from({ length: N }, (_, i) => (i === 0 ? -0.35 : a.returnRate))
  if (kind === 'lostDecade') yearReturns = Array.from({ length: N }, (_, i) => (i < 10 ? a.inflation : a.returnRate))
  if (kind === 'inflationSpike') yearInflation = Array.from({ length: N }, (_, i) => (i < 5 ? a.inflation + 0.04 : a.inflation))
  return { kind, plan, sim: simulate(plan, { yearReturns, yearInflation }) }
}

// ------------------------------------------------------------------ levers

export interface Lever {
  id: string
  label: string
  detail: string
  patch: ScenarioPatch
  success: number
  /** Deterministic outcome in words: "until 84" / "beyond 90". */
  lasts: string
  /** Success gained, in share points (0.36 = 36 points). */
  delta: number
  /** Under 2 points: too small to matter. */
  little: boolean
  /** Proposed by an AI model (the numbers are still Ignite's own measurement). */
  ai?: boolean
}

export const LITTLE_EFFECT = 0.02
export const lastsText = (sim: Pick<SimResult, 'depletedAge'>, horizonAge: number) => (sim.depletedAge === null ? t('lever.lasts.beyond', { age: horizonAge }) : t('lever.lasts.until', { age: sim.depletedAge }))

export interface Assessment { success: number; lasts: string }
export function assess(r: Resolved, runs = 400): Assessment {
  return { success: monteCarlo(r, { runs }).success, lasts: lastsText(simulate(r, { lean: true }), r.assumptions.horizonAge) }
}

interface Candidate { id: string; label: string; detail: string; patch: ScenarioPatch }

function scaleSpend(r: Resolved, factor: number, only?: (f: Flow) => boolean): Flow[] {
  return r.flows.filter((f) => f.kind === 'expense' && f.category !== TAX && (!only || only(f))).map((f) => plain({ ...f, amount: Math.round(f.amount * factor) }))
}

/** Candidate changes generated from the plan itself. Variants of one idea are collapsed to the most useful one. */
function candidates(r: Resolved, baseSuccess: number, evalPatch: (p: ScenarioPatch) => number): Candidate[] {
  const a = r.assumptions
  const out: Candidate[] = []
  const pickVariant = (variants: Candidate[], middle: number): Candidate => {
    // The smallest change that reaches the robust threshold, else the middle variant.
    const hit = variants.find((v) => evalPatch(v.patch) >= ROBUST)
    return hit ?? variants[middle]
  }

  // Spend less
  const spendVariants = [0.05, 0.1, 0.2].map((c): Candidate => ({
    id: `spend-${c}`, label: t('lever.spend_less.label', { pct: pctText(c) }), detail: t('lever.spend_less.detail'), patch: { flows: scaleSpend(r, 1 - c) },
  }))
  if (spendVariants[0].patch.flows!.length) out.push(pickVariant(spendVariants, 1))

  // Work longer
  const tagged = r.flows.some((f) => f.untilStopWork) && !!a.stopWorkDate
  if (tagged) {
    out.push(pickVariant([1, 2, 3].map((y): Candidate => ({
      id: `work-${y}`, label: t('lever.work_longer.label', { count: y }), detail: t('lever.work_longer.detail'), patch: { assumptions: { stopWorkDate: addMonths(a.stopWorkDate!, 12 * y) } },
    })), 1))
  } else {
    const start = ymToIndex(a.startDate)
    const ending = r.flows.filter((f) => f.kind === 'income' && f.end && ymToIndex(f.end) >= start && ymToIndex(f.end) - start <= 120)
    if (ending.length) {
      out.push(pickVariant([1, 2, 3].map((y): Candidate => ({
        id: `work-${y}`, label: t('lever.keep_earning.label', { count: y }), detail: t('lever.keep_earning.detail', { names: listText(ending.map((f) => f.name).slice(0, 2)) }),
        patch: { flows: ending.map((f) => plain({ ...f, end: addMonths(f.end!, 12 * y) })) },
      })), 1))
    }
  }

  // Flexible spending
  const hasFlexible = r.flows.some((f) => f.kind === 'expense' && f.category !== TAX && (f.flexible ?? ['Travel', 'Lifestyle', 'Tech'].includes(f.category)))
  if ((a.spendingRule?.kind ?? 'fixed') === 'fixed' && hasFlexible) {
    out.push({ id: 'guardrails', label: t('lever.guardrails.label'), detail: t('lever.guardrails.detail', { cut: pctText(0.25), behind: pctText(0.15) }), patch: { assumptions: { spendingRule: DEFAULT_GUARDRAILS } } })
  }

  // Delay a big one-off expense
  const big = r.oneOffs
    .filter((o) => o.kind === 'expense' && o.category !== TAX && toBase(o.amount, o.currency, a) > 0.02 * a.startAssets && o.stopWorkOffset === undefined)
    .sort((x, y) => toBase(y.amount, y.currency, a) - toBase(x.amount, x.currency, a))
    .slice(0, 3)
  for (const o of big) {
    out.push({ id: `delay-${o.id}`, label: t('lever.delay.label', { name: o.name || t('lever.delay.unnamed') }), detail: t('lever.delay.detail'), patch: { oneOffs: [plain({ ...o, date: addMonths(o.date, 36) })] } })
  }

  // Shorter horizon
  if (a.horizonAge > 85) {
    out.push({ id: 'horizon', label: t('lever.horizon.label', { age: a.horizonAge - 5, current: a.horizonAge }), detail: t('lever.horizon.detail'), patch: { assumptions: { horizonAge: a.horizonAge - 5 } } })
  }

  // Cheaper housing
  const spend = r.flows.filter((f) => f.kind === 'expense' && f.category !== TAX).reduce((s, f) => s + toBase(perMonth(f), f.currency, a), 0)
  const housing = r.flows.filter((f) => f.kind === 'expense' && f.category === 'Housing').reduce((s, f) => s + toBase(perMonth(f), f.currency, a), 0)
  if (spend > 0 && housing / spend > 0.3) {
    out.push({ id: 'housing', label: t('lever.housing.label', { cut: pctText(0.2) }), detail: t('lever.housing.detail', { pct: pctText(housing / spend) }), patch: { flows: scaleSpend(r, 0.8, (f) => f.category === 'Housing') } })
  }
  void baseSuccess
  return out
}

/** Ranked, measured changes that would help most. Each is scored with the same Monte Carlo as the hero number. */
export function levers(r: Resolved, opts: { runs?: number; max?: number } = {}): { base: Assessment; levers: Lever[] } {
  const runs = opts.runs ?? 400
  const base = assess(r, runs)
  const memo = new Map<string, number>()
  const key = (p: ScenarioPatch) => JSON.stringify(p)
  const evalPatch = (p: ScenarioPatch) => {
    const k = key(p)
    if (!memo.has(k)) memo.set(k, monteCarlo(applyPatch(r, p), { runs }).success)
    return memo.get(k)!
  }
  const list = candidates(r, base.success, evalPatch).map((c): Lever => {
    const rr = applyPatch(r, c.patch)
    const success = evalPatch(c.patch)
    return { ...c, success, lasts: lastsText(simulate(rr, { lean: true }), rr.assumptions.horizonAge), delta: success - base.success, little: success - base.success < LITTLE_EFFECT }
  })
  list.sort((x, y) => y.delta - x.delta)
  return { base, levers: list.slice(0, opts.max ?? 6) }
}

// ------------------------------------------------------------------ sensitivity (tornado)

export interface TornadoRow {
  label: string
  down: { label: string; success: number }
  up: { label: string; success: number }
}

/** As many simulations as the score (`levers` too), so "success today" is the same number everywhere. */
export function sensitivity(r: Resolved, runs = 400): { base: number; rows: TornadoRow[] } {
  const a = r.assumptions
  const base = monteCarlo(r, { runs }).success
  const mc = (p: ScenarioPatch, spendFactor = 1) => monteCarlo(applyPatch(r, p), { runs, spendFactor }).success
  const pair = (label: string, worse: [string, number], better: [string, number]): TornadoRow => ({ label, down: { label: worse[0], success: worse[1] }, up: { label: better[0], success: better[1] } })
  // Changes in percentage points ("+1 pt") and in percent ("−10%").
  const pts = (v: number) => (v < 0 ? t('lever.tornado.points_down', { n: Math.abs(Math.round(v * 100)) }) : t('lever.tornado.points_up', { n: Math.round(v * 100) }))
  const share = (v: number) => (v < 0 ? t('lever.tornado.percent_down', { pct: pctText(-v) }) : t('lever.tornado.percent_up', { pct: pctText(v) }))
  const rows = [
    pair(t('lever.tornado.return'), [pts(-0.01), mc({ assumptions: { returnRate: a.returnRate - 0.01 } })], [pts(0.01), mc({ assumptions: { returnRate: a.returnRate + 0.01 } })]),
    pair(t('lever.tornado.inflation'), [pts(0.01), mc({ assumptions: { inflation: a.inflation + 0.01 } })], [pts(-0.01), mc({ assumptions: { inflation: Math.max(0, a.inflation - 0.01) } })]),
    pair(t('lever.tornado.spending'), [share(0.1), mc({}, 1.1)], [share(-0.1), mc({}, 0.9)]),
    pair(t('lever.tornado.volatility'), [pts(0.03), mc({ assumptions: { volatility: a.volatility + 0.03 } })], [pts(-0.03), mc({ assumptions: { volatility: Math.max(0, a.volatility - 0.03) } })]),
    pair(t('lever.tornado.horizon'), [numText(a.horizonAge + 5), mc({ assumptions: { horizonAge: Math.min(120, a.horizonAge + 5) } })], [numText(a.horizonAge - 5), mc({ assumptions: { horizonAge: a.horizonAge - 5 } })]),
  ]
  rows.sort((x, y) => Math.max(Math.abs(y.up.success - base), Math.abs(y.down.success - base)) - Math.max(Math.abs(x.up.success - base), Math.abs(x.down.success - base)))
  return { base, rows }
}
