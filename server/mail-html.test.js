// The monthly check-in as people get it (server/mail-html.js, and composeCheckin in server/checkin.js): every case in
// every language, what a name can hold, and that everything drawn is as large as the number it shows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { greeting } from './lib/mailing.js'
import { accountMail } from './account-mail.js'
import { composeCheckin } from './checkin.js'
import { translatorFor } from './i18n.js'
import { gradeOf } from '../src/engine/score.ts'

const LANGUAGES = ['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl']
const NASTY = '<b>"x"&'
const APP = 'https://ignite.example/'
const STOP = 'https://ignite.example/email/stop?t=abc&lang=en'

const inputs = (over = {}) => ({ currency: 'EUR', assets: 390_000, spending: 3200, returnRate: 0.05, inflation: 0.02, horizonAge: 95, stopWorkDate: '2034-06', startDate: '2027-01', ...over })
const track = ({ latest = {}, goal = {} } = {}) => ({
  latest: latest && { date: '2026-10', value: 412_300, diffPct: 0.021, placement: null, ...latest },
  goal: goal && { name: 'House', share: 0.64, planReaches: '2028-03', ...goal },
})
const pct = (value) => ({ pct: value, below10: value <= 10, above90: value >= 90 })

/** One email. `from` and `to` are the inputs of the last email and this one; `was` null: there was no last one. */
function email({ lang = 'en', score = 7.4, was = 7.1, from = {}, to = {}, same = false, untested = false, before = {}, name = 'Ana', plan = 'Early', tr } = {}) {
  const record = { score, success: 0.88, horizonAge: 95, plan: 'b', period: '2026-12', inputs: inputs(to), ...(untested && { untested }) }
  return composeCheckin({
    t: translatorFor(lang), lang, record, planName: plan, greeting: () => greeting(lang, name), appUrl: APP, stopUrl: STOP, track: tr,
    before: was === null ? null : { ...record, untested: undefined, score: was, plan: same ? 'b' : 'a', period: '2026-11', inputs: inputs(from), ...before },
  })
}

const CASES = {
  'no score yet': { untested: true },
  'no score yet, with Track': { untested: true, tr: track() },
  first: { was: null, tr: track() },
  'after a month without a score': { before: { untested: true } },
  'less spending': { to: { spending: 2950 }, tr: track() },
  'more spending': { was: 8, to: { spending: 4000 } },
  'more assets': { to: { assets: 900_000 } },
  'fewer assets': { was: 8, to: { assets: 100_000 } },
  'more return': { to: { returnRate: 0.07 } },
  'less return': { was: 8, to: { returnRate: 0.03 } },
  'more inflation': { was: 8, to: { inflation: 0.04 } },
  'less inflation': { to: { inflation: 0.005 } },
  'a later age': { was: 8, to: { horizonAge: 105 } },
  'an earlier age': { to: { horizonAge: 85 } },
  'another month to stop working': { to: { stopWorkDate: '2039-01' } },
  'a month to stop working': { was: 8, from: { stopWorkDate: null } },
  'no month to stop working': { to: { stopWorkDate: null } },
  'another start': { to: { startDate: '2031-01' } },
  'other parts': {},
  'only the exchange rates': { same: true },
  'nothing changed': { was: 7.4, same: true },
  'the month of the goal is over': { tr: track({ latest: { date: '2026-03' }, goal: { share: 0.97, planReaches: '2026-11' } }) },
  'behind, below the range, never': { tr: track({ latest: { diffPct: -0.18, placement: pct(4) }, goal: { planReaches: null } }) },
  'on the plan, within the range, reached': { tr: track({ latest: { date: '2026-11', diffPct: 0, placement: pct(38.4) }, goal: { share: 1, planReaches: null } }) },
  'above the range, no goal': { tr: track({ latest: { placement: pct(95) }, goal: null }) },
  'outside the plan': { tr: track({ latest: { diffPct: null } }) },
  'nothing recorded': { tr: track({ latest: null, goal: null }) },
}

