import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveScenario } from './resolve.ts'
import { monteCarlo } from './montecarlo.ts'
import { assess, applyPatch, levers, type ScenarioPatch } from './stress.ts'
import { buildLeversPayload, opToPatch, scoreAiOps, type AiOp, type Aliases } from './aiLevers.ts'
import type { Scenario } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const base = (): Scenario => ({
  id: 's', name: 'S', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: { startDate: '2027-01', startAssets: 800_000, birthYear: 1985, horizonAge: 90, inflation: 0.025, returnRate: 0.05, volatility: 0.12, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', stopWorkDate: '2034-01' },
  flows: { removed: [], items: [
    { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 3500, frequency: 'monthly', currency: 'SGD', indexed: true },
    { id: 'ski', name: 'Ski week with friends', category: 'Travel', kind: 'expense', amount: 1200, frequency: 'monthly', currency: 'SGD', indexed: true, end: '2045-12' },
    { id: 'school', name: 'School fees', category: 'Lifestyle', kind: 'expense', amount: 1500, frequency: 'monthly', currency: 'SGD', indexed: true, end: '2038-12' },
    { id: 'tax', name: 'Income tax', category: 'Taxes', kind: 'expense', amount: 800, frequency: 'monthly', currency: 'SGD', indexed: false },
    { id: 'job', name: 'Salary', category: 'Income', kind: 'income', amount: 8000, frequency: 'monthly', currency: 'SGD', indexed: false, untilStopWork: true },
    { id: 'consult', name: 'Consulting', category: 'Income', kind: 'income', amount: 2000, frequency: 'monthly', currency: 'SGD', indexed: false, start: '2034-01', end: '2035-12' },
  ] },
  oneOffs: { removed: [], items: [{ id: 'reno', name: 'Home renovation', category: 'Housing', kind: 'expense', amount: 90_000, currency: 'SGD', date: '2032-06', indexed: false }] },
  holdings: { removed: [], items: [{ id: 'h1', name: 'Fund', assetClass: 'globalEquity', amount: 800_000, currency: 'SGD', notes: 'VWRA, my secret note' }] },
})
const R = () => resolveScenario([base()], 's')
const op = (over: Partial<AiOp>): AiOp => ({ op: 'scaleFlows', label: 'x', reason: 'because', ids: [], category: '', factor: 0, months: 0, month: '', endMonth: '', name: '', percent: 0, assumption: '', value: '', ...over })

test('payload: opaque aliases, shares not amounts by default, unticked items left out, no username or other scenarios', () => {
  const r = R()
  const { payload, aliases } = buildLeversPayload(r, [{ label: 'Spend 10% less', success: 0.6 }], 0.4)
  assert.ok(payload.flows.every((f) => /^f\d+$/.test(f.id)))
  assert.ok(payload.oneOffs.every((o) => /^o\d+$/.test(o.id)))
  assert.ok(!JSON.stringify(payload).includes('"rent"'), 'real ids are not sent')
  assert.ok(payload.flows.every((f) => !('monthlyAmount' in f)) && payload.oneOffs.every((o) => !('amount' in o)))
  assert.ok(!/\b3500\b|90000/.test(JSON.stringify(payload)), 'no real amounts')
  assert.equal(aliases.flows.get(payload.flows[0].id), 'rent')
  const withAmounts = buildLeversPayload(r, [], 0.4, { includeAmounts: true }).payload
  assert.ok(withAmounts.flows.every((f) => typeof f.monthlyAmount === 'number'))
  const left = buildLeversPayload(r, [], 0.4, { excludeFlows: new Set(['ski']), excludeOneOffs: new Set(['reno']) })
  assert.ok(!left.payload.flows.some((f) => f.name.includes('Ski')) && left.payload.oneOffs.length === 0)
  assert.equal(payload.holdings[0].notes, 'VWRA, my secret note')
  assert.equal(buildLeversPayload(r, [], 0.4, { holdingNotes: { h1: '' } }).payload.holdings[0].notes, '')
  const spendShares = payload.flows.filter((f) => f.kind === 'expense' && f.category !== 'Taxes').reduce((s, f) => s + f.sharePct, 0)
  assert.ok(Math.abs(spendShares - 100) < 0.5)
  assert.equal(payload.assumptions.spendingRule, 'fixed')
  assert.ok(!JSON.stringify(payload).includes('username'))
})

function aliasesOf(r: ReturnType<typeof R>): Aliases {
  return buildLeversPayload(r, [], 0.4).aliases
}
const A = (r: ReturnType<typeof R>, id: string) => [...aliasesOf(r).flows].find(([, real]) => real === id)![0]
const AO = (r: ReturnType<typeof R>, id: string) => [...aliasesOf(r).oneOffs].find(([, real]) => real === id)![0]

test('each operation becomes the expected patch', () => {
  const r = R(); const al = aliasesOf(r)
  const p = (o: Partial<AiOp>) => opToPatch(r, op(o), al)!
  assert.equal(p({ op: 'scaleFlows', ids: [A(r, 'ski')], factor: 0.5 }).flows![0].amount, 600)
  const byCat = p({ op: 'scaleFlows', category: 'Travel', factor: 0.8 })
  assert.deepEqual(byCat.flows!.map((f) => f.id), ['ski'])
  assert.equal(opToPatch(r, op({ op: 'scaleFlows', ids: [A(r, 'tax')], factor: 0.5 }), al), null, 'taxes are never scaled')
  assert.equal(opToPatch(r, op({ op: 'scaleFlows', category: 'Taxes', factor: 0.5 }), al), null)
  const sh = p({ op: 'shiftFlow', ids: [A(r, 'school')], months: 12 })
  assert.equal(sh.flows![0].end, '2039-12')
  assert.equal(p({ op: 'shiftOneOff', ids: [AO(r, 'reno')], months: 84 }).oneOffs![0].date, '2039-06')
  assert.equal(p({ op: 'endFlow', ids: [A(r, 'ski')], month: '2040-01' }).flows![0].end, '2040-01')
  assert.equal(opToPatch(r, op({ op: 'endFlow', ids: [A(r, 'job')], month: '2030-01' }), al), null, 'tagged work income moves with the stop date instead')
  assert.equal(opToPatch(r, op({ op: 'endFlow', ids: [A(r, 'ski')], month: '2020-01' }), al), null, 'before the plan starts')
  assert.equal(p({ op: 'startFlow', ids: [A(r, 'consult')], month: '2033-01' }).flows![0].start, '2033-01')
  assert.deepEqual(p({ op: 'removeItem', ids: [A(r, 'ski')] }).removeFlows, ['ski'])
  assert.deepEqual(p({ op: 'removeItem', ids: [AO(r, 'reno')] }).removeOneOffs, ['reno'])
  const inc = p({ op: 'addIncome', name: 'Part-time', percent: 20, month: '2035-01', endMonth: '2037-12' }).flows![0]
  assert.equal(inc.kind, 'income'); assert.equal(inc.start, '2035-01'); assert.equal(inc.end, '2037-12'); assert.ok(inc.amount > 0)
  assert.equal(p({ op: 'setAssumption', assumption: 'horizonAge', value: '85' }).assumptions!.horizonAge, 85)
  assert.equal(p({ op: 'setAssumption', assumption: 'stopWorkDate', value: '2036-01' }).assumptions!.stopWorkDate, '2036-01')
  assert.equal(p({ op: 'setAssumption', assumption: 'spendingRule', value: 'guardrails' }).assumptions!.spendingRule!.kind, 'guardrails')
  assert.equal(opToPatch(r, op({ op: 'shiftFlow', ids: ['f99'], months: 3 }), al), null, 'unknown alias')
})

test('the success shown for an AI row is the engine\'s own number, and the saved fork reproduces it', () => {
  const r = R(); const al = aliasesOf(r)
  const baseA = assess(r)
  const ops = [
    op({ op: 'shiftOneOff', ids: [AO(r, 'reno')], months: 84, label: 'Move the renovation', reason: 'after school fees end' }),
    op({ op: 'endFlow', ids: [A(r, 'ski')], month: '2036-12', label: 'End ski week earlier' }),
    op({ op: 'removeItem', ids: [A(r, 'ski')], label: 'Drop ski week' }),
    op({ op: 'addIncome', name: 'Part-time', percent: 25, month: '2034-01', endMonth: '2038-12', label: 'Part-time income' }),
    op({ op: 'setAssumption', assumption: 'stopWorkDate', value: '2036-01', label: 'Stop later' }),
    op({ op: 'shiftFlow', ids: ['f77'], months: 5, label: 'cannot apply' }),
  ]
  const scored = scoreAiOps(r, ops, al, baseA)
  assert.equal(scored.length, 5, 'the one that cannot apply is skipped')
  for (const l of scored) {
    assert.ok(l.ai)
    assert.equal(l.success, monteCarlo(applyPatch(r, l.patch), { runs: 400 }).success)
    const p: ScenarioPatch = l.patch
    const fork: Scenario = {
      ...base(), id: 'f', parentId: 's', assumptions: { ...(p.assumptions ?? {}) },
      flows: { items: p.flows ?? [], removed: p.removeFlows ?? [] }, oneOffs: { items: p.oneOffs ?? [], removed: p.removeOneOffs ?? [] }, holdings: { items: [], removed: [] },
    }
    const rf = resolveScenario([base(), fork], 'f')
    assert.equal(monteCarlo(rf, { runs: 400 }).success, l.success, l.label)
  }
  const drop = scored.find((l) => l.label === 'Drop ski week')!
  assert.ok(drop.delta > 0, 'removing a spend helps')
  assert.ok(scored.find((l) => l.label === 'Move the renovation')!.detail === 'after school fees end')
  // numbers smuggled into an operation object are never read
  const sneaky = { ...op({ op: 'endFlow', ids: [A(r, 'ski')], month: '2040-01' }), success: 0.99, delta: 0.5 } as AiOp
  const [s] = scoreAiOps(r, [sneaky], al, baseA)
  assert.notEqual(s.success, 0.99)
  assert.equal(s.success, monteCarlo(applyPatch(r, s.patch), { runs: 400 }).success)
})

test('built-in levers still work with removals supported in patches', () => {
  const { levers: list } = levers(R())
  assert.ok(list.length > 0)
})
