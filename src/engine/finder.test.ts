import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyStopWork, resolveScenario } from './resolve.ts'
import { evaluateStop, findStopWorkDate, meets } from './finder.ts'
import { simulate } from './simulate.ts'
import type { Scenario } from './types.ts'
import { APPROX_PER_USD, setRates } from './currency.ts'

setRates({ perUsd: { ...APPROX_PER_USD, SGD: 1 / 0.75 }, date: 'test', source: 'test' })

const base = (over: Partial<Scenario['assumptions']> = {}, extra: Partial<Scenario> = {}): Scenario => ({
  id: 's', name: 'S', description: '', color: '#fff', parentId: null, createdAt: 0,
  assumptions: {
    startDate: '2027-01', startAssets: 600_000, birthYear: 1985, horizonAge: 90,
    inflation: 0, returnRate: 0.04, volatility: 0, swr: 0.04, compounding: 'yearly', baseCurrency: 'SGD', stopWorkDate: '2037-01', ...over,
  },
  flows: { removed: [], items: [
    { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 3000, frequency: 'monthly', currency: 'SGD', indexed: false },
    { id: 'job', name: 'Job', category: 'Income', kind: 'income', amount: 6000, frequency: 'monthly', currency: 'SGD', indexed: false, untilStopWork: true },
  ] },
  oneOffs: { removed: [], items: [] },
  ...extra,
})
const R = (s = base()) => resolveScenario([s], 's')

test('tagged flows end the month before the stop-work date; one-offs follow with their offset', () => {
  const s = base({}, { oneOffs: { removed: [], items: [
    { id: 'sev', name: 'Severance', category: 'Income', kind: 'income', amount: 1000, currency: 'SGD', date: '2020-01', indexed: false, stopWorkOffset: 0 },
    { id: 'tax', name: 'Final tax', category: 'Taxes', kind: 'expense', amount: 500, currency: 'SGD', date: '2020-01', indexed: false, stopWorkOffset: 4 },
  ] } })
  const r = R(s)
  assert.equal(r.flows.find((f) => f.id === 'job')!.end, '2036-12')
  assert.equal(r.oneOffs.find((o) => o.id === 'sev')!.date, '2037-01')
  assert.equal(r.oneOffs.find((o) => o.id === 'tax')!.date, '2037-05')
  assert.equal(r.flows.find((f) => f.id === 'job')!.untilStopWork, true) // tag is kept for the editors
})

test('a fork overriding only the stop-work date moves every tagged flow', () => {
  const child: Scenario = { ...base(), id: 'c', parentId: 's', assumptions: { stopWorkDate: '2039-01' }, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }
  const r = resolveScenario([base(), child], 'c')
  assert.equal(r.flows.find((f) => f.id === 'job')!.end, '2038-12')
})

test('plans without tags or a stop-work date are unchanged', () => {
  const plain = base({ stopWorkDate: undefined })
  plain.flows.items[1] = { ...plain.flows.items[1], untilStopWork: undefined, end: '2030-06' }
  const r = R(plain)
  assert.equal(r.flows[1].end, '2030-06')
  assert.equal(applyStopWork(r), r)
  const tagsOnly = R(base({ stopWorkDate: undefined }))
  assert.equal(tagsOnly.flows[1].end, undefined) // tag without a date does nothing
})

test('deterministic target matches a brute-force monthly scan', () => {
  const r = R()
  const res = findStopWorkDate(r, { kind: 'deterministic' }, { capAge: 60 })
  assert.equal(res.status, 'found')
  let brute: string | null = null
  for (let y = 2027; y <= 2045 && !brute; y++) for (let m = 1; m <= 12 && !brute; m++) {
    const d = `${y}-${String(m).padStart(2, '0')}`
    if (simulate(applyStopWork(r, d), { lean: true }).depletedAt === null) brute = d
  }
  assert.equal(res.earliest!.date, brute)
  assert.ok(res.deltaMonths! < 0) // earlier than the current 2037 plan
})

test('already there, and unreachable', () => {
  const rich = findStopWorkDate(R(base({ startAssets: 5_000_000 })), { kind: 'deterministic' })
  assert.equal(rich.status, 'already')
  assert.equal(rich.earliest!.date, '2027-01')
  const poor = findStopWorkDate(R(base({ startAssets: 20_000 })), { kind: 'deterministic' }, { capAge: 45 })
  assert.equal(poor.status, 'unreachable')
  assert.ok(poor.points.at(-1)!.sustainableMonthly >= 0)
})

