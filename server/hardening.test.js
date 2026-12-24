// End-to-end checks of the security hardening: __Host- cookies behind HTTPS and on a server, planted cookies ignored, body
// limits, rate limits per IPv6 /64.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PASSWORD, emailOf, signIn, startIgnite } from '../test/harness.js'

const account = (name) => JSON.stringify({ name, email: emailOf(name), password: PASSWORD })

async function startServer(env = {}) {
  const ignite = await startIgnite(env)
  // the first account, so that the ones the tests make need no setup code
  await signIn(ignite.base, 'first')
  return ignite
}

const https = { 'X-Forwarded-Proto': 'https' }
const json = { 'Content-Type': 'application/json' }

test('behind HTTPS, cookies are __Host- and a planted bare cookie is ignored; bodies over the limit get 413', async () => {
  const s = await startServer({ TRUST_PROXY: 'always' })
  try {
    const r = await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: { ...json, ...https }, body: account('alice') })
    assert.ok(r.ok, `register: ${r.status}`)
    const set = r.headers.get('set-cookie')
    assert.match(set, /^__Host-ignite_sid=/, 'the session cookie carries the __Host- prefix')
    assert.match(set, /Path=\//); assert.match(set, /Secure/); assert.match(set, /HttpOnly/)
    const token = set.split(';')[0].split('=')[1]

    const me = async (cookie) => (await (await fetch(`${s.base}/api/auth/me`, { headers: { ...https, Cookie: cookie } })).json()).user
    assert.equal((await me(`__Host-ignite_sid=${token}`))?.email, emailOf('alice'))
    assert.equal(await me(`ignite_sid=${token}`), null, 'a bare-named cookie (as another subdomain could plant) is not accepted over HTTPS')

    const big = JSON.stringify({ version: 1, scenarios: [], pad: 'x'.repeat(1_100_000) })
    const put = await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: { ...json, ...https, Cookie: `__Host-ignite_sid=${token}` }, body: big })
    assert.equal(put.status, 413, 'a workspace over 1 MB is refused')
    const ok = await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: { ...json, ...https, Cookie: `__Host-ignite_sid=${token}` }, body: JSON.stringify({ version: 1, scenarios: [] }) })
    assert.ok(ok.status < 300, `a normal plan saves (${ok.status})`)
  } finally { await s.stop() }
})

test('over plain HTTP (local development) the bare cookie name is used', async () => {
  const s = await startServer({ TRUST_PROXY: 'never' })
  try {
    const r = await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: json, body: account('bob') })
    assert.match(r.headers.get('set-cookie'), /^ignite_sid=/)
    assert.doesNotMatch(r.headers.get('set-cookie'), /Secure/)
  } finally { await s.stop() }
})

test('TRUST_PROXY=never ignores forwarded headers, so a direct caller cannot claim HTTPS', async () => {
  const s = await startServer({ TRUST_PROXY: 'never' })
  try {
    const r = await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: { ...json, ...https }, body: account('carol') })
    assert.match(r.headers.get('set-cookie'), /^ignite_sid=/)
  } finally { await s.stop() }
})

test('on a server (APP_ENV=production) cookies are __Host- and Secure even without X-Forwarded-Proto', async () => {
  for (const APP_ENV of ['production']) {
    const s = await startIgnite({ APP_ENV, TRUST_PROXY: 'never', PUBLIC_URL: 'http://localhost' })
    const code = (await readFile(join(s.dir, 'setup-code'), 'utf8')).trim()
    try {
      const r = await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ name: 'Dave', email: emailOf('dave'), password: PASSWORD, code }) })
      assert.ok(r.ok, `register: ${r.status}`)
      const set = r.headers.get('set-cookie')
      assert.match(set, /^__Host-ignite_sid=/, APP_ENV)
      assert.match(set, /; Secure/, APP_ENV)
      const token = set.split(';')[0].split('=')[1]
      const me = await (await fetch(`${s.base}/api/auth/me`, { headers: { Cookie: `__Host-ignite_sid=${token}` } })).json()
      assert.equal(me.user?.email, emailOf('dave'), 'the __Host- cookie is read back without forwarded headers')
      const out = await fetch(`${s.base}/api/auth/logout`, { method: 'POST', headers: { ...json, Cookie: `__Host-ignite_sid=${token}` }, body: '{}' })
      assert.match(out.headers.get('set-cookie'), /^__Host-ignite_sid=;.*; Secure/, 'the cookie that ends the session is Secure too')
    } finally { await s.stop() }
  }
})

test('rate limits count an IPv6 client by its /64, and an IPv4-mapped address as its IPv4 address', async () => {
  const s = await startServer({ TRUST_PROXY: 'always' })
  let n = 0
  const register = (ip) => fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: { ...json, 'X-Forwarded-For': ip }, body: account(`user${++n}`) })
  try {
    // ten accounts an hour from one caller
    for (let i = 1; i <= 10; i++) assert.equal((await register(`2001:db8:1:2::${i}`)).status, 201, `address ${i} in the /64`)
    assert.equal((await register('2001:db8:1:2:ffff:abcd:1:9')).status, 429, 'a new address in the same /64 shares the limit')
    assert.equal((await register('2001:db8:1:3::1')).status, 201, 'another /64 has its own limit')
    for (let i = 0; i < 10; i++) assert.equal((await register(i % 2 ? '::ffff:203.0.113.9' : '203.0.113.9')).status, 201)
    assert.equal((await register('::ffff:203.0.113.9')).status, 429, 'the IPv4-mapped form counts as the IPv4 address')
    assert.equal((await register('203.0.113.10')).status, 201, 'IPv4 addresses keep their own limits')
  } finally { await s.stop() }
})

test('every response carries the security headers (server/lib/security.js) with the inline styles the UI needs', async () => {
  const s = await startServer()
  try {
    const r = await fetch(`${s.base}/api/health`)
    const csp = r.headers.get('content-security-policy')
    for (const d of ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "object-src 'none'"]) {
      assert.ok(csp.split('; ').includes(d), `${d} in ${csp}`)
    }
    assert.doesNotMatch(csp, /script-src[^;]*unsafe/, 'never an inline script')
    assert.equal(r.headers.get('x-frame-options'), 'DENY')
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  } finally { await s.stop() }
})
