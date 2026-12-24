// Ignite's server: serves the built app from ./dist and a JSON API for accounts and plans. Settings come from the
// environment or .env (server/config.js, .env.example); data lives in DATA_DIR as JSON files.
import { createServer } from 'node:http'
import { readFile, mkdir, stat, readdir, unlink, chmod, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, extname, normalize, sep } from 'node:path'
import { loadEnvFile, readConfig, ROOT } from './config.js'
import { openAccounts } from './accounts.js'
import { createAuth, safeNext, SESSION_DAYS } from './auth.js'
import { accountMail } from './account-mail.js'
import { createMailer } from './mail.js'
import { goalsRefusal } from './goals.js'
import { createAi, AiError, STATUS as AI_STATUS } from './ai/index.js'
import * as seo from './seo.js'
import { createLinks, MAX_LABEL, MAX_LIVE, MAX_SCENARIOS } from './links.js'
import { planTooBig } from './plan-limits.js'
import { snapshotScenarios } from './snapshot.js'
import { createCheckin } from './checkin.js'
import { createSharing, PLAN_ID_RE } from './sharing.js'
import { createIgniteMcp } from './mcp.js'
import { CorruptDataError, readJson, removeTempFiles, settled, withLock, writeFileAtomic, writeJson } from './store.js'
import { createLlm } from './lib/ai.js'
import { log } from './lib/log.js'
import * as net from './lib/net.js'
import * as problem from './lib/problem.js'
import { sendProblem, wantsHtml } from './lib/problem.js'
import { securityHeaders } from './lib/security.js'
import { createCsrfCheck, createRateLimiter, createSession } from './lib/session.js'
import { isEmail, stopPageContent, stopRoute } from './lib/mailing.js'
import { languageHeaders } from './lib/i18n-server.js'
import { SOURCE, cookieLanguage, dirOf, matchLanguage } from '../src/lib/i18n-core.js'
import { i18n, addressLanguage, currentLanguage, landingPath, t, translatorFor, withLanguage } from './i18n.js'

// Everything we write (accounts, sessions, plans, backups) is private to the service user.
process.umask(0o077)

let config
try {
  loadEnvFile()
  config = readConfig()
} catch (e) {
  console.error(`Ignite cannot start: ${e.message}`)
  process.exit(1)
}

const DIST = join(ROOT, 'dist')
const DATA_DIR = config.dataDir
const WS_DIR = join(DATA_DIR, 'workspaces')
const BACKUP_DIR = join(DATA_DIR, 'backups')
// Accounts `ignite-cli remove` took away: the running server deletes what they had (sweepRemoved).
const REMOVED_DIR = join(DATA_DIR, 'removed')
// Accounts `ignite-cli password` gave a new password: their assistants' access ends too.
const REVOKE_DIR = join(DATA_DIR, 'revoke')
const MAX_BODY = 5 * 1024 * 1024
const MAX_WORKSPACE = 1024 * 1024 // a real plan is a few KB
const KEEP_BACKUPS_PER_USER = 30
const FX_FILE = join(DATA_DIR, 'fx.json')
const FX_EVERY_MS = 24 * 3600e3
// Keep in sync with src/engine/currency.ts (CURRENCIES).
const FX_CURRENCIES = ['SGD', 'USD', 'EUR', 'GBP', 'CHF', 'AUD', 'NZD', 'CAD', 'JPY', 'HKD', 'CNY', 'INR', 'MYR', 'THB', 'IDR']

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
}

// Applied to every response. The app ships no inline scripts; inline styles are used by its chart and animation
// libraries (style attributes), and the background grain is a data: SVG (the base policy's img-src).
const SECURITY_HEADERS = securityHeaders({ add: { 'style-src': ["'unsafe-inline'"] } })

// The session cookie ignite_sid is __Host- and Secure on a server (APP_ENV=production) and behind HTTPS, a bare name on
// plain-HTTP development; HttpOnly, SameSite=Lax, Path=/. TRUST_PROXY says whose X-Forwarded-* to believe.
const session = createSession({ net, cookie: 'ignite_sid', maxAge: SESSION_DAYS * 86400, trustProxy: config.trustProxy, appEnv: config.production ? 'production' : '' })

/** The port the server listens on, once it does: the public address in development is made from it. */
let port = config.port
const publicUrl = () => config.publicUrl || `http://localhost:${port}`
const originOf = (req) => seo.originFor(req, session.isHttps(req), config.publicUrl)

const accounts = openAccounts(DATA_DIR)
const mailer = createMailer({ smtp: config.smtp, replyTo: config.replyTo, log })
// The AI second opinion and ideas: through the model server of AI_BASE_URL and AI_MODEL (server/lib/ai.js). Without
// them there is no AI to offer and the app says nothing about it.
const llm = createLlm({ stateFile: join(DATA_DIR, 'ai.json'), log: { warn: (m) => log.warn(m, { event: 'ai.warn' }) } })
const ai = createAi({ llm, log, language: currentLanguage })
const links = createLinks({ dir: join(DATA_DIR, 'links') })
// The monthly check-in email (server/checkin.js): offered with CHECKIN_EMAIL=true and a mail server.
const checkin = createCheckin({
  dir: DATA_DIR,
  mailer,
  publicUrl: config.publicUrl,
  enabled: () => config.features.checkin,
  goalsOn: () => config.features.goals,
  userById: (id) => accounts.get(id),
  workspaceOf: (user) => readJson(wsFile(user.id), null),
  rates: () => (fx ? { perUsd: fx.perUsd, date: fx.date, source: fx.source } : null),
  withSwr: () => config.features.withdrawalRate,
  translatorFor,
  log,
})
/** The optional features the browser needs to know about (read when the app opens). */
const clientFeatures = () => ({
  withdrawalRate: config.features.withdrawalRate,
  report: config.features.report,
  adviserLinks: config.features.adviserLinks,
  checkin: checkin.available(),
  sharing: config.features.sharing,
  goals: config.features.goals,
  mcp: config.features.mcp,
})

// Data files are read and written through server/store.js: atomic, flushed writes, one queue per file, and a damaged
// file is reported instead of being read as empty.

/** A backup or cached file that can't be parsed is skipped (with a log line) rather than failing the request. */
async function readJsonOrSkip(file, fallback) {
  try { return await readJson(file, fallback) } catch (e) { console.error(`skipped: ${e.message}`); return fallback }
}

// ---------- rate limiting (fixed windows, in memory, bounded) ----------

// "Per IP" means per session.limitKey(req): an IPv4 address, or the /64 an IPv6 address belongs to. Each limit checks
// first (over) and counts what it counts (hit). The limits of signing in and signing up are server/auth.js's.
const limit = (max, windowMs) => {
  const l = createRateLimiter({ windowMs })
  return { over: (key) => l.over(key, max), hit: (key) => { l.hit(key) }, reset: (key) => l.reset(key) }
}
const LIMITS = {
  aiPerIp: limit(30, 60 * 60e3), // AI requests per IP (server/lib/ai.js also limits each person and the day's total)
  linkOpenPerIp: limit(60, 15 * 60e3), // adviser links opened (or tried) per IP
  linkWritePerUser: limit(30, 60 * 60e3), // adviser links made or renewed per user
  stopPerIp: limit(30, 15 * 60e3), // check-in stop page opened or posted per IP
  inviteMakePerUser: limit(30, 60 * 60e3), // shared plan invites made per user
  invitePerKey: limit(30, 15 * 60e3), // invite secrets looked up or used, per user and per IP
}

