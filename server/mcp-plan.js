// What the AI assistant's tools work out about a person's plan (server/mcp.js): the app's own engine
// (src/engine) on the saved plan, with the same exchange rates and switches as the Overview and the check-in email
// (server/score.js). Pure: it gets the plan and answers; no files, no network. Heavy ones run in a worker thread
// (server/mcp-worker.js), so 400 simulated markets do not hold up requests. Only the person's OWN plan; a
// partner's shared plan is never read here.
//
// Amounts are in the plan's base currency (`currency`), "today's money" unless a name says nominal.
import { analyse } from '../src/engine/analysis.ts'
import { setRates } from '../src/engine/currency.ts'
import { DEFAULT_TARGET, ROBUST, findStopWorkDate } from '../src/engine/finder.ts'
import { compareActuals } from '../src/engine/tracking.ts'
import { goalProgress, trackSummary } from '../src/engine/goals.ts'
import { chainOf, overrideCount, resolveScenario } from '../src/engine/resolve.ts'
import { scoreOf } from '../src/engine/score.ts'
import { horizonMonths, simulate, yearOneSpend } from '../src/engine/simulate.ts'
import { CONCENTRATED_SHOCK, SHOCKS, historicalReplays, shock } from '../src/engine/stress.ts'
import { concentratedShare } from '../src/engine/composition.ts'

/** No person's plan is longer than this; a typed-in horizon age of a million is. */
const MAX_MONTHS = 200 * 12
export const MAX_COMPARE = 4
export const DISCLAIMER = 'Not financial advice: a model of the future from the numbers in this plan, not a forecast or a guarantee.'

export class PlanToolError extends Error {}

const round = (n, digits = 0) => (Number.isFinite(n) ? Math.round(n * 10 ** digits) / 10 ** digits : null)
const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max)
const scenariosOf = (workspace) => (Array.isArray(workspace?.scenarios) ? workspace.scenarios.filter((s) => s && typeof s === 'object' && typeof s.id === 'string') : [])

/** The resolved scenario `id` (default: the one the person has open), or a PlanToolError that says what to do. */
function resolved(workspace, id) {
  const scenarios = scenariosOf(workspace)
  if (!scenarios.length) throw new PlanToolError('There is no plan yet. Open Ignite once and set one up.')
  const want = id ?? (scenarios.some((s) => s.id === workspace.activeId) ? workspace.activeId : scenarios[0].id)
  if (!scenarios.some((s) => s.id === want)) throw new PlanToolError('There is no plan or what-if with that id. Call get_plan for the list.')
  const r = resolveScenario(scenarios, want)
  if (!(horizonMonths(r.assumptions) <= MAX_MONTHS)) throw new PlanToolError('This plan runs too far into the future to work out.')
  return r
}

const origin = (r, key) => r.assumptionOrigin[key] ?? 'inherited'
const firstYear = (r) => {
  const spend = yearOneSpend(r).monthly
  const row = simulate(r, { lean: true }).years[0]
  return { spendMonthly: round(spend), incomeMonthly: row ? round(row.recurringIncome / 12) : null }
}
const inputsOf = (r) => {
  const a = r.assumptions
  const { spendMonthly, incomeMonthly } = firstYear(r)
  return {
    currency: a.baseCurrency, startDate: a.startDate, startAssets: round(a.startAssets), birthYear: a.birthYear, startAge: Number(a.startDate.slice(0, 4)) - a.birthYear,
    stopWorkDate: a.stopWorkDate ?? null, horizonAge: a.horizonAge, monthlySpendFirstYear: spendMonthly, monthlyIncomeFirstYear: incomeMonthly,
    returnRate: a.returnRate, inflation: a.inflation, volatility: a.volatility, withdrawalRate: a.swr,
  }
}

