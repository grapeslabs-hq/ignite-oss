import type { AssetClass } from './types.ts'
import { t } from '../i18n.ts'

/**
 * Long-term planning assumptions by asset class, used to turn a list of holdings into a suggested return and volatility.
 *
 * READ THIS BEFORE TRUSTING THE NUMBERS. These are deliberately conservative, rounded PLANNING PLACEHOLDERS, set by the
 * author from general knowledge of long-run history and published capital-market-assumption ranges (large asset managers
 * and pension consultants publish such tables each year, with equities at roughly 4-6% real, government bonds 0-2% real,
 * cash 0-1% real). They are NOT a forecast and have not been reviewed against a specific publication. Review date: 2026-11.
 * Update `ASSUMPTIONS_REVIEWED` whenever the table is revisited; the app shows the date next to the table.
 *
 * Two principles hold whatever the values: single stocks and crypto get NO extra expected return for their extra risk,
 * so concentration is never rewarded by the tool; and when in doubt a number is lower, not higher.
 *
 * Returns are REAL (after inflation); the estimator adds the plan's own inflation to get a nominal return.
 * Volatility is the annual standard deviation of the class.
 *
 * Correlation: a small factor model, so the implied matrix is symmetric and positive semi-definite by construction.
 * Each class loads on four common factors (equity market, interest rates, real assets, speculative appetite), plus a
 * class-specific factor shared by holdings of the same class, plus holding-specific noise.
 *   corr(different classes) = loadings . loadings
 *   corr(two holdings of one class) = loadings . loadings + classSpecific^2
 */
export const ASSUMPTIONS_REVIEWED = '2026-11'

export interface ClassAssumption {
  label: string
  examples: string
  /** Real (after-inflation) expected return per year. */
  real: number
  vol: number
  /** Loadings on [equity, rates, realAssets, speculative]. */
  load: [number, number, number, number]
  /** Class-specific factor loading: how alike two holdings of this class are beyond the common factors. */
  shared: number
  /** Illiquid: can't be sold quickly. */
  illiquid?: boolean
  /** The user should set their own return for this class. */
  setByUser?: boolean
  color: string
  /** Example text for the notes box, specific to this type (placeholder only). */
  notesHint: string
}

