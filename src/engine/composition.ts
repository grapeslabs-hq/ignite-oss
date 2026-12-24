import type { Assumptions, AssetClass, Holding } from './types.ts'
import { toBase } from './currency.ts'
import { CLASSES, CLASS_ORDER, correlation } from './marketAssumptions.ts'
import { t } from '../i18n.ts'
import { listText, pctText } from './text.ts'

export interface EstimateRow {
  assetClass: AssetClass
  /** Share of the portfolio (0-1). */
  share: number
  /** Nominal return and volatility assumed for this class (share-weighted when holdings override them). */
  returnRate: number
  volatility: number
  /** Share of the portfolio's variance this class contributes (sums to 1). */
  riskShare: number
}

export type FlagId = 'concentration' | 'currency' | 'fatTails' | 'illiquid' | 'lowGrowth'
export interface Flag { id: FlagId; text: string }

export interface Estimate {
  /** Nominal, to match Assumptions.returnRate. */
  returnRate: number
  volatility: number
  /** What volatility would be if everything moved together (weighted average). */
  undiversifiedVolatility: number
  total: number
  rows: EstimateRow[]
  flags: Flag[]
}

export const FLAG_THRESHOLDS = { singleStock: 0.1, foreignCurrency: 0.15, crypto: 0.05, illiquid: 0.2, lowGrowth: 0.25 }

/**
 * Turn holdings into a planning return and volatility. Pure; recomputed on every edit.
 * Returns null when there is nothing (or nothing positive) to estimate from.
 */
export function estimateFromHoldings(holdings: Holding[], a: Pick<Assumptions, 'baseCurrency' | 'inflation' | 'fxRates' | 'usdPerSgd'>): Estimate | null {
  const items = holdings
    .map((h) => ({ h, v: toBase(h.amount, h.currency, a as Assumptions) }))
    .filter((x) => x.v > 0)
  const total = items.reduce((s, x) => s + x.v, 0)
  if (!items.length || total <= 0) return null
  const w = items.map((x) => x.v / total)
  const mu = items.map(({ h }) => h.returnRate ?? (1 + CLASSES[h.assetClass].real) * (1 + a.inflation) - 1)
  const sd = items.map(({ h }) => h.volatility ?? CLASSES[h.assetClass].vol)

  // Covariance contribution of holding i: w_i * sum_j w_j sd_i sd_j rho_ij
  const marginal = items.map((x, i) => {
    let s = 0
    for (let j = 0; j < items.length; j++) s += w[j] * sd[i] * sd[j] * correlation(x.h.assetClass, items[j].h.assetClass, i === j)
    return w[i] * s
  })
  const variance = marginal.reduce((s, x) => s + x, 0)
  const volatility = Math.sqrt(Math.max(0, variance))
  const returnRate = w.reduce((s, wi, i) => s + wi * mu[i], 0)
  const undiversifiedVolatility = w.reduce((s, wi, i) => s + wi * sd[i], 0)

  const rows: EstimateRow[] = CLASS_ORDER.flatMap((c) => {
    const idx = items.map((x, i) => (x.h.assetClass === c ? i : -1)).filter((i) => i >= 0)
    if (!idx.length) return []
    const share = idx.reduce((s, i) => s + w[i], 0)
    return [{
      assetClass: c, share,
      returnRate: idx.reduce((s, i) => s + w[i] * mu[i], 0) / share,
      volatility: idx.reduce((s, i) => s + w[i] * sd[i], 0) / share,
      riskShare: variance > 0 ? idx.reduce((s, i) => s + marginal[i], 0) / variance : share,
    }]
  })

  const flags: Flag[] = []
  const row = (c: AssetClass) => rows.find((r) => r.assetClass === c)
  const stock = row('singleStock')
  if (stock && stock.share > FLAG_THRESHOLDS.singleStock) {
    flags.push({ id: 'concentration', text: t('composition.flag.concentration', { pct: pctText(stock.share) }) })
  }
  const foreign = items.filter((x) => x.h.currency !== a.baseCurrency)
  const foreignShare = foreign.reduce((s, x) => s + x.v, 0) / total
  if (foreignShare > FLAG_THRESHOLDS.foreignCurrency) {
    const cur = listText([...new Set(foreign.map((x) => x.h.currency))])
    flags.push({ id: 'currency', text: t('composition.flag.currency', { pct: pctText(foreignShare), currencies: cur, base: a.baseCurrency }) })
  }
  const crypto = row('crypto')
  if (crypto && crypto.share > FLAG_THRESHOLDS.crypto) {
    flags.push({ id: 'fatTails', text: t('composition.flag.fat_tails', { pct: pctText(crypto.share), risk: pctText(crypto.riskShare) }) })
  }
  const illiquidShare = rows.filter((r) => CLASSES[r.assetClass].illiquid).reduce((s, r) => s + r.share, 0)
  if (illiquidShare > FLAG_THRESHOLDS.illiquid) {
    flags.push({ id: 'illiquid', text: t('composition.flag.illiquid', { pct: pctText(illiquidShare) }) })
  }
  const low = (row('cash')?.share ?? 0) + (row('govBonds')?.share ?? 0)
  if (low > FLAG_THRESHOLDS.lowGrowth) {
    flags.push({ id: 'lowGrowth', text: t('composition.flag.low_growth', { pct: pctText(low) }) })
  }
  return { returnRate, volatility, undiversifiedVolatility, total, rows, flags }
}

/** A stable hash of what an opinion was based on: classes, shares (to the nearest percent) and notes. */
export function holdingsHash(holdings: Holding[], a: Pick<Assumptions, 'baseCurrency' | 'inflation' | 'fxRates' | 'usdPerSgd'>): string {
  const items = holdings.map((h) => ({ h, v: toBase(h.amount, h.currency, a as Assumptions) }))
  const total = items.reduce((s, x) => s + x.v, 0) || 1
  const key = items
    .map(({ h, v }) => `${h.assetClass}:${Math.round((v / total) * 100)}:${h.notes ?? ''}:${h.returnRate ?? ''}:${h.volatility ?? ''}`)
    .sort()
    .join('|')
  let x = 5381
  for (let i = 0; i < key.length; i++) x = ((x << 5) + x + key.charCodeAt(i)) | 0
  return (x >>> 0).toString(36)
}

/** Share of the portfolio in classes with fat tails (single stocks and crypto). */
export function concentratedShare(est: Estimate | null): number {
  if (!est) return 0
  return est.rows.filter((r) => r.assetClass === 'singleStock' || r.assetClass === 'crypto').reduce((s, r) => s + r.share, 0)
}
