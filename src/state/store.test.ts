// The store in Node: a memory localStorage and a scripted fetch (offline until a test says otherwise).
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'

const mem = new Map<string, string>()
;(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, String(v)), removeItem: (k: string) => mem.delete(k),
}
type Reply = { status: number; body?: unknown } | 'network-error'
let putReply: Reply = 'network-error'
let puts = 0
/** A PUT answer of the test's own (a body that arrives late). */
let putResponse: Response | null = null
/** Replies used once each, before putReply; the last PUT body sent. */
const putQueue: Reply[] = []
let lastPut: Record<string, unknown> | null = null
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  // As the server answers: errors are Problem Details (server/index.js send()), the reply's body their extension members.
  const reply = (status: number, body: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(status >= 400 ? { type: 'about:blank', title: 'Error', status, ...(body as object) } : body),
    { status, headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json' } })
  if (url === '/api/auth/login') return reply(200, { user: { id: 'u1', email: 'tester@example.com', name: null, createdAt: 0 } })
  if (url === '/api/workspace' && (init.method ?? 'GET') === 'GET') return reply(204)
  if (url === '/api/account/reset') return reply(200, { ok: true })
  if (url === '/api/workspace' && init.method === 'PUT') {
    puts++
    lastPut = JSON.parse(String(init.body))
    if (putResponse) { const r = putResponse; putResponse = null; return r }
    const r = putQueue.shift() ?? putReply
    if (r === 'network-error') throw new TypeError('Failed to fetch')
    return reply(r.status, r.body ?? { updatedAt: Date.now() })
  }
  throw new TypeError('offline')
}) as typeof fetch
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

const s = await import('./store.ts')
const blank = { name: 'Base', description: '', assumptions: {}, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] } }

test('a transaction is one undo step, and undo brings back what was there before it', () => {
  s.addScenario(blank)
  const base = s.getState().ws.scenarios[0].id
  const before = s.getState().past.length
  const id = s.transaction(() => {
    const nid = s.createScenario('fork', base, 'Fork')
    s.setAssumption(nid, 'returnRate', 0.04)
    s.setAssumption(nid, 'inflation', 0.03)
    return nid
  })
  assert.equal(s.getState().past.length, before + 1)
  assert.ok(s.getState().ws.scenarios.some((x) => x.id === id))
  s.undo()
  assert.ok(!s.getState().ws.scenarios.some((x) => x.id === id))
  assert.equal(s.getState().ws.scenarios.length, 1)
})

test('a transaction that changes nothing adds no undo step', () => {
  const before = s.getState().past.length
  s.transaction(() => undefined)
  assert.equal(s.getState().past.length, before)
})

test('a notice can offer Undo', () => {
  s.notify('Deleted “x”.', { undo: true })
  assert.deepEqual(s.getState().notice, { text: 'Deleted “x”.', undo: true })
  s.dismissNotice()
  assert.equal(s.getState().notice, null)
})

test('a failed save says so and is retried; a refused one says so once and is not retried', async () => {
  await s.authenticate('login', { email: 'tester@example.com', password: 'x' })
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const id = s.getState().ws.scenarios[0]?.id ?? (s.addScenario(blank), s.getState().ws.scenarios[0].id)

    putReply = { status: 500 }
    s.patchScenario(id, { name: 'A' })
    mock.timers.tick(700); await settle()
    assert.equal(s.getState().status, 'failed')
    putReply = { status: 200 }
    mock.timers.tick(5000); await settle()
    assert.equal(s.getState().status, 'saved')

    putReply = 'network-error'
    s.patchScenario(id, { name: 'B' })
    mock.timers.tick(700); await settle()
    assert.equal(s.getState().status, 'offline')
    putReply = { status: 200 }
    mock.timers.tick(5000); await settle()
    assert.equal(s.getState().status, 'saved')

    putReply = { status: 413, body: { error: 'too large' } }
    s.patchScenario(id, { name: 'C' })
    mock.timers.tick(700); await settle()
    assert.equal(s.getState().status, 'rejected')
    assert.match(s.getState().notice?.text ?? '', /too large/)
    const before = puts
    mock.timers.tick(120_000); await settle()
    assert.equal(puts, before, 'a refused plan is not sent again by itself')
  } finally {
    mock.timers.reset()
  }
})

test('Problem Details answers keep working: a 409 merges the newer plan and a 410 reset is handled', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const id = s.getState().ws.scenarios[0].id
    const remote = { ...s.getState().ws, scenarios: [...s.getState().ws.scenarios, { ...s.getState().ws.scenarios[0], id: 'from-phone', name: 'Phone', parentId: null }], updatedAt: Date.now() + 1000 }
    putQueue.push({ status: 409, body: remote }, { status: 200, body: { updatedAt: remote.updatedAt + 1 } })
    putReply = { status: 200 }
    s.patchScenario(id, { name: 'D' })
    mock.timers.tick(700); await settle(); await settle()
    assert.equal(s.getState().status, 'saved')
    assert.ok(s.getState().ws.scenarios.some((x) => x.id === 'from-phone'), 'the other device\'s plan is merged in')
    assert.ok(lastPut && !('type' in lastPut) && !('title' in lastPut) && !('status' in lastPut), 'the problem members are not saved back')

    putReply = { status: 410, body: { kind: 'reset' } }
    s.patchScenario(id, { name: 'F' })
    mock.timers.tick(700); await settle(); await settle()
    assert.equal(s.getState().status, 'saved')
    assert.equal(s.getState().ws.scenarios.length, 0, 'a reset plan starts again from blank')
  } finally {
    mock.timers.reset()
    putReply = { status: 200 }
  }
})

test('a newer plan that arrives after the plan on screen changed is dropped, not merged into the new one', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    s.addScenario(blank)
    const old = structuredClone(s.getState().ws)
    let arrive = () => {}
    const body = new ReadableStream({ start(c) { arrive = () => { c.enqueue(new TextEncoder().encode(JSON.stringify({ ...old, updatedAt: old.updatedAt + 1000 }))); c.close() } } })
    putResponse = new Response(body, { status: 409 })
    mock.timers.tick(700); await settle()
    // The headers are here, the body is not: the person resets Ignite (or leaves the shared plan, the same clearing).
    assert.equal(await s.resetAccount('tester'), null)
    const before = puts
    arrive()
    await new Promise((ok) => setImmediate(ok)); await settle(); await settle()
    assert.deepEqual(s.getState().ws.scenarios, [], 'the plan that was put away does not come back')
    assert.equal(puts, before, 'and nothing is saved from it')
  } finally {
    mock.timers.reset()
    putResponse = null
  }
})
