// Opt-in periodic email (the monthly check-in): who asked for which email, the scheduler that sends each of them once
// per period through your mail server, and the page that stops them. The app gives the words (the message of each
// person, the stop page's texts) and this file does the rest.
//
//   - Off until the person turns it on. A subscription is one person and one kind of email: address, language, a
//     random stop token and the last period sent, in one JSON file in the app's data directory, written atomically.
//     Turning it off forgets the address; removeUser (account deletion) forgets everything.
//   - Once a period: every hour the scheduler asks each kind for the current period key ('2026-12', '2026-W51') and
//     handles the people who have not had it, one at a time. The Idempotency-Key <app>-<kind>-<user>-<period> means a
//     restart never sends twice. A failure stays due and is tried again on the next run; the others go on.
//   - Every email holds its stop link: a message without it is not sent.
//   - The stop page is public and gives nothing away: a GET changes nothing (mail scanners follow links), a POST stops
//     the email, and both answer the same whether or not the token means anything.
//
// `mailer` is server/mail.js. Log lines hold the user's id, the kind and the period, never an address, a token or a
// message.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** The app's languages, English first. */
export const LANGUAGES = Object.freeze(['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl'])

/** One of the app's languages for a tag such as 'pt-BR', else 'en'. */
export function mailLanguage(tag) {
  const base = String(tag || '').trim().toLowerCase().split(/[-_]/)[0]
  return LANGUAGES.includes(base) ? base : 'en'
}

// The greeting with and without a name; the message starts with this.
const GREETINGS = {
  en: ['Hello {name},', 'Hello,'],
  es: ['Hola, {name}:', 'Hola:'],
  fr: ['Bonjour {name},', 'Bonjour,'],
  pt: ['Olá, {name},', 'Olá,'],
  it: ['Ciao {name},', 'Ciao,'],
  de: ['Hallo {name},', 'Hallo,'],
  sv: ['Hej {name},', 'Hej,'],
  da: ['Hej {name},', 'Hej,'],
  hi: ['नमस्ते {name},', 'नमस्ते,'],
  pl: ['Cześć, {name},', 'Cześć,'],
}

/** The first line of an email in `language`. `name` as the app shows it (line breaks and control characters dropped). */
export function greeting(language, name) {
  const [named, anonymous] = GREETINGS[mailLanguage(language)]
  const clean = Array.from(String(name ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 80).join('').trim()
  return clean ? named.replace('{name}', () => clean) : anonymous
}

// ---- periods

const DAY = 86400e3

/** The month of `date` in UTC: '2026-12'. */
export function periodMonth(date = new Date()) {
  return new Date(date).toISOString().slice(0, 7)
}

/** The ISO 8601 week of `date` in UTC: '2026-W51'. Weeks start on Monday; week 1 holds the year's first Thursday. */
export function periodWeek(date = new Date()) {
  const d = new Date(date)
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const thursday = new Date(day + (3 - ((d.getUTCDay() + 6) % 7)) * DAY) // the week belongs to its Thursday's year
  const year = thursday.getUTCFullYear()
  const week = 1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY))
  return `${year}-W${String(week).padStart(2, '0')}`
}

// ---- input

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/ // an app's or a kind's name: part of the Idempotency-Key
const TOKENISH = /^[!-~]{1,100}$/ // a user id or a period: visible ASCII, as the Idempotency-Key allows
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+$/

/** Whether `value` is an address an email can go to (one address, no spaces or line breaks). */
export const isEmail = (value) => typeof value === 'string' && value.length <= 254 && EMAIL.test(value)

// The stop page's address: https, or http on this machine only.
function stopBase(value) {
  let u
  try { u = new URL(String(value || '')) } catch { return null }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !local) return null
  u.hash = ''
  return u
}

// ---- the store

function loadStore(file) {
  let raw
  try { raw = readFileSync(file, 'utf8') } catch (e) {
    if (e?.code === 'ENOENT') return { subs: new Map() }
    return { subs: new Map(), broken: e.code || 'unreadable' }
  }
  try {
    const data = JSON.parse(raw)
    if (data?.version !== 1 || !data.subs || typeof data.subs !== 'object') return { subs: new Map(), broken: 'unknown format' }
    const subs = new Map()
    for (const [userId, kinds] of Object.entries(data.subs)) subs.set(userId, new Map(Object.entries(kinds)))
    return { subs }
  } catch {
    return { subs: new Map(), broken: 'not JSON' }
  }
}

