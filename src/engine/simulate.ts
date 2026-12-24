import type { Assumptions, Flow, OneOff, Resolved, SpendingRule } from './types.ts'
import { toBase } from './currency.ts'
import { language } from '../i18n.ts'
export { toBase }

export const ymToIndex = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return y * 12 + (m - 1)
}

export const indexToYm = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
// Month names come from Intl in the language in use (src/i18n.ts), never from a list of English names.
const ymDate = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 15)) }
const dtf = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language(), { ...opts, timeZone: 'UTC' })
/** 'YYYY-MM' as a month and year: Mar 2031 (German: März 2031). */
export const fmtYm = (ym: string) => dtf({ month: 'short', year: 'numeric' }).format(ymDate(ym))
/** 'YYYY-MM' as the month alone, short: Mar. */
export const monthShort = (ym: string) => dtf({ month: 'short' }).format(ymDate(ym))
/** The twelve month names, short, January first. */
export const monthNames = () => Array.from({ length: 12 }, (_, i) => monthShort(`2000-${String(i + 1).padStart(2, '0')}`))

export const TAX = 'Taxes'

/** Taxes as a share of income: is it on, and at what rates. Off returns null (amounts as entered). */
export function taxRates(a: Pick<Assumptions, 'taxMode' | 'incomeTaxRate' | 'gainsTaxRate'>): { income: number; gains: number } | null {
  if (a.taxMode !== 'rate') return null
  return { income: Math.max(0, a.incomeTaxRate ?? 0), gains: Math.max(0, a.gainsTaxRate ?? 0) }
}

/** A flow's amount per month, in its own currency: weekly amounts count 52 weeks a year, yearly amounts are spread evenly. */
export const perMonth = (f: Pick<Flow, 'amount' | 'frequency'>) => (f.frequency === 'yearly' ? f.amount / 12 : f.frequency === 'weekly' ? (f.amount * 52) / 12 : f.amount)

/** Categories treated as discretionary unless the flow says otherwise. */
export const FLEXIBLE_CATEGORIES = ['Travel', 'Lifestyle', 'Tech']
/** Can the spending rule reduce this recurring expense? Taxes never; one-offs are never cut. */
export function isFlexible(f: Pick<Flow, 'category' | 'kind' | 'flexible'>): boolean {
  if (f.kind !== 'expense' || f.category === TAX) return false
  return f.flexible ?? FLEXIBLE_CATEGORIES.includes(f.category)
}

export const DEFAULT_GUARDRAILS: SpendingRule = { kind: 'guardrails', cut: 0.25, trigger: 0.15, restore: 0.05 }
export const DEFAULT_BAND: SpendingRule = { kind: 'band', floor: 0.5, ceiling: 1.2, sensitivity: 1 }

export interface MonthRow {
  ym: string
  year: number
  age: number
  income: number
  expense: number
  /** Positive inflows / negative outflows from one-offs. */
  oneOffNet: number
  gain: number
  balance: number
  /** Balance deflated to start-date money. */
  real: number
}

export interface YearRow {
  year: number
  age: number
  start: number
  recurringExpense: number
  recurringIncome: number
  oneOffIn: number
  oneOffOut: number
  /**
   * Portion of recurringExpense / oneOffOut in the Taxes category. With taxes as a share of income, recurringTax is the
   * computed tax (on inflows, and on gains above inflation at year end).
   */
  recurringTax: number
  oneOffTax: number
  netBeforeGain: number
  gain: number
  end: number
  endReal: number
  withdrawalRate: number
  byCategory: Record<string, number>
  /** Multiplier applied to flexible spending this year (1 = as planned). */
  flexFactor: number
  /** Flexible part of recurringExpense, after the factor. */
  flexibleExpense: number
}

export interface SimResult {
  months: MonthRow[]
  years: YearRow[]
  depletedAt: string | null
  depletedAge: number | null
  /** Years in which flexible spending was reduced by the spending rule. */
  leanYears: number
  endBalance: number
  endReal: number
  peak: number
  peakYear: number
}

