// The plan score as the browser computes it, for the monthly check-in email: the app's own engine (src/engine) on the
// saved plan, with the same exchange rates and switches. Runs in a worker thread (computeScore), so 400 simulated
// markets do not hold up requests. server/score.test.js holds it to the browser's numbers.
import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { analyse } from '../src/engine/analysis.ts'
import { setRates } from '../src/engine/currency.ts'
import { resolveScenario } from '../src/engine/resolve.ts'
import { scoreOf, untested } from '../src/engine/score.ts'
import { horizonMonths, yearOneSpend } from '../src/engine/simulate.ts'
import { trackSummary } from '../src/engine/goals.ts'

/** The plan a what-if belongs to (the scenario itself when it has no parent), with every step down to the scenario. */
function chain(scenarios, id) {
  const out = []
  for (let s = scenarios.find((x) => x.id === id); s && !out.includes(s); s = scenarios.find((x) => x.id === s.parentId)) out.unshift(s)
  return out
}

/** The plan the email is about: the top one of what the person has open, so switching what-ifs does not change it. */
export function checkinScenario(workspace) {
  const scenarios = workspace?.scenarios ?? []
  const open = chain(scenarios, workspace?.activeId)
  return open[0] ?? scenarios.find((s) => !s.parentId) ?? scenarios[0] ?? null
}

/** No person's plan is longer than this; a typed-in horizon age of a million is. */
const MAX_MONTHS = 200 * 12

/**
 * { score, success, horizonAge, inputs, plan } of scenario `id`, as the Overview shows it.
 * `inputs`: the main things a person enters, for "what moved it"; `plan`: a hash that changes when anything entered does.
 * With `track` ({ actuals, goals }): `track` too, what the email says about Track (src/engine/goals.ts trackSummary), or
 * `trackFailed: true` when that part could not be worked out, so the email goes without it.
 */
export function scorePlan({ scenarios, id, fx, withSwr, track }) {
  if (fx) setRates(fx)
  const r = resolveScenario(scenarios, id)
  const a = r.assumptions
  // The simulation's memory grows with the horizon, and this thread shares the server's container.
  if (!(horizonMonths(a) <= MAX_MONTHS)) throw new Error('horizon too long to score')
  const an = analyse(r)
  const { score } = scoreOf(a, { sim: an.sim, lifestyle: an.lifestyle, mc: { success: an.mc.success, bandsReal: an.mc.bandsReal } }, withSwr)
  let summary
  let trackFailed
  if (track) {
    try { summary = trackSummary(r, Array.isArray(track.actuals) ? track.actuals : [], Array.isArray(track.goals) ? track.goals : []) } catch { trackFailed = true }
  }
  return {
    ...(summary && { track: summary }),
    ...(trackFailed && { trackFailed }),
    score,
    // No recurring spending yet: the email says so instead of a perfect score, as the Overview does.
    ...(untested(an.sim, an.mc.success) && { untested: true }),
    success: an.mc.success,
    horizonAge: a.horizonAge,
    inputs: {
      currency: a.baseCurrency,
      assets: a.startAssets,
      spending: yearOneSpend(r).monthly,
      returnRate: a.returnRate,
      inflation: a.inflation,
      horizonAge: a.horizonAge,
      stopWorkDate: a.stopWorkDate ?? null,
      startDate: a.startDate,
    },
    plan: createHash('sha256').update(JSON.stringify(chain(scenarios, id).map((s) => [s.assumptions, s.flows, s.oneOffs, s.holdings]))).digest('base64url'),
  }
}

/** scorePlan in its own thread, stopped after `timeoutMs`. */
export function computeScore(input, { timeoutMs = 60_000 } = {}) {
  return new Promise((ok, fail) => {
    const worker = new Worker(new URL('./score-worker.js', import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 192 } })
    const timer = setTimeout(() => { void worker.terminate(); fail(new Error('the score took too long')) }, timeoutMs)
    const done = (f, v) => { clearTimeout(timer); f(v) }
    worker.once('message', (m) => done(ok, m))
    worker.once('error', (e) => done(fail, e))
    worker.once('exit', (code) => done(fail, new Error(`the score worker ended (${code}) without an answer`)))
  })
}
