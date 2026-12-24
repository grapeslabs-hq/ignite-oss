/** Year-month in "YYYY-MM" form, e.g. "2027-01". */
export type YM = string

export type Currency = 'SGD' | 'USD' | 'EUR' | 'GBP' | 'CHF' | 'AUD' | 'NZD' | 'CAD' | 'JPY' | 'HKD' | 'CNY' | 'INR' | 'MYR' | 'THB' | 'IDR'
export type FlowKind = 'expense' | 'income'

export interface Assumptions {
  /** First simulated month. */
  startDate: YM
  /** Liquid / investable assets at the start date, in `startAssetsCurrency` (base currency if unset). */
  startAssets: number
  /** Currency the starting assets were entered in. Resolved scenarios convert startAssets to base. */
  startAssetsCurrency?: Currency
  birthYear: number
  /** Simulate until the end of the year in which you reach this age. */
  horizonAge: number
  /** Annual, e.g. 0.03. */
  inflation: number
  /** Expected nominal annual return, e.g. 0.03. */
  returnRate: number
  /** Annual return standard deviation for Monte Carlo, e.g. 0.12. */
  volatility: number
  /** Safe withdrawal rate used for the FIRE number, e.g. 0.035. */
  swr: number
  /** 'yearly' applies the gain once at year end on the post-spend balance (spreadsheet method). */
  compounding: 'yearly' | 'monthly'
  baseCurrency: Currency
  /** Exchange rates: units of base currency per 1 unit of each currency (e.g. base SGD: { EUR: 1.45 }). */
  fxRates?: Partial<Record<Currency, number>>
  /** Legacy (plans before multi-currency): how many USD one SGD buys. Used only if fxRates lacks the rate. */
  usdPerSgd?: number
  /** How flexible spending responds to markets. Undefined = fixed (spend exactly the plan). */
  spendingRule?: SpendingRule
  /** Month work income stops. Flows tagged `untilStopWork` end the month before; tagged one-offs move with it. */
  stopWorkDate?: YM
  /** What "can I stop yet?" means for the retirement-date finder. */
  finderTarget?: FinderTarget
  /** How Monte Carlo draws market returns. Default 'lognormal' (independent bell-curve years). */
  marketModel?: 'lognormal' | 'bootstrap'
  /** Share of the portfolio in stocks for historical replays and resampling. Inferred from volatility when unset. */
  equityShare?: number
  /** When true, returnRate and volatility are derived from holdings at resolve time (see composition.ts). */
  followHoldings?: boolean
  /**
   * How taxes are counted. 'amounts' (default): recurring and one-time items in the Taxes category, as entered.
   * 'rate': a share of what comes in (recurring income and one-time inflows not marked taxFree), plus an optional share
   * of investment gains above inflation; recurring Taxes items are then kept but not counted, one-time tax bills still are.
   */
  taxMode?: 'amounts' | 'rate'
  /** With taxMode 'rate': share of each inflow paid in tax, e.g. 0.15. */
  incomeTaxRate?: number
  /** With taxMode 'rate': share of each year's investment gain above inflation paid in tax (0 = gains untaxed). */
  gainsTaxRate?: number
}

export type AssetClass =
  | 'cash' | 'govBonds' | 'corpBonds' | 'globalEquity' | 'regionalEquity' | 'singleEtf' | 'singleStock'
  | 'property' | 'commodities' | 'crypto' | 'private' | 'hedgeFund' | 'fixedRateFund' | 'other'

/** One thing the user owns. Optional: a plan with a single "Starting assets" number works as before. */
export interface Holding {
  id: string
  name: string
  assetClass: AssetClass
  amount: number
  currency: Currency
  /** Free text, up to 500 characters. Sent to the AI opinion only with the user's consent. */
  notes?: string
  /** The user's own view for this holding (nominal, per year); replaces the class defaults. */
  returnRate?: number
  volatility?: number
}

/** A second view on return and volatility: from the rules, or from an AI model (never applied automatically). */
export interface AssumptionOpinion {
  source: 'rules' | 'ai'
  returnRate: number
  volatility: number
  returnRange?: [number, number]
  volatilityRange?: [number, number]
  /** Set only in plans imported with an opinion that names a provider and model. */
  provider?: string
  model?: string
  rationale?: string
  comparedToRules?: string
  assumptions?: string[]
  caveats?: string[]
  questions?: string[]
  createdAt: number
  /** Hash of the holdings (classes, shares, notes) this was computed from, to flag it once holdings change. */
  inputHash: string
  /** The user applied these numbers to the plan (so the UI can mark return/volatility as AI-informed while they still match). */
  applied?: boolean
}

export type FinderTarget = { kind: 'success'; min: number } | { kind: 'deterministic' }

export type SpendingRule =
  | { kind: 'fixed' }
  /** Cut flexible spending by `cut` when the balance is more than `trigger` below plan; restore within `restore` of plan. */
  | { kind: 'guardrails'; cut: number; trigger: number; restore: number }
  /** Flexible spending scales with balance/plan, clamped between `floor` and `ceiling` (1 = planned). */
  | { kind: 'band'; floor: number; ceiling: number; sensitivity: number }

