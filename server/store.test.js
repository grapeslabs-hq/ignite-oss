// Crash safety of the data files (server/store.js) and how the server treats a damaged file.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CorruptDataError, readJson, removeTempFiles, withLock, writeFileAtomic, writeJson } from './store.js'

const tempDir = () => mkdtemp(join(tmpdir(), 'ignite-store-'))
const leftovers = async (dir) => (await readdir(dir)).filter((f) => f.endsWith('.tmp'))

// Every file handle shares one prototype; patching it makes the temp-file write fail like a full disk would.
async function handleProto(dir) {
  const fh = await fsp.open(join(dir, 'probe'), 'w')
  const proto = Object.getPrototypeOf(fh)
  await fh.close()
  await rm(join(dir, 'probe'))
  return proto
}

test('a write that fails midway leaves the old file intact and no temp file', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'users.json')
    await writeJson(file, { alice: 1 })
    const proto = await handleProto(dir)
    const m = mock.method(proto, 'writeFile', async function (data) {
      await this.write(String(data).slice(0, 5)) // half the bytes reach the disk, then the disk is full
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    })
    try { await assert.rejects(writeJson(file, { alice: 1, bob: 2 }), /ENOSPC/) } finally { m.mock.restore() }
    assert.deepEqual(await readJson(file), { alice: 1 })
    assert.deepEqual(await leftovers(dir), [])

    const s = mock.method(proto, 'sync', async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }) })
    try { await assert.rejects(writeFileAtomic(file, 'x'), /EIO/) } finally { s.mock.restore() }
    assert.deepEqual(await readJson(file), { alice: 1 })
    assert.deepEqual(await leftovers(dir), [])

    // The queue keeps working after a failed write.
    await writeJson(file, { alice: 3 })
    assert.deepEqual(await readJson(file), { alice: 3 })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('concurrent writes land in order, and locked read-modify-write loses no update', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'w.json')
    await Promise.all(Array.from({ length: 40 }, (_, i) => writeJson(file, { i })))
    assert.deepEqual(await readJson(file), { i: 39 })

    const counter = join(dir, 'counter.json')
    await writeJson(counter, { n: 0 })
    await Promise.all(Array.from({ length: 40 }, () => withLock('counter', async () => {
      const { n } = await readJson(counter)
      await writeFileAtomic(counter, JSON.stringify({ n: n + 1 }))
    })))
    assert.deepEqual(await readJson(counter), { n: 40 })
    assert.deepEqual(await leftovers(dir), [])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('exclusive writes never replace an existing file', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'master.key')
    await writeFileAtomic(file, 'first', { exclusive: true })
    await assert.rejects(writeFileAtomic(file, 'second', { exclusive: true }), { code: 'EEXIST' })
    assert.equal(await readFile(file, 'utf8'), 'first')
    assert.deepEqual(await leftovers(dir), [])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('reading: missing gives the fallback, empty or damaged throws CorruptDataError', async () => {
  const dir = await tempDir()
  try {
    assert.deepEqual(await readJson(join(dir, 'none.json'), {}), {})
    await writeFile(join(dir, 'empty.json'), '')
    await assert.rejects(readJson(join(dir, 'empty.json'), {}), CorruptDataError)
    await writeFile(join(dir, 'cut.json'), '{"alice":')
    await assert.rejects(readJson(join(dir, 'cut.json'), {}), /cut\.json exists but is not valid JSON/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('removeTempFiles deletes leftovers (also from older versions) and nothing else', async () => {
  const dir = await tempDir()
  try {
    await fsp.mkdir(join(dir, 'workspaces'))
    const keep = ['users.json', 'workspaces/u1.json', 'notes.tmp']
    const drop = ['.users.json.0123456789ab.tmp', 'workspaces/.u1.json.abcdefabcdef.tmp', 'sessions.json.deadbeef.tmp']
    for (const f of [...keep, ...drop]) await writeFile(join(dir, f), 'x')
    assert.equal(await removeTempFiles(dir), drop.length)
    for (const f of keep) await fsp.access(join(dir, f))
    for (const f of drop) await assert.rejects(fsp.access(join(dir, f)))
  } finally { await rm(dir, { recursive: true, force: true }) }
})

// ---------- the server with damaged files ----------

function startServer(dir) {
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', DATA_DIR: dir, FX_REFRESH: 'false', TRUST_PROXY: 'never', APP_ENV: '', PUBLIC_URL: '', IGNITE_ENV_FILE: join(dir, 'no.env') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  let base = ''
  child.stdout.on('data', (d) => { output += d })
  child.stderr.on('data', (d) => { output += d })
  const started = new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error('server did not start')), 10_000)
    child.stdout.on('data', () => { const m = output.match(/Ignite on (http:\/\/[\w.-]+:\d+)\D/); if (m) { base = m[1]; clearTimeout(t); ok() } })
    child.on('exit', (c) => { clearTimeout(t); fail(Object.assign(new Error(`server exited ${c}`), { output: () => output })) })
  })
  return { get base() { return base }, started, output: () => output, stop: async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise((r) => child.once('exit', r)) } } }
}

test('a damaged users.json stops the server and is left as it was', async () => {
  const dir = await tempDir()
  try {
    await writeFile(join(dir, 'users.json'), '{"abc":{"id":"abc"')
    const s = startServer(dir)
    const err = await s.started.then(() => null, (e) => e)
    await s.stop()
    assert.ok(err, 'the server must not start')
    assert.match(err.output(), /users\.json exists but is not valid JSON/)
    assert.equal(await readFile(join(dir, 'users.json'), 'utf8'), '{"abc":{"id":"abc"')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a damaged plan is reported, never overwritten by a save; two saves from one version: one wins, one conflicts', async () => {
  const dir = await tempDir()
  const s = startServer(dir)
  try {
    await s.started
    const json = { 'Content-Type': 'application/json' }
    const r = await fetch(`${s.base}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', password: 'correct-horse-1', code: (await readFile(join(dir, 'setup-code'), 'utf8')).trim() }) })
    assert.ok(r.ok, `register: ${r.status}`)
    const headers = { ...json, Cookie: r.headers.get('set-cookie').split(';')[0] }
    const userId = (await r.json()).user.id
    const put = (name, base) => fetch(`${s.base}/api/workspace`, { method: 'PUT', headers: { ...headers, 'If-Match-Updated': String(base) }, body: JSON.stringify({ version: 1, scenarios: [{ name }] }) })

    const first = await put('one', 0)
    assert.equal(first.status, 200)
    const { updatedAt } = await first.json()
    const results = await Promise.all([put('two', updatedAt), put('three', updatedAt)])
    assert.deepEqual(results.map((x) => x.status).sort(), [200, 409], 'exactly one of two saves based on the same version wins')

    const file = join(dir, 'workspaces', `${userId}.json`)
    await writeFile(file, '{"version":1,"scen')
    const get = await fetch(`${s.base}/api/workspace`, { headers })
    assert.equal(get.status, 500, 'a damaged plan is an error, not an empty workspace')
    assert.match((await get.json()).error, /could not be read/)
    assert.equal((await put('four', 0)).status, 500)
    assert.equal(await readFile(file, 'utf8'), '{"version":1,"scen', 'the damaged file is left for recovery')
    assert.match(s.output(), /exists but is not valid JSON/)
    assert.deepEqual(await leftovers(join(dir, 'workspaces')), [])
  } finally { await s.stop(); await rm(dir, { recursive: true, force: true }) }
})
