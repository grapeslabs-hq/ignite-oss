// The accounts Ignite keeps itself (server/auth.js), against the real server: who may make one, signing in, the emails
// and their limits.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeNext } from './auth.js'
import { PASSWORD, client, emailOf, mailServer, signIn, startIgnite, until } from '../test/harness.js'
import { seedWorkspace } from '../src/engine/seed.ts'

const register = (api, name, over = {}) => api('/api/auth/register', { method: 'POST', body: { email: emailOf(name), name, password: PASSWORD, ...over } })
const login = (api, name, password = PASSWORD) => api('/api/auth/login', { method: 'POST', body: { email: emailOf(name), password } })
const sessionOf = (res) => res.headers.getSetCookie().find((c) => c.startsWith('ignite_sid='))?.split(';')[0]
const setupCode = (ignite) => readFileSync(join(ignite.dir, 'setup-code'), 'utf8').trim()

test('where to go after signing in is a page of this server, never another site', () => {
  for (const ok of ['/join', '/account', `/oauth/consent?id=${'a'.repeat(24)}`]) assert.equal(safeNext(ok), ok)
  for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', '/join/../x', '/oauth/consent?id=a&next=//evil', '', null, undefined]) assert.equal(safeNext(bad), '/', String(bad))
})

test('the first account needs the setup code; after it sign-up is closed', async () => {
  const ignite = await startIgnite({ ALLOW_SIGNUP: '' })
  try {
    const anon = client(ignite.base)
    assert.equal((await anon('/api/auth/me')).json.setupNeeded, true)
    assert.match(ignite.out(), new RegExp(setupCode(ignite)), 'printed at start')
    assert.equal((await register(anon, 'eve')).status, 403)
    assert.equal((await register(anon, 'eve', { code: 'wrong-code-here' })).status, 403)
    const made = await register(anon, 'ann', { code: setupCode(ignite) })
    assert.equal(made.status, 201, made.text)
    assert.ok(sessionOf(made))
    const cookie = made.headers.getSetCookie()[0]
    assert.match(cookie, /HttpOnly/i)
    assert.match(cookie, /SameSite=Lax/i)
    await assert.rejects(stat(join(ignite.dir, 'setup-code')), 'the code is gone')
    const me = await anon('/api/auth/me')
    assert.deepEqual([me.json.setupNeeded, me.json.registrationOpen], [false, false])
    assert.equal((await register(anon, 'eve')).status, 403)
    const users = readFileSync(join(ignite.dir, 'users.json'), 'utf8')
    assert.ok(!users.includes(PASSWORD), 'only a hash is kept')
  } finally { await ignite.stop() }
})

test('wrong setup codes are limited', async () => {
  const ignite = await startIgnite()
  try {
    const anon = client(ignite.base)
    for (let i = 0; i < 10; i++) assert.equal((await register(anon, 'eve', { code: 'nope' })).status, 403)
    assert.equal((await register(anon, 'eve', { code: setupCode(ignite) })).status, 429)
  } finally { await ignite.stop() }
})

test('with sign-up closed an open invite to a shared plan makes one account, and no more', async () => {
  const ignite = await startIgnite({ ALLOW_SIGNUP: '', SHARING: 'true' })
  try {
    const ann = client(ignite.base, await signIn(ignite.base, 'ann'))
    assert.equal((await ann('/api/workspace', { method: 'PUT', body: seedWorkspace(), headers: { 'if-match-updated': '0' } })).status, 200)
    const made = await ann('/api/invites', { method: 'POST', body: { role: 'viewer' } })
    assert.ok(made.status < 300, made.text)
    const token = made.json.token
    const anon = client(ignite.base)
    assert.equal((await register(anon, 'bob', { invite: 'not-an-invite' })).status, 403)
    const bob = await register(anon, 'bob', { invite: token })
    assert.equal(bob.status, 201, bob.text)
    assert.equal((await register(anon, 'carol', { invite: token })).status, 403, 'one account per invite')
  } finally { await ignite.stop() }
})

test('guesses at a password are limited, also when sent at once', async () => {
  const ignite = await startIgnite()
  try {
    const anon = client(ignite.base)
    assert.equal((await register(anon, 'ann', { code: setupCode(ignite) })).status, 201)
    const answers = await Promise.all(Array.from({ length: 30 }, () => login(anon, 'ann', 'a wrong password')))
    const statuses = answers.map((a) => a.status)
    assert.equal(statuses.filter((s) => s === 401).length, 10, String(statuses))
    assert.equal(statuses.filter((s) => s === 429).length, 20)
    assert.equal((await login(anon, 'ann')).status, 429, 'locked out, even with the right one')
    assert.equal((await login(anon, 'nobody')).status, 401, 'another address is not')
  } finally { await ignite.stop() }
})

test('a new password ends every other session; signing out ends this one', async () => {
  const ignite = await startIgnite()
  try {
    const one = client(ignite.base, await signIn(ignite.base, 'ann'))
    const two = client(ignite.base, await signIn(ignite.base, 'ann'))
    const change = (body) => one('/api/auth/password', { method: 'POST', body })
    assert.equal((await change({ current: 'a wrong password', next: 'another long password' })).status, 401)
    assert.equal((await change({ current: PASSWORD, next: 'short' })).status, 400)
    assert.equal((await change({ current: PASSWORD, next: 'another long password' })).status, 200)
    assert.equal((await one('/api/workspace')).status !== 401, true)
    assert.equal((await two('/api/workspace')).status, 401)
    assert.equal((await one('/api/auth/logout', { method: 'POST', body: {} })).status, 200)
    assert.equal((await one('/api/workspace')).status, 401)
  } finally { await ignite.stop() }
})