export interface SimOptions {
  /** Per simulated year (index from start), overrides the deterministic return. */
  yearReturns?: number[]
  /** Multiplier on recurring expenses (what-if). */
  spendFactor?: number
  /** Skip building category breakdowns (fast path for Monte Carlo / solvers). */
  lean?: boolean
  /** Deterministic year-end balance per simulated year: the "plan" the spending rule compares against. */
  reference?: number[]
  /** Per simulated year: overrides the plan's inflation for indexed flows and for "today's money" values. */
  yearInflation?: number[]
  /** Overrides the scenario's own spending rule (undefined = use the scenario's). */
  rule?: SpendingRule
}

export function horizonMonths(a: Assumptions) {
  const start = ymToIndex(a.startDate)
  const end = (a.birthYear + a.horizonAge) * 12 + 11
  return Math.max(12, end - start + 1)
}

interface Prepared {
  flows: { f: Flow; s: number; e: number; monthly: number; flex: boolean; g: number }[]
  oneOffs: Map<number, { o: OneOff; v: number }[]>
}

function prepare(r: Resolved): Prepared {
  const a = r.assumptions
  // With taxes as a share of income, fixed recurring taxes are kept in the plan but not counted.
  const counted = taxRates(a) ? r.flows.filter((f) => !(f.kind === 'expense' && f.category === TAX)) : r.flows
  const flows = counted.map((f) => ({
    f,
    s: f.start ? ymToIndex(f.start) : -Infinity,
    e: f.end ? ymToIndex(f.end) : Infinity,
    monthly: toBase(perMonth(f), f.currency, a),
    flex: isFlexible(f),
    g: f.growth ?? 0,
  }))
  const oneOffs = new Map<number, { o: OneOff; v: number }[]>()
  for (const o of r.oneOffs) {
    const k = ymToIndex(o.date)
    const list = oneOffs.get(k) ?? []
    list.push({ o, v: toBase(o.amount, o.currency, a) })
    oneOffs.set(k, list)
  }
  return { flows, oneOffs }
}

/**
 * Flexible-spending factor for the coming year, from how the balance compares with plan (ratio 1 = on plan).
 * Guardrails are a two-state machine with hysteresis; `setCutting` records the new state.
 */
export function nextFlex(rule: SpendingRule, ratio: number, cutting: boolean, setCutting: (c: boolean) => void): number {
  if (rule.kind === 'guardrails') {
    if (!cutting && ratio < 1 - rule.trigger) cutting = true
    else if (cutting && ratio >= 1 - rule.restore) cutting = false
    setCutting(cutting)
    return cutting ? 1 - rule.cut : 1
  }
  if (rule.kind === 'band') return Math.min(rule.ceiling, Math.max(rule.floor, 1 + rule.sensitivity * (ratio - 1)))
  return 1
}

