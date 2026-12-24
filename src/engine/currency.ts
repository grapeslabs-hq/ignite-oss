import type { Assumptions, Currency } from './types.ts'
import { currencyName } from '../lib/labels.ts'

export const CURRENCIES = ['SGD', 'USD', 'EUR', 'GBP', 'CHF', 'AUD', 'NZD', 'CAD', 'JPY', 'HKD', 'CNY', 'INR', 'MYR', 'THB', 'IDR'] as const

/** The symbol the app shows for each currency (its own, so S$ and US$ are never a bare "$"). */
const SYMBOLS: Record<Currency, string> = {
  SGD: 'S$', USD: 'US$', EUR: '€', GBP: '£', CHF: 'CHF ', AUD: 'A$', NZD: 'NZ$', CAD: 'C$',
  JPY: '¥', HKD: 'HK$', CNY: 'CN¥', INR: '₹', MYR: 'RM', THB: '฿', IDR: 'Rp',
}

/** Symbol, name and decimals per currency. `name` is a getter: Intl's name in the language in use, read when shown. */
export const CURRENCY_INFO = Object.fromEntries(CURRENCIES.map((c) => [c, {
  symbol: SYMBOLS[c],
  get name() { return currencyName(c) },
  decimals: 0,
}])) as Record<Currency, { symbol: string; readonly name: string; decimals: number }>

/**
 * Built-in approximate units per 1 USD. Used only until the server has fetched live rates
 * (it refreshes them daily) and the app has loaded them.
 */
export const APPROX_PER_USD: Record<Currency, number> = {
  USD: 1, SGD: 1.3, EUR: 0.92, GBP: 0.79, CHF: 0.88, AUD: 1.52, NZD: 1.66, CAD: 1.37,
  JPY: 150, HKD: 7.8, CNY: 7.2, INR: 84, MYR: 4.5, THB: 34, IDR: 15800,
}

export interface FxTable {
  /** Units of each currency per 1 USD. */
  perUsd: Record<Currency, number>
  /** Date the rates refer to (YYYY-MM-DD), or null for the built-in approximations. */
  date: string | null
  source: string
}

let live: FxTable = { perUsd: APPROX_PER_USD, date: null, source: 'Built-in approximate rates' }

/** Install the current rate table (called by the app when it loads the server's daily rates, and inside the worker). */
export function setRates(t: FxTable) {
  const ok = CURRENCIES.every((c) => Number.isFinite(t.perUsd?.[c]) && t.perUsd[c] > 0)
  live = ok ? { ...t, perUsd: { ...t.perUsd, USD: 1 } } : live
}
export const currentRates = () => live

export const isCurrency = (c: unknown): c is Currency => typeof c === 'string' && (CURRENCIES as readonly string[]).includes(c)
export const symbolOf = (c: Currency) => CURRENCY_INFO[c]?.symbol ?? `${c} `

type RateSource = Pick<Assumptions, 'baseCurrency'>

/** Units of base currency per 1 unit of `cur`, from the shared daily rate table. */
export const rateOf = (a: RateSource, cur: Currency) =>
  cur === a.baseCurrency ? 1 : live.perUsd[a.baseCurrency] / live.perUsd[cur]

/** Convert an amount in `cur` into the plan's base currency. */
export const toBase = (amount: number, cur: Currency, a: RateSource) => (cur === a.baseCurrency ? amount : amount * rateOf(a, cur))

/** Convert an amount in the plan's base currency into `cur` (e.g. for display). */
export const fromBase = (amount: number, cur: Currency, a: RateSource) => (cur === a.baseCurrency ? amount : amount / rateOf(a, cur))

/** Every currency a plan touches (besides its base): flows, one-offs, starting assets, check-ins, display, set rates. */
export function currenciesInUse(
  r: { assumptions: Pick<Assumptions, 'baseCurrency' | 'fxRates'>; flows: { currency: Currency }[]; oneOffs: { currency: Currency }[]; startAssetsInput?: { currency: Currency } },
  extra: Currency[] = [],
): Currency[] {
  const set = new Set<Currency>([
    ...r.flows.map((f) => f.currency), ...r.oneOffs.map((o) => o.currency),
    ...(r.startAssetsInput ? [r.startAssetsInput.currency] : []),
    ...(Object.keys(r.assumptions.fxRates ?? {}) as Currency[]), ...extra,
  ])
  set.delete(r.assumptions.baseCurrency)
  return CURRENCIES.filter((c) => set.has(c))
}
