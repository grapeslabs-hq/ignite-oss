// The sidebar foot's theme button: the choice is shown at once, kept on this browser and on the account; public/theme.js
// applies this browser's copy before the first paint.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const store = new Map<string, string>()
const attrs = new Map<string, string>()
const sent: unknown[] = []
const g = globalThis as Record<string, unknown>
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
g.document = { documentElement: { setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k), dataset: {} } }
g.fetch = async (url: string, init: { body: string }) => { sent.push([url, JSON.parse(init.body)]); return new Response('{}') }
const { cycleTheme, followProfileTheme, THEME_KEY } = await import('./theme.ts')
const shown = () => attrs.get('data-ui-theme') ?? null

test('the button cycles system, light, dark, system; each pick is shown, kept here and sent to the account', async () => {
  assert.equal(cycleTheme('system'), 'light'); assert.equal(shown(), 'light'); assert.equal(store.get(THEME_KEY), 'light')
  assert.equal(cycleTheme('light'), 'dark'); assert.equal(shown(), 'dark')
  assert.equal(cycleTheme('dark'), 'system'); assert.equal(shown(), null); assert.equal(store.get(THEME_KEY), 'system')
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(sent.map((s) => (s as [string, { theme: string }])[1].theme), ['light', 'dark', 'system'])
  assert.equal((sent[0] as [string])[0], '/api/account/theme')
})

test('the theme kept on the account applies and is remembered here; none chosen leaves this browser as it was', () => {
  followProfileTheme('dark'); assert.equal(shown(), 'dark'); assert.equal(store.get(THEME_KEY), 'dark')
  followProfileTheme(null); assert.equal(shown(), 'dark')
  followProfileTheme('blue'); assert.equal(shown(), 'dark')
})

test('public/theme.js (in <head>, before the first paint): light and dark set data-ui-theme, system removes it', () => {
  const run = (value: string | null, server: string | null) => {
    const seen = new Map<string, string>(server ? [['data-ui-theme', server]] : [])
    const ctx = {
      localStorage: { getItem: () => value },
      document: { documentElement: { setAttribute: (k: string, v: string) => void seen.set(k, v), removeAttribute: (k: string) => void seen.delete(k) } },
    }
    vm.runInNewContext(readFileSync(new URL('../../public/theme.js', import.meta.url), 'utf8'), ctx)
    return seen.get('data-ui-theme') ?? null
  }
  assert.equal(run('light', 'dark'), 'light')
  assert.equal(run('dark', null), 'dark')
  assert.equal(run('system', 'dark'), null)
  assert.equal(run(null, 'dark'), 'dark', 'nothing stored: what the server rendered')
  assert.equal(run('blue', 'dark'), 'dark')
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  assert.match(html, /<script src="\/theme\.js"><\/script>/, 'plain, not deferred')
})
