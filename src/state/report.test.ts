// The plan report: its address, the document itself (rendered with a fixture plan through Vite, as the app builds it)
// and the screen's rules (behind its setting, the browser's own print).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { reportHref, reportRoute } from './reportRoute.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the report has its own address, with the scenario in it', () => {
  assert.deepEqual(reportRoute('#/report'), { scenario: null })
  assert.deepEqual(reportRoute(reportHref('s 1&x')), { scenario: 's 1&x' })
  for (const other of ['', '#/overview', '#/reports', '#/report/s1']) assert.equal(reportRoute(other), null, other)
})

let vite: ViteDevServer
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('../..', import.meta.url)), server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'silent' })
})
after(() => vite.close())

test('the document shows the score, the projection, stress tests, what would help and every assumption; no notes', async () => {
  const [{ ReportDocument }, { seedWorkspace }, { resolveScenario }, { analyse }, { levers }] = await Promise.all([
    vite.ssrLoadModule('/src/components/ReportDocument.tsx'), vite.ssrLoadModule('/src/engine/seed.ts'), vite.ssrLoadModule('/src/engine/resolve.ts'),
    vite.ssrLoadModule('/src/engine/analysis.ts'), vite.ssrLoadModule('/src/engine/stress.ts'),
  ])
  const ws = seedWorkspace()
  ws.scenarios[0].holdings = { removed: [], items: [{ id: 'h1', name: 'World index fund', assetClass: 'globalEquity', amount: 500_000, currency: 'EUR', notes: 'SECRET-NOTE' }] }
  ws.actuals = [{ id: 'c1', date: '2026-11', netWorth: 987_654_321, currency: 'SGD', note: 'SECRET-CHECK-IN' }]
  const r = resolveScenario(ws.scenarios, ws.scenarios[0].id)
  const found = levers(r, { runs: 60 })
  const html = renderToStaticMarkup(createElement(ReportDocument, {
    r, an: analyse(r, 1, 60), levers: { base: found.base.success, rows: found.levers.slice(0, 5) },
    display: 'SGD', realTerms: false, withSwr: true, date: new Date('2026-12-16T12:00:00Z'),
  }))
  for (const words of ['Plan score', 'Wealth projection', 'Stress tests', 'Hardest years to have started in', 'Shocks', 'What would help most', 'Assumptions', 'Cash flows',
    'Expected return', 'Inflation', 'Volatility', 'Safe withdrawal rate', 'FIRE number', 'Holdings', 'World index fund', 'Not financial advice', 'Prepared with Ignite on',
    r.scenario.name]) assert.ok(html.includes(words), words)
  for (const flow of [...r.flows, ...r.oneOffs]) assert.ok(html.includes(flow.name.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')), flow.name)
  assert.ok(found.levers.length > 0 && html.includes(found.levers[0].label.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')), 'the levers')
  assert.match(html, /<svg viewBox="0 0 720 270"/)
  assert.match(html, /print:break-before-page/, 'sections start on a new page')
  assert.doesNotMatch(html, /SECRET-|987,654,321|NaN|Infinity|undefined/)
})

test('the screen prints with the browser and sends nothing; the entry is behind the REPORT setting', () => {
  const view = read('../views/Report.tsx')
  const sheet = read('../components/ReportSheet.tsx')
  assert.match(sheet, /window\.print\(\)/)
  assert.doesNotMatch(view + sheet, /apiFetch|fetch\(/, 'nothing is sent or stored')
  assert.match(read('../App.tsx'), /reportOn && report \?/)
  assert.match(read('../views/Overview.tsx'), /\{reportOn && \(\s*<a href=\{reportHref\(/) // behind the switch
  assert.match(read('../index.css'), /@media print \{[^@]*@page \{ margin: 14mm; \}/)
})

test('/r is the adviser\'s page: no session, no offline copy, and the secret only ever in a request body', () => {
  const shared = read('../views/Shared.tsx')
  assert.match(shared, /window\.location\.hash\.slice\(1\)/)
  assert.match(shared, /apiFetch\('\/api\/r', \{ method: 'POST',[^\n]*body: JSON\.stringify\(\{ token \}\) \}\)/)
  assert.doesNotMatch(shared, /localStorage|sessionStorage|useStore/)
  assert.equal(shared.match(/apiFetch\(/g)?.length, 1)
  assert.match(read('../main.tsx'), /if \(!alone\) \{\n\s*listenForLanguageChange\(\)\n\s*bootstrap\(\)/)
  assert.match(read('../../public/sw.js'), /\['\/r', '\/join', '\/verify', '\/reset', '\/forgot', '\/account', '\/email\/stop', '\/guide'\]\.includes\(url\.pathname\)/)
})

test('/join is a plan invite\'s page: the secret leaves the address at once and is only ever in a request body', () => {
  const join = read('../views/Join.tsx')
  assert.match(join, /window\.location\.hash\.slice\(1\)/)
  assert.match(join, /window\.history\.replaceState\(null, '', window\.location\.pathname\)/)
  assert.match(join, /body: JSON\.stringify\(\{ token \}\)/)
  assert.doesNotMatch(join, /auth\/me|localStorage|useStore/)
  assert.doesNotMatch(join, /\$\{token\}|[?&]token=/)
})
