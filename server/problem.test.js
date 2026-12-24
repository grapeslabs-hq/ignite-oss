// API errors are Problem Details (application/problem+json, server/lib/problem.js) and keep the members the front end reads:
// `error` (the message it shows), `kind`, and a 409's newer plan (src/state/store.ts merges scenarios, actuals, updatedAt).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, emailOf, signIn, startIgnite } from '../test/harness.js'

const json = { 'Content-Type': 'application/json' }

async function problemOf(res, status) {
  assert.equal(res.status, status)
  assert.match(res.headers.get('content-type'), /^application\/problem\+json/, `${status} is Problem Details`)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const body = await res.json()
  assert.equal(body.type, 'about:blank')
  assert.equal(body.status, status)
  assert.equal(typeof body.title, 'string')
  return body
}

test('API errors are application/problem+json and keep `error`, `kind` and the 409 plan as extension members', async () => {
  const s = await startIgnite()
  await signIn(s.base, 'first')
  try {
    assert.equal(typeof (await problemOf(await fetch(`${s.base}/api/workspace`), 401)).error, 'string', '401 keeps error')

    const bad = await problemOf(await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ name: 'X', email: '!', password: PASSWORD }) }), 400)
    assert.ok(bad.error, '400 keeps the message the sign-in form shows')

    const reg = await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ name: 'Carol', email: emailOf('carol'), password: PASSWORD }) })
    assert.equal(reg.status, 201)
    const cookie = reg.headers.get('set-cookie').split(';')[0]
    const H = { ...json, Cookie: cookie }

    const wrong = await problemOf(await fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: emailOf('carol'), password: 'nope-nope-nope' }) }), 401)
    assert.ok(wrong.error)

    const plan = { version: 1, activeId: 'a', compareIds: [], displayCurrency: 'EUR', realTerms: true, scenarios: [{ id: 'a', parentId: null, name: 'A' }], actuals: [] }
    const first = await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: H, body: JSON.stringify(plan) })
    assert.equal(first.status, 200)
    const { updatedAt } = await first.json()
    const conflict = await problemOf(await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: { ...H, 'If-Match-Updated': '1' }, body: JSON.stringify(plan) }), 409)
    assert.equal(conflict.title, 'Conflict')
    assert.equal(conflict.updatedAt, updatedAt, 'the newer plan rides along for the merge')
    assert.deepEqual(conflict.scenarios, plan.scenarios)
    assert.deepEqual(conflict.actuals, [])

    assert.ok((await problemOf(await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: H, body: JSON.stringify({ version: 2 }) }), 400)).error)
    assert.ok((await problemOf(await fetch(`${s.base}/api/nothing-here`, { headers: H }), 404)).error)
    assert.ok((await problemOf(await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'text/plain' }, body: '{}' }), 403)).error, 'the CSRF refusal')

    const reset = await fetch(`${s.base}/api/account/reset`, { method: 'POST', headers: H, body: JSON.stringify({ confirm: emailOf('carol'), password: PASSWORD }) })
    assert.ok(reset.ok, `reset: ${reset.status}`)
    const gone = await problemOf(await fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: { ...H, 'If-Match-Updated': String(updatedAt) }, body: JSON.stringify(plan) }), 410)
    assert.equal(gone.kind, 'reset', 'the page starts again from a blank plan')

    const notAllowed = await problemOf(await fetch(`${s.base}/somewhere`, { method: 'POST', headers: H, body: '{}' }), 405)
    assert.equal(notAllowed.title, 'Method Not Allowed')
    assert.equal(notAllowed.error, undefined)
  } finally { await s.stop() }
})