// enteredAt: when the person first entered Ignite (pressed "Enter Ignite" on the landing page, or signed in from its
// card). Until then `/` shows them the landing page.
function markEntered(user) {
  if (!user.enteredAt) accounts.update(user.id, (u) => { u.enteredAt = Date.now() })
}
const themeOf = (u) => (u?.theme === 'light' || u?.theme === 'dark' ? u.theme : null)

// ---------- http helpers ----------

/**
 * Sends an answer. Every 4xx and 5xx goes out as Problem Details (lib/problem.js): an object body becomes its extension members, so `error` (the message the page shows), `kind` and the 409's
 * newer plan stay where the front end (src/state/store.ts) reads them; a string body becomes `detail`.
 */
const send = (res, code, body, headers = {}) => {
  const isObj = body !== null && typeof body === 'object'
  if (code >= 400) return sendProblem(res, code, undefined, isObj ? undefined : body || undefined, { headers, extra: isObj ? body : undefined })
  res.writeHead(code, { 'Content-Type': isObj ? 'application/json' : 'text/plain', 'Cache-Control': 'no-store', ...headers })
  res.end(isObj ? JSON.stringify(body) : body)
}

const readBody = (req, limit = MAX_BODY) =>
  new Promise((ok, failP) => {
    let size = 0
    const chunks = []
    // Over the limit: keep reading but discard, so the client gets a 413 instead of a reset connection.
    // (Caddy caps request bodies and the request timeout bounds how long this can go on.)
    req.on('data', (c) => { size += c.length; if (size <= limit) chunks.push(c) })
    req.on('end', () => (size > limit ? failP(new Error('too large')) : ok(Buffer.concat(chunks).toString('utf8'))))
    req.on('error', failP)
  })
class TooLarge extends Error {}
/** Parses a JSON object body; malformed JSON gives {}. A body over the limit throws TooLarge (answered with 413). */
const readJsonBody = async (req, limit) => {
  let raw
  try { raw = await readBody(req, limit) } catch { throw new TooLarge() }
  try {
    const v = JSON.parse(raw || '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch { return {} }
}

/**
 * CSRF defence for state-changing API calls (the session cookie is also SameSite=Lax):
 * - Ignite's own rule: the body must be JSON (exact media type), which cross-site forms and "simple" fetches cannot send
 *   without a CORS preflight. That makes Content-Type the header the shared check requires (its `header` option), so a
 *   client that sends neither Origin nor Sec-Fetch-Site (curl, the tests) still may write with a JSON body;
 * - createCsrfCheck (lib/session.js): Sec-Fetch-Site, when sent, is same-origin, and Origin, when sent,
 *   is PUBLIC_URL's origin (without PUBLIC_URL, local development: the Host's).
 */
const sameOrigin = createCsrfCheck({ header: 'content-type', origin: config.publicUrl })
const isJson = (req) => String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === 'application/json'
const isSafeWrite = (req) => isJson(req) && sameOrigin(req)

// ---------- workspaces ----------

const wsFile = (userId) => join(WS_DIR, `${userId}.json`)
const wsLock = (userId) => `workspace:${userId}` // held while a request reads, checks and replaces a user's plan
const lastBackup = new Map()
const backupDir = (userId) => join(BACKUP_DIR, userId)

async function pruneBackups(userId) {
  const dir = backupDir(userId)
  const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort()
  for (const f of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS_PER_USER))) await unlink(join(dir, f)).catch(() => {})
}

/**
 * Snapshot the current plan into the user's history under `name` (never overwrites an existing snapshot).
 * Returns true if the snapshot exists afterwards; false when there was no plan yet to copy.
 */
async function snapshot(userId, name) {
  await mkdir(backupDir(userId), { recursive: true, mode: 0o700 })
  const target = join(backupDir(userId), `${name}.json`)
  let ok = false
  // Copied through a flushed temp file and linked in only if absent, so a crash can't leave a truncated snapshot.
  try { await writeFileAtomic(target, await readFile(wsFile(userId)), { exclusive: true }); ok = true } catch (e) { ok = e?.code === 'EEXIST' }
  await pruneBackups(userId)
  return ok
}

async function saveWorkspace(userId, doc) {
  // Keep the plan as it was at the start of each day (first save of the day snapshots the previous version).
  const day = new Date().toISOString().slice(0, 10)
  if (lastBackup.get(userId) !== day && (await snapshot(userId, day))) lastBackup.set(userId, day)
  await writeJson(wsFile(userId), doc)
}

// ---------- shared plans (SHARING=true; server/sharing.js) ----------

const sharingOn = () => config.features.sharing
/**
 * This server cannot say who may open whose plan: shares.json is unreadable. Routes about someone else's plan answer 503
 * then, so no app takes it for a removal and drops its copy (store.ts).
 */
const sharingUnread = () => sharingOn() && !sharing.readable()
const sharingUnavailable = (res) => send(res, 503, { kind: 'sharing_unavailable' }, { 'Retry-After': '30' })
/**
 * 404 for someone else's plan. `kind: 'not_shared'` only when sharing is on and this person has no role in it: the app
 * drops its copy of a shared plan on that alone (or on a list from GET /api/plans without it).
 */
const noPlan = (res, user, ownerId) => send(res, 404, sharingOn() && sharing.readable() && !sharing.roleFor(user, ownerId)
  ? { error: 'not found', kind: 'not_shared' } : { error: 'not found' })