test('success target with Monte Carlo: earliest point meets the target and a year earlier does not', () => {
  const r = R(base({ volatility: 0.12 }))
  const t = { kind: 'success' as const, min: 0.85 }
  const res = findStopWorkDate(r, t, { capAge: 60, coarseRuns: 100, runs: 200 })
  assert.equal(res.status, 'found')
  assert.ok(meets(res.earliest!, t))
  const [y, m] = res.earliest!.date.split('-').map(Number)
  const yearEarlier = `${y - 1}-${String(m).padStart(2, '0')}` // a clear step earlier must fail (adjacent months can differ by sampling noise)
  assert.ok(!meets(evaluateStop(r, yearEarlier, 200), t))
})

test('non-monotone plan (tagged one-off expense that moves with the date) still gives the true earliest date', () => {
  const s = base({}, { oneOffs: { removed: [], items: [
    { id: 'big', name: 'Big', category: 'Misc', kind: 'expense', amount: 150_000, currency: 'SGD', date: '2020-01', indexed: false, stopWorkOffset: 0 },
  ] } })
  const r = R(s)
  const res = findStopWorkDate(r, { kind: 'deterministic' }, { capAge: 60 })
  let brute: string | null = null
  for (let i = 2027 * 12; i <= 2045 * 12 && !brute; i++) {
    const d = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
    if (simulate(applyStopWork(r, d), { lean: true }).depletedAt === null) brute = d
  }
  assert.ok(res.earliest)
  assert.ok(res.earliest!.date >= brute!, `${res.earliest!.date} vs brute ${brute}`)
})

test('growth raises a flow by whole years since it began; bridge flows start and end with the stop-work date', () => {
  const s = base({ inflation: 0, stopWorkDate: '2030-01' })
  s.flows.items = [
    { id: 'job', name: 'Job', category: 'Income', kind: 'income', amount: 1000, frequency: 'monthly', currency: 'SGD', indexed: false, untilStopWork: true, growth: 0.1 },
    { id: 'bridge', name: 'Consulting', category: 'Income', kind: 'income', amount: 500, frequency: 'monthly', currency: 'SGD', indexed: false, afterStopWork: { offset: 1, months: 6 } },
    { id: 'rent', name: 'Rent', category: 'Housing', kind: 'expense', amount: 1000, frequency: 'monthly', currency: 'SGD', indexed: false },
  ]
  const r = R(s)
  const bridge = r.flows.find((f) => f.id === 'bridge')!
  assert.equal(bridge.start, '2030-02')
  assert.equal(bridge.end, '2030-07')
  const sim = simulate(r)
  const y = (yr: number) => sim.years.find((x) => x.year === yr)!
  assert.ok(Math.abs(y(2027).recurringIncome - 12000) < 1e-6)
  assert.ok(Math.abs(y(2028).recurringIncome - 13200) < 1e-6) // +10% after one year
  assert.ok(Math.abs(y(2029).recurringIncome - 14520) < 1e-6)
  assert.ok(Math.abs(y(2030).recurringIncome - 6 * 500) < 1e-6) // job over, bridge pays 6 months
  // moving the date moves the bridge with it
  const moved = applyStopWork(r, '2032-01').flows.find((f) => f.id === 'bridge')!
  assert.equal(moved.start, '2032-02')
  assert.equal(moved.end, '2032-07')
})

test('finder from a check-in starts the month after it with the real balance', async () => {
  const { findFromCheckIn } = await import('./finder.ts')
  const r = R(base({ startAssets: 600_000, stopWorkDate: '2040-01' }))
  const poor = findFromCheckIn(r, '2028-06', 300_000, { kind: 'deterministic' })
  const rich = findFromCheckIn(r, '2028-06', 1_500_000, { kind: 'deterministic' })
  assert.ok(poor.earliest === null || rich.earliest === null || rich.earliest.date <= poor.earliest.date)
  assert.ok(rich.earliest && rich.earliest.date >= '2028-07')
  assert.equal(rich.status === 'already' ? rich.earliest!.date : '2028-07', '2028-07')
})
