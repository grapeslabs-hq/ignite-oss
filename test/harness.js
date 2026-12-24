// The real server on a free port with its own data directory, a mail server that records what it is sent, and a
// browser. Nothing leaves the machine.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as createTcp } from 'node:net'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

export const PASSWORD = 'correct horse battery'

/** Every optional feature on. */
export const ALL_FEATURES = Object.freeze({
  WITHDRAWAL_RATE: 'true', REPORT: 'true', ADVISER_LINKS: 'true', SHARING: 'true', GOALS: 'true', CHECKIN_EMAIL: 'true', MCP: 'true',
})

export async function listen(handler) {
  const server = createServer(handler)
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const base = `http://localhost:${server.address().port}`
  return { base, close: () => new Promise((ok) => { server.close(ok); server.closeAllConnections() }) }
}
export const readBody = (req) => new Promise((ok) => { let raw = ''; req.on('data', (c) => { raw += c }); req.on('end', () => ok(raw)) })

export async function until(cond, what = 'the condition') {
  for (let i = 0; i < 200; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 50)) }
  throw new Error(`timed out waiting for ${what}`)
}

/** The text of one MIME part's body, as the person reads it. */
function decode(body, encoding) {
  if (/base64/i.test(encoding)) return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
  if (!/quoted-printable/i.test(encoding)) return Buffer.from(body, 'latin1').toString('utf8')
  const bytes = body.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return Buffer.from(bytes, 'latin1').toString('utf8')
}
const headerText = (value) => String(value || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi, (_, kind, text) =>
  kind.toUpperCase() === 'B' ? Buffer.from(text, 'base64').toString('utf8') : decode(text.replaceAll('_', ' '), 'quoted-printable'))

/** { to, subject, headers, text, html } of one message as it arrived. */
export function parseMail(raw) {
  const split = (entity) => {
    const at = entity.indexOf('\n\n')
    const headers = {}
    for (const line of entity.slice(0, at).replace(/\n[ \t]+/g, ' ').split('\n')) {
      const i = line.indexOf(':')
      headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim()
    }
    return { headers, body: entity.slice(at + 2) }
  }
  const out = { text: '', html: '' }
  const walk = (entity) => {
    const { headers, body } = split(entity)
    const type = headers['content-type'] || 'text/plain'
    const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1]
    if (boundary) {
      for (const part of body.split(`--${boundary}`).slice(1, -1)) walk(part.replace(/^\n/, '').replace(/\n$/, ''))
    } else if (/^text\/plain/i.test(type)) out.text = decode(body, headers['content-transfer-encoding'])
    else if (/^text\/html/i.test(type)) out.html = decode(body, headers['content-transfer-encoding'])
    return headers
  }
  const headers = walk(raw)
  return { to: headers.to, subject: headerText(headers.subject), headers, ...out }
}

/** A mail server that accepts everything and keeps it. `env` points Ignite at it. */
export async function mailServer() {
  const mails = []
  const sockets = new Set()
  const server = createTcp((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    let buffer = ''
    let data = null
    const say = (line) => socket.write(`${line}\r\n`)
    say('220 test ESMTP')
    socket.setEncoding('latin1')
    socket.on('data', (chunk) => {
      buffer += chunk
      let at
      while ((at = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        if (data) {
          if (line === '.') { mails.push(parseMail(data.join('\n'))); data = null; say('250 kept') } else data.push(line.startsWith('.') ? line.slice(1) : line)
        } else if (/^DATA/i.test(line)) { data = []; say('354 go on') } else if (/^QUIT/i.test(line)) { say('221 bye'); socket.end() } else say('250 ok')
      }
    })
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  return {
    mails,
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port), MAIL_FROM: 'ignite@example.org', PUBLIC_URL: 'http://localhost' },
    close: () => new Promise((ok) => { for (const s of sockets) s.destroy(); server.close(ok) }),
  }
}

/** Every setting a developer's own environment could hold, emptied, so that a test sees only what it sets. */
const CLEAN = Object.fromEntries(['APP_ENV', 'PUBLIC_URL', 'HOST', 'SMTP_HOST', 'MAIL_FROM', 'MAIL_REPLY_TO', 'ALLOW_SIGNUP', 'MAX_ACCOUNTS',
  'AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'AI_DAILY_REQUESTS', 'AI_DAILY_REQUESTS_PER_PERSON', ...Object.keys(ALL_FEATURES)].map((k) => [k, '']))

const dirs = new Map() // base address -> data directory, for the setup code

/** Start server/index.js on a free port with its own data directory. Sign-up is open unless `env` says otherwise. */
export async function startIgnite(env = {}, { dataDir } = {}) {
  const dir = dataDir ?? await mkdtemp(join(tmpdir(), 'ignite-test-'))
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...CLEAN, IGNITE_ENV_FILE: join(dir, 'no.env'), PORT: '0', DATA_DIR: dir, FX_REFRESH: 'false', TRUST_PROXY: 'never', ALLOW_SIGNUP: 'true', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  await until(() => /Ignite on http:\/\/[\w.-]+:\d+\D/.test(out) || child.exitCode !== null, 'the server')
  const base = out.match(/Ignite on (http:\/\/[\w.-]+:\d+)\D/)?.[1]
  if (!base) throw new Error(`the server did not start: ${out}`)
  dirs.set(base, dir)
  const exit = async () => {
    child.kill('SIGTERM')
    if (child.exitCode === null) await new Promise((r) => child.once('exit', r))
  }
  return { base, dir, out: () => out, exit, stop: async () => { await exit(); await rm(dir, { recursive: true, force: true }) } }
}

const post = (base, path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

export const emailOf = (name) => `${name}@example.com`

/**
 * The session cookie of the account `<name>@example.com`, made at the first call (the first account of a server with the
 * setup code it keeps). For a server without a mail server.
 */
export async function signIn(base, name) {
  const email = emailOf(name)
  let res = await post(base, '/api/auth/login', { email, password: PASSWORD })
  if (res.status === 401) {
    let code
    try { code = readFileSync(join(dirs.get(base), 'setup-code'), 'utf8').trim() } catch { /* there is an account */ }
    res = await post(base, '/api/auth/register', { email, name: `Person ${name}`, password: PASSWORD, ...(code && { code }) })
  }
  const session = res.headers.getSetCookie().find((c) => c.includes('ignite_sid='))
  if (!session) throw new Error(`sign-in failed (${res.status}): ${await res.text()}`)
  return session.split(';')[0]
}

/** A signed-in (or, without a cookie, signed-out) browser: answers { status, headers, json, text }. */
export const client = (base, cookie = '') => async (path, { method = 'GET', body, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, json, text }
}

/** The signed-in account's id. */
export const idOf = async (api) => (await api('/api/auth/me')).json.user.id