const sharing = createSharing({
  dir: DATA_DIR,
  enabled: sharingOn,
  unread: sharingUnread,
  unavailable: sharingUnavailable,
  users: () => accounts.all(),
  plans: { file: wsFile, locked: (userId, fn) => withLock(wsLock(userId), fn), save: saveWorkspace, snapshot },
  goalsOn: () => config.features.goals,
  http: { send, readJsonBody, t, limitKey: (req) => session.limitKey(req) },
  limits: LIMITS,
  markEntered,
  log,
})
/** `?plan=<owner id>` of a workspace request, or null. */
const planParam = (req) => new URL(req.url, 'http://x').searchParams.get('plan')
const sameTag = (header, etag) => String(header || '').replace(/^W\//, '') === etag.replace(/^W\//, '')

/** GET /api/workspace: my plan, or the one `?plan=` names when I have a role in it (else it does not exist). */
async function readPlanRoute(req, res, user, ownerId) {
  if (!sharingOn()) {
    const doc = await readJson(wsFile(user.id), null)
    return doc ? send(res, 200, doc) : send(res, 204, '')
  }
  const found = await withLock(wsLock(ownerId), async () => {
    const role = sharing.roleFor(user, ownerId)
    if (!role) return null
    const doc = await readJson(wsFile(ownerId), null)
    return { role, doc: doc && (await sharing.view(user, ownerId, doc)) }
  })
  if (!found) return noPlan(res, user, ownerId)
  if (!found.doc) return send(res, 204, '')
  // The open app asks every 20 seconds while a plan is shared: unchanged is a 304.
  const etag = `W/"${createHash('sha256').update(`${found.role}\n${JSON.stringify(found.doc)}`).digest('base64url').slice(0, 22)}"`
  const headers = { ETag: etag, 'Plan-Role': found.role }
  if (sameTag(req.headers['if-none-match'], etag)) {
    res.writeHead(304, { 'Cache-Control': 'no-store', ...headers })
    return res.end()
  }
  return send(res, 200, found.doc, headers)
}

/** PUT /api/workspace. While sharing is on, server/sharing.js decides what this person's role may change. */
async function writePlanRoute(req, res, user, ownerId) {
  const doc = await readJsonBody(req, MAX_WORKSPACE)
  if (doc.version !== 1 || !Array.isArray(doc.scenarios) || doc.scenarios.length > 500 || planTooBig(doc)) return send(res, 400, { error: 'invalid workspace' })
  const base = Number(req.headers['if-match-updated'] || 0)
  // Check and save under the owner's lock, so two saves based on the same version can't both pass the check.
  const result = await withLock(wsLock(ownerId), async () => {
    if (sharingOn()) return sharing.save(user, ownerId, doc, base)
    if (ownerId !== user.id) return { notFound: true } // switched off while the request waited
    const current = await readJson(wsFile(user.id), null)
    // The client must have seen the latest saved version; otherwise hand it back so the client can merge.
    if (current && base !== current.updatedAt) return { conflict: current }
    // It saw a plan that is gone: the person reset Ignite (here, on another device or in the Account window). An open
    // page must not bring the old plan back; it starts again from a blank plan (410, store.ts).
    if (!current && base > 0) return { gone: true }
    // Goals and kept plans made by this save need GOALS=true.
    const refused = goalsRefusal({ current, doc, on: config.features.goals })
    if (refused === 'shape') return { invalid: true }
    if (refused) return { goalsRefused: refused }
    doc.updatedAt = Math.max(Date.now(), (current?.updatedAt || 0) + 1)
    await saveWorkspace(user.id, doc)
    await sharing.forgetOwn(user.id)
    return { updatedAt: doc.updatedAt, before: current, after: doc }
  })
  if (result.notFound) return noPlan(res, user, ownerId)
  if (result.conflict) return send(res, 409, result.conflict)
  if (result.gone) return send(res, 410, { kind: 'reset' })
  if (result.readOnly) return send(res, 403, { error: t('errors.share.read_only'), kind: 'read_only' })
  if (result.ownerOnly) return send(res, 403, { error: t('errors.share.owner_only'), kind: 'owner_only' })
  if (result.invalid) return send(res, 400, { error: 'invalid workspace' })
  if (result.goalsRefused) {
    log.info('goals refused', { event: 'goals.refused', user: user.id, reason: result.goalsRefused, shared: ownerId !== user.id })
    return send(res, 403, { error: t('errors.goals_refused'), kind: 'goals_refused', reason: result.goalsRefused })
  }
  return send(res, 200, { updatedAt: result.updatedAt })
}

/**
 * Removes everything stored for a person except the account itself: plan, version history, shares on both sides,
 * adviser links, the check-in email and the AI assistants connected to their plan.
 */
async function wipeUserData(userId) {
  await withLock(wsLock(userId), async () => {
    await rm(wsFile(userId), { force: true })
    await rm(backupDir(userId), { recursive: true, force: true })
    lastBackup.delete(userId)
    // Inside the lock, so a partner's save waiting for it finds no access. Also while sharing is switched off.
    await sharing.removeUser(userId)
  })
  await links.removeOwner(userId)
  await checkin.remove({ id: userId })
  mcpServer.mcp.revokeUser(userId)
}

/** Deletes an account and everything it had. */
async function wipePerson(userId) {
  // The account first: from here on no request is this person's, so nothing new is written for them.
  accounts.remove(userId)
  await auth.endSessions(userId)
  await wipeUserData(userId)
  await ai.deleteUser(userId)
}

/**
 * What `ignite-cli` left for the running server: accounts removed (DATA_DIR/removed/<id>, their data goes now) and
 * accounts given a new password (DATA_DIR/revoke/<id>, their sessions and assistants end).
 */
async function sweepRemoved() {
  for (const id of await readdir(REVOKE_DIR).catch(() => [])) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) continue
    try {
      mcpServer.mcp.revokeUser(id)
      auth.prune()
      await unlink(join(REVOKE_DIR, id))
    } catch (e) {
      log.error(`could not end the access of an account given a new password: ${e.message}`, { event: 'account.sweep_failed', user: id })
    }
  }
  for (const id of await readdir(REMOVED_DIR).catch(() => [])) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || accounts.get(id)) continue
    try {
      await wipePerson(id)
      await unlink(join(REMOVED_DIR, id))
      log.info('deleted the data of a removed account', { event: 'account.swept', user: id })
    } catch (e) {
      log.error(`could not delete the data of a removed account: ${e.message}`, { event: 'account.sweep_failed', user: id })
    }
  }
}

const VERSION_RE = /^[0-9A-Za-z_-]{1,80}$/
async function listVersions(userId) {
  const dir = backupDir(userId)
  const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort().reverse()
  const out = []
  for (const f of files) {
    const name = f.slice(0, -5)
    const doc = await readJsonOrSkip(join(dir, f), null)
    if (!doc || !Array.isArray(doc.scenarios)) continue
    out.push({
      name,
      kind: name.endsWith('-before-restore') ? 'before-restore' : 'daily',
      savedAt: doc.updatedAt || (await stat(join(dir, f))).mtimeMs,
      scenarios: doc.scenarios.length,
      checkIns: Array.isArray(doc.actuals) ? doc.actuals.length : 0,
      names: doc.scenarios.slice(0, 4).map((s) => String(s.name || '').slice(0, 60)),
    })
  }
  return out
}
async function readVersion(userId, name) {
  if (!VERSION_RE.test(String(name || ''))) return null
  const files = await readdir(backupDir(userId)).catch(() => [])
  if (!files.includes(`${name}.json`)) return null // only files that exist in this user's own history
  return readJsonOrSkip(join(backupDir(userId), `${name}.json`), null)
}

// ---------- exchange rates (refreshed daily; no user data is ever sent) ----------

let fx = null // { perUsd: { CUR: units per 1 USD }, date: 'YYYY-MM-DD', source, fetchedAt }

const validRates = (perUsd) => FX_CURRENCIES.every((c) => Number.isFinite(perUsd?.[c]) && perUsd[c] > 0)
const pick = (rates) => Object.fromEntries(FX_CURRENCIES.map((c) => [c, c === 'USD' ? 1 : Number(rates?.[c])]))

