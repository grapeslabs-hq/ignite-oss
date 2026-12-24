// A shared plan in the store when the server cannot be asked about it: only a confirmed removal drops the device's copy.
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'

const mem = new Map<string, string>()
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, String(v)), removeItem: (k: string) => m.delete(k),
  key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size },
})
Object.assign(globalThis, { localStorage: storage(mem), sessionStorage: storage(new Map()) })

/** 'off': switched off. 'unread': the server has not said yet whether sharing is on. 'damaged': it cannot read who may. */
type Mode = 'on' | 'off' | 'unread' | 'damaged'
type Doc = { updatedAt: number; scenarios: { id: string; name: string }[]; actuals?: unknown[] } & Record<string, unknown>
const scenario = (id: string, name: string) => ({
  id, name, parentId: null, createdAt: 0, description: '', assumptions: {}, flows: { items: [], removed: [] }, oneOffs: { items: [], removed: [] },
})
const server = { mode: 'on' as Mode, role: 'editor' as 'editor' | 'viewer' | null, puts: 0, doc: {} as Doc }
function reset() {
  mock.timers.reset()
  mem.clear()
  Object.assign(server, {
    mode: 'on', role: 'editor', puts: 0,
    doc: { version: 1, activeId: 'a', compareIds: [], displayCurrency: 'SGD', realTerms: false, updatedAt: 100, scenarios: [scenario('a', 'Plan')], actuals: [] },
  })
  mock.timers.enable({ apis: ['setTimeout'] })
}

globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? 'GET'
  const reply = (status: number, body: unknown = {}) => new Response(status === 204 || status === 304 ? null : JSON.stringify(body),
    { status, headers: { 'Content-Type': 'application/json' } })
  const on = server.mode === 'on'
  if (url === '/api/auth/me') {
    return reply(200, { user: { id: 'u2', email: 'ed@example.com', name: null, createdAt: 0, enteredAt: 1 }, features: { sharing: on || server.mode === 'damaged' } })
  }
  if (url === '/api/fx') return reply(200)
  if (url === '/api/workspace') return reply(method === 'GET' ? 204 : 200, { updatedAt: 1 })
  // Everything else here is about someone else's plan.
  if (server.mode === 'unread' || server.mode === 'damaged') return reply(503, { kind: 'sharing_unavailable' })
  if (!on) return reply(404)
  if (url === '/api/plans') return reply(200, { plans: server.role ? [{ id: 'u1', name: 'Ann', role: server.role, pro: true }] : [], shared: false })
  if (url.startsWith('/api/workspace/activity')) return reply(200, { entries: [] })
  if (!server.role) return reply(404, { kind: 'not_shared' })
  if (url === '/api/plans/u1') return reply(200, { ok: true })
  if (method === 'GET') return reply(200, server.doc)
  server.puts++
  if (server.role === 'viewer') return reply(403, { kind: 'read_only' })
  const sent = JSON.parse(String(init.body)) as Doc
  const base = Number((init.headers as Record<string, string>)['If-Match-Updated'])
  if (base !== server.doc.updatedAt && JSON.stringify(sent.scenarios) !== JSON.stringify(server.doc.scenarios)) return reply(409, server.doc)
  server.doc = { ...sent, updatedAt: server.doc.updatedAt + 1 }
  return reply(200, { updatedAt: server.doc.updatedAt })
}) as typeof fetch

const settle = async () => { for (let i = 0; i < 100; i++) await new Promise((r) => setImmediate(r)) }
type Store = typeof import('./store.ts')
let pages = 0
/** The app as a page load: a new store over the same device storage. */
async function openApp(): Promise<Store> {
  const s = (await import(`./store.ts?page=${++pages}`)) as Store
  await s.bootstrap()
  await settle()
  return s
}
const COPY = 'ignite.ws.u2.u1'
const copy = () => mem.get(COPY) ?? ''
const names = (d: Doc) => d.scenarios.map((x) => x.name)
const edit = async (s: Store, name: string) => {
  s.patchScenario('a', { name })
  mock.timers.tick(700)
  await settle()
}
const wait = async (ms: number) => { mock.timers.tick(ms); await settle() }

for (const mode of ['unread', 'off'] as const) {
  test(`an open shared plan keeps its copy and the edit while sharing is ${mode}, and saves it when it returns`, async () => {
    reset()
    const s = await openApp()
    assert.equal(s.getState().open?.id, 'u1')

    server.mode = mode
    await edit(s, 'Mine')
    await s.refreshPlans()
    await s.syncShared()
    await wait(60_000)
    assert.equal(s.getState().open?.id, 'u1')
    assert.equal(s.getState().status, 'failed')
    assert.match(copy(), /Mine/)
    assert.ok(await s.leavePlan(), 'leaving is not possible, and says so')
    assert.match(copy(), /Mine/)

    server.mode = 'on'
    await wait(60_000)
    assert.equal(s.getState().status, 'saved')
    assert.deepEqual(names(server.doc), ['Mine'])
  })

  test(`a page loaded while sharing is ${mode} keeps the copy; the edit is merged and saved once it returns`, async () => {
    reset()
    const before = await openApp()
    server.mode = mode
    await edit(before, 'Mine')
    mock.timers.reset() // the page is closed with the edit unsent
    mock.timers.enable({ apis: ['setTimeout'] })

    const during = await openApp()
    assert.equal(during.getState().open, null, 'my own plan opens meanwhile')
    assert.match(copy(), /Mine/)

    server.mode = 'on'
    server.doc = { ...server.doc, updatedAt: 200, scenarios: [...server.doc.scenarios, scenario('b', 'Theirs')] }
    const after = await openApp()
    await wait(700)
    assert.equal(after.getState().open?.id, 'u1')
    assert.deepEqual(names(server.doc).sort(), ['Mine', 'Theirs'])
    assert.equal(after.getState().status, 'saved')
  })
}

test('the list of plans cannot be had: the plan open last stays, from its copy, and is read again until it can be', async () => {
  reset()
  const before = await openApp()
  server.mode = 'damaged'
  await edit(before, 'Mine')
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout'] })

  const s = await openApp()
  assert.equal(s.getState().open?.id, 'u1')
  assert.equal(s.getState().status, 'offline')
  assert.equal(s.getState().ws.scenarios[0].name, 'Mine')
  await wait(60_000)
  assert.match(copy(), /Mine/)

  server.mode = 'on'
  await wait(60_000)
  await wait(700)
  assert.deepEqual(names(server.doc), ['Mine'])
  assert.equal(s.getState().status, 'saved')
})

test('a removal the server confirms drops the copy: on a save, on a refresh and at the next start', async () => {
  for (const how of ['save', 'sync', 'list', 'start'] as const) {
    reset()
    let s = await openApp()
    assert.match(copy(), /Plan/, how)
    server.role = null
    if (how === 'save') await edit(s, 'Mine')
    if (how === 'sync') await s.syncShared()
    if (how === 'list') await s.refreshPlans()
    if (how === 'start') s = await openApp()
    await settle()
    assert.equal(s.getState().open, null, how)
    assert.equal(mem.get(COPY), undefined, how)
    assert.equal(mem.get('ignite.base.u2.u1'), undefined, how)
  }
})

test('made a viewer meanwhile: the refused edit goes once and is not merged in again', async () => {
  reset()
  const s = await openApp()
  server.role = 'viewer'
  await edit(s, 'Mine')
  await wait(60_000)
  assert.equal(server.puts, 1)
  assert.equal(s.getState().ws.scenarios[0].name, 'Plan')
  assert.doesNotMatch(copy(), /Mine/)
})
