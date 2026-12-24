// Search engines and link previews: robots.txt, sitemap.xml, and the landing page as a visitor without JavaScript gets
// it. The end-to-end test serves the built dist/index.html, so `npm test` builds before it tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { renderShell, robotsTxt, sitemapXml, originFor } from './seo.js'
import { client, signIn, startIgnite } from '../test/harness.js'

const ORIGIN = 'https://example.test'
const LANGUAGES = ['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl']

/** The words a reader that runs no script sees in the body. */
const visibleText = (html) => html.replace(/^[\s\S]*?<body[^>]*>/i, '').replace(/<\/body>[\s\S]*$/i, '')
  .replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')
const attr = (html, re) => html.match(re)?.[1]

function assertLanding(html, lang = 'en') {
  assert.match(html, new RegExp(`<html lang="${lang}" dir="ltr"`))
  const own = `${ORIGIN}${lang === 'en' ? '/' : `/${lang}/`}`
  const title = attr(html, /<title[^>]*>([^<]+)<\/title>/)
  assert.ok(title && title.length <= 60, `title of at most 60 characters: ${title}`)
  const description = attr(html, /<meta name="description" content="([^"]+)"/)
  assert.ok(description && description.length >= 70 && description.length <= 155, `description of 70 to 155 characters (${description?.length})`)
  assert.equal(attr(html, /<link rel="canonical" href="([^"]+)"/), own, 'the canonical address is the page itself')
  assert.equal(attr(html, /<meta property="og:url" content="([^"]+)"/), own)
  const alternates = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`)
  assert.equal(alternates.length, 11, 'every language and x-default')
  assert.ok(alternates.includes(`de ${ORIGIN}/de/`) && alternates.includes(`x-default ${ORIGIN}/`))
  assert.equal(attr(html, /<meta property="og:image" content="([^"]+)"/), `${ORIGIN}/og-image.png`)
  const ld = JSON.parse(attr(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/))
  assert.deepEqual([ld['@type'], ld.url, ld.inLanguage], ['SoftwareApplication', own, lang])
  assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one <h1>')
  assert.ok(visibleText(html).split(/\s+/).filter(Boolean).length > 200, 'real text without JavaScript')
  assert.deepEqual([...html.matchAll(/<section class="ui-landing-section" id="([a-z]+)"/g)].map((m) => m[1]), ['features', 'how', 'data'])
}

test('robots.txt and sitemap.xml are built from the origin', () => {
  assert.equal(robotsTxt(ORIGIN), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /oauth/\nDisallow: /mcp\nSitemap: ${ORIGIN}/sitemap.xml\n`)
  assert.match(sitemapXml(ORIGIN), /<loc>https:\/\/example\.test\/de\/<\/loc>\n    <xhtml:link rel="alternate" hreflang="en" href="https:\/\/example\.test\/" \/>/)
  assert.equal(originFor({ headers: { host: 'localhost:5173' } }, false, ''), 'http://localhost:5173', 'local development falls back to the request')
  assert.equal(originFor({ headers: { host: 'evil"><x' } }, false, ''), '', 'a malformed Host is never echoed')
  assert.equal(originFor({ headers: { host: 'other.test' } }, true, ORIGIN), ORIGIN, 'PUBLIC_URL wins over the Host header')
})

test('index.html renders as a complete landing in every language; signed-in visitors get the bare shell', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  for (const lang of LANGUAGES) assertLanding(renderShell(page, { origin: ORIGIN, lang }), lang)
  const bare = renderShell(page, { origin: ORIGIN, landing: false })
  assert.doesNotMatch(bare, /<h1|<link rel="(?:canonical|alternate)"/)
  assert.match(bare, /<div id="root"><\/div>/)
})

test('a chosen theme fixes the scheme of the page; without one it follows the device', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  const system = renderShell(page, { origin: ORIGIN, landing: false })
  assert.doesNotMatch(system, /data-ui-theme=/)
  assert.equal((system.match(/<meta name="theme-color" media="\(prefers-color-scheme: (light|dark)\)"/g) || []).length, 2, 'one theme-color per scheme')
  const dark = renderShell(page, { origin: ORIGIN, landing: false, theme: 'dark' })
  assert.match(dark, /<html lang="en" dir="ltr" data-ui-theme="dark">/)
  assert.match(dark, /<meta name="color-scheme" content="dark" \/>\n\s*<meta name="theme-color" content="#09080f" \/>/)
  assert.doesNotMatch(dark, /media="\(prefers-color-scheme/)
  assert.doesNotMatch(renderShell(page, { origin: ORIGIN, landing: false, theme: 'system' }), /data-ui-theme=/)
})

test('the server answers robots.txt, sitemap.xml, the landing and its error page from PUBLIC_URL', async (t) => {
  if (!(await stat('dist/index.html').catch(() => null))) return t.skip('no build: run npm run build first (npm test does)')
  const ignite = await startIgnite({ PUBLIC_URL: ORIGIN })
  const get = (path, headers = {}) => fetch(ignite.base + path, { headers, redirect: 'manual' })
  try {
    assert.match(await (await get('/robots.txt')).text(), new RegExp(`^Sitemap: ${ORIGIN}/sitemap.xml$`, 'm'))
    const sitemap = await (await get('/sitemap.xml')).text()
    assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), LANGUAGES.map((l) => ORIGIN + (l === 'en' ? '/' : `/${l}/`)))

    const home = await get('/')
    assert.equal(home.status, 200)
    assert.equal(home.headers.get('x-robots-tag'), null, 'the landing is indexable')
    assertLanding(await home.text(), 'en')
    const de = await get('/de/')
    assert.equal(de.headers.get('content-language'), 'de')
    assertLanding(await de.text(), 'de')
    const picked = await get('/', { Cookie: 'ui_lang=fr' })
    assert.deepEqual([picked.status, picked.headers.get('location')], [302, '/fr/'])
    assert.equal((await get('/de')).status, 404, 'a language address ends in /')
    for (const name of ['topbar', 'landing', 'footer', 'account-menu', 'dialog', 'settings', 'guide', 'sidebar-foot', 'error']) {
      assert.equal((await get(`/ui/${name}.css`)).status, 200, name)
    }

    const missing = await get('/no-such-page', { Accept: 'text/html', 'Accept-Language': 'de' })
    assert.equal(missing.status, 404)
    assert.equal(missing.headers.get('x-robots-tag'), 'noindex')
    assert.match(await missing.text(), /<html lang="de" dir="ltr" data-ui-error="404" data-app="Ignite">/)
    assert.match((await get('/assets/missing.js')).headers.get('content-type'), /^application\/problem\+json/)

    // Signed in: the same address is the private app, without the landing and out of search.
    const cookie = await signIn(ignite.base, 'ann')
    await client(ignite.base, cookie)('/api/account/enter', { method: 'POST', body: {} })
    const app = await get('/', { Cookie: cookie })
    assert.equal(app.headers.get('x-robots-tag'), 'noindex')
    assert.doesNotMatch(await app.text(), /<h1\b/)
    const atDe = await get('/de/', { Cookie: cookie })
    assert.deepEqual([atDe.status, atDe.headers.get('location')], [302, '/'])
    const account = await get('/account')
    assert.deepEqual([account.status, account.headers.get('location')], [302, '/?next=%2Faccount'])
  } finally { await ignite.stop() }
})

test('the link-preview image is a 1200 x 630 PNG under 1 MB', async () => {
  const png = await readFile(new URL('../public/og-image.png', import.meta.url))
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630])
  assert.ok(png.length < 1024 * 1024)
})
