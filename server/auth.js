// Accounts kept by Ignite itself: sessions, sign up, sign in, confirming an address, forgotten passwords, the account
// page's changes.
//
// - The first account needs the setup code the server prints at start (and keeps in DATA_DIR/setup-code), so a stranger
//   cannot claim a server that was just installed.
// - After that, new accounts are open only with ALLOW_SIGNUP=true, or to someone who holds an open invite to a shared
//   plan (one account per invite).
// - While email is on, an address must be confirmed before it can sign in. The link alone confirms nothing: it asks for
//   the password too, so only whoever chose it can finish.
// - While email is on, no answer says whether an address has an account.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { EMAIL } from './accounts.js'
import { checkPassword, hashPassword, passwordOk, MIN_PASSWORD } from './password.js'
import { CorruptDataError, readJson, writeJson } from './store.js'
import { createRateLimiter } from './lib/session.js'

export const SESSION_DAYS = 60 // absolute limit
const SESSION_IDLE_DAYS = 14 // a session unused this long ends (each use extends it)
const VERIFY_MS = 24 * 3600e3
const RESET_MS = 3600e3
/** Emails to one address in an hour, and account emails altogether. */
const MAILS_AN_HOUR = 3
const ALL_MAILS_AN_HOUR = 100
/** How long a sign-up nobody confirmed keeps its place. */
const UNCONFIRMED_MS = 48 * 3600e3
/** Sessions one person has at once: the one used longest ago goes. */
const MAX_SESSIONS = 20

const NEXT = /^(\/join|\/account|\/oauth\/consent\?id=[A-Za-z0-9_-]{16,64})$/
/** Where to go after signing in: a page of this server that asked for it, never another site. */
export const safeNext = (v) => (NEXT.test(String(v ?? '')) ? String(v) : '/')

const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex')
const oneLine = (v, max) => String(v ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, max)
const timeZone = (v) => {
  if (typeof v !== 'string' || !v || v.length > 60) return undefined
  try { new Intl.DateTimeFormat('en', { timeZone: v }) } catch { return undefined }
  return v
}

/**
 * `accounts`: server/accounts.js. `mailer`: server/mail.js; `accountMail(kind, language, { link })` its texts.
 * `invited(token)`: whether an invite to a shared plan is open. `http`: { send, readJsonBody, t }.
 */