// A temp file holds addresses too: one a crash left behind goes at the next start.
function removeTempFiles(file) {
  const prefix = `.${basename(file)}.`
  let names = []
  try { names = readdirSync(dirname(file)) } catch { return }
  for (const n of names) if (n.startsWith(prefix) && /^[0-9a-f]{12}\.tmp$/.test(n.slice(prefix.length))) {
    try { unlinkSync(join(dirname(file), n)) } catch {}
  }
}

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`)
  let fd
  try {
    fd = openSync(tmp, 'wx', 0o600)
    writeFileSync(fd, text)
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(tmp, file)
  } catch (e) {
    if (fd !== undefined) try { closeSync(fd) } catch {}
    try { unlinkSync(tmp) } catch {}
    throw e
  }
}

const digest = (s) => createHash('sha256').update(s).digest()
const publicSub = (userId, kind, r) => ({
  userId, kind, email: r.email, language: r.language, enabled: r.enabled, lastPeriod: r.lastPeriod ?? null, lastSentAt: r.lastSentAt ?? null,
})

// ---- the subscriptions and the scheduler

/**
 * Options:
 *   app       the app's name ('ignite'), part of every Idempotency-Key
 *   file      the JSON file the subscriptions live in (join(DATA_DIR, 'mailing.json'))
 *   mailer    createMailer() of mail.js; while it is not enabled the scheduler does nothing
 *   stopUrl   the public address of the app's stop page (`${PUBLIC_URL}/email/stop`); without a usable one nothing is sent
 *   kinds     { <kind>: { period, build, canSend?, enabled?, startNow? } }
 *               period(date)        the period key that is due at `date` (periodMonth, periodWeek), or null for none now
 *               build(sub, ctx)     { subject, text, html?, attachments? }, or null when there is nothing to send this period.
 *                                   ctx: { period, lastPeriod, stopUrl, greeting(name) }. text (and html) hold stopUrl
 *               canSend(sub)        false: no email now; asked again on the next run
 *               enabled()           the feature's switch: while false, no job runs for this kind
 *               startNow            true: the first email goes in the period the person opted in; default the next one
 *   log       the app's log (default console)
 *   now       the clock, in ms (tests)
 */
export function createMailing({ app, file, mailer, stopUrl, kinds, log = console, now = Date.now } = {}) {
  if (!NAME.test(String(app || ''))) throw new TypeError('createMailing needs app: the app\'s name, such as "ignite"')
  if (!file) throw new TypeError('createMailing needs file: the JSON file of the subscriptions')
  if (!mailer || typeof mailer.send !== 'function') throw new TypeError('createMailing needs mailer: createMailer() of mail.js')
  const list = Object.entries(kinds || {})
  if (!list.length) throw new TypeError('createMailing needs kinds: { <kind>: { period, build } }')
  for (const [name, k] of list) {
    if (!NAME.test(name) || typeof k?.period !== 'function' || typeof k.build !== 'function') throw new TypeError(`mailing kind ${JSON.stringify(name)} needs period and build`)
  }
  const byName = new Map(list)
  const base = stopBase(stopUrl)

  removeTempFiles(file)
  const store = loadStore(file)
  if (store.broken) log.error?.(`mailing: ${basename(file)} cannot be read (${store.broken}); it is left untouched and no email goes out`, { event: 'mailing.store_corrupt' })
  let subs = store.subs
  let running = null
  let toldOff = false

  // Every change is made on a copy, written, and only then kept: a failed write changes nothing and throws.
  const readable = () => {
    if (store.broken) throw new Error(`mailing: ${basename(file)} cannot be read (${store.broken})`)
  }
  function commit(change) {
    readable()
    const next = structuredClone(subs)
    const result = change(next)
    writeAtomic(file, JSON.stringify({ version: 1, subs: Object.fromEntries([...next].map(([u, k]) => [u, Object.fromEntries(k)])) }))
    subs = next
    return result
  }

  const record = (userId, kind) => subs.get(String(userId))?.get(kind)
  const periodOf = (kind) => {
    const p = byName.get(kind).period(new Date(now()))
    if (p === null || p === undefined) return null
    if (!TOKENISH.test(String(p))) throw new TypeError(`mailing: ${kind}: not a period key: ${JSON.stringify(p)}`)
    return String(p)
  }
  const needKind = (kind) => { if (!byName.has(kind)) throw new TypeError(`mailing: no kind ${JSON.stringify(kind)}`) }

  /** The person's subscription of one kind, or null if they never turned it on. */
  function get(userId, kind) {
    needKind(kind)
    const r = record(userId, kind)
    return r ? publicSub(String(userId), kind, r) : null
  }

  /** Turns an email on (or updates its address and language). Throws TypeError for an address it cannot use. */
  function enable(userId, kind, { email, language } = {}) {
    needKind(kind)
    const id = String(userId ?? '')
    if (!TOKENISH.test(id)) throw new TypeError('mailing: a user id is 1 to 100 visible ASCII characters')
    if (!isEmail(email)) throw new TypeError('mailing: not an email address')
    const period = periodOf(kind)
    return commit((next) => {
      const person = next.get(id) || new Map()
      next.set(id, person)
      const r = person.get(kind) || { token: randomBytes(32).toString('base64url'), enabled: false, lastPeriod: null, lastSentAt: null, createdAt: new Date(now()).toISOString() }
      const turningOn = !r.enabled
      Object.assign(r, { email, language: mailLanguage(language), enabled: true })
      if (turningOn && !byName.get(kind).startNow && period !== null) r.lastPeriod = period
      person.set(kind, r)
      return publicSub(id, kind, r)
    })
  }

  // Off: the address goes; the token and the last period stay, so old stop links still answer and nothing is sent twice.
  const off = (r) => Object.assign(r, { enabled: false, email: '' })

  /** Turns an email off. True if it was on. */
  function disable(userId, kind, { via = 'settings' } = {}) {
    needKind(kind)
    readable()
    if (!record(userId, kind)?.enabled) return false
    commit((next) => { off(next.get(String(userId)).get(kind)) })
    log.info?.('mailing: email turned off', { event: 'mailing.disabled', kind, user: String(userId), via })
    return true
  }

  /** The person's current address and language (call at every sign-in and profile change). Stores nothing new. */
  function update(userId, { email, language } = {}) {
    const person = subs.get(String(userId))
    if (!person) return false
    const changed = (r) => (r.enabled && isEmail(email) && r.email !== email) || (language && r.language !== mailLanguage(language))
    if (![...person.values()].some(changed)) return false
    commit((next) => {
      for (const r of next.get(String(userId)).values()) {
        if (r.enabled && isEmail(email)) r.email = email
        if (language) r.language = mailLanguage(language)
      }
    })
    return true
  }

  /** Forgets everything about a person (account deletion). True if there was anything. */
  function removeUser(userId) {
    readable()
    if (!subs.has(String(userId))) return false
    commit((next) => { next.delete(String(userId)) })
    return true
  }

  /** Whose stop token this is, or null. Every stored token is compared, each in constant time. */
  function findByStopToken(token) {
    const wanted = digest(typeof token === 'string' ? token.slice(0, 200) : '')
    let found = null
    for (const [userId, person] of subs) {
      for (const [kind, r] of person) {
        if (timingSafeEqual(digest(String(r.token)), wanted)) found = { userId, kind }
      }
    }
    return found
  }

  /** Turns off the email a stop link names. Whose it was, or null; never tell the visitor which. */
  function stopByToken(token) {
    readable() // never tell a person their email is stopped when that cannot be saved
    const found = findByStopToken(token)
    if (!found) return null
    if (record(found.userId, found.kind).enabled) {
      commit((next) => { off(next.get(found.userId).get(found.kind)) })
      log.info?.('mailing: email stopped from its link', { event: 'mailing.disabled', kind: found.kind, user: found.userId, via: 'stop_link' })
    }
    return found
  }

  function stopLink(r) {
    const u = new URL(base)
    u.searchParams.set('t', r.token)
    u.searchParams.set('lang', r.language)
    return u.href
  }

  function mark(userId, kind, token, period, sent) {
    // Removed or made anew while the email was on its way: there is nothing to mark.
    if (record(userId, kind)?.token !== token) return
    commit((next) => {
      const r = next.get(userId).get(kind)
      r.lastPeriod = period
      if (sent) r.lastSentAt = new Date(now()).toISOString()
    })
  }

  // One person, one kind, one period: 'sent', 'skipped' or 'failed'.
  async function one(userId, kind, token, period) {
    const spec = byName.get(kind)
    const fields = { kind, user: userId, period }
    // The person may stop, reset or delete while the checks run: look again after every wait.
    const current = () => { const r = record(userId, kind); return r && r.enabled && r.token === token && r.lastPeriod !== period ? r : null }
    let r = current()
    if (!r) return 'skipped'
    try {
      if (spec.canSend && !(await spec.canSend(publicSub(userId, kind, r)))) return 'skipped'
    } catch (e) {
      log.warn?.('mailing: could not check whether to send', { event: 'mailing.check_failed', ...fields, err: e?.message || String(e) })
      return 'failed'
    }
    r = current()
    if (!r) return 'skipped'
    const link = stopLink(r)
    let mail
    try {
      mail = await spec.build(publicSub(userId, kind, r), { period, lastPeriod: r.lastPeriod ?? null, stopUrl: link, greeting: (name) => greeting(r.language, name) })
      if (mail !== null && mail !== undefined) {
        if (typeof mail.subject !== 'string' || !mail.subject.trim() || typeof mail.text !== 'string') throw new Error('build() gave no subject or no text')
        if (!mail.text.includes(link)) throw new Error('the text does not hold the stop link')
        if (mail.html && !mail.html.includes(link) && !mail.html.includes(link.replaceAll('&', '&amp;'))) throw new Error('the html does not hold the stop link')
      }
    } catch (e) {
      log.error?.('mailing: the email could not be made', { event: 'mailing.build_failed', ...fields, err: e?.message || String(e) })
      return 'failed'
    }
    r = current()
    if (!r) return 'skipped'
    if (mail === null || mail === undefined) {
      mark(userId, kind, token, period, false)
      return 'skipped'
    }
    const result = await mailer.send({ to: r.email, subject: mail.subject, text: mail.text, html: mail.html, idempotencyKey: `${app}-${kind}-${userId}-${period}` })
    if (result.status === 'sent') {
      mark(userId, kind, token, period, true)
      log.info?.('mailing: email sent', { event: 'mailing.sent', ...fields })
      return 'sent'
    }
    // refused for good (a 5xx answer): not tried again this period
    if (result.status === 'failed') mark(userId, kind, token, period, false)
    log.warn?.('mailing: email not sent, trying again on the next run', { event: 'mailing.send_failed', ...fields })
    return 'failed'
  }

  async function pass() {
    const done = { sent: 0, skipped: 0, failed: 0 }
    if (store.broken || mailer.enabled === false || !base) {
      if (!toldOff) {
        toldOff = true
        log.warn?.(`mailing: nothing is sent (${store.broken ? 'the store cannot be read' : !base ? 'no stop page address' : 'no mail server'})`, { event: 'mailing.off' })
      }
      return done
    }
    for (const [kind, spec] of list) {
      const on = () => !spec.enabled || spec.enabled() === true
      let period
      try {
        if (!on()) continue
        period = periodOf(kind)
      } catch (e) {
        log.error?.('mailing: run failed', { event: 'mailing.run_failed', kind, err: e?.message || String(e) })
        continue
      }
      if (period === null) continue
      const due = []
      for (const [userId, person] of subs) {
        const r = person.get(kind)
        if (r && r.enabled && r.email && r.lastPeriod !== period) due.push([userId, r.token])
      }
      for (const [userId, token] of due) {
        let outcome
        try {
          if (!on()) break
          outcome = await one(userId, kind, token, period)
        } catch (e) { // the store could not be written, say
          log.error?.('mailing: run failed', { event: 'mailing.run_failed', kind, user: userId, period, err: e?.message || String(e) })
          outcome = 'failed'
        }
        done[outcome]++
      }
    }
    if (done.sent || done.failed) log.info?.('mailing: run finished', { event: 'mailing.run', ...done })
    return done
  }

  /** Sends what is due now (or waits for the run already going). Never rejects. */
  function tick() {
    if (running) return running
    running = pass()
      .catch((e) => {
        log.error?.('mailing: run failed', { event: 'mailing.run_failed', err: e?.message || String(e) })
        return { sent: 0, skipped: 0, failed: 0 }
      })
      .finally(() => { running = null })
    return running
  }

  /** Runs tick() a little after the start and then every hour. Returns the function that stops it. */
  function start({ everyMs = 3600e3, delayMs = 5 * 60e3 } = {}) {
    const first = setTimeout(tick, delayMs)
    const timer = setInterval(tick, everyMs)
    first.unref?.()
    timer.unref?.()
    return () => { clearTimeout(first); clearInterval(timer) }
  }

  return { get, enable, disable, update, removeUser, findByStopToken, stopByToken, tick, start }
}

// ---- the stop page

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const CONFIRM_KEYS = ['title', 'text', 'button', 'home']
const DONE_KEYS = ['doneTitle', 'doneText', 'home']

/**
 * The inside of the stop page, for an app that has its own page shell. state 'confirm': the words and one button, a form
 * that POSTs the token back to the same address; 'done': the words. strings: { title, text, button, doneTitle,
 * doneText, home }, already translated. No inline script or style.
 */
export function stopPageContent({ state = 'confirm', token = '', strings, home = '/' } = {}) {
  const done = state === 'done'
  const missing = (done ? DONE_KEYS : CONFIRM_KEYS).filter((k) => typeof strings?.[k] !== 'string' || !strings[k])
  if (missing.length) throw new TypeError(`mailing stop page: missing strings: ${missing.join(', ')}`)
  const s = (k) => escapeHtml(strings[k])
  const main = done
    ? `<h1>${s('doneTitle')}</h1>\n<p role="status">${s('doneText')}</p>`
    : `<h1>${s('title')}</h1>\n<p>${s('text')}</p>\n<form method="post">\n<input type="hidden" name="t" value="${escapeHtml(token)}">\n<p><button type="submit" class="ui-mail-stop">${s('button')}</button></p>\n</form>`
  return `${main}\n<p><a href="${escapeHtml(home)}">${s('home')}</a></p>`
}

/**
 * The whole stop page: the frame of the error page (ui/error.css) with the footer. Extra options: app (in the
 * title), lang, dir, stylesheets and scripts (deferred) to link instead of the shared ones, headScripts (not deferred:
 * a stored theme choice).
 */
export function renderStopPage({ app = '', lang = 'en', dir = 'ltr', stylesheets = ['/ui/error.css', '/ui/footer.css'], scripts = ['/ui/footer.js'], headScripts = [], ...content } = {}) {
  const main = stopPageContent(content)
  const title = content.state === 'done' ? content.strings.doneTitle : content.strings.title
  const head = [
    ...stylesheets.map((h) => `<link rel="stylesheet" href="${escapeHtml(h)}">`),
    ...headScripts.map((h) => `<script src="${escapeHtml(h)}"></script>`),
    ...scripts.map((h) => `<script src="${escapeHtml(h)}" defer></script>`),
  ].join('\n')
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${escapeHtml(dir)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${escapeHtml(app ? `${title} · ${app}` : title)}</title>
${head}
</head>
<body class="ui-error-page">
<main class="ui-error">
${main}
</main>
<ui-footer></ui-footer>
</body>
</html>
`
}

