// What keeps one person, or a stranger, from taking the server down or filling it: the size of a plan, the queue for
// calculations, a model server's answer, sign-ups nobody confirmed, sessions and the assistants' registrations.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { MAX_ENTRIES, planTooBig } from './plan-limits.js'
import { snapshotScenarios } from './snapshot.js'
import { queue } from './mcp.js'
import { createAuth } from './auth.js'
import { createLlm } from './lib/ai.js'
import { client, signIn, startIgnite } from '../test/harness.js'
import { seedWorkspace } from '../src/engine/seed.ts'

const holding = (i) => ({ id: `h${i}`, name: 'h', assetClass: 'stocks', amount: 1, currency: 'SGD' })
const withHoldings = (n) => {
  const doc = seedWorkspace()
  doc.scenarios[0].holdings = { items: Array.from({ length: n }, (_, i) => holding(i)), removed: [] }
  return doc
}

test('a plan with more entries than anybody types in is refused', async () => {
  assert.equal(planTooBig(seedWorkspace()), false)
  assert.equal(planTooBig(withHoldings(MAX_ENTRIES.holdings)), false)
  assert.equal(planTooBig(withHoldings(MAX_ENTRIES.holdings + 1)), true)
  assert.equal(planTooBig({ scenarios: [{ flows: { items: { length: -1e9 } } }] }), true, 'not a list')
  const ignite = await startIgnite()
  try {
    const ann = client(ignite.base, await signIn(ignite.base, 'ann'))
    const save = (body) => ann('/api/workspace', { method: 'PUT', body, headers: { 'if-match-updated': '0' } })
    assert.equal((await save(withHoldings(MAX_ENTRIES.holdings + 1))).status, 400)
    assert.equal((await save(withHoldings(20))).status, 200)
  } finally { await ignite.stop() }
})

test('a link to many scenarios of one id is worked out once', () => {
  const doc = seedWorkspace()
  doc.scenarios = Array.from({ length: 100 }, () => doc.scenarios[0])
  assert.equal(snapshotScenarios(doc, [doc.scenarios[0].id]).length, 1)
})

test('calculations run two at a time, a few wait, and nobody takes all the places', async () => {
  const turn = queue()
  let running = 0
  let most = 0
  const held = []
  const work = () => new Promise((done) => { most = Math.max(most, ++running); held.push(() => { running--; done() }) })
  const mine = [1, 2, 3].map(() => turn('ann', work))
  await assert.rejects(turn('ann', work), /Busy/, 'a fourth of one person')
  const others = Array.from({ length: 7 }, (_, i) => turn(`p${i}`, work))
  await assert.rejects(turn('late', work), /Busy/, 'too much is waiting')
  for (let i = 0; i < 10; i++) { while (!held.length) await new Promise((r) => setImmediate(r)); held.shift()() }
  await Promise.all([...mine, ...others])
  assert.equal(most, 2)
  const again = turn('ann', async () => 'done')
  assert.equal(await again, 'done')
})

test("a model server's endless answer is not read to the end", async () => {
  let sent = 0
  const endless = new ReadableStream({ pull(c) { sent += 1; c.enqueue(new Uint8Array(64 * 1024)); if (sent > 2000) c.close() } })
  const ai = createLlm({ url: 'http://localhost:1/v1', model: 'm', fetchImpl: async () => new Response(endless), log: { info() {}, warn() {}, error() {} } })
  const answer = await ai.complete({ userID: 'u', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(answer.ok, false)
  assert.ok(sent < 200, `${sent} pieces read`)
})

test('sign-ups nobody confirmed are removed after two days, never the first account', () => {
  const now = Date.now()
  const old = now - 3 * 86400e3
  const users = {
    first: { id: 'first', createdAt: old - 10 },
    stale: { id: 'stale', createdAt: old },
    fresh: { id: 'fresh', createdAt: now },
    asked: { id: 'asked', createdAt: old, verifyToken: { expires: now + 1000 } },
    confirmed: { id: 'confirmed', createdAt: old, verifiedAt: old },
  }
  const removed = []
  const accounts = { all: () => users, remove: (id) => removed.push(id) }
  const sweep = (enabled) => createAuth({ accounts, mailer: { enabled }, dataDir: '.', http: {} }).sweepUnconfirmed()
  sweep(false)
  assert.deepEqual(removed, [], 'without email an address needs no confirming')
  sweep(true)
  assert.deepEqual(removed, ['stale'])
})

test('one person keeps at most twenty sessions: the oldest goes', async () => {
  const ignite = await startIgnite()
  try {
    const cookies = [await signIn(ignite.base, 'ann')]
    for (let i = 0; i < 20; i++) cookies.push(await signIn(ignite.base, 'ann'))
    const status = async (cookie) => (await client(ignite.base, cookie)('/api/workspace')).status
    assert.equal(await status(cookies[0]), 401)
    assert.equal(await status(cookies[1]), 204)
    assert.equal(await status(cookies.at(-1)), 204)
  } finally { await ignite.stop() }
})

test('registering assistants: long addresses are refused, a full list makes room, only our page answers consent', async () => {
  const ignite = await startIgnite({ MCP: 'true', PUBLIC_URL: 'http://localhost', TRUST_PROXY: 'always' })
  try {
    const register = (i, uri = 'https://claude.example.test/cb') => fetch(`${ignite.base}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.${i >> 8}.${i & 255}.1` },
      body: JSON.stringify({ client_name: 'c', redirect_uris: [uri] }),
    })
    assert.equal((await register(0, `https://claude.example.test/${'a'.repeat(600)}`)).status, 400)
    const first = await (await register(1)).json()
    for (let i = 2; i <= 502; i += 1) assert.equal((await register(i)).status, 201, String(i))
    const q = (id) => new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: 'https://claude.example.test/cb', code_challenge: createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url'), code_challenge_method: 'S256' })
    assert.equal((await fetch(`${ignite.base}/oauth/authorize?${q(first.client_id)}`, { redirect: 'manual' })).status, 400, 'the oldest one made room')
    const last = await (await register(600)).json()
    const consent = (await fetch(`${ignite.base}/oauth/authorize?${q(last.client_id)}`, { redirect: 'manual' })).headers.get('location')
    const cookie = await signIn(ignite.base, 'ann')
    await fetch(ignite.base + consent, { headers: { cookie } })
    const answer = (site) => fetch(`${ignite.base}/oauth/consent`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': site },
      body: new URLSearchParams({ id: new URL(consent, ignite.base).searchParams.get('id'), decision: 'allow' }),
    })
    assert.equal((await answer('same-site')).headers.get('location'), null)
    assert.match((await answer('same-origin')).headers.get('location'), /code=/)
  } finally { await ignite.stop() }
})