/** get_plan: the person's plan and what-ifs, with their main inputs. */
function getPlan(workspace) {
  const scenarios = scenariosOf(workspace)
  const shown = scenarios.slice(0, 30)
  return {
    data: {
      displayCurrency: workspace?.displayCurrency ?? null,
      openScenarioId: scenarios.some((s) => s.id === workspace?.activeId) ? workspace.activeId : (scenarios[0]?.id ?? null),
      scenarios: shown.map((s) => {
        let inputs = null
        try { inputs = inputsOf(resolveScenario(scenarios, s.id)) } catch { /* a damaged scenario is listed without numbers */ }
        return {
          id: s.id, name: text(s.name, 80), description: text(s.description, 200), parentId: s.parentId ?? null, isExample: s.example === true,
          changesFromParent: s.parentId ? overrideCount(s) : null,
          inputs,
        }
      }),
      ...(scenarios.length > shown.length && { truncated: true }),
    },
    text: scenarios.length ? `${scenarios.length} plan${scenarios.length === 1 ? '' : 's'} and what-ifs; ids and main inputs are in the data.` : 'There is no plan yet.',
  }
}

/** get_scenario: one scenario resolved through its parents, with where each value comes from. */
function getScenario(workspace, { scenarioId }) {
  const scenarios = scenariosOf(workspace)
  const r = resolved(workspace, scenarioId)
  const a = r.assumptions
  const keys = ['startDate', 'startAssets', 'birthYear', 'horizonAge', 'inflation', 'returnRate', 'volatility', 'swr', 'baseCurrency', 'stopWorkDate', 'spendingRule', 'marketModel', 'taxMode']
  const flow = (f) => ({ name: text(f.name, 80), category: text(f.category, 40), kind: f.kind, amount: f.amount, frequency: f.frequency, currency: f.currency, start: f.start ?? null, end: f.end ?? null, indexed: f.indexed === true, from: f.origin })
  const oneOff = (o) => ({ name: text(o.name, 80), category: text(o.category, 40), kind: o.kind, amount: o.amount, currency: o.currency, date: o.date, indexed: o.indexed === true, from: o.origin })
  const holding = (h) => ({ name: text(h.name, 80), assetClass: h.assetClass, amount: h.amount, currency: h.currency, from: h.origin })
  const data = {
    id: r.scenario.id, name: text(r.scenario.name, 80), description: text(r.scenario.description, 300),
    parents: chainOf(scenarios, r.scenario.id).slice(0, -1).map((s) => ({ id: s.id, name: text(s.name, 80) })),
    assumptions: Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, { value: a[k], from: origin(r, k) }])),
    recurring: r.flows.slice(0, 100).map(flow), oneOffs: r.oneOffs.slice(0, 50).map(oneOff), holdings: r.holdings.slice(0, 50).map(holding),
    removedFromParent: { recurring: r.removedFlows.length, oneOffs: r.removedOneOffs.length, holdings: r.removedHoldings.length },
    ...(r.flows.length > 100 || r.oneOffs.length > 50 || r.holdings.length > 50 ? { truncated: true } : {}),
  }
  return { data, text: `${data.name}: ${r.flows.length} recurring items, ${r.oneOffs.length} one-offs, ${r.holdings.length} holdings. "from" says if a value is the scenario's own, overridden from its parent, or inherited.` }
}

/** Ages for the balance table: the start, every fifth year, and the last year of the plan. */
function sampleBands(bandsReal, birthYear) {
  const rows = bandsReal.map((b) => ({ age: b.year - birthYear, year: b.year, median: round(b.p50), p10: round(b.p10), p90: round(b.p90) }))
  const last = rows.length - 1
  return rows.filter((_, i) => i === 0 || i === last || (rows[i].age % 5 === 0))
}

function projection(r, { withSwr }) {
  const a = r.assumptions
  const an = analyse(r)
  const { score, label } = scoreOf(a, { sim: an.sim, lifestyle: an.lifestyle, mc: { success: an.mc.success, bandsReal: an.mc.bandsReal } }, withSwr)
  return { a, an, score, label }
}