export function createAuth({ accounts, config, dataDir, mailer, accountMail, invited, cookies, http, languages, currentLanguage, publicUrl, onPasswordReset, log }) {
  const { send, readJsonBody, t } = http
  const sessionsFile = join(dataDir, 'sessions.json')
  let sessions = {} // sha256(token) -> { userId, created, expires, seen }

  const tokenKey = (req) => { const token = cookies.read(req); return token ? sha256(token) : '' }
  const save = () => writeJson(sessionsFile, sessions)
  const idleOver = (s, now) => s.seen < now - SESSION_IDLE_DAYS * 864e5

  /** The account a session record stands for, or null: gone, removed, or signed out everywhere since it began. */
  function userOf(session, now = Date.now()) {
    if (!session || session.expires < now || idleOver(session, now)) return null
    const user = accounts.get(session.userId)
    // `ignite-cli password` cannot reach the sessions in this process: it says since when they count.
    if (!user || session.created < (user.sessionsFrom ?? 0)) return null
    return user
  }

  function currentUser(req) {
    const key = tokenKey(req)
    const session = key && Object.hasOwn(sessions, key) ? sessions[key] : null
    const user = userOf(session)
    // Record use at most once an hour, so the idle limit moves without a write on every request.
    if (user && Date.now() - session.seen > 3600e3) { session.seen = Date.now(); save().catch(() => {}) }
    return user
  }

  function prune() {
    for (const [k, s] of Object.entries(sessions)) if (!userOf(s)) delete sessions[k]
  }

  async function load() {
    // Sessions can be rebuilt (everyone signs in again), but a damaged file is kept aside for a look.
    try { sessions = await readJson(sessionsFile, {}) } catch (e) {
      if (!(e instanceof CorruptDataError)) throw e
      const aside = `${sessionsFile}.corrupt-${Date.now()}`
      await rename(sessionsFile, aside)
      console.error(`${e.message}\nMoved it to ${aside}; everyone will need to sign in again.`)
      sessions = {}
    }
    prune()
  }

  async function startSession(req, res, user) {
    const old = tokenKey(req)
    if (old) delete sessions[old]
    const token = randomBytes(32).toString('base64url')
    prune()
    const mine = Object.entries(sessions).filter(([, s]) => s.userId === user.id).sort((a, z) => z[1].seen - a[1].seen)
    for (const [k] of mine.slice(MAX_SESSIONS - 1)) delete sessions[k]
    const now = Date.now()
    sessions[sha256(token)] = { userId: user.id, created: now, expires: now + SESSION_DAYS * 864e5, seen: now }
    await save()
    res.setHeader('Set-Cookie', cookies.set(req, token))
  }

  /** Ends every session of a person, except the one whose key is `keep`. */
  async function endSessions(userId, keep = '') {
    for (const [k, s] of Object.entries(sessions)) if (s.userId === userId && k !== keep) delete sessions[k]
    await save()
  }

  const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, createdAt: u.createdAt, enteredAt: u.enteredAt ?? null, language: u.language ?? null, timeZone: u.timeZone ?? null })

  // ---------- limits: "per caller" is an IPv4 address, or the /64 of an IPv6 one ----------

  const HOUR = 3600e3
  const strikes = createRateLimiter({ windowMs: 15 * 60e3 }) // wrong passwords and codes
  const hourly = createRateLimiter({ windowMs: HOUR })
  const quarter = createRateLimiter({ windowMs: 15 * 60e3 })
  const tooMany = (res) => send(res, 429, { error: t('errors.too_many_attempts') })

  const failKeys = (req, who) => [`pw:${cookies.limitKey(req)}:${who.toLowerCase()}`, `pw:${cookies.limitKey(req)}`]
  const lockedOut = ([one, all]) => strikes.over(one, 10) || strikes.over(all, 50)
  const failed = (keys) => { for (const k of keys) strikes.hit(k) }
  const checking = new Map() // key -> password checks still running, so guesses sent at once cannot pass the lockout
  const running = (keys, by) => { for (const k of keys) { const n = (checking.get(k) || 0) + by; if (n) checking.set(k, n); else checking.delete(k) } }

  /** Whether the password is right; null when this caller is locked out (a right password is never counted). */
  async function check(keys, password, hash) {
    const [one, all] = keys
    if (strikes.over(one, 10 - (checking.get(one) || 0)) || strikes.over(all, 50 - (checking.get(all) || 0))) return null
    running(keys, 1)
    try {
      const ok = await checkPassword(password, hash)
      if (!ok) failed(keys)
      return ok
    } finally { running(keys, -1) }
  }

  // ---------- email ----------

  /** Sends without making the answer wait for the mail server (and so without telling, by time, whether one was sent). */
  function sendMail(kind, to, makeLink, language) {
    // counted before the link is made: a new link ends the earlier one, which a stranger must not be able to do at will
    const key = `mail:${to.toLowerCase()}`
    if (hourly.limited(key, MAILS_AN_HOUR) || hourly.limited('mail:all', ALL_MAILS_AN_HOUR)) return
    const m = accountMail(kind, language, { link: makeLink() })
    void mailer.send({ to, subject: m.subject, text: m.text, html: m.html }).then((r) => {
      if (r.status !== 'sent') log.error(`the ${kind} email could not be sent (${r.status})`, { event: 'mail.failed' })
    }).catch((e) => log.error(`the ${kind} email failed: ${e.message}`, { event: 'mail.failed' }))
  }

  /** A new one-time link for `user`: the secret goes after the #, which browsers never send to a server's logs. */
  function oneTimeLink(user, kind, ms) {
    const token = randomBytes(32).toString('base64url')
    accounts.update(user.id, (u) => { u[`${kind}Token`] = { hash: sha256(token), expires: Date.now() + ms } })
    return `${publicUrl()}/${kind}#${token}`
  }
  const sendVerify = (user) => sendMail('verify', user.email, () => oneTimeLink(user, 'verify', VERIFY_MS), user.language || currentLanguage())

  function tokenUser(token, kind) {
    if (typeof token !== 'string' || !token || token.length > 100) return null
    const hash = sha256(token)
    return Object.values(accounts.all()).find((u) => u[`${kind}Token`]?.hash === hash && u[`${kind}Token`].expires > Date.now()) ?? null
  }

  /**
   * Removes sign-ups whose address was never confirmed, so made-up addresses cannot fill the server for good. They hold
   * nothing: nobody has signed in to them. Never the first account.
   */
  function sweepUnconfirmed(now = Date.now()) {
    if (!mailer.enabled) return
    const all = Object.values(accounts.all()).sort((a, z) => a.createdAt - z.createdAt)
    const waiting = (link) => link && link.expires > now
    for (const u of all.slice(1)) {
      if (u.verifiedAt || u.enteredAt || u.createdAt > now - UNCONFIRMED_MS || waiting(u.verifyToken) || waiting(u.resetToken)) continue
      accounts.remove(u.id)
    }
  }

  // ---------- sign up and sign in ----------

  const inviteOf = (token) => (typeof token === 'string' && invited(token) ? sha256(token) : null)
  /** Whether an invite may still make an account: one per invite (one whose address was never confirmed is replaced). */
  const inviteFree = (hash, address) => !Object.values(accounts.all()).some((u) => u.invite === hash && u.email.toLowerCase() !== address.toLowerCase())

  async function register(req, res) {
    const body = await readJsonBody(req, 8192)
    const first = accounts.count() === 0
    const invite = first ? null : inviteOf(body.invite)
    if (!first && !config.allowSignup && !invite) return send(res, 403, { error: t('errors.register.closed') })
    const ipKey = `reg:${cookies.limitKey(req)}`
    if (hourly.over(ipKey, 10)) return send(res, 429, { error: t('errors.register.too_many') })

    if (first) {
      const given = Buffer.from(oneLine(body.code, 100))
      // read now: the code may be newer than the server's start (the last account was deleted)
      const want = Buffer.from(String(accounts.setupCode() || ''))
      const keys = failKeys(req, 'setup')
      if (lockedOut(keys)) return tooMany(res)
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) { failed(keys); return send(res, 403, { error: t('auth.signup.code_bad'), kind: 'setup_code' }) }
    }
    const name = oneLine(body.name, 80)
    const email = oneLine(body.email, 254)
    if (!name) return send(res, 400, { error: t('auth.name.required') })
    if (!EMAIL.test(email)) return send(res, 400, { error: t('auth.email.invalid') })
    if (!passwordOk(body.password)) return send(res, 400, { error: t('auth.password.short', { count: MIN_PASSWORD }) })
    if (!first && !config.allowSignup && !inviteFree(invite, email)) return send(res, 403, { error: t('errors.register.closed') })
    hourly.hit(ipKey)
    const password = await hashPassword(body.password)

    // Everything from here to the write is synchronous: two requests cannot both take an address, or both be first.
    if (first && accounts.count() !== 0) return send(res, 403, { error: t('errors.register.closed') })
    if (!first && !config.allowSignup && !inviteFree(invite, email)) return send(res, 403, { error: t('errors.register.closed') })
    const existing = accounts.byEmail(email)
    if (existing && (existing.verifiedAt || !mailer.enabled)) {
      if (!mailer.enabled) return send(res, 409, { error: t('errors.register.taken') })
      sendMail('exists', existing.email, () => `${publicUrl()}/forgot`, existing.language || currentLanguage())
      return send(res, 200, { checkMail: true })
    }
    if (!existing && accounts.count() >= config.maxAccounts) return send(res, 403, { error: t('errors.register.full') })
    const profile = { name, password, language: languages.includes(body.language) ? body.language : currentLanguage(), timeZone: timeZone(body.timeZone), ...(invite && !config.allowSignup && { invite }) }
    // An address nobody has confirmed yet is free to take again: the link goes to whoever reads it, and asks for this password.
    const user = existing
      ? accounts.update(existing.id, (u) => { Object.assign(u, profile); delete u.verifyToken })
      : accounts.add({ ...profile, email, ...(!mailer.enabled && { verifiedAt: Date.now() }) })
    log.info('account created', { event: 'account.created', user: user.id })
    if (mailer.enabled) {
      sendVerify(user)
      return send(res, 200, { checkMail: true })
    }
    const entered = accounts.update(user.id, (u) => { u.enteredAt = Date.now() })
    await startSession(req, res, entered)
    return send(res, 201, { user: publicUser(entered) })
  }

  /** Signing in on the landing page's card enters Ignite at once. */
  async function signedIn(req, res, user, zone) {
    const entered = accounts.update(user.id, (u) => {
      u.enteredAt ??= Date.now()
      if (timeZone(zone)) u.timeZone = timeZone(zone)
    })
    await startSession(req, res, entered)
    return send(res, 200, { user: publicUser(entered) })
  }

  async function login(req, res) {
    const body = await readJsonBody(req, 8192)
    const email = oneLine(body.email, 254)
    const user = accounts.byEmail(email)
    const ok = await check(failKeys(req, email), body.password, user?.password)
    if (ok === null) return tooMany(res)
    // An address not confirmed yet gets the same answer as a wrong password (else signing up and then in would tell
    // whether the address had an account), and the link again.
    const unconfirmed = ok && !user.verifiedAt && mailer.enabled
    if (unconfirmed) sendVerify(user)
    if (!ok || unconfirmed) return send(res, 401, { error: mailer.enabled ? t('auth.signin.bad_mail') : t('errors.login.wrong') })
    return signedIn(req, res, user, body.timeZone)
  }

  async function verify(req, res) {
    const body = await readJsonBody(req, 8192)
    const user = tokenUser(body.token, 'verify')
    if (!user) return send(res, 404, { error: t('auth.expired.text'), kind: 'link_expired' })
    const ok = await check(failKeys(req, user.email), body.password, user.password)
    if (ok === null) return tooMany(res)
    if (!ok) return send(res, 401, { error: t('errors.account.wrong_password') })
    // signed up again, or used, while the password was checked
    const still = tokenUser(body.token, 'verify')
    if (!still || still.password !== user.password) return send(res, 404, { error: t('auth.expired.text'), kind: 'link_expired' })
    accounts.update(user.id, (u) => { u.verifiedAt = Date.now(); delete u.verifyToken })
    return signedIn(req, res, user, body.timeZone)
  }

  async function forgot(req, res) {
    const body = await readJsonBody(req, 8192)
    const email = oneLine(body.email, 254)
    if (!mailer.enabled) return send(res, 409, { error: t('auth.forgot.no_mail') })
    if (!EMAIL.test(email)) return send(res, 400, { error: t('auth.email.invalid') })
    const key = `forgot:${cookies.limitKey(req)}`
    if (quarter.limited(key, 20)) return tooMany(res)
    const user = accounts.byEmail(email)
    if (user) sendMail('reset', user.email, () => oneTimeLink(user, 'reset', RESET_MS), user.language || currentLanguage())
    return send(res, 200, { ok: true })
  }

  async function reset(req, res) {
    const body = await readJsonBody(req, 8192)
    const expired = () => send(res, 404, { error: t('auth.expired.text'), kind: 'link_expired' })
    if (!tokenUser(body.token, 'reset')) return expired()
    if (!passwordOk(body.password)) return send(res, 400, { error: t('auth.password.short', { count: MIN_PASSWORD }) })
    const key = `reset:${cookies.limitKey(req)}`
    if (quarter.limited(key, 20)) return tooMany(res)
    const password = await hashPassword(body.password)
    const user = tokenUser(body.token, 'reset')
    if (!user) return expired()
    accounts.update(user.id, (u) => {
      u.password = password
      u.verifiedAt ??= Date.now() // the link reached their address
      delete u.resetToken
      delete u.verifyToken
    })
    await endSessions(user.id)
    await onPasswordReset(user)
    log.info('password reset', { event: 'account.password_reset', user: user.id })
    return send(res, 200, { ok: true })
  }

  async function logout(req, res) {
    const key = tokenKey(req)
    if (key) { delete sessions[key]; await save() }
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookies.clear(req) })
  }

  /** The routes anyone may call: true when `pathname` is one of them. */
  async function publicRoute(req, res, pathname) {
    if (req.method !== 'POST') return false
    const routes = { '/api/auth/register': register, '/api/auth/login': login, '/api/auth/verify': verify, '/api/auth/forgot': forgot, '/api/auth/reset': reset, '/api/auth/logout': logout }
    if (!Object.hasOwn(routes, pathname)) return false
    await routes[pathname](req, res)
    return true
  }

  /**
   * Whether `password` is this person's, counted like a sign-in; answers the request (429 or 401) and false when not.
   */
  async function confirmPassword(req, res, user, password) {
    const ok = await check(failKeys(req, user.email), password, user.password)
    if (ok === null) { tooMany(res); return false }
    if (!ok) { send(res, 401, { error: t('errors.account.wrong_password') }); return false }
    return true
  }

  /** POST /api/auth/password: a new password; every other session ends. Answers true when it was changed. */
  async function changePassword(req, res, user) {
    const body = await readJsonBody(req, 8192)
    if (!(await confirmPassword(req, res, user, body.current))) return false
    if (!passwordOk(body.next)) { send(res, 400, { error: t('auth.password.short', { count: MIN_PASSWORD }) }); return false }
    const password = await hashPassword(body.next)
    accounts.update(user.id, (u) => { u.password = password; delete u.resetToken })
    await endSessions(user.id, tokenKey(req))
    send(res, 200, { ok: true })
    return true
  }

  /** PUT /api/account/profile: the name, language and time zone. */
  async function saveProfile(req, res, user) {
    const body = await readJsonBody(req, 4096)
    const name = oneLine(body.name, 80)
    if (!name) return send(res, 400, { error: t('auth.name.required') })
    const next = accounts.update(user.id, (u) => {
      u.name = name
      if (languages.includes(body.language)) u.language = body.language
      if (timeZone(body.timeZone)) u.timeZone = timeZone(body.timeZone)
    })
    send(res, 200, { user: publicUser(next) })
    return next
  }

  return { load, currentUser, publicUser, publicRoute, confirmPassword, changePassword, saveProfile, endSessions, prune, sweepUnconfirmed }
}