const unescape = (html) => html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => unescape(m[1]))
/** What a person reads in the html: no head, no tags, no spaces that only hold a bar open. */
const read = (html) => unescape(html.replace(/^[\s\S]*?<body[^>]*>/, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ')
const flat = (text) => text.replace(/\s+/g, ' ')

test('every case, in every language: nothing left to fill in, the same links in the html and the text', () => {
  for (const lang of LANGUAGES) {
    for (const [label, options] of Object.entries(CASES)) {
      const where = `${lang}: ${label}`
      const { subject, text, html, attachments } = email({ lang, ...options })
      for (const part of [subject, text, read(html)]) {
        assert.doesNotMatch(part, /\{\w+\}|undefined|\bnull\b|NaN|mail\.checkin/, where)
        assert.ok(part.trim(), where)
      }
      assert.doesNotMatch(text, /<|&amp;|&nbsp;/, `${where}: plain text`)
      assert.match(html, new RegExp(`<html[^>]* lang="${lang}"`), where)
      const written = text.match(/https:\/\/\S+/g)
      assert.deepEqual(hrefs(html), written, `${where}: every link is written out, in the same order`)
      assert.equal(written.at(-1), STOP, where)
      // Real email html: no picture from a server, none missing, no layout an email program does not know.
      assert.deepEqual([...html.matchAll(/src="cid:([^"]+)"/g)].map((m) => m[1]), attachments.map((a) => a.cid), where)
      assert.doesNotMatch(html, /src="(?!cid:)|url\(|display:\s*(flex|grid)|position:|gradient|<script/, where)
    }
  }
})

test('the text says what the html shows: titles, figures and amounts', () => {
  for (const lang of LANGUAGES) {
    for (const [label, options] of Object.entries(CASES)) {
      const { text, html } = email({ lang, ...options })
      const body = html.replace(/^[\s\S]*?<body[^>]*>/, '')
      const shown = [...body.matchAll(/<(h1|h2|p)\b[^>]*>([\s\S]*?)<\/\1>/g)].flatMap((m) => m[2].split('<br>')).map((x) => flat(unescape(x)).trim())
      assert.ok(shown.length >= 5, `${lang} ${label}: something to compare`)
      const [, month] = body.match(/text-align:right;">([^<]+)<\/td>/)
      assert.ok(flat(text).includes(flat(unescape(month))), `${lang} ${label}: ${month}`)
      // The words beside a big figure are its sentence cut in two: the text has the whole one.
      const captions = lang === 'en' ? /^(of simulated markets|in \w+ 20\d\d)/ : null
      if (captions) for (const line of shown) if (!captions.test(line)) assert.ok(flat(text).includes(line), `${label}: "${line}"`)
      for (const m of body.matchAll(/<(?:h1|h2)\b[^>]*>([\s\S]*?)<\/h/g)) assert.ok(flat(text).includes(flat(unescape(m[1]))), `${lang} ${label}: ${m[1]}`)
      for (const m of body.matchAll(/white-space:nowrap;">([^<]+)<\/p>/g)) assert.ok(flat(text).includes(flat(unescape(m[1]))), `${lang} ${label}: ${m[1]}`)
    }
  }
})

test('each case has its own words, and a section that is not there leaves nothing behind', () => {
  const has = (options, ...patterns) => { const { text } = email(options); for (const p of patterns) assert.match(text, p) }
  const hasNot = (options, pattern) => { const m = email(options); assert.doesNotMatch(m.text, pattern); assert.doesNotMatch(read(m.html), pattern) }
  has(CASES.first, /This is where “Early” stands this month\./, /From next month this email also says/)
  has(CASES['after a month without a score'], /This is where “Early” stands/, /From next month/)
  has({ to: { spending: 2950 } }, /“Early” is up 0\.3 since November 2026\./, /What moved it\nYour monthly spending went down\.\nNovember: €3,200\nDecember: €2,950/)
  has({ was: 8 }, /“Early” is down 0\.6 since November 2026\./)
  has(CASES['nothing changed'], /has the same score as in November 2026\./, /What changed\nNothing in your plan changed since then\./)
  has(CASES['less return'], /November: 5%\nDecember: 3%/)
  has(CASES['an earlier age'], /November: Age 95\nDecember: Age 85/)
  has(CASES['a month to stop working'], /Your plan now has a month to stop working: June 2034\./)
  has(CASES['no month to stop working'], /It was June 2034\./)
  has(CASES['another start'], /now starts in January 2031 instead of January 2027/)
  has(CASES['only the exchange rates'], /exchange rates did/)
  has(CASES['on the plan, within the range, reached'], /right on the plan/, /in 38 of 100 simulated markets/, /House\nYou have reached it\./)
  has(CASES['behind, below the range, never'], /18% behind the plan/, /lower than in 9 of 10/, /the plan does not reach it/)
  has(CASES['less spending'], /House\n64% of the way\. From your last check-in, the plan reaches it in March 2028\./)
  has(CASES['the month of the goal is over'], /House\n97% of the way\.\n/)
  has({ tr: track({ goal: { planReaches: '2026-12' } }) }, /reaches it in December 2026\./)
  has(CASES['above the range, no goal'], /2\.1% ahead of the plan/, /higher than in 9 of 10/)
  has(CASES['outside the plan'], /Your last check-in, October 2026: €412,300\.\n/)
  has(CASES['nothing recorded'], /You have not recorded a real number yet/, /Add November’s number: https:\/\/ignite\.example\/#\/track\?add=2026-11/)

  hasNot({}, /Real balance|House|Add November/)
  hasNot(CASES['nothing recorded'], /House/)
  hasNot(CASES['on the plan, within the range, reached'], /Add November/) // it is there already
  hasNot(CASES.first, /What moved it|What changed/)
  hasNot(CASES['no score yet'], /10|100%|How long it lasts|What moved|From next month/)
  // One rule between two sections, none before the first or after the last.
  const rules = (options) => email(options).html.split('border-top:1px').length - 1
  assert.equal(rules({ was: null }), 0)
  assert.equal(rules({}), 1)
  assert.equal(rules({ tr: track() }), 2)
  assert.equal(rules(CASES['no score yet']), 0)
  assert.equal(rules(CASES['no score yet, with Track']), 2)
})

test('no score yet: the button opens the form for the missing number', () => {
  const { html, text } = email(CASES['no score yet'])
  assert.match(text, /One number is missing: what you spend in a month\./)
  assert.deepEqual(hrefs(html), [`${APP}#/plan?add=spending`, STOP])
  assert.match(html, /role="img" aria-label="No score yet"/)
  assert.doesNotMatch(html, /class="(part|rest)"/, 'every bar is empty')
})

test('"What moved it" is said only where the change explains the score', () => {
  const title = (options) => email(options).text.match(/What (moved it|changed)\n/)[1]
  // Every change with a direction, as it lifts a score: up it explains, down it does not. The other way round for its opposite.
  for (const [from, to] of [
    [{}, { spending: 2950 }], [{}, { assets: 900_000 }], [{}, { returnRate: 0.07 }], [{}, { inflation: 0.005 }], [{}, { horizonAge: 85 }],
    [{}, { stopWorkDate: '2039-01' }], [{}, { stopWorkDate: null }],
  ]) {
    const at = JSON.stringify(to)
    assert.deepEqual([title({ from, to }), title({ was: 8, from, to })], ['moved it', 'changed'], at)
    assert.deepEqual([title({ from: to, to: from }), title({ was: 8, from: to, to: from })], ['changed', 'moved it'], `back from ${at}`)
  }
  for (const was of [7.1, 8]) {
    assert.equal(title({ was, to: { startDate: '2031-01' } }), 'changed', 'another start can do either')
    for (const label of ['other parts', 'only the exchange rates']) assert.equal(title({ ...CASES[label], was }), 'moved it', label)
  }
  assert.equal(title({ was: 7.4, to: { spending: 2950 } }), 'changed', 'the score did not move')
})

const BAR = /<td class="(b\d|rest|part)" height="(\d+)" bgcolor="(#\w+)"/g
const INK = '#0f0d17'

test('the ten bars are filled up to the score, and say it to a screen reader', () => {
  for (const [score, full, part] of [[0, 0, 0], [0.3, 0, 0.3], [5, 5, 0], [7.4, 7, 0.4], [8.9, 8, 0.9], [10, 10, 0]]) {
    const { html } = email({ score, was: null })
    const cells = [...html.matchAll(BAR)].map(([, name, height, color]) => ({ name, height: Number(height), dark: color === INK }))
    assert.equal(cells.filter((c) => c.name.startsWith('b') && c.dark).length, full, `${score}: full bars`)
    const [rest, filled] = ['rest', 'part'].map((name) => cells.find((c) => c.name === name))
    if (!part) assert.equal(rest ?? filled, undefined, `${score}: no bar in two parts`)
    else assert.ok(Math.abs(filled.height / (filled.height + rest.height) - part) < 0.02 && filled.dark && !rest.dark, `${score}: the part of a bar`)
    assert.equal(cells.length, part ? 11 : 10)
    assert.ok(html.includes(`role="img" aria-label="${score.toFixed(1)} out of 10: ${gradeOf(score)}"`), `${score}`)
  }
})

test('two amounts are bars from zero, true to scale; without two different amounts there are none', () => {
  /** The widths of the two bars, in percent. */
  const widths = (options) => {
    const { html } = email(options)
    return [...html.matchAll(/<td width="([\d.]+)%" height="38"([^>]*)>/g)].map((m) => { assert.doesNotMatch(m[2], /padding/, 'padding would add to the width'); return Number(m[1]) })
  }
  assert.deepEqual(widths({ to: { spending: 2950 } }), [100, 92.2])
  assert.deepEqual(widths({ from: { assets: 40_000 }, to: { assets: 1_250_000 } }), [3.2, 100])
  assert.deepEqual(widths({ was: 8, from: { spending: 0 }, to: { spending: 2950 } }), [100], 'nothing has no bar')
  assert.deepEqual(widths({ from: { inflation: 0.02 }, to: { inflation: 0.021 }, was: 7.4 }), [95.2, 100])
  for (const options of [{}, CASES['a month to stop working'], CASES['another start'], CASES['nothing changed'], { was: null }]) assert.deepEqual(widths(options), [])
  // A change that reads the same once rounded: the sentence, and no two equal amounts.
  const tiny = { from: { returnRate: 0.0501 }, to: { returnRate: 0.0504 } }
  assert.match(email(tiny).text, /The return you expect went up\.\n\n/)
  assert.deepEqual(widths(tiny), [])
  // A return below zero has no bar from zero, and still says both.
  assert.deepEqual(widths({ from: { returnRate: -0.02 }, to: { returnRate: 0.01 } }), [])
  assert.match(read(email({ from: { returnRate: -0.02 }, to: { returnRate: 0.01 } }).html), /November -2% December 1%/)
})

test('a year between two emails: the months carry their year', () => {
  const { text } = email({ to: { spending: 2950 }, before: { period: '2025-12' } })
  assert.match(text, /December 2025: €3,200\nDecember 2026: €2,950/)
})

test('the names people give are text, on one line and not endless', () => {
  const { html, text, subject } = email({ name: NASTY, plan: NASTY, to: { spending: 2950 }, tr: track({ goal: { name: NASTY } }) })
  assert.ok(!html.includes('<b>'))
  assert.equal(html.split('&lt;b&gt;&quot;x&quot;&amp;').length - 1, 3, 'the person, the plan and the goal')
  assert.ok(text.includes(`“${NASTY}” is up`) && text.includes(`\n${NASTY}\n`))
  assert.ok(!subject.includes(NASTY), 'no name in the subject')
  const long = email({ plan: `a\n\nHTTP ${'x'.repeat(5000)}`, tr: track({ goal: { name: `g\r\n${'y'.repeat(5000)}` } }) })
  assert.match(long.text, /“a HTTP x{92}…” is up/)
  assert.match(long.text, /\ng y{97}…\n/)
  assert.equal(email({ untested: true, plan: NASTY }).html.includes('<b>'), false)
})

test('the picture is sent as a PNG with its svg next to it, and the app reads the grade from the same place', () => {
  const svg = readFileSync(new URL('./mail-images/logo.svg', import.meta.url), 'utf8')
  assert.match(svg, /^<svg xmlns="[^"]+" viewBox="0 0 64 64" width="32" height="32">/)
  const [logo] = email().attachments
  assert.equal(logo.contentType, 'image/png')
  assert.deepEqual([8.5, 8.4, 7, 6.9, 5, 4.9, 3, 2.9].map(gradeOf), ['Excellent', 'Strong', 'Strong', 'Fair', 'Fair', 'Weak', 'Weak', 'Critical'])
  assert.match(email({ lang: 'de', score: 7.4 }).text, /7,4 von 10: Stark/)
})

test('the emails about an account, in every language: the same link in the text and on the button, nothing left to fill in', () => {
  const link = 'https://ignite.example/verify#abc'
  for (const lang of LANGUAGES) {
    for (const kind of ['verify', 'reset', 'exists']) {
      const where = `${lang} ${kind}`
      const { subject, text, html } = accountMail(kind, lang, { link })
      for (const part of [subject, text, read(html)]) assert.doesNotMatch(part, /\{\w+\}|undefined|\bnull\b|mail\./, where)
      assert.ok(subject.trim(), where)
      assert.ok(text.includes(link), where)
      assert.deepEqual(hrefs(html), [link], where)
      assert.match(html, new RegExp(`<html lang="${lang}"`), where)
    }
  }
  assert.throws(() => accountMail('other', 'en', { link }))
})
