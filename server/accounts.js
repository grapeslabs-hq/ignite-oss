// The accounts, in DATA_DIR/users.json: { <id>: { id, email, name, password, verifiedAt, createdAt, ... } }.
//
// The server and `ignite-cli` (server/cli.js) both write this file, so nothing keeps a copy of it for long: every read
// looks whether the file changed, and every change is read, applied and written in one synchronous step.
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { CorruptDataError } from './store.js'

export const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

export function openAccounts(dataDir) {
  const file = join(dataDir, 'users.json')
  const codeFile = join(dataDir, 'setup-code')
  let users = {}
  let stamp = ''

  const stampOf = () => {
    try { const s = statSync(file, { bigint: true }); return `${s.ino}:${s.mtimeNs}:${s.size}` } catch (e) {
      if (e.code === 'ENOENT') return ''
      throw e
    }
  }

  /** The accounts as they are now. An unreadable file throws: starting empty would drop every account. */
  function all() {
    const now = stampOf()
    if (now !== stamp) {
      if (!now) users = {}
      else {
        const raw = readFileSync(file, 'utf8')
        try { users = JSON.parse(raw) } catch (e) { throw new CorruptDataError(file, e) }
      }
      stamp = now
    }
    return users
  }

  function write(next) {
    const tmp = join(dataDir, `.users.json.${randomBytes(6).toString('hex')}.tmp`)
    let fd
    try {
      fd = openSync(tmp, 'wx', 0o600)
      writeFileSync(fd, JSON.stringify(next, null, 1))
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      renameSync(tmp, file)
    } catch (e) {
      if (fd !== undefined) closeSync(fd)
      rmSync(tmp, { force: true })
      throw e
    }
    users = next
    stamp = stampOf()
  }

  const get = (id) => { const u = all(); return Object.hasOwn(u, id) ? u[id] : null }
  const byEmail = (email) => {
    const wanted = String(email || '').trim().toLowerCase()
    return (wanted && Object.values(all()).find((u) => u.email.toLowerCase() === wanted)) || null
  }
  const count = () => Object.keys(all()).length

  /** A new account from `fields`; answers it. The caller has checked the address is free. */
  function add(fields) {
    const id = randomBytes(9).toString('base64url')
    const user = { id, createdAt: Date.now(), verifiedAt: null, ...fields }
    write({ ...all(), [id]: user })
    rmSync(codeFile, { force: true })
    return user
  }

  /** Changes one account: `change(user)` edits a copy, or answers false to leave it. Answers the account, or null. */
  function update(id, change) {
    const current = get(id)
    if (!current) return null
    const next = structuredClone(current)
    if (change(next) === false) return current
    if (JSON.stringify(next) === JSON.stringify(current)) return current
    write({ ...all(), [id]: next })
    return next
  }

  function remove(id) {
    if (!get(id)) return false
    const next = { ...all() }
    delete next[id]
    write(next)
    return true
  }

  /**
   * The code the first account needs, written to DATA_DIR/setup-code and kept until that account exists; null once
   * there is an account.
   */
  function setupCode() {
    if (count()) { rmSync(codeFile, { force: true }); return null }
    try { const kept = readFileSync(codeFile, 'utf8').trim(); if (kept) return kept } catch { /* not there yet */ }
    const code = randomBytes(9).toString('base64url')
    writeFileSync(codeFile, `${code}\n`, { mode: 0o600 })
    return code
  }

  return { file, all, get, byEmail, count, add, update, remove, setupCode }
}