/** run_projection: the headline numbers of the Overview for a scenario. */
function runProjection(workspace, { scenarioId }, { withSwr }) {
  const r = resolved(workspace, scenarioId)
  const { a, an, score, label } = projection(r, { withSwr })
  const success = an.mc.success
  const lastsUntil = an.sim.depletedAge
  const data = {
    scenario: { id: r.scenario.id, name: text(r.scenario.name, 80) }, currency: a.baseCurrency, simulatedMarkets: an.mc.runs,
    successRate: round(success, 3), successPercent: round(success * 100), robust: success >= ROBUST,
    moneyRunsOutAtAge: lastsUntil, moneyLastsPastHorizon: an.sim.depletedAt === null, horizonAge: a.horizonAge,
    planScore: { score, label },
    monthlySpendTodaysMoney: round(an.spendMonthly), sustainableMonthlySpendTodaysMoney: round(an.sustainableMonthly), fireNumber: round(an.fireNumber), fiRatio: round(an.fiRatio, 3),
    balanceTodaysMoney: sampleBands(an.mc.bandsReal, a.birthYear),
    assumptions: { returnRate: a.returnRate, inflation: a.inflation, volatility: a.volatility, withdrawalRate: a.swr },
    disclaimer: DISCLAIMER,
  }
  return {
    data,
    text: `${data.scenario.name}: the plan survives in ${data.successPercent}% of ${data.simulatedMarkets} simulated markets; ${lastsUntil === null ? `the money lasts past age ${a.horizonAge} in the average market` : `in the average market the money runs out at ${lastsUntil}`}. Plan score ${score}/10 (${label}). ${DISCLAIMER}`,
  }
}

/** compare_scenarios: the same measures for two to four scenarios side by side. */
function compareScenarios(workspace, { scenarioIds }, { withSwr }) {
  if (new Set(scenarioIds).size !== scenarioIds.length) throw new PlanToolError('Each id is named once.')
  const rows = scenarioIds.map((id) => {
    const r = resolved(workspace, id)
    const { a, an, score, label } = projection(r, { withSwr })
    const last = an.mc.bandsReal[an.mc.bandsReal.length - 1]
    return {
      id: r.scenario.id, name: text(r.scenario.name, 80), currency: a.baseCurrency, successPercent: round(an.mc.success * 100), moneyRunsOutAtAge: an.sim.depletedAge,
      planScore: { score, label }, monthlySpendTodaysMoney: round(an.spendMonthly), sustainableMonthlySpendTodaysMoney: round(an.sustainableMonthly),
      stopWorkDate: a.stopWorkDate ?? null, startAssets: round(a.startAssets), medianBalanceAtHorizonTodaysMoney: last ? round(last.p50) : null,
    }
  })
  return { data: { scenarios: rows, disclaimer: DISCLAIMER }, text: `${rows.map((x) => `${x.name}: ${x.successPercent}%`).join('; ')} survive in simulated markets. ${DISCLAIMER}` }
}

/** find_retirement_date: the earliest month to stop work that meets the target, as the Plan page's finder works it out. */
function findRetirementDate(workspace, { scenarioId, targetSuccessPercent, latestAge }) {
  const r = resolved(workspace, scenarioId)
  const target = targetSuccessPercent === undefined ? (r.assumptions.finderTarget ?? DEFAULT_TARGET) : { kind: 'success', min: targetSuccessPercent / 100 }
  const result = findStopWorkDate(r, target, { capAge: latestAge ?? 70 })
  const a = r.assumptions
  const point = result.earliest && { date: result.earliest.date, age: result.earliest.age, successPercent: round(result.earliest.success * 100), moneyLastsPastHorizon: result.earliest.lasts, sustainableMonthlySpendTodaysMoney: round(result.earliest.sustainableMonthly) }
  const data = {
    scenario: { id: r.scenario.id, name: text(r.scenario.name, 80) }, status: result.status, currency: a.baseCurrency,
    target: target.kind === 'success' ? { kind: 'success', percent: round(target.min * 100) } : { kind: 'deterministic' }, searchedUpToAge: result.capAge,
    currentStopWorkDate: a.stopWorkDate ?? null, earliest: point, monthsFromCurrentStopDate: result.deltaMonths, disclaimer: DISCLAIMER,
  }
  const words = result.status === 'unreachable' ? `No month up to age ${result.capAge} meets the target.` : result.status === 'already' ? 'The plan already meets the target from its start.' : `The earliest month that meets the target is ${point.date}, at age ${point.age}.`
  return { data, text: `${words} ${DISCLAIMER}` }
}

