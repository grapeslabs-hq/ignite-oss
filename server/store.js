// Crash-safe JSON files under DATA_DIR. Every data file the server writes goes through here.
//
// - writeFileAtomic: the bytes go to a uniquely named temp file in the same directory, are flushed to disk, and only
//   then replace the target with rename (or, with { exclusive: true }, are linked in only if the target does not exist
//   yet). A crash or a full disk leaves either the old file or the new one, never a truncated one; the temp file is
//   removed when the write fails.
// - withLock / writeJson: one queue per key, so writes to a file never overlap and a read-check-write sequence for
//   one user's plan cannot interleave with another request's.
// - readJson: a missing file gives the fallback; a file that exists but cannot be parsed throws CorruptDataError, so
//   a damaged file is reported instead of being taken for "no data" and overwritten.
// - removeTempFiles: deletes temp files a crash left behind (run at startup).
import { promises as fsp } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

// Ours (".users.json.<12 hex>.tmp") and the ones older versions wrote ("users.json.<8 hex>.tmp").
const TEMP_RE = /^\..+\.[0-9a-f]{12}\.tmp$|^[^.].*\.json\.[0-9a-f]{8}\.tmp$/

export class CorruptDataError extends Error {
  constructor(file, cause) {
    super(`${file} exists but is not valid JSON (${cause?.message || cause}). It was left untouched; restore it from a backup or fix it by hand.`)
    this.name = 'CorruptDataError'
    this.file = file
  }
}

async function syncDir(dir) {
  // Makes the rename itself durable. Not supported on every platform/filesystem; the data is already flushed.
  let fh
  try { fh = await fsp.open(dir, 'r'); await fh.sync() } catch {} finally { await fh?.close().catch(() => {}) }
}

/** Replace `file` with `data` atomically (see above). `exclusive` fails with EEXIST instead of replacing. */
export async function writeFileAtomic(file, data, { mode = 0o600, exclusive = false } = {}) {
  const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`)
  let fh
  try {
    fh = await fsp.open(tmp, 'wx', mode)
    await fh.writeFile(data)
    await fh.sync()
    await fh.close()
    fh = null
    if (exclusive) await fsp.link(tmp, file)
    else await fsp.rename(tmp, file)
  } catch (e) {
    await fh?.close().catch(() => {})
    await fsp.unlink(tmp).catch(() => {})
    throw e
  }
  if (exclusive) await fsp.unlink(tmp).catch(() => {})
  await syncDir(dirname(file))
}

const queues = new Map()
/** Run `fn` after every earlier task queued under `key` has finished (a per-key mutex). */
export function withLock(key, fn) {
  const prev = queues.get(key) || Promise.resolve()
  const next = prev.then(fn)
  const tail = next.catch(() => {})
  queues.set(key, tail)
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key) })
  return next
}
/** Resolves when every queued write has landed (used at shutdown). */
export const settled = () => Promise.allSettled([...queues.values()])

/** Write `data` as JSON to `file`, queued behind earlier writes to the same file. */
export function writeJson(file, data, opts) {
  const text = JSON.stringify(data, null, 1) // serialised now, so later changes to `data` belong to the next write
  return withLock(file, () => writeFileAtomic(file, text, opts))
}

/** Parsed JSON; `fallback` when the file does not exist. Throws CorruptDataError when it exists but is unreadable. */
export async function readJson(file, fallback) {
  let raw
  try { raw = await fsp.readFile(file, 'utf8') } catch (e) {
    if (e?.code === 'ENOENT') return fallback
    throw e
  }
  try { return JSON.parse(raw) } catch (e) { throw new CorruptDataError(file, e) }
}

/** Delete temp files left by an interrupted write in `dir` and its subdirectories. Returns how many were removed. */
export async function removeTempFiles(dir) {
  let removed = 0
  for (const entry of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) removed += await removeTempFiles(p)
    else if (TEMP_RE.test(entry.name)) { await fsp.unlink(p).catch(() => {}); removed++ }
  }
  return removed
}
