// The check-in email's score is the Overview's: computed by the server (Node running the engine's TypeScript, in a
// worker thread) and by the engine as the browser app is built (through Vite), with the same rates and switches.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { checkinScenario, computeScore } from './score.js'

const fx = { perUsd: { USD: 1, EUR: 0.9, GBP: 0.78, CHF: 0.88, SGD: 1.33, HKD: 7.8, JPY: 151, CNY: 7.2, AUD: 1.5, CAD: 1.37, NZD: 1.65, INR: 84, SEK: 10.6, NOK: 11, DKK: 6.9, PLN: 4, BRL: 5.4, THB: 35, AED: 3.67, MYR: 4.5 }, date: '2026-12-15' }

test('the server and the browser engine give the same score for the same plan', async () => {
  const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'silent' })
  try {
    const [{ seedWorkspace }, { resolveScenario }, { analyse }, { scoreOf }, { setRates }] = await Promise.all(
      ['seed', 'resolve', 'analysis', 'score', 'currency'].map((m) => vite.ssrLoadModule(`/src/engine/${m}.ts`)))
    const plain = seedWorkspace().scenarios
    // Another plan that takes the engine's other roads: historical markets, a spending rule, taxes as a rate, currencies.
    const other = structuredClone(plain)
    Object.assign(other[0].assumptions, { marketModel: 'bootstrap', spendingRule: { kind: 'guardrails', cut: 0.25, trigger: 0.15 }, taxMode: 'rate', incomeTaxRate: 0.1, gainsTaxRate: 0.05, stopWorkDate: '2029-06', startAssetsCurrency: 'EUR', startAssets: 1_900_000 })
    other[0].flows.items.push({ id: 'x1', name: 'Flat abroad', category: 'Housing', kind: 'expense', amount: 900, frequency: 'monthly', currency: 'GBP', indexed: true })

    setRates(fx) // the browser's rates, from /api/fx
    for (const scenarios of [plain, other]) {
      for (const s of scenarios) {
        for (const withSwr of [true, false]) {
          // src/views/Overview.tsx
          const r = resolveScenario(scenarios, s.id)
          const an = analyse(r)
          const shown = scoreOf(r.assumptions, { sim: an.sim, lifestyle: an.lifestyle, mc: { success: an.mc.success, bandsReal: an.mcReal.bands } }, withSwr)
          const server = await computeScore({ scenarios, id: s.id, fx, withSwr })
          assert.equal(server.score, shown.score, `${s.name}, withSwr ${withSwr}`)
          assert.equal(server.success, an.mc.success)
          assert.equal(server.inputs.assets, r.assumptions.startAssets)
        }
      }
    }
  } finally {
    await vite.close()
  }
})

test('the email is about the top plan of what the person has open', () => {
  const scenarios = [{ id: 'a', parentId: null }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }, { id: 'd', parentId: null }]
  assert.equal(checkinScenario({ scenarios, activeId: 'c' }).id, 'a')
  assert.equal(checkinScenario({ scenarios, activeId: 'd' }).id, 'd')
  assert.equal(checkinScenario({ scenarios, activeId: 'gone' }).id, 'a')
  assert.equal(checkinScenario({ scenarios: [] }), null)
  assert.equal(checkinScenario(null), null)
})

test('a horizon no one lives is refused before anything is simulated', async () => {
  const scenario = (horizonAge) => [{ id: 'a', parentId: null, assumptions: { startDate: '2027-01', startAssets: 1, birthYear: 1985, horizonAge }, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }]
  for (const horizonAge of [1000, 1e6]) await assert.rejects(computeScore({ scenarios: scenario(horizonAge), id: 'a', fx: null, withSwr: false }), /horizon too long/)
  const ok = await computeScore({ scenarios: scenario(120), id: 'a', fx: null, withSwr: false })
  assert.equal(typeof ok.score, 'number')
  assert.equal(ok.untested, true, 'no spending in it: marked, so the email gives no score')
})
