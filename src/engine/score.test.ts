import test from 'node:test'
import assert from 'node:assert/strict'
import { monthsShort, planScore, survivalShare, spends, successPoints, untested, type ScoreInput } from './score.ts'
import { resolveScenario } from './resolve.ts'
import { simulate } from './simulate.ts'
import type { Scenario } from './types.ts'

const base: ScoreInput = { success: 0.95, lasts: true, depletedAge: null, startAge: 45, horizonAge: 95, withdrawalRate: 0.03, swr: 0.035, badMarketSurvival: 1 }

test('a robust plan scores high and is labelled good', () => {
  const s = planScore(base)
  assert.ok(s.score >= 9, String(s.score))
  assert.equal(s.tone, 'good')
  assert.equal(s.parts.length, 4)
  assert.ok(Math.abs(s.parts.reduce((a, p) => a + p.weight, 0) - 1) < 1e-9)
})

test('without the safe withdrawal rate the score has three parts that still add up to 1', () => {
  const s = planScore({ ...base, withSwr: false })
  assert.deepEqual(s.parts.map((p) => p.key), ['simulations', 'expected', 'badMarkets'])
  assert.ok(Math.abs(s.parts.reduce((a, p) => a + p.weight, 0) - 1) < 1e-9)
  // A high withdrawal rate no longer moves it.
  assert.equal(planScore({ ...base, withSwr: false, withdrawalRate: 0.09 }).score, s.score)
  assert.ok(planScore({ ...base, withdrawalRate: 0.09 }).score < planScore(base).score)
})

test('the score is always between 0 and 10 and never improves as success falls', () => {
  let prev = 11
  for (const success of [1, 0.9, 0.8, 0.6, 0.4, 0.2, 0]) {
    const s = planScore({ ...base, success }).score
    assert.ok(s >= 0 && s <= 10)
    assert.ok(s <= prev + 1e-9, `${success}: ${s} > ${prev}`)
    prev = s
  }
})

test('a rosy expected path cannot rescue a plan that mostly fails in simulation', () => {
  const s = planScore({ ...base, success: 0.21, badMarketSurvival: 0.4, withdrawalRate: 0.05 })
  assert.ok(s.score < 5, String(s.score))
  assert.notEqual(s.tone, 'good')
})

test('62% success lands in the middle, not near the top', () => {
  const s = planScore({ ...base, success: 0.62, withdrawalRate: 0.05, badMarketSurvival: 0.7 })
  assert.ok(s.score > 4.5 && s.score < 7, String(s.score))
})

test('a plan that runs out on the expected path scores low', () => {
  const s = planScore({ success: 0.05, lasts: false, depletedAge: 70, startAge: 45, horizonAge: 95, withdrawalRate: 0.08, swr: 0.035, badMarketSurvival: 0.1 })
  assert.ok(s.score < 2, String(s.score))
  assert.equal(s.tone, 'critical')
  assert.equal(s.label, 'Critical')
})

test('success points are monotonic with the robust line around 8', () => {
  assert.equal(successPoints(0), 0)
  assert.equal(successPoints(1), 10)
  assert.ok(successPoints(0.85) > 8 && successPoints(0.85) < 8.6)
  assert.ok(successPoints(0.5) < successPoints(0.6))
})

test('survival share is the fraction of years before the 10th percentile runs dry', () => {
  assert.equal(survivalShare([5, 4, 3]), 1)
  assert.equal(survivalShare([5, 4, 0, 0]), 0.5)
  assert.equal(survivalShare([]), 1)
})

test('months short counts to the end of the plan, so running out in the last year is months, not "0 years"', () => {
  // born 1980, horizon 90: the plan runs to Dec 2070
  assert.equal(monthsShort(null, 1980, 90), 0)
  assert.equal(monthsShort('2070-11', 1980, 90), 1)
  assert.equal(monthsShort('2070-12', 1980, 90), 0)
  assert.equal(monthsShort('2070-01', 1980, 90), 11)
  assert.equal(monthsShort('2060-12', 1980, 90), 120)
  assert.equal(monthsShort('2099-01', 1980, 90), 0, 'never negative')
})

test('a plan with no recurring spending has nothing to score, unless it can fail anyway', () => {
  const sim = (...years: [number, number][]) => ({ years: years.map(([recurringExpense, recurringTax]) => ({ recurringExpense, recurringTax })) })
  assert.equal(untested(sim([0, 0], [0, 0]), 1), true)
  assert.equal(untested(sim([300, 300]), 1), true, 'taxes are not spending')
  assert.equal(untested(sim([0, 0], [500, 0]), 1), false, 'spending that starts later counts')
  assert.equal(untested(sim([0, 0]), 0.7), false, 'a large one-off can still break it')
})

test('an expense dated outside the plan is no spending', () => {
  const assumptions = { startDate: '2027-01', startAssets: 100_000, birthYear: 1985, horizonAge: 60, returnRate: 0.05, volatility: 0.1, inflation: 0.02, swr: 0.035, compounding: 'yearly', baseCurrency: 'EUR' }
  const with_ = (dates: object) => simulate(resolveScenario([{ id: 'a', name: 'a', parentId: null, color: '', createdAt: 0, updatedAt: 0, assumptions, flows: { items: [{ id: 'f', name: 'Rent', category: 'Housing', kind: 'expense', amount: 500, currency: 'EUR', frequency: 'monthly', indexed: true, ...dates }], removed: [] }, oneOffs: { items: [], removed: [] } }] as unknown as Scenario[], 'a'))
  assert.equal(spends(with_({ end: '2026-06' })), false)
  assert.equal(spends(with_({ start: '2090-01' })), false)
  assert.equal(spends(with_({ start: '2030-01' })), true)
})
