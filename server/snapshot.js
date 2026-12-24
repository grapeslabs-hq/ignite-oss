// What an adviser link shows: the chosen scenarios' inputs, each one flattened (what it inherits from its parents is
// written into it, so a parent that was not chosen is not sent as such) for the visitor's browser to simulate with the
// app's own engine. Only the fields listed here leave the server: no notes (holdings, scenario descriptions), no
// check-ins, no AI opinions, nothing about the account.
import { resolveScenario } from '../src/engine/resolve.ts'

const ASSUMPTIONS = ['startDate', 'birthYear', 'horizonAge', 'inflation', 'returnRate', 'volatility', 'swr', 'compounding', 'baseCurrency', 'fxRates', 'usdPerSgd', 'spendingRule', 'stopWorkDate', 'finderTarget', 'marketModel', 'equityShare', 'followHoldings', 'taxMode', 'incomeTaxRate', 'gainsTaxRate']
const FLOW = ['name', 'category', 'kind', 'amount', 'frequency', 'currency', 'start', 'end', 'indexed', 'flexible', 'untilStopWork', 'afterStopWork', 'growth', 'taxFree']
const ONE_OFF = ['name', 'category', 'kind', 'amount', 'currency', 'date', 'indexed', 'stopWorkOffset', 'taxFree']
const HOLDING = ['name', 'assetClass', 'amount', 'currency', 'returnRate', 'volatility']

const pick = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]))
const list = (items, keys, prefix) => ({ items: items.map((x, i) => ({ id: `${prefix}${i + 1}`, ...pick(x, keys) })), removed: [] })

/** The scenarios of `workspace` named in `ids` (in the workspace's order), as standalone scenarios s1, s2, ... */
export function snapshotScenarios(workspace, ids) {
  const scenarios = Array.isArray(workspace?.scenarios) ? workspace.scenarios : []
  const out = []
  const seen = new Set() // one of each id, so a plan cannot make this do the same work many times
  for (const s of scenarios) {
    if (!ids.includes(s?.id) || seen.has(s.id)) continue
    seen.add(s.id)
    try {
      const r = resolveScenario(scenarios, s.id)
      const n = out.length + 1
      out.push({
        id: `s${n}`, name: String(s.name ?? ''), description: '', color: String(s.color ?? ''), parentId: null, createdAt: n,
        assumptions: { ...pick(r.assumptions, ASSUMPTIONS), startAssets: r.startAssetsInput.amount, startAssetsCurrency: r.startAssetsInput.currency },
        flows: list(r.flows, FLOW, 'f'),
        oneOffs: list(r.oneOffs, ONE_OFF, 'o'),
        holdings: list(r.holdings, HOLDING, 'h'),
      })
    } catch { /* a scenario the engine cannot read is not shown */ }
  }
  return out
}