test('a write from another site is refused', async () => {
  const ignite = await startIgnite()
  try {
    const cookie = await signIn(ignite.base, 'ann')
    const res = await fetch(`${ignite.base}/api/account/theme`, { method: 'PUT', headers: { cookie, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' }, body: '{"theme":"dark"}' })
    assert.equal(res.status, 403)
    const plain = await fetch(`${ignite.base}/api/account/theme`, { method: 'PUT', headers: { cookie, 'Content-Type': 'text/plain' }, body: '{"theme":"dark"}' })
    assert.equal(plain.status, 403)
  } finally { await ignite.stop() }
})

test('without email there are no links: an address already taken says so, and nothing can be reset by mail', async () => {
  const ignite = await startIgnite()
  try {
    await signIn(ignite.base, 'ann')
    const anon = client(ignite.base)
    assert.equal((await register(anon, 'ann')).status, 409)
    assert.equal((await anon('/api/auth/forgot', { method: 'POST', body: { email: emailOf('ann') } })).status, 409)
    assert.equal((await anon('/api/auth/me')).json.mail, false)
    assert.match(ignite.out(), /email: off/)
  } finally { await ignite.stop() }
})

const linkIn = (mail) => mail.text.match(/http:\/\/localhost\/(verify|reset)#([A-Za-z0-9_-]+)/)

test('with email: an address is confirmed by its link and the password, and no answer says which addresses have accounts', async () => {
  const mail = await mailServer()
  const ignite = await startIgnite(mail.env)
  const mailsTo = async (name, count) => { await until(() => mail.mails.filter((m) => m.to.includes(emailOf(name))).length >= count, 'the email'); return mail.mails.filter((m) => m.to.includes(emailOf(name))) }
  try {
    const anon = client(ignite.base)
    const made = await register(anon, 'ann', { code: setupCode(ignite) })
    assert.deepEqual([made.status, made.json, sessionOf(made)], [200, { checkMail: true }, undefined])
    const [first] = await mailsTo('ann', 1)
    const token = linkIn(first)[2]
    const before = await login(anon, 'ann')
    const unknown = await login(anon, 'nobody')
    assert.deepEqual([before.status, before.json.error], [unknown.status, unknown.json.error], 'unconfirmed reads as wrong')
    const again = (await mailsTo('ann', 2))[1]
    assert.notEqual(linkIn(again)[2], token, 'a new link')
    const fresh = linkIn(again)[2]
    const verify = (body) => anon('/api/auth/verify', { method: 'POST', body })
    assert.equal((await verify({ token, password: PASSWORD })).status, 404, 'the earlier link ended')
    assert.equal((await verify({ token: fresh, password: 'a wrong password' })).status, 401, 'the link alone confirms nothing')
    const verified = await verify({ token: fresh, password: PASSWORD })
    assert.equal(verified.status, 200, verified.text)
    assert.ok(sessionOf(verified))
    assert.equal((await verify({ token: fresh, password: PASSWORD })).status, 404, 'once')
    assert.equal((await login(anon, 'ann')).status, 200)

    // signing up again with a confirmed address: the same answer, and its owner is told
    const taken = await register(anon, 'ann', { password: 'some other password' })
    assert.deepEqual([taken.status, taken.json], [200, { checkMail: true }])
    assert.match((await mailsTo('ann', 3))[2].text, /http:\/\/localhost\/forgot/)

    // at most three emails to one address in an hour, whoever asks
    const forgot = (name) => anon('/api/auth/forgot', { method: 'POST', body: { email: emailOf(name) } })
    for (let i = 0; i < 4; i++) assert.equal((await forgot('ann')).status, 200)
    assert.equal((await forgot('nobody')).status, 200, 'an unknown address is answered alike')
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(mail.mails.length, 3)
  } finally { await ignite.stop(); await mail.close() }
})

test('with email: a forgotten password is reset by a one-time link, which signs every device out', async () => {
  const mail = await mailServer()
  const ignite = await startIgnite(mail.env)
  try {
    const anon = client(ignite.base)
    await register(anon, 'ann', { code: setupCode(ignite) })
    await until(() => mail.mails.length === 1, 'the verify email')
    const verified = await anon('/api/auth/verify', { method: 'POST', body: { token: linkIn(mail.mails[0])[2], password: PASSWORD } })
    const ann = client(ignite.base, sessionOf(verified))
    await anon('/api/auth/forgot', { method: 'POST', body: { email: emailOf('ann') } })
    await until(() => mail.mails.length === 2, 'the reset email')
    const token = linkIn(mail.mails[1])[2]
    const reset = (password) => anon('/api/auth/reset', { method: 'POST', body: { token, password } })
    assert.equal((await reset('short')).status, 400)
    assert.equal((await reset('a brand new password')).status, 200)
    assert.equal((await reset('and another one here')).status, 404, 'once')
    assert.equal((await ann('/api/workspace')).status, 401)
    assert.equal((await login(anon, 'ann')).status, 401)
    assert.equal((await login(anon, 'ann', 'a brand new password')).status, 200)
  } finally { await ignite.stop(); await mail.close() }
})
