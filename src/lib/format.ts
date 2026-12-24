import { useCallback } from 'react'
import { useStore } from '../state/store.ts'
import { useActive } from '../state/derived.ts'
import { fromBase, symbolOf } from '../engine/currency.ts'
import { language } from '../i18n.ts'
import type { Currency } from '../engine/types.ts'
export { fmtYm, monthShort } from '../engine/simulate.ts'

// Numbers, money, percentages and dates in the language in use (src/i18n.ts), always with Intl, never by hand.
// The minus sign is the typographic one (−) in every language, as before.

const cache = new Map<string, Intl.NumberFormat>()
function nf(opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = language() + JSON.stringify(opts)
  let f = cache.get(key)
  if (!f) { f = new Intl.NumberFormat(language(), opts); cache.set(key, f) }
  return f
}
const minus = (s: string) => s.replace(/-(?=[\d\s  ]*\d)/, '−')
/** Fewer decimals as numbers grow: 1.25M, 12.5M, 125k. */
const compactDigits = (abs: number) => (abs >= 1e9 ? 2 : abs >= 1e7 ? 1 : abs >= 1e6 ? 2 : abs >= 1e4 ? 0 : abs >= 1e3 ? 1 : 0)

/** A short number for tight places and chart axes: 12k, 1.2M (German: 12.000, 1,2 Mio.). */
export function compact(v: number) {
  const abs = Math.abs(v)
  return (v < 0 && Math.round(abs) !== 0 ? '−' : '') + nf({ notation: 'compact', maximumFractionDigits: compactDigits(abs) }).format(abs)
}

/** A number with grouping and `digits` decimals. */
export const full = (v: number, digits = 0) =>
  (v < 0 && Number(Math.abs(v).toFixed(digits)) !== 0 ? '−' : '') + nf({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(v))

/** A share (0.075) as a percentage: 7.5% (German: 7,5 %). */
export const pct = (v: number, digits = 1) =>
  minus(nf({ style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v))

/** Any other number in the language in use (Intl.NumberFormat options; years: { useGrouping: false }). */
export const num = (v: number, opts: Intl.NumberFormatOptions = {}) => minus(nf(opts).format(v))

/**
 * An amount in currency `code`, placed and separated the way the language writes money, with Ignite's own unambiguous
 * symbol (S$, US$, CHF) instead of Intl's, which can be a bare "$". `compact`: 1.2M style; `sign`: + on gains.
 */
export function formatMoney(v: number, code: Currency, opts: { compact?: boolean; sign?: boolean; symbol?: boolean; digits?: number } = {}) {
  const abs = Math.abs(v)
  const digits = opts.digits ?? 0
  const prefix = v < -0.5 ? '−' : opts.sign && v > 0.5 ? '+' : ''
  if (opts.symbol === false) return prefix + (opts.compact ? compact(abs) : full(abs, digits))
  const f = nf(opts.compact
    ? { style: 'currency', currency: code, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: compactDigits(abs) }
    : { style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits })
  const own = symbolOf(code).trim()
  return prefix + f.formatToParts(abs).map((p) => (p.type === 'currency' ? own : p.value)).join('')
}

/**
 * A short amount with a symbol given as text (charts get the display currency's symbol as a prop): placed and separated
 * the way the language writes money, like formatMoney(..., { compact: true }). A negative amount gets −.
 */
export function compactMoney(v: number, symbol: string) {
  const abs = Math.abs(v)
  const parts = nf({ style: 'currency', currency: 'USD', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: compactDigits(abs) }).formatToParts(abs)
  return (v < 0 && Math.round(abs) !== 0 ? '−' : '') + parts.map((p) => (p.type === 'currency' ? symbol.trim() : p.value)).join('')
}

/** A date (Date, timestamp or 'YYYY-MM-DD') in the language in use; `opts` as for Intl.DateTimeFormat. */
export function formatDate(d: Date | number | string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const date = typeof d === 'string' ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00` : d) : new Date(d)
  return new Intl.DateTimeFormat(language(), opts).format(date)
}

/** A list joined the way the language joins lists: "a, b and c". */
export const list = (items: string[], type: Intl.ListFormatType = 'conjunction') => new Intl.ListFormat(language(), { style: 'long', type }).format(items)

/** Money formatter bound to the active display currency. Input is always in base currency. */
export function useMoney() {
  const display = useStore((s) => s.ws.displayCurrency)
  const a = useActive().assumptions
  const conv = useCallback((v: number) => fromBase(v, display, a), [a, display])
  const money = useCallback(
    (v: number, opts: { compact?: boolean; sign?: boolean; symbol?: boolean } = {}) => formatMoney(conv(v), display, opts),
    [conv, display],
  )
  return { money, conv, display, symbol: symbolOf(display) }
}