export function simulate(r: Resolved, opts: SimOptions = {}): SimResult {
  const a = r.assumptions
  const p = prepare(r)
  const start = ymToIndex(a.startDate)
  const n = horizonMonths(a)
  const spendFactor = opts.spendFactor ?? 1
  const lean = !!opts.lean
  const rule = opts.rule ?? a.spendingRule
  // The rule only acts when it has a plan to compare against; the deterministic run itself is the plan.
  const ruleOn = !!opts.reference && !!rule && rule.kind !== 'fixed'
  // With a per-year inflation path, the price level is a running product; without one, the plain power (unchanged maths).
  const yi = opts.yearInflation
  const level: number[] = [1]
  if (yi) for (let y = 0; y < Math.ceil(n / 12) + 1; y++) level.push(level[y] * (1 + (yi[y] ?? a.inflation)))
  const rates = taxRates(a)
  let realGain = 0 // this year's investment gain above inflation, for the gains tax
  let flex = 1
  let cutting = false
  let lastRef = a.startAssets
  let leanYears = 0

  let bal = a.startAssets
  const months: MonthRow[] = []
  const years: YearRow[] = []
  let depletedAt: string | null = null
  let peak = bal
  let peakYear = Math.floor(start / 12)
  let yr: YearRow | null = null

  for (let i = 0; i < n; i++) {
    const idx = start + i
    const yIdx = Math.floor(i / 12) // inflation step: 1.00 in the first 12 months, like the sheet
    const infl = yi ? level[yIdx] : Math.pow(1 + a.inflation, yIdx)
    const calYear = Math.floor(idx / 12)
    const age = calYear - a.birthYear
    const ret = opts.yearReturns ? opts.yearReturns[yIdx] ?? a.returnRate : a.returnRate

    if (ruleOn && i % 12 === 0) {
      if (yIdx > 0) {
        const ref = opts.reference![yIdx - 1]
        if (ref !== undefined && ref > 0) lastRef = ref
      }
      flex = nextFlex(rule!, yIdx === 0 ? 1 : bal / (lastRef > 0 ? lastRef : 1), cutting, (c) => { cutting = c })
      if (flex < 1) leanYears++
    }
    if (!yr || i % 12 === 0) {
      if (yr) years.push(yr)
      yr = {
        year: calYear, age, start: bal, recurringExpense: 0, recurringIncome: 0, oneOffIn: 0, oneOffOut: 0, recurringTax: 0, oneOffTax: 0,
        netBeforeGain: 0, gain: 0, end: bal, endReal: 0, withdrawalRate: 0, byCategory: {}, flexFactor: flex, flexibleExpense: 0,
      }
    }

    let income = 0
    let expense = 0
    let taxed = 0 // inflows this month that the income tax rate applies to
    for (const { f, s, e, monthly, flex: isFlex, g } of p.flows) {
      if (idx < s || idx > e) continue
      // Real growth (raises) counts whole years since the flow began (or since the plan began, if it began earlier).
      const v = monthly * (f.indexed ? infl : 1) * (g ? Math.pow(1 + g, Math.max(0, Math.floor((idx - Math.max(s, start)) / 12))) : 1)
      if (f.kind === 'income') {
        income += v
        if (!f.taxFree) taxed += v
      } else {
        // Taxes are obligations, not lifestyle: the what-if spend factor doesn't scale them.
        const isTax = f.category === TAX
        const sv = isTax ? v : v * spendFactor * (isFlex ? flex : 1)
        if (isFlex) yr.flexibleExpense += sv
        expense += sv
        if (isTax) yr.recurringTax += sv
        if (!lean) yr.byCategory[f.category] = (yr.byCategory[f.category] ?? 0) + sv
      }
    }
    let oneOffNet = 0
    for (const { o, v: raw } of p.oneOffs.get(idx) ?? []) {
      const v = raw * (o.indexed ? infl : 1)
      if (o.kind === 'income') {
        oneOffNet += v
        yr.oneOffIn += v
        if (!o.taxFree) taxed += v
      } else {
        oneOffNet -= v
        yr.oneOffOut += v
        if (o.category === TAX) yr.oneOffTax += v
        if (!lean) yr.byCategory[o.category] = (yr.byCategory[o.category] ?? 0) + v
      }
    }
    // Income tax, paid as the money comes in. Never cut, never scaled by the what-if.
    if (rates && taxed > 0 && rates.income > 0) {
      const t = taxed * rates.income
      expense += t
      yr.recurringTax += t
      if (!lean) yr.byCategory[TAX] = (yr.byCategory[TAX] ?? 0) + t
    }
    yr.recurringExpense += expense
    yr.recurringIncome += income
    let net = income - expense + oneOffNet
    bal += net

    let gain = 0
    const yearInfl = yi ? (yi[yIdx] ?? a.inflation) : a.inflation
    if (a.compounding === 'monthly') {
      gain = bal > 0 ? bal * (Math.pow(1 + ret, 1 / 12) - 1) : 0
      if (gain) realGain += gain - bal * (Math.pow(1 + yearInfl, 1 / 12) - 1)
    } else if (i % 12 === 11 || i === n - 1) {
      // Spreadsheet method: gain on the year-end balance after the year's flows.
      gain = bal > 0 ? bal * ret : 0
      if (gain) realGain += gain - bal * yearInfl
    }
    bal += gain
    yr.gain += gain
    // Tax on the year's gain above inflation, settled at the end of the year (a year that loses pays none).
    if (rates && rates.gains > 0 && (i % 12 === 11 || i === n - 1)) {
      const t = Math.max(0, realGain) * rates.gains
      if (t > 0) {
        bal -= t
        net -= t
        expense += t
        yr.recurringExpense += t
        yr.recurringTax += t
        if (!lean) yr.byCategory[TAX] = (yr.byCategory[TAX] ?? 0) + t
      }
    }
    if (i % 12 === 11) realGain = 0
    yr.netBeforeGain += net
    yr.end = bal

    if (bal <= 0 && !depletedAt) depletedAt = `${calYear}-${String((idx % 12) + 1).padStart(2, '0')}`
    if (bal > peak) {
      peak = bal
      peakYear = calYear
    }
    const realF = yi ? level[yIdx] * Math.pow(1 + (yi[yIdx] ?? a.inflation), (i % 12) / 12) : Math.pow(1 + a.inflation, i / 12)
    if (!lean) {
      months.push({
        ym: `${calYear}-${String((idx % 12) + 1).padStart(2, '0')}`,
        year: calYear, age, income, expense, oneOffNet, gain, balance: bal, real: bal / realF,
      })
    }
    if (i % 12 === 11 || i === n - 1) {
      yr.endReal = bal / (yi ? level[yIdx] * Math.pow(1 + (yi[yIdx] ?? a.inflation), ((i % 12) + 1) / 12) : Math.pow(1 + a.inflation, (i + 1) / 12))
      const out = yr.recurringExpense + yr.oneOffOut - yr.recurringIncome - yr.oneOffIn
      yr.withdrawalRate = yr.start > 0 ? out / yr.start : 0
    }
  }
  if (yr) years.push(yr)
  const last = years[years.length - 1]
  return {
    months,
    years,
    depletedAt,
    depletedAge: depletedAt ? Number(depletedAt.slice(0, 4)) - a.birthYear : null,
    leanYears,
    endBalance: bal,
    endReal: last?.endReal ?? bal,
    peak,
    peakYear,
  }
}