// label, examples and notesHint are getters: read when shown, in the language in use (not when this module loads).
export const CLASSES: Record<AssetClass, ClassAssumption> = {
  cash: {
    real: 0.005, vol: 0.01, load: [0, 0.05, 0, 0], shared: 0.9, color: '#9aa3b2',
    get label() { return t('asset.cash.label') },
    get examples() { return t('asset.cash.examples') },
    get notesHint() { return t('asset.cash.notes_hint') },
  },
  govBonds: {
    real: 0.015, vol: 0.06, load: [0.1, 0.9, 0, 0], shared: 0.4, color: '#338ced',
    get label() { return t('asset.gov_bonds.label') },
    get examples() { return t('asset.gov_bonds.examples') },
    get notesHint() { return t('asset.gov_bonds.notes_hint') },
  },
  corpBonds: {
    real: 0.025, vol: 0.08, load: [0.35, 0.75, 0, 0], shared: 0.5, color: '#5fb3f5',
    get label() { return t('asset.corp_bonds.label') },
    get examples() { return t('asset.corp_bonds.examples') },
    get notesHint() { return t('asset.corp_bonds.notes_hint') },
  },
  globalEquity: {
    real: 0.045, vol: 0.16, load: [0.97, 0, 0.1, 0.1], shared: 0.15, color: '#e76624',
    get label() { return t('asset.global_equity.label') },
    get examples() { return t('asset.global_equity.examples') },
    get notesHint() { return t('asset.global_equity.notes_hint') },
  },
  regionalEquity: {
    real: 0.045, vol: 0.19, load: [0.9, 0, 0.1, 0.1], shared: 0.35, color: '#fb923c',
    get label() { return t('asset.regional_equity.label') },
    get examples() { return t('asset.regional_equity.examples') },
    get notesHint() { return t('asset.regional_equity.notes_hint') },
  },
  singleEtf: {
    real: 0.04, vol: 0.22, load: [0.85, 0, 0.1, 0.15], shared: 0.4, color: '#f0a35e',
    get label() { return t('asset.single_etf.label') },
    get examples() { return t('asset.single_etf.examples') },
    get notesHint() { return t('asset.single_etf.notes_hint') },
  },
  singleStock: {
    real: 0.045, vol: 0.35, load: [0.65, 0, 0.05, 0.15], shared: 0.2, color: '#f0716b',
    get label() { return t('asset.single_stock.label') },
    get examples() { return t('asset.single_stock.examples') },
    get notesHint() { return t('asset.single_stock.notes_hint') },
  },
  property: {
    real: 0.035, vol: 0.14, load: [0.55, 0.2, 0.5, 0], shared: 0.4, illiquid: true, color: '#2fc58f',
    get label() { return t('asset.property.label') },
    get examples() { return t('asset.property.examples') },
    get notesHint() { return t('asset.property.notes_hint') },
  },
  commodities: {
    real: 0.01, vol: 0.17, load: [0.05, 0.1, 0.6, 0], shared: 0.5, color: '#fbb315',
    get label() { return t('asset.commodities.label') },
    get examples() { return t('asset.commodities.examples') },
    get notesHint() { return t('asset.commodities.notes_hint') },
  },
  crypto: {
    real: 0.03, vol: 0.7, load: [0.3, 0, 0, 0.7], shared: 0.5, color: '#9887ef',
    get label() { return t('asset.crypto.label') },
    get examples() { return t('asset.crypto.examples') },
    get notesHint() { return t('asset.crypto.notes_hint') },
  },
  private: {
    real: 0.055, vol: 0.28, load: [0.7, 0, 0.2, 0.1], shared: 0.3, illiquid: true, color: '#d452b0',
    get label() { return t('asset.private.label') },
    get examples() { return t('asset.private.examples') },
    get notesHint() { return t('asset.private.notes_hint') },
  },
  hedgeFund: {
    real: 0.03, vol: 0.1, load: [0.4, 0.1, 0.1, 0.15], shared: 0.5, illiquid: true, color: '#2dd4bf',
    get label() { return t('asset.hedge_fund.label') },
    get examples() { return t('asset.hedge_fund.examples') },
    get notesHint() { return t('asset.hedge_fund.notes_hint') },
  },
  fixedRateFund: {
    real: 0.015, vol: 0, load: [0, 0, 0, 0], shared: 0, setByUser: true, color: '#7d8bb0',
    get label() { return t('asset.fixed_rate_fund.label') },
    get examples() { return t('asset.fixed_rate_fund.examples') },
    get notesHint() { return t('asset.fixed_rate_fund.notes_hint') },
  },
  other: {
    real: 0.03, vol: 0.2, load: [0.5, 0, 0.2, 0], shared: 0.4, setByUser: true, color: '#6b7280',
    get label() { return t('asset.other.label') },
    get examples() { return t('asset.other.examples') },
    get notesHint() { return t('asset.other.notes_hint') },
  },
}

export const CLASS_ORDER: AssetClass[] = ['globalEquity', 'regionalEquity', 'singleEtf', 'singleStock', 'govBonds', 'corpBonds', 'cash', 'property', 'commodities', 'crypto', 'private', 'hedgeFund', 'fixedRateFund', 'other']

/** Correlation between two holdings given their classes. Two distinct holdings of one class share the class factor. */
export function correlation(a: AssetClass, b: AssetClass, sameHolding = false): number {
  if (sameHolding) return 1
  const x = CLASSES[a]
  const y = CLASSES[b]
  let dot = 0
  for (let k = 0; k < 4; k++) dot += x.load[k] * y.load[k]
  if (a === b) dot += x.shared * x.shared
  return Math.min(1, dot)
}