const FX_SOURCES = [
  {
    name: 'European Central Bank reference rates (frankfurter.dev)',
    async load() {
      const symbols = FX_CURRENCIES.filter((c) => c !== 'USD').join(',')
      const r = await fetch(`https://api.frankfurter.dev/v1/latest?base=USD&symbols=${symbols}`, { signal: AbortSignal.timeout(15_000) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = await r.json()
      return { perUsd: pick(j.rates), date: String(j.date) }
    },
  },
  {
    name: 'open.er-api.com',
    async load() {
      const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(15_000) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = await r.json()
      if (j.result !== 'success') throw new Error('bad response')
      return { perUsd: pick(j.rates), date: new Date(j.time_last_update_unix * 1000).toISOString().slice(0, 10) }
    },
  },
]

async function refreshFx() {
  for (const src of FX_SOURCES) {
    try {
      const { perUsd, date } = await src.load()
      if (!validRates(perUsd)) throw new Error('missing or invalid rates')
      fx = { perUsd, date, source: src.name, fetchedAt: Date.now() }
      await writeJson(FX_FILE, fx)
      console.log(`fx: ${FX_CURRENCIES.length} rates for ${date} from ${src.name}`)
      return
    } catch (e) {
      console.warn(`fx: ${src.name} failed: ${e.message}`)
    }
  }
  console.warn(fx ? `fx: keeping rates from ${fx.date}` : 'fx: no rates yet; the app uses built-in approximations')
}

// ---------- adviser links (ADVISER_LINKS=true; server/links.js) ----------

const linksOn = () => config.features.adviserLinks
/** What every answer about an opened link carries: not indexed, never a referrer, never cached (send's default). */
const PRIVATE_PAGE = Object.freeze({ 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' })

/** The visitor's side: the chosen scenarios' inputs, or the same 404 for a wrong, revoked or expired secret. */
async function openLink(req, res) {
  if (!linksOn()) return send(res, 404, undefined, PRIVATE_PAGE)
  const ip = `link|${session.limitKey(req)}`
  if (LIMITS.linkOpenPerIp.over(ip)) return send(res, 429, { error: t('errors.too_many_attempts') }, PRIVATE_PAGE)
  LIMITS.linkOpenPerIp.hit(ip)
  const { token } = await readJsonBody(req, 1024)
  const found = await links.open(token)
  // The owner and the scenarios come from the link's own record, never from the request.
  const workspace = found && accounts.get(found.owner) ? await readJson(wsFile(found.owner), null) : null
  const scenarios = workspace ? snapshotScenarios(workspace, found.link.scenarioIds) : []
  if (!scenarios.length) return send(res, 404, { error: t('errors.link.gone'), kind: 'link_gone' }, PRIVATE_PAGE)
  log.info('adviser link opened', { event: 'link.opened', user: found.owner, link: found.link.id })
  return send(res, 200, {
    scenarios,
    displayCurrency: workspace.displayCurrency,
    realTerms: workspace.realTerms === true,
    withSwr: config.features.withdrawalRate,
    fx: fx ? { perUsd: fx.perUsd, date: fx.date, source: fx.source } : null,
    expiresAt: found.link.expiresAt,
  }, PRIVATE_PAGE)
}

/** The owner's side: list, make, renew and revoke links. */
async function linksApi(req, res, pathname, user) {
  if (!linksOn()) return send(res, 404)
  const m = req.method
  const found = /^\/api\/links\/([A-Za-z0-9_-]{1,32})(\/renew)?$/.exec(pathname)
  if (pathname === '/api/links' && m === 'GET') return send(res, 200, { links: await links.list(user.id), max: MAX_LIVE })
  if (found && !found[2] && m === 'DELETE') {
    if (!(await links.revoke(user.id, found[1]))) return send(res, 404)
    log.info('adviser link revoked', { event: 'link.revoked', user: user.id, link: found[1] })
    return send(res, 200, { ok: true })
  }
  const creating = pathname === '/api/links' && m === 'POST'
  if (!creating && !(found?.[2] && m === 'POST')) return send(res, 404)
  const key = `links|${user.id}`
  if (LIMITS.linkWritePerUser.over(key)) return send(res, 429, { error: t('errors.too_many_attempts') })
  LIMITS.linkWritePerUser.hit(key)
  const full = () => send(res, 409, { error: t('errors.link.limit', { max: MAX_LIVE }), kind: 'link_limit' })
  if (!creating) {
    const renewed = await links.renew(user.id, found[1])
    if (!renewed) return send(res, 404)
    if (renewed.full) return full()
    log.info('adviser link renewed', { event: 'link.renewed', user: user.id, link: found[1] })
    return send(res, 200, renewed)
  }
  const body = await readJsonBody(req, 4096)
  // Only scenarios in this person's own saved plan can be shared.
  const own = new Set(((await readJson(wsFile(user.id), null))?.scenarios ?? []).map((s) => s?.id))
  const scenarioIds = [...new Set(Array.isArray(body.scenarioIds) ? body.scenarioIds : [])].filter((id) => typeof id === 'string' && own.has(id))
  if (!scenarioIds.length || scenarioIds.length > MAX_SCENARIOS) return send(res, 400, { error: t('errors.link.scenarios', { max: MAX_SCENARIOS }) })
  const label = typeof body.label === 'string' ? body.label.trim().slice(0, MAX_LABEL) : ''
  const made = await links.create(user.id, { scenarioIds, label })
  if (made.full) return full()
  log.info('adviser link made', { event: 'link.created', user: user.id, link: made.link.id })
  return send(res, 201, made)
}

// ---------- AI second opinion and ideas (server/ai/index.js) ----------

/**
 * /api/ai/assumptions and /api/ai/levers (POST: the second opinion; AI-suggested ideas) and /api/ai/usage (GET: what the
 * person has left today). Without a model server: 404 and `ai: null` in /api/auth/me. The answer is checked here
 * (server/ai/) and the browser measures every idea before anything changes.
 */
async function aiApi(req, res, pathname, user) {
  if (!ai.enabled) return send(res, 404, { error: t('errors.ai.off') })
  const route = pathname.slice('/api/ai/'.length)
  const asks = (route === 'assumptions' || route === 'levers') && req.method === 'POST'
  if (!asks && !(route === 'usage' && req.method === 'GET')) return send(res, 404, { error: t('errors.ai.off') })
  try {
    if (!asks) return send(res, 200, await ai.usage(user.id))
    const ipKey = `ai|${session.limitKey(req)}`
    if (LIMITS.aiPerIp.over(ipKey)) return send(res, 429, { error: t('errors.ai.too_many'), kind: 'busy' })
    LIMITS.aiPerIp.hit(ipKey)
    const body = await readJsonBody(req, 64 * 1024)
    if (route === 'levers') {
      return send(res, 200, await ai.levers(user.id, body))
    }
    return send(res, 200, await ai.opinion(user.id, body))
  } catch (e) {
    if (!(e instanceof AiError)) {
      if (e instanceof TooLarge) throw e // a body over the limit: the usual 413
      log.error('AI request failed', { event: 'ai.failed', error: String(e?.message ?? e).slice(0, 200) })
      return send(res, 502, { error: t('errors.ai.failed'), kind: 'unavailable' })
    }
    return send(res, AI_STATUS[e.kind] ?? 502, { error: e.message, kind: e.kind, ...(e.scope && { scope: e.scope }), ...(e.resetsAt && { resetsAt: e.resetsAt }) })
  }
}

// ---------- monthly check-in email (server/checkin.js) ----------

/** The switch in Settings: GET { on, email }, PUT { on }. */
async function checkinApi(req, res, user) {
  if (!checkin.available() || (req.method !== 'GET' && req.method !== 'PUT')) return send(res, 404)
  const { on: wasOn, email: stored } = checkin.status(user.id)
  if (req.method === 'GET') return send(res, 200, { on: wasOn, email: stored ?? user.email })
  const { on } = await readJsonBody(req, 1024)
  if (on !== true) {
    await checkin.disable(user)
    return send(res, 200, { on: false, email: user.email })
  }
  if (!wasOn) {
    if (!isEmail(user.email)) return send(res, 409, { error: t('errors.checkin.no_email'), kind: 'no_email' })
    checkin.enable(user.id, { email: user.email, language: currentLanguage() })
    log.info('check-in email turned on', { event: 'checkin.enabled', user: user.id })
  }
  return send(res, 200, checkin.status(user.id))
}

/**
 * /email/stop?t=<token>, the link in every check-in: public, since the token is the authorisation. A GET shows one button
 * and changes nothing; the button's POST stops the email; a wrong token gets the same answers (stopRoute of lib/mailing.js).
 * It works with CHECKIN_EMAIL off too: a person can always stop an email. Its address is never logged.
 */
async function stopPage(req, res) {
  const ip = `stop|${session.limitKey(req)}`
  if (LIMITS.stopPerIp.over(ip)) return send(res, 429, { error: t('errors.too_many_attempts') })
  LIMITS.stopPerIp.hit(ip)
  let body
  if (req.method === 'POST') {
    try { body = await readBody(req, 1024) } catch { throw new TooLarge() }
  }
  let shell = null
  try { shell = await readFile(join(DIST, 'error.html'), 'utf8') } catch { /* not built: the shared plain page */ }
  const theme = (() => { try { return themeOf(auth.currentUser(req)) } catch { return null } })()
  const strings = (lang) => {
    const t = translatorFor(lang)
    return { title: t('checkin.stop.title'), text: t('checkin.stop.text'), button: t('checkin.stop.button'), doneTitle: t('checkin.stop.done_title'), doneText: t('checkin.stop.done_text'), home: t('checkin.stop.home') }
  }
  // Ignite's look: the error page's frame (header, theme, footer) around the module's words and button.
  const render = shell && ((page) => shell
    .replace(/<html\s[^>]*data-ui-error="[^"]*"[^>]*>/, `<html lang="${page.lang}" dir="${dirOf(page.lang)}"${theme === 'light' || theme === 'dark' ? ` data-ui-theme="${theme}"` : ''}>`)
    .replace(/<script src="\/ui\/error\.js" defer><\/script>/, '')
    .replace(/<title>[^<]*<\/title>/, () => `<title>${page.state === 'done' ? page.strings.doneTitle : page.strings.title} · Ignite</title>`)
    .replace(/(<main class="ui-error[^"]*")>[\s\S]*?<\/main>/, (_, open) => `${open} data-mail-stop>\n${stopPageContent(page)}\n</main>`))
  // A language picked in the footer (the ui_lang cookie) wins over the one the email was written in.
  const address = new URL(req.url, 'http://x')
  if (matchLanguage(cookieLanguage(req.headers.cookie))) address.searchParams.delete('lang')
  const a = stopRoute({ method: req.method, url: `${address.pathname}${address.search}`, body, language: currentLanguage() },
    { mailing: checkin.stopper(), strings, app: 'Ignite', ...(render && { render }) })
  res.writeHead(a.status, a.headers)
  res.end(req.method === 'HEAD' ? undefined : a.body)
}

// ---------- static ----------

async function serveStatic(req, res) {
  let url
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { return send(res, 400) }
  if (url.includes('\0')) return send(res, 400)
  let file = normalize(join(DIST, url))
  // Must stay inside dist/ (compare with the separator so "dist-other/" can't match).
  if (file !== DIST && !file.startsWith(DIST + sep)) return send(res, 403)
  if (url === '/' || url === '/index.html' || addressLanguage(url) || aboutLanguage(url)) return servePage(req, res, 200, url === '/index.html' ? '/' : url)
  if (url === '/guide') return serveGuidePage(req, res)
  if (url === '/guide.html') return serveError(req, res, 404) // the page's source: /guide is its address
  if (url === '/r') return servePrivatePage(req, res, linksOn())
  if (url === '/join') return servePrivatePage(req, res, sharingOn())
  // The pages of an account: the page reads the link's secret from the address' fragment.
  if (url === '/verify' || url === '/reset' || url === '/forgot') return servePrivatePage(req, res, true)
  if (url === '/account') return auth.currentUser(req) ? servePrivatePage(req, res, true) : redirect(res, '/?next=%2Faccount')
  // The app's pages are `/`, `/<code>/`, the about pages and the ones above (its screens are #/ addresses): any other
  // address that is not a file is a 404.
  if (url === '/error.html') return serveError(req, res, 404)
  try { if (!(await stat(file)).isFile()) throw 0 } catch { return serveError(req, res, 404) }
  try {
    const data = await readFile(file)
    const immutable = file.startsWith(join(DIST, 'assets') + sep)
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    send(res, 404, 'Build not found. Run `npm run build` first.')
  }
}

/**
 * /r (an adviser link), /join (a plan invite) and the account pages: the app's shell without the landing. Their
 * secret is the address' fragment, which the browser never sends; the page posts it (openLink, server/sharing.js).
 * A 404 page while their feature is turned off.
 */
async function servePrivatePage(req, res, on) {
  if (!on) return serveError(req, res, 404)
  let html
  try { html = await readFile(join(DIST, 'index.html'), 'utf8') } catch { return send(res, 404, 'Build not found. Run `npm run build` first.') }
  const lang = currentLanguage()
  const body = seo.renderShell(html, { origin: originOf(req), landing: false, lang, t: translatorFor(lang) })
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store', ...PRIVATE_PAGE, ...languageHeaders(lang) })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/**
 * /guide, the User guide on a page of its own (guide.html, built with the app; the guide itself is /guide/<code>.json,
 * compiled from guide/*.md by scripts/build-guide.mjs). It works signed out, the guide is not private. Out of search: the
 * meta tag in the page and X-Robots-Tag, no canonical or alternates, and it is not in the sitemap.
 */
const guideTitles = new Map()
async function guideTitle(lang) {
  if (guideTitles.has(lang)) return guideTitles.get(lang)
  let title = 'User guide · Ignite'
  try {
    const compiled = JSON.parse(await readFile(join(DIST, 'guide', `${lang}.json`), 'utf8'))
    if (typeof compiled.title === 'string' && compiled.title) title = compiled.title
  } catch { /* not built: English */ }
  guideTitles.set(lang, title)
  return title
}
const htmlText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
async function serveGuidePage(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' })
  let html
  try { html = await readFile(join(DIST, 'guide.html'), 'utf8') } catch { return send(res, 404, 'Build not found. Run `npm run build` first.') }
  const lang = currentLanguage()
  const title = await guideTitle(lang)
  let user = null
  try { user = auth.currentUser(req) } catch { /* no session */ }
  const theme = themeOf(user)
  const fixed = theme ? ` data-ui-theme="${theme}"` : ''
  const body = html
    .replace(/<html\s[^>]*>/, `<html lang="${lang}" dir="${dirOf(lang)}" data-app="Ignite"${fixed}>`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${htmlText(title)}</title>`)
    .replace(/(<h1 data-guide-title[^>]*>)[^<]*(<\/h1>)/, (_, open, close) => `${open}${htmlText(title.split(' · ')[0])}${close}`)
  res.writeHead(200, {
    'Content-Type': MIME['.html'],
    'Cache-Control': 'no-store',
    ...languageHeaders(lang),
    'X-Robots-Tag': 'noindex, nofollow',
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/**
 * An unknown address (404) or a server error (500) outside /api/: browsers
 * get dist/error.html, the error page in Ignite's look, in the request's language (public/ui/error.js fills in
 * the words from <html lang>) and out of search; every other client gets Problem Details JSON. Never a stack trace or
 * the request on the page: the cause goes to the log.
 */
async function serveError(req, res, status) {
  if (!wantsHtml(req)) return sendProblem(res, status)
  let html
  try { html = await readFile(join(DIST, 'error.html'), 'utf8') } catch { return sendProblem(res, status) }
  const lang = currentLanguage()
  let theme = null
  try { theme = themeOf(auth.currentUser(req)) } catch { /* no session */ }
  const fixed = theme ? ` data-ui-theme="${theme}"` : ''
  const body = html.replace(/<html\s[^>]*data-ui-error="[^"]*"[^>]*>/, `<html lang="${lang}" dir="${dirOf(lang)}" data-ui-error="${status === 404 ? '404' : '500'}" data-app="Ignite"${fixed}>`)
  res.writeHead(status, {
    'Content-Type': MIME['.html'],
    'Cache-Control': 'no-store',
    ...languageHeaders(lang),
    Vary: `${languageHeaders(lang).Vary}, Accept`,
    'X-Robots-Tag': 'noindex',
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/** robots.txt and sitemap.xml (server/seo.js). */
function sendText(req, res, type, body) {
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/**
 * The about page's language: `/about` is English, `/<code>/about` the other languages; null for any other address.
 * It shows the landing page to anyone, signed in or not its
 * canonical address is the landing's (`/` or `/<code>/`), so search engines index the landing once.
 */
function aboutLanguage(pathname) {
  if (pathname === '/about') return SOURCE
  const m = /^\/([a-z]{2})\/about$/.exec(pathname)
  return m && addressLanguage(`/${m[1]}/`) ? m[1] : null
}

/**
 * index.html in the request's language (server/i18n.js, server/seo.js), with absolute addresses from PUBLIC_URL.
 * Signed-out visitors (and crawlers) at a landing address (`/` English, `/<code>/` the other languages, and the about
 * pages `/about`, `/<code>/about`) get the static landing in that language, with its canonical address and hreflang
 * alternates; signed-in visitors get the bare shell and are kept out of search (the browser app then shows the landing
 * page to someone who has not entered Ignite yet, or at /about, and the app otherwise). Unknown addresses are serveError's.
 */
async function servePage(req, res, status, pathname = '/') {
  let html
  try { html = await readFile(join(DIST, 'index.html'), 'utf8') } catch { return send(res, 404, 'Build not found. Run `npm run build` first.') }
  const user = auth.currentUser(req)
  const signedIn = !!user
  const about = aboutLanguage(pathname)
  const address = addressLanguage(pathname) || (about && about !== SOURCE ? about : null)
  // Signed-in screens have no language address: the app at `/` (and `/about`) follows the person's language.
  if (address && signedIn) return redirect(res, about ? '/about' : '/')
  // Someone who picked another language in the footer and comes back to `/` signed out gets that language's page.
  // Search engines carry no cookie, so `/` stays the English page for them.
  const picked = matchLanguage(cookieLanguage(req.headers.cookie))
  if ((pathname === '/' || pathname === '/about') && !signedIn && picked && picked !== SOURCE) {
    return redirect(res, about ? `/${picked}/about` : landingPath(picked), [], { Vary: 'Cookie' })
  }
  const landing = status === 200 && !signedIn
  const lang = currentLanguage()
  // A signed-in person's theme (light or dark) fixes the scheme; the landing follows the device.
  const theme = themeOf(user)
  const body = seo.renderShell(html, { origin: originOf(req), landing, lang, t: translatorFor(lang), theme })
  res.writeHead(status, {
    'Content-Type': MIME['.html'],
    'Cache-Control': 'no-cache',
    ...languageHeaders(lang),
    ...(landing ? {} : { 'X-Robots-Tag': 'noindex' }),
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

const redirect = (res, location, cookies = [], headers = {}) =>
  send(res, 302, '', { Location: location, ...(cookies.length ? { 'Set-Cookie': cookies } : {}), ...headers })

// ---------- accounts (server/auth.js) ----------

const auth = createAuth({
  accounts,
  config,
  dataDir: DATA_DIR,
  mailer,
  accountMail,
  // whether an invite to a shared plan is open: its holder may make an account while sign-up is closed
  invited: (token) => sharingOn() && sharing.readable() && !!sharing.peek(token),
  cookies: session,
  http: { send, readJsonBody, t },
  languages: i18n.codes,
  currentLanguage,
  publicUrl,
  // a new password ends the assistants' access too
  onPasswordReset: (user) => mcpServer.mcp.revokeUser(user.id),
  log,
})

// ---------- AI assistants (MCP=true; server/mcp.js) ----------

const mcpServer = createIgniteMcp({
  publicUrl,
  dataDir: DATA_DIR,
  enabled: () => config.features.mcp,
  identify: (req) => {
    const u = auth.currentUser(req)
    return u ? { userID: u.id, name: u.name, lang: u.language } : null
  },
  // The consent page needs a signed-in person: the landing page's sign-in card, then back to the consent page only (the
  // module's own address; anything else goes to the front).
  signIn: async (req, res, { returnTo }) => redirect(res, `/?next=${encodeURIComponent(safeNext(returnTo))}`),
  accountActive: async (id) => !!accounts.get(id),
  workspaceOf: async (id) => (accounts.get(id) ? readJson(wsFile(id), null) : null),
  rates: () => (fx ? { perUsd: fx.perUsd, date: fx.date, source: fx.source } : null),
  withSwr: () => config.features.withdrawalRate,
  goalsOn: () => config.features.goals,
  net,
  clientIp: session,
  problem,
  createRateLimiter,
  log,
})

// ---------- routes ----------

async function api(req, res, pathname) {
  const m = req.method

  if (pathname === '/api/health') return send(res, 200, { ok: true, app: 'ignite' })

  // Public reference data: today's exchange rates (same for every user).
  if (pathname === '/api/fx' && m === 'GET') {
    return send(res, 200, fx ? { perUsd: fx.perUsd, date: fx.date, source: fx.source } : { perUsd: null })
  }

  // An adviser link (src/views/Shared.tsx): the secret comes in the body, never in an address a log would keep.
  if (pathname === '/api/r' && m === 'POST') return openLink(req, res)

  if (pathname === '/api/auth/me' && m === 'GET') {
    const u = auth.currentUser(req)
    return send(res, 200, {
      user: u ? auth.publicUser(u) : null,
      registrationOpen: config.allowSignup,
      setupNeeded: accounts.count() === 0,
      mail: mailer.enabled,
      theme: themeOf(u),
      ai: ai.enabled ? { enabled: true } : null,
      features: clientFeatures(),
    })
  }

  if (await auth.publicRoute(req, res, pathname)) return

  // ---- everything below requires a signed-in person ----
  const user = auth.currentUser(req)
  // The invite's page asks before anyone signs in: told so without an error (and without the token being looked at),
  // so a normal first visit leaves nothing in the browser's console.
  if (!user && pathname === '/api/invites/open' && m === 'POST' && sharingOn()) return send(res, 200, { signIn: true })
  if (!user) return send(res, 401, { error: t('errors.not_signed_in') })

  if (await sharing.api(req, res, pathname, user)) return
  if (pathname === '/api/links' || pathname.startsWith('/api/links/')) return linksApi(req, res, pathname, user)
  if (pathname === '/api/checkin') return checkinApi(req, res, user)
  if (pathname.startsWith('/api/ai/')) return aiApi(req, res, pathname, user)

  if (pathname === '/api/auth/password' && m === 'POST') {
    // every other session ends inside; connected assistants lose their access as well
    if (await auth.changePassword(req, res, user)) mcpServer.mcp.revokeUser(user.id)
    return
  }

  if (pathname === '/api/account/profile' && m === 'PUT') {
    const saved = await auth.saveProfile(req, res, user)
    if (saved) checkin.update(user.id, { email: saved.email, language: saved.language })
    return
  }

  // Reset Ignite deletes what the person has here and keeps the account; Delete removes the account too. Both need the
  // email address typed back and the password.
  if ((pathname === '/api/account/reset' || pathname === '/api/account/delete') && m === 'POST') {
    const body = await readJsonBody(req, 4096)
    if (typeof body.confirm !== 'string' || body.confirm.trim().toLowerCase() !== user.email.toLowerCase()) {
      return send(res, 400, { error: t('errors.account.confirm') })
    }
    if (!(await auth.confirmPassword(req, res, user, body.password))) return
    if (pathname === '/api/account/reset') {
      await wipeUserData(user.id)
      return send(res, 200, { ok: true })
    }
    await wipePerson(user.id)
    log.info('account deleted', { event: 'account.deleted', user: user.id })
    return send(res, 200, { ok: true }, { 'Set-Cookie': session.clear(req) })
  }

  // "Enter Ignite" on the landing page: from now on `/` is the app.
  // A JSON POST like every other change, so the CSRF checks in handle() apply.
  if (pathname === '/api/account/enter' && m === 'POST') {
    markEntered(user)
    return send(res, 200, { user: auth.publicUser(accounts.get(user.id)) })
  }

  // The footer's language picker, signed in: kept on the account, so the next visit and the emails follow it.
  if (pathname === '/api/account/language' && m === 'PUT') {
    const { language } = await readJsonBody(req, 1024)
    if (!i18n.codes.includes(language)) return send(res, 400, { error: t('errors.bad_language') })
    accounts.update(user.id, (u) => { u.language = language })
    checkin.update(user.id, { email: user.email, language })
    return send(res, 200, { saved: true })
  }

  // The sidebar's theme button (light, dark, system), kept on the account.
  if (pathname === '/api/account/theme' && m === 'PUT') {
    const { theme } = await readJsonBody(req, 1024)
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return send(res, 400, { error: 'Bad theme' })
    accounts.update(user.id, (u) => { u.theme = theme })
    return send(res, 200, { saved: true })
  }

  if (pathname === '/api/workspace' && (m === 'GET' || m === 'PUT')) {
    const plan = planParam(req)
    const ownerId = plan ?? user.id
    if (ownerId !== user.id && sharingUnread()) return sharingUnavailable(res)
    // Someone else's plan without a role in it (or while sharing is off) does not exist.
    if (plan !== null && (!sharingOn() || !PLAN_ID_RE.test(ownerId) || !sharing.roleFor(user, ownerId))) return noPlan(res, user, ownerId)
    return m === 'GET' ? readPlanRoute(req, res, user, ownerId) : writePlanRoute(req, res, user, ownerId)
  }

  // The AI assistants connected to this person's plan (Settings): list, and disconnect one. Only with MCP=true.
  if (pathname === '/api/mcp/connections' && m === 'GET') {
    if (!config.features.mcp) return send(res, 404, { error: 'Not found' })
    return send(res, 200, { connections: mcpServer.connections(user.id) })
  }
  const mcpConnection = /^\/api\/mcp\/connections\/([0-9a-f]{16})$/.exec(pathname)
  if (mcpConnection && m === 'DELETE') {
    if (!config.features.mcp) return send(res, 404, { error: 'Not found' })
    return mcpServer.disconnect(user.id, mcpConnection[1]) ? send(res, 204, '') : send(res, 404, { error: 'Not found' })
  }

  // Version history and restore are the owner's: a partner who names the plan is refused.
  if (pathname.startsWith('/api/workspace/') && planParam(req) !== null && planParam(req) !== user.id) {
    return sharing.roleFor(user, planParam(req))
      ? send(res, 403, { error: t('errors.share.owner_only'), kind: 'owner_only' })
      : send(res, 404, { error: 'not found' })
  }

  if (pathname === '/api/workspace/versions' && m === 'GET') {
    return send(res, 200, { versions: await listVersions(user.id) })
  }
  if (pathname.startsWith('/api/workspace/versions/') && m === 'GET') {
    const doc = await readVersion(user.id, pathname.slice('/api/workspace/versions/'.length))
    return doc ? send(res, 200, doc) : send(res, 404, { error: 'not found' })
  }
  if (pathname === '/api/workspace/restore' && m === 'POST') {
    const { name } = await readJsonBody(req)
    const doc = await readVersion(user.id, name)
    if (!doc || doc.version !== 1 || !Array.isArray(doc.scenarios)) return send(res, 404, { error: t('errors.history.not_found') })
    await withLock(wsLock(user.id), async () => {
      // Keep what's there now, so a restore can itself be undone. A damaged current plan is kept the same way, and
      // restoring a version is how to recover from it, so it doesn't block the restore.
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      await snapshot(user.id, `${stamp}-before-restore`)
      const current = await readJsonOrSkip(wsFile(user.id), null)
      doc.updatedAt = Math.max(Date.now(), (current?.updatedAt || 0) + 1)
      await writeJson(wsFile(user.id), doc)
      await sharing.restored(user.id, current, doc)
    })
    return send(res, 200, { updatedAt: doc.updatedAt })
  }

  send(res, 404, { error: 'not found' })
}

// Every request is handled in its language (server/i18n.js), so t() anywhere below answers in it.
function languageOf(req) {
  let pathname = '/'
  try { pathname = new URL(req.url, 'http://x').pathname } catch { /* a bad URL is answered with 400 below */ }
  let user = null
  try { user = auth.currentUser(req) } catch { /* no user */ }
  // `/` (and `/about`) is the English landing for a signed-out visitor: its address decides, like `/de/`.
  const about = aboutLanguage(pathname)
  const address = addressLanguage(pathname) || (about && about !== SOURCE ? about : null) || ((pathname === '/' || about) && !user ? SOURCE : null)
  return i18n.requestLanguage(req, { address, language: user?.language })
}

const server = createServer((req, res) => withLanguage(languageOf(req), () => handle(req, res)))
async function handle(req, res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v)
  if (config.publicUrl.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  let pathname = '/'
  try {
    try { pathname = new URL(req.url, 'http://x').pathname } catch { return send(res, 400) }
    // The AI assistant connection (/mcp, /oauth/*, the two well-known documents): its own bearer tokens and headers, so
    // before the body parsers, the CSRF checks and everything else (MCP off: 404 for the documents, 503 for the rest).
    if (await mcpServer.mcp.handle(req, res)) return
    if (pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD' && !isSafeWrite(req)) return send(res, 403, { error: 'Cross-site or non-JSON request refused' })
      return await api(req, res, pathname)
    }
    // A plain form from an email's link: before the check below, and no CSRF check (the token in it is the authorisation).
    if (pathname === '/email/stop') return await stopPage(req, res)
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, undefined, { Allow: 'GET, HEAD' })
    if (pathname === '/robots.txt') return sendText(req, res, 'text/plain; charset=utf-8', seo.robotsTxt(originOf(req)))
    if (pathname === '/sitemap.xml') return sendText(req, res, 'application/xml; charset=utf-8', seo.sitemapXml(originOf(req)))
    return await serveStatic(req, res)
  } catch (e) {
    if (e instanceof TooLarge) { if (!res.headersSent) send(res, 413, { error: t('errors.too_large') }); return }
    if (e instanceof CorruptDataError) {
      console.error(e.message)
      if (!res.headersSent) send(res, 500, { error: t('errors.corrupt') })
      return
    }
    console.error(e)
    if (res.headersSent) return
    if (!pathname.startsWith('/api/') && wantsHtml(req)) return serveError(req, res, 500).catch(() => send(res, 500))
    send(res, 500, { error: t('errors.server') })
  }
}
// Cut off slow or stalled clients.
server.requestTimeout = 30_000
server.headersTimeout = 15_000
server.keepAliveTimeout = 5_000

await session.start() // resolves TRUST_PROXY's host names now, then every minute
await mkdir(WS_DIR, { recursive: true, mode: 0o700 })
for (const p of [DATA_DIR, WS_DIR, BACKUP_DIR]) await chmod(p, 0o700).catch(() => {})
const leftovers = await removeTempFiles(DATA_DIR)
if (leftovers) console.log(`removed ${leftovers} temp file(s) left by an interrupted write`)
// An unreadable users.json stops the server: starting empty would drop every account at the next write.
try { accounts.all() } catch (e) { console.error(`${e.message}\nIgnite will not start, so that nothing is overwritten.`); process.exit(1) }
await auth.load()
const linkDamaged = (e) => log.error(e.message, { event: 'link.data_damaged' })
await links.load(linkDamaged)
setInterval(() => { links.sweep(linkDamaged) }, 86_400_000).unref() // old revoked and expired records go
const shareDamaged = (e) => log.error(e.message, { event: 'share.data_damaged' })
await sharing.load(shareDamaged)
setInterval(() => { sharing.sweep(shareDamaged) }, 86_400_000).unref() // expired invites go
if (config.features.checkin) checkin.start() // five minutes after the start, then every hour
await sweepRemoved()
setInterval(() => { sweepRemoved().catch((e) => log.error(e.message, { event: 'account.sweep_failed' })) }, 60_000).unref()
auth.sweepUnconfirmed() // sign-ups nobody confirmed give their place back
setInterval(() => auth.sweepUnconfirmed(), 3_600_000).unref()
fx = await readJsonOrSkip(FX_FILE, null) // only a cache: refetched when unreadable
if (fx && !validRates(fx.perUsd)) fx = null
if (config.fxRefresh) {
  // Refresh now if the stored rates are older than ~a day, then every 24 hours.
  if (!fx || Date.now() - (fx.fetchedAt || 0) > FX_EVERY_MS - 3600e3) refreshFx()
  setInterval(refreshFx, FX_EVERY_MS).unref()
}

// systemd stops the service with SIGTERM: stop taking requests, let pending writes land, then exit.
let stopping = false
async function shutdown(signal) {
  if (stopping) return
  stopping = true
  log.info('shutting down', { event: 'app.stopping', signal })
  const force = setTimeout(() => { console.error('shutdown timed out'); process.exit(1) }, 8_000)
  force.unref()
  server.close()
  server.closeIdleConnections?.()
  await settled()
  process.exit(0)
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

server.listen(config.port, config.host, () => {
  // The port bound: PORT, or the one the system picked for PORT=0 (the tests start servers that way).
  port = server.address().port
  log.info('listening', { event: 'app.started', port, host: config.host })
  const code = accounts.setupCode() // written before the line below, which says the server is ready
  console.log(`Ignite on http://${config.host}:${port}${config.publicUrl ? ` (${config.publicUrl})` : ''}`)
  console.log(`   data: ${DATA_DIR} · accounts: ${accounts.count()} · sign-up ${config.allowSignup ? 'open' : 'closed'}`)
  console.log(`   email: ${mailer.enabled ? `on (${config.smtp.host})` : 'off (no SMTP_HOST): addresses are not confirmed and a forgotten password needs ignite-cli'}`)
  console.log(`   AI: ${ai.enabled ? 'on' : 'off (no AI_BASE_URL and AI_MODEL)'}`)
  console.log(`   optional features: ${Object.entries(config.features).filter(([, on]) => on).map(([name]) => name).join(', ') || 'none'}`)
  if (config.features.checkin && !mailer.enabled) console.log('   CHECKIN_EMAIL is on but there is no mail server, so the monthly email is not offered')
  if (code) console.log(`   No account yet. Open ${publicUrl()} and create the first one with this setup code: ${code}`)
})
