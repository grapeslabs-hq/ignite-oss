import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aiApplied } from '../lib/ai.ts'
import { resolveScenario } from '../engine/resolve.ts'
import type { Scenario } from '../engine/types.ts'

const root = (over: Partial<Scenario> = {}, a: Partial<Scenario['assumptions']> = {}): Scenario => ({
  id: 'r', name: 'R', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: { startDate: '2027-01', startAssets: 1e6, birthYear: 1985, horizonAge: 90, inflation: 0.025, returnRate: 0.047, volatility: 0.131, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', ...a },
  flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] }, ...over,
})
const op = (applied?: boolean) => ({ source: 'ai' as const, returnRate: 0.047, volatility: 0.131, createdAt: 1, inputHash: 'x', applied })

test('AI mark: shown only while the applied opinion\'s numbers are still the plan\'s numbers', () => {
  assert.equal(aiApplied(resolveScenario([root({ aiOpinion: op(true) })], 'r')), true)
  assert.equal(aiApplied(resolveScenario([root({ aiOpinion: op(false) })], 'r')), false, 'an opinion that was never applied')
  assert.equal(aiApplied(resolveScenario([root({ aiOpinion: op(undefined) })], 'r')), false)
  assert.equal(aiApplied(resolveScenario([root()], 'r')), false, 'no opinion')
  assert.equal(aiApplied(resolveScenario([root({ aiOpinion: op(true) }, { returnRate: 0.05 })], 'r')), false, 'the user edited the return')
  assert.equal(aiApplied(resolveScenario([root({ aiOpinion: op(true) }, { volatility: 0.15 })], 'r')), false, 'or the volatility')
})

test('AI mark carries into forks that inherit the numbers, and drops when the fork overrides them', () => {
  const parent = root({ aiOpinion: op(true) })
  const fork: Scenario = { ...root(), id: 'f', parentId: 'r', assumptions: {} }
  assert.equal(aiApplied(resolveScenario([parent, fork], 'f')), true)
  const own: Scenario = { ...fork, assumptions: { returnRate: 0.06 } }
  assert.equal(aiApplied(resolveScenario([parent, own], 'f')), false)
})
