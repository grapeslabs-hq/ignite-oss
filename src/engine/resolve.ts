import type { Assumptions, ListOverride, Origin, Resolved, Scenario } from './types.ts'
import { toBase } from './currency.ts'
import { indexToYm, ymToIndex } from './simulate.ts'
import { estimateFromHoldings } from './composition.ts'

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  startDate: '2027-01',
  startAssets: 1_000_000,
  birthYear: 1985,
  horizonAge: 95,
  inflation: 0.03,
  returnRate: 0.05,
  volatility: 0.12,
  swr: 0.035,
  compounding: 'yearly',
  baseCurrency: 'SGD',
  fxRates: {},
}

export function chainOf(scenarios: Scenario[], id: string): Scenario[] {
  const byId = new Map(scenarios.map((s) => [s.id, s]))
  const chain: Scenario[] = []
  const seen = new Set<string>()
  let cur = byId.get(id)
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    chain.unshift(cur)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return chain // root first
}

function mergeList<T extends { id: string }>(
  chain: Scenario[],
  pick: (s: Scenario) => ListOverride<T>,
): { items: (T & { origin: Origin })[]; removed: T[] } {
  let items: (T & { origin: Origin })[] = []
  let removed: T[] = []
  chain.forEach((s, depth) => {
    const isLeaf = depth === chain.length - 1
    const ov = pick(s)
    const removedIds = new Set(ov.removed)
    const kept: (T & { origin: Origin })[] = []
    for (const it of items) {
      if (removedIds.has(it.id)) {
        if (isLeaf) removed.push(it)
      } else kept.push({ ...it, origin: 'inherited' as Origin })
    }
    items = kept
    if (!isLeaf) removed = []
    for (const own of ov.items) {
      const idx = items.findIndex((i) => i.id === own.id)
      if (idx >= 0) items[idx] = { ...own, origin: isLeaf ? 'overridden' : 'inherited' }
      else items.push({ ...own, origin: isLeaf ? 'own' : 'inherited' })
    }
  })
  return { items, removed }
}

export function resolveScenario(scenarios: Scenario[], id: string): Resolved {
  const chain = chainOf(scenarios, id)
  const leaf = chain[chain.length - 1]
  const assumptions = { ...DEFAULT_ASSUMPTIONS }
  const assumptionOrigin = {} as Record<keyof Assumptions, Origin>
  ;([...Object.keys(DEFAULT_ASSUMPTIONS), 'startAssetsCurrency', 'usdPerSgd', 'spendingRule', 'stopWorkDate', 'finderTarget', 'marketModel', 'equityShare', 'followHoldings', 'taxMode', 'incomeTaxRate', 'gainsTaxRate'] as (keyof Assumptions)[]).forEach((k) => (assumptionOrigin[k] = 'inherited'))
  chain.forEach((s, depth) => {
    const isLeaf = depth === chain.length - 1
    for (const [k, v] of Object.entries(s.assumptions) as [keyof Assumptions, never][]) {
      if (v === undefined) continue
      ;(assumptions as Record<string, unknown>)[k] = v
      assumptionOrigin[k] = isLeaf ? (chain.length > 1 ? 'overridden' : 'own') : 'inherited'
    }
  })
  // Starting assets may be entered in any currency; everything downstream works in base currency.
  const startAssetsInput = { amount: assumptions.startAssets, currency: assumptions.startAssetsCurrency ?? assumptions.baseCurrency }
  assumptions.startAssets = toBase(startAssetsInput.amount, startAssetsInput.currency, assumptions)
  delete assumptions.startAssetsCurrency
  const flows = mergeList(chain, (s) => s.flows)
  const oneOffs = mergeList(chain, (s) => s.oneOffs)
  const holdings = mergeList(chain, (s) => s.holdings ?? { items: [], removed: [] })
  // With holdings, the starting pot is their sum (in base currency) and, if asked, return and volatility follow the mix.
  const estimate = holdings.items.length ? estimateFromHoldings(holdings.items, assumptions) : null
  if (estimate) {
    assumptions.startAssets = estimate.total
    startAssetsInput.amount = estimate.total
    startAssetsInput.currency = assumptions.baseCurrency
    if (assumptions.followHoldings) {
      assumptions.returnRate = estimate.returnRate
      assumptions.volatility = estimate.volatility
    }
  }
  return applyStopWork({
    scenario: leaf,
    assumptions,
    startAssetsInput,
    assumptionOrigin,
    flows: flows.items,
    oneOffs: oneOffs.items,
    removedFlows: flows.removed,
    removedOneOffs: oneOffs.removed,
    holdings: holdings.items,
    removedHoldings: holdings.removed,
    estimate,
    chain,
  })
}

/**
 * Turn "stop working" tags into ordinary dates: tagged flows end the month before `stopWorkDate`, tagged one-offs
 * land at stopWorkDate + offset. Everything downstream then sees plain dated items. Without a stopWorkDate the tags
 * do nothing, so older plans behave exactly as before. Idempotent, and used by the finder to try other dates.
 */
export function applyStopWork(r: Resolved, date?: string): Resolved {
  const stop = date ?? r.assumptions.stopWorkDate
  if (!stop) return r
  const idx = ymToIndex(stop)
  const tagged = r.flows.some((f) => f.untilStopWork || f.afterStopWork) || r.oneOffs.some((o) => o.stopWorkOffset !== undefined)
  if (!tagged && !date) return r
  return {
    ...r,
    assumptions: { ...r.assumptions, stopWorkDate: stop },
    flows: r.flows.map((f) => {
      if (f.untilStopWork) return { ...f, end: indexToYm(idx - 1) }
      if (f.afterStopWork) {
        const s = idx + f.afterStopWork.offset
        const m = f.afterStopWork.months
        return { ...f, start: indexToYm(s), ...(m && m > 0 ? { end: indexToYm(s + m - 1) } : {}) }
      }
      return f
    }),
    oneOffs: r.oneOffs.map((o) => (o.stopWorkOffset !== undefined ? { ...o, date: indexToYm(idx + o.stopWorkOffset) } : o)),
  }
}

/** Count how many things a scenario changes relative to its parent. */
export function overrideCount(s: Scenario): number {
  return (
    Object.keys(s.assumptions).length +
    s.flows.items.length +
    s.flows.removed.length +
    s.oneOffs.items.length +
    s.oneOffs.removed.length
  )
}