// The token and language of a stop request: the address first, then a posted form (a string, a Buffer, URLSearchParams
// or the object a body parser made).
function formValue(body, name) {
  if (body === null || body === undefined) return null
  if (typeof body === 'string' || Buffer.isBuffer(body)) return new URLSearchParams(String(body).slice(0, 4096)).get(name)
  if (body instanceof URLSearchParams) return body.get(name)
  return typeof body[name] === 'string' ? body[name] : null
}

/**
 * The stop route, as data: { status, headers, body }. GET and HEAD show the button and change nothing; POST stops the
 * email. Neither says whether the token meant anything. The language is the link's `lang`, else `language` (the
 * request's). Options: mailing, strings (an object for a language: (lang) => ({...})), and renderStopPage's app,
 * home, stylesheets, scripts, headScripts; render replaces renderStopPage (an app's own page shell). A POST that
 * cannot be saved throws: answer 500. The app rate limits this public route.
 */
export function stopRoute({ method = 'GET', url = '/', body, language } = {}, { mailing, strings, render = renderStopPage, ...page } = {}) {
  if (!['GET', 'HEAD', 'POST'].includes(method)) {
    return { status: 405, headers: { Allow: 'GET, HEAD, POST', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: 'Method Not Allowed\n' }
  }
  let query
  try { query = new URL(url, 'http://app.invalid').searchParams } catch { query = new URLSearchParams() }
  const asked = query.get('lang')
  const lang = mailLanguage(asked && LANGUAGES.includes(asked) ? asked : language)
  const token = String((method === 'POST' && formValue(body, 't')) || query.get('t') || '').slice(0, 200)
  if (method === 'POST') mailing.stopByToken(token)
  return {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': lang,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      // Not no-referrer: a form posted under it sends "Origin: null", which the CSRF check refuses.
      'Referrer-Policy': 'same-origin',
    },
    body: render({ ...page, state: method === 'POST' ? 'done' : 'confirm', token, lang, dir: 'ltr', strings: strings(lang) }),
  }
}
