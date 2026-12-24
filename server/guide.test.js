// The User guide: guide/<code>.md compiled by scripts/build-guide.mjs, served as /guide/<code>.json and as the /guide
// page, out of search. The end-to-end tests serve the built dist/, so `npm test` builds first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileGuide } from '../scripts/build-guide.mjs'
import { client, startIgnite } from '../test/harness.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const LANGUAGES = ['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl']

test('the guide compiles: ten languages, the same topics, no address of any site', () => {
  const { files, errors } = compileGuide(join(ROOT, 'guide'))
  assert.deepEqual(errors, [])
  assert.deepEqual(Object.keys(files).sort(), [...LANGUAGES].sort())
  assert.equal(files.en.title, 'User guide · Ignite')
  const ids = files.en.topics.map((t) => t.id)
  assert.ok(ids.length > 3)
  for (const code of LANGUAGES) {
    assert.deepEqual(files[code].topics.map((t) => t.id), ids, `${code}: the same topics in the same order`)
    assert.equal(files[code].reviewed, files.en.reviewed)
    assert.doesNotMatch(JSON.stringify(files[code]), /https?:\/\//, `${code}: no address`)
  }
})

test('the guide is served as a file, and /guide is a page of its own, out of search, in the person\'s language', async () => {
  const ignite = await startIgnite({ PUBLIC_URL: 'https://example.test' })
  try {
    const anon = client(ignite.base)
    for (const code of LANGUAGES) assert.equal((await anon(`/guide/${code}.json`)).status, 200, code)
    assert.equal((await anon('/guide/en.json')).json.title, 'User guide · Ignite')
    assert.equal((await anon('/guide/xx.json')).status, 404)
    assert.equal((await anon('/guide.html')).status, 404, 'the page source is not an address of its own')

    const page = await anon('/guide')
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.match(page.text, /<html lang="en" dir="ltr"/)
    assert.match(page.text, /<title>User guide · Ignite<\/title>/)
    assert.match(page.text, /<ui-guide history>/)
    for (const f of ['/ui/guide.css', '/ui/guide.js']) {
      assert.ok(page.text.includes(f), f)
      assert.equal((await anon(f)).status, 200, f)
    }
    assert.equal((await anon('/guide', { method: 'POST', body: {} })).status, 405)
    const de = await anon('/guide', { headers: { cookie: 'ui_lang=de' } })
    assert.match(de.text, /<html lang="de" dir="ltr"/)
    const compiled = JSON.parse(await readFile(join(ROOT, 'dist/guide/de.json'), 'utf8'))
    assert.ok(de.text.includes(`<title>${compiled.title}</title>`))
    assert.doesNotMatch(await (await fetch(`${ignite.base}/sitemap.xml`)).text(), /guide/)
  } finally {
    await ignite.stop()
  }
})