/**
 * Recurring spending over the first 12 months of the plan (today's money), by category.
 * Taxes are excluded: they're obligations, tracked separately, and not part of lifestyle.
 */
export function yearOneSpend(r: Resolved) {
  const a = r.assumptions
  const start = ymToIndex(a.startDate)
  const byCategory: Record<string, number> = {}
  let total = 0
  for (const f of r.flows) {
    if (f.kind !== 'expense' || f.category === TAX) continue
    const s = f.start ? ymToIndex(f.start) : -Infinity
    const e = f.end ? ymToIndex(f.end) : Infinity
    let months = 0
    for (let i = start; i < start + 12; i++) if (i >= s && i <= e) months++
    if (!months) continue
    const v = toBase(perMonth(f), f.currency, a) * months
    byCategory[f.category] = (byCategory[f.category] ?? 0) + v
    total += v
  }
  const categories = Object.entries(byCategory)
    .map(([category, annual]) => ({ category, monthly: annual / 12 }))
    .sort((x, y) => y.monthly - x.monthly)
  return { annual: total, monthly: total / 12, categories }
}

/**
 * Highest multiplier on recurring expenses such that money never runs out before the horizon.
 * Returns Infinity-capped value (max 10x).
 */
export function maxSpendFactor(r: Resolved): number {
  const ok = (f: number) => simulate(r, { spendFactor: f, lean: true }).depletedAt === null
  if (!ok(0)) return 0
  if (ok(10)) return 10
  let lo = 0
  let hi = 10
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2
    if (ok(mid)) lo = mid
    else hi = mid
  }
  return lo
}