/** Recurring cash flow (spend or income). */
export interface Flow {
  id: string
  name: string
  category: string
  kind: FlowKind
  amount: number
  /** How `amount` repeats: every week (52 a year), every month, or every year (spread evenly over the months). */
  frequency: 'weekly' | 'monthly' | 'yearly'
  currency: Currency
  /** Inclusive; empty = from the start. */
  start?: YM
  /** Inclusive; empty = forever. */
  end?: YM
  /** Grows with inflation. */
  indexed: boolean
  /** Can be reduced by the spending rule. Defaults by category when undefined (see isFlexible). */
  flexible?: boolean
  /** Ends the month before the scenario's stopWorkDate (when one is set), instead of at a fixed `end`. */
  untilStopWork?: boolean
  /** Starts `offset` months after the stop-work date (a part-time bridge, early-retirement costs); lasts `months` if given. */
  afterStopWork?: { offset: number; months?: number }
  /** Yearly real growth on top of inflation, counted from the flow's start (e.g. 0.02 for raises). */
  growth?: number
  /** Income only, with taxMode 'rate': not taxed. */
  taxFree?: boolean
}

/** One-off cash event. */
export interface OneOff {
  id: string
  name: string
  category: string
  kind: FlowKind
  amount: number
  currency: Currency
  date: YM
  indexed: boolean
  /** Dated relative to stopWorkDate: months after it (negative = before). Overrides `date` while a stop-work date is set. */
  stopWorkOffset?: number
  /** Inflows only, with taxMode 'rate': not taxed (an inheritance, the sale of a home). */
  taxFree?: boolean
}

export interface ListOverride<T> {
  /** Items added in this scenario, or replacing a parent item with the same id. */
  items: T[]
  /** Parent item ids hidden in this scenario. */
  removed: string[]
}

export interface Scenario {
  /** Holdings added or replaced in this scenario (forks inherit the rest). */
  holdings?: ListOverride<Holding>
  /** Last AI opinion for this scenario. */
  aiOpinion?: AssumptionOpinion
  /** Part of the bundled example plan (copies keep it). */
  example?: boolean
  /** Set when this scenario was saved from an AI-suggested idea. */
  aiIdea?: { label: string; reason: string; provider?: string; model?: string; createdAt: number }
  id: string
  name: string
  description: string
  color: string
  parentId: string | null
  /** Root scenarios hold every assumption; children hold only overridden keys. */
  assumptions: Partial<Assumptions>
  flows: ListOverride<Flow>
  oneOffs: ListOverride<OneOff>
  createdAt: number
}

/** A real-world check-in: what you actually had (and optionally spent) in a given month. */
export interface Actual {
  id: string
  /** Month of the check-in; the balance is as of the end of that month. */
  date: YM
  netWorth: number
  currency: Currency
  /** Optional: what you actually spent that month (recurring living costs, excl. taxes). */
  spending?: number
  note?: string
}

/**
 * A milestone for net worth. Whether and when it was reached is not stored: it is
 * read from the check-ins (the first one at or above the target), so deleting a check-in takes it back.
 */
export interface Goal {
  id: string
  /** At most 60 characters. */
  name: string
  /** 'fire' is the FIRE number of the plan on screen (only offered while the safe withdrawal rate is on). */
  kind: 'amount' | 'fire'
  /** kind 'amount': the target, in `currency`. */
  amount?: number
  currency?: Currency
  /** kind 'amount': the amount is in the money of `createdAt` and grows with the plan's inflation. */
  real?: boolean
  /** Optional month to reach it by: turns on the odds. */
  by?: YM
  createdAt: YM
}

/** The 10th, 25th, 50th, 75th and 90th percentile of simulated balances at the opening month and at the end of each year after it. */
export interface Range {
  p10: number[]
  p25: number[]
  p50: number[]
  p75: number[]
  p90: number[]
}

/** The plan as it was on a day: what Track compares check-ins with after the plan itself has changed. */
export interface Baseline {
  id: string
  /** At most 60 characters. */
  name: string
  /** The scenario it was taken from (it may be gone later; the baseline does not need it). */
  scenarioId: string
  takenAt: YM
  /** The currency every amount below is in (the plan's base currency then). */
  currency: Currency
  /** The month `path[0]` is the balance of: the plan's opening balance, the month before it starts. */
  start: YM
  /** The planned end-of-month balance from `start` on, whole units, at most 1200 months. */
  path: number[]
  /** Simulated range at `start` and each year after it, whole units. */
  range: Range
  /** The plan's odds when it was taken, 0 to 1. */
  success: number
}

export interface Workspace {
  version: 1
  scenarios: Scenario[]
  activeId: string
  compareIds: string[]
  displayCurrency: Currency
  realTerms: boolean
  updatedAt: number
  /** Account-wide check-ins (your real money is the same whichever scenario you look at). */
  actuals?: Actual[]
  /** Net-worth milestones. Account-wide, like check-ins. */
  goals?: Goal[]
  /** Plans kept as they were, at most 3. */
  baselines?: Baseline[]
  /** View preference: the baseline Track compares with (absent: the plan as it is now). */
  trackAgainst?: string
}

export type Origin = 'own' | 'inherited' | 'overridden'

export interface Resolved {
  scenario: Scenario
  /** Effective assumptions; startAssets is already converted to the base currency. */
  assumptions: Assumptions
  /** Starting assets exactly as entered (amount + currency), for editing. */
  startAssetsInput: { amount: number; currency: Currency }
  assumptionOrigin: Record<keyof Assumptions, Origin>
  flows: (Flow & { origin: Origin })[]
  oneOffs: (OneOff & { origin: Origin })[]
  /** Parent ids removed here that existed upstream (to allow restore). */
  removedFlows: Flow[]
  removedOneOffs: OneOff[]
  /** Holdings after merging parents (empty when the plan uses a single starting-assets number). */
  holdings: (Holding & { origin: Origin })[]
  removedHoldings: Holding[]
  /** Rule-based return/volatility from the holdings, when there are any. */
  estimate: Estimate | null
  chain: Scenario[]
}

import type { Estimate } from './composition.ts'
