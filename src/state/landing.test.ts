import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isAboutPath, landingFrame, screenFor } from './landing.ts'

test('who sees the landing page: signed out, signed in but never entered, and anyone at /about', () => {
  assert.equal(screenFor(null, '/'), 'landing')
  assert.equal(screenFor(null, '/de/'), 'landing')
  assert.equal(screenFor({ name: 'Ann', enteredAt: null }, '/'), 'landing', 'signed in, never entered')
  assert.equal(screenFor({ name: 'Ann', enteredAt: 1_700_000_000_000 }, '/'), 'app', 'entered before: the app')
  assert.equal(screenFor({ name: 'Ann', enteredAt: 1_700_000_000_000 }, '/about'), 'landing', '/about always shows the landing')
  assert.equal(screenFor(null, '/fr/about'), 'landing')
  for (const p of ['/about', '/de/about', '/about/']) assert.ok(isAboutPath(p), p)
  for (const p of ['/', '/de/', '/aboutx', '/x/y/about', '/index.html']) assert.ok(!isAboutPath(p), p)
})

test('signed out: the sign-in card and no account icon; signed in: the Enter button and the account icon', () => {
  const out = landingFrame(null)
  assert.equal(out.card, 'sign-in')
  assert.deepEqual(out.sections, ['features', 'how', 'data'])
  assert.deepEqual(out.topbar, {})
  const signedIn = landingFrame({ name: 'Ann', enteredAt: null })
  assert.equal(signedIn.card, 'enter')
  assert.deepEqual(signedIn.topbar, { 'account-href': '/account', 'account-name': 'Ann' })
})
