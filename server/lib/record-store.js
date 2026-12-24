// A small store of records in one JSON file, for the AI assistants' connections and clients (mcp.js).
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * A store over a plain object the app already keeps , keyed by the hash.
 * `save()` runs after each change, to write the app's file.
 */
export function recordStore(object, save = () => {}) {
  if (!object || typeof object !== 'object') throw new TypeError('recordStore needs the object that holds the records')
  return {
    get: (h) => (Object.hasOwn(object, h) ? object[h] : undefined),
    set: (h, r) => { object[h] = r; save() },
    delete: (h) => { if (Object.hasOwn(object, h)) { delete object[h]; save() } },
    entries: () => Object.entries(object),
  }
}

/**
 * A store in one JSON file (an object of hash -> record), written atomically (a temporary file renamed over it, 0600).
 * A file that cannot be read is moved aside (`<path>.corrupt-<time>`) and the store starts empty: assistants connect again.
 */
export function jsonFileStore(path, { log = console } = {}) {
  let records = {}
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) records = parsed
    } catch (err) {
      const aside = `${path}.corrupt-${Date.now()}`
      try { renameSync(path, aside) } catch {}
      log.error?.(`could not read ${path}; moved it to ${aside} and started empty: ${err?.message || err}`)
    }
  }
  function save() {
    const tmp = `${path}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(tmp, JSON.stringify(records), { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, path)
    } catch (err) {
      try { rmSync(tmp, { force: true }) } catch {}
      throw err
    }
  }
  return recordStore(records, save)
}
