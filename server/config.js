// Every setting of the server, read once from the environment (and, when there is one, from .env next to package.json).
// .env.example lists them with what they do. The AI_* settings are read by server/lib/ai.js.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Reads KEY=value lines into `env`, without overriding what is set. IGNITE_ENV_FILE names another file than .env. */
export function loadEnvFile(file = process.env.IGNITE_ENV_FILE || join(ROOT, '.env'), env = process.env) {
  if (!existsSync(file)) return
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}

const YES = /^(1|true|yes|on)$/i
const NO = /^(0|false|no|off)$/i

/** The optional features, each off until its setting is true. name in the code -> setting. */
export const FEATURES = Object.freeze({
  withdrawalRate: 'WITHDRAWAL_RATE', report: 'REPORT', adviserLinks: 'ADVISER_LINKS', sharing: 'SHARING', goals: 'GOALS',
  checkin: 'CHECKIN_EMAIL', mcp: 'MCP',
})

/** The settings, or an Error that says which one is wrong. */
export function readConfig(env = process.env) {
  const bool = (name, dflt) => {
    const v = String(env[name] ?? '').trim()
    if (!v) return dflt
    if (YES.test(v)) return true
    if (NO.test(v)) return false
    throw new Error(`${name} must be true or false`)
  }
  const whole = (name, dflt, min, max) => {
    const v = String(env[name] ?? '').trim()
    if (!v) return dflt
    const n = Number(v)
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`)
    return n
  }
  const production = env.APP_ENV === 'production'
  // a range would match nothing, and everyone behind the proxy would share one sign-in limit
  if (String(env.TRUST_PROXY || '').includes('/')) throw new Error('TRUST_PROXY takes the proxy\'s addresses or host names, not ranges')
  const port = whole('PORT', 3002, 0, 65535)
  const given = String(env.PUBLIC_URL || '').trim()
  if (production && !given) throw new Error('PUBLIC_URL is not set: the address people open, such as https://ignite.example.org')
  // Without PUBLIC_URL (local development) the address is the one the server listens on, known once it does (PORT=0).
  let url = null
  if (given) {
    try { url = new URL(given) } catch { throw new Error('PUBLIC_URL is not an address') }
    if (url.pathname !== '/' || url.search || url.hash) throw new Error('PUBLIC_URL must be an address without a path, such as https://ignite.example.org')
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('PUBLIC_URL must use https (http only for localhost): sign-in cookies need it')
    }
  }
  const host = String(env.SMTP_HOST || '').trim()
  const from = String(env.MAIL_FROM || '').trim()
  if (host && !/^[^\s@<>]+@[^\s@<>]+$/.test(from)) throw new Error('MAIL_FROM must be the address emails come from, such as ignite@example.org')
  // an email holds links back to this server, so it needs to know its address
  if (host && !url) throw new Error('PUBLIC_URL must be set when SMTP_HOST is: emails link back to it')
  const smtpPort = whole('SMTP_PORT', 587, 1, 65535)
  return {
    production,
    host: env.HOST || '127.0.0.1',
    port,
    publicUrl: url?.origin || '',
    dataDir: resolve(env.DATA_DIR || join(ROOT, 'data')),
    trustProxy: env.TRUST_PROXY || 'loopback',
    smtp: host
      ? { host, port: smtpPort, secure: bool('SMTP_SECURE', smtpPort === 465), requireTls: bool('SMTP_REQUIRE_TLS', !['localhost', '127.0.0.1', '::1'].includes(host)), user: env.SMTP_USER || '', password: env.SMTP_PASSWORD || '', from }
      : null,
    replyTo: String(env.MAIL_REPLY_TO || '').trim(),
    allowSignup: bool('ALLOW_SIGNUP', false),
    maxAccounts: whole('MAX_ACCOUNTS', 100, 1, 100_000),
    fxRefresh: bool('FX_REFRESH', true),
    features: Object.freeze(Object.fromEntries(Object.entries(FEATURES).map(([name, setting]) => [name, bool(setting, false)]))),
  }
}