/** stress_test: the Stress page's shocks and its historical replays for a scenario. */
function stressTest(workspace, { scenarioId }) {
  const r = resolved(workspace, scenarioId)
  const list = [...SHOCKS, ...(concentratedShare(r.estimate) > 0.02 ? [CONCENTRATED_SHOCK] : [])]
  const shocks = list.map((s) => {
    const { sim } = shock(r, s.kind)
    return { kind: s.kind, title: s.title, moneyLastsPastHorizon: sim.depletedAt === null, moneyRunsOutAtAge: sim.depletedAge, endBalanceTodaysMoney: round(sim.endReal) }
  })
  const history = historicalReplays(r)
  const data = {
    scenario: { id: r.scenario.id, name: text(r.scenario.name, 80) }, currency: r.assumptions.baseCurrency, shocks,
    historicalReplays: { startYearsTested: history.counted, survived: history.survived, survivedPercent: history.counted ? round((history.survived / history.counted) * 100) : null },
    disclaimer: DISCLAIMER,
  }
  const failed = shocks.filter((s) => !s.moneyLastsPastHorizon).length
  return { data, text: `${shocks.length - failed} of ${shocks.length} shocks leave money past the horizon; ${history.survived} of ${history.counted} historical starting years survive. ${DISCLAIMER}` }
}

/** get_goal_progress: where the latest check-in stands against the plan, and each goal. */
function getGoalProgress(workspace, { scenarioId }) {
  const goals = Array.isArray(workspace?.goals) ? workspace.goals : []
  const actuals = Array.isArray(workspace?.actuals) ? workspace.actuals : []
  const r = resolved(workspace, scenarioId)
  const summary = trackSummary(r, actuals, goals)
  const tracking = compareActuals(r, actuals)
  const data = {
    currency: r.assumptions.baseCurrency, checkIns: actuals.length,
    latestCheckIn: summary.latest && { date: summary.latest.date, value: round(summary.latest.value), differenceFromPlanPercent: summary.latest.diffPct === null ? null : round(summary.latest.diffPct * 100, 1), placementInSimulatedMarketsPercent: summary.latest.placement ? round(summary.latest.placement.pct) : null },
    goals: goals.slice(0, 10).map((g) => {
      let p = null
      try { p = goalProgress(g, r, tracking, null) } catch { /* a goal that cannot be worked out is listed without progress */ }
      return { id: g.id, name: text(g.name, 80), kind: g.kind, target: g.kind === 'amount' ? { amount: g.amount, currency: g.currency, todaysMoney: g.real === true, by: g.by ?? null } : { by: g.by ?? null }, progress: p && { share: p.share === null ? null : round(p.share, 3), reachedAt: p.reachedAt, planReaches: p.planReaches } }
    }),
    disclaimer: DISCLAIMER,
  }
  return { data, text: goals.length || actuals.length ? `${actuals.length} check-ins and ${goals.length} goals.` : 'No check-ins or goals yet.' }
}

const TOOLS = {
  get_plan: (w) => getPlan(w),
  get_scenario: getScenario,
  run_projection: runProjection,
  compare_scenarios: compareScenarios,
  find_retirement_date: findRetirementDate,
  stress_test: (w, input) => stressTest(w, input),
  get_goal_progress: (w, input) => getGoalProgress(w, input),
}

/**
 * Runs one tool. `input`: { tool, args, workspace, fx, withSwr }. { data, text }, or a PlanToolError for what the person can
 * fix; any other error is a bug and is reported as one (server/mcp.js).
 */
export function runPlanTool({ tool, args = {}, workspace, fx, withSwr = false }) {
  const run = TOOLS[tool]
  if (!run) throw new PlanToolError('There is no such tool.')
  if (fx) setRates(fx)
  return run(workspace, args, { withSwr })
}
