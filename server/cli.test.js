// The server's shell commands (server/cli.js, `ignite-cli` once installed), next to a running server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PASSWORD, client, emailOf, signIn, startIgnite, until } from '../test/harness.js'
import { seedWorkspace } from '../src/engine/seed.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const runCli = (dir, ...args) => spawnSync(process.execPath, ['server/cli.js', ...args], {
  cwd: ROOT, encoding: 'utf8', env: { ...process.env, IGNITE_ENV_FILE: join(dir, 'no.env'), DATA_DIR: dir, PUBLIC_URL: '', SMTP_HOST: '', APP_ENV: '' },
})
const passwordIn = (out) => out.trim().split(' ').at(-1)
const login = (base, email, password) => client(base)('/api/auth/login', { method: 'POST', body: { email, password } })
const filesNaming = (dir, id) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((f) => f.includes(id) || readFileSync(f, 'utf8').includes(id))

test('setup code, accounts, a new password, a new address and removal, while the server runs', async () => {
  let ignite = await startIgnite({ ALLOW_SIGNUP: '' })
  const cli = (...args) => runCli(ignite.dir, ...args)
  try {
    const code = cli('setup-code')
    assert.equal(code.stdout.trim(), readFileSync(join(ignite.dir, 'setup-code'), 'utf8').trim())
    assert.equal(cli('users').stdout, 'No accounts yet.\n')
    const added = cli('add', emailOf('ann'), 'Ann', 'Example')
    assert.equal(added.status, 0, added.stderr)
    assert.match(cli('setup-code').stdout, /no setup code is needed/)
    assert.notEqual(cli('add', emailOf('ann'), 'Again').status, 0)
    assert.match(cli('users').stdout, /ann@example\.com\tAnn Example\tconfirmed/)

    // the running server sees the account at once
    const first = await login(ignite.base, emailOf('ann'), passwordIn(added.stdout))
    assert.equal(first.status, 200, first.text)
    const ann = client(ignite.base, first.headers.getSetCookie()[0].split(';')[0])
    assert.equal((await ann('/api/workspace', { method: 'PUT', body: seedWorkspace(), headers: { 'if-match-updated': '0' } })).status, 200)
    const id = (await ann('/api/auth/me')).json.user.id

    await new Promise((r) => setTimeout(r, 5))
    const reset = cli('password', emailOf('ann'))
    assert.equal(reset.status, 0, reset.stderr)
    assert.equal((await ann('/api/workspace')).status, 401, 'signed out everywhere')
    assert.equal((await login(ignite.base, emailOf('ann'), passwordIn(added.stdout))).status, 401)
    assert.equal((await login(ignite.base, emailOf('ann'), passwordIn(reset.stdout))).status, 200)

    assert.equal(cli('email', emailOf('ann'), emailOf('anna')).status, 0)
    const session = await login(ignite.base, emailOf('anna'), passwordIn(reset.stdout))
    assert.equal(session.status, 200)
    const anna = client(ignite.base, session.headers.getSetCookie()[0].split(';')[0])

    assert.match(cli('remove', emailOf('anna')).stderr, /--yes/)
    assert.equal((await anna('/api/workspace')).status, 200)
    assert.equal(cli('remove', emailOf('anna'), '--yes').status, 0)
    assert.equal((await anna('/api/workspace')).status, 401)
    assert.ok(filesNaming(ignite.dir, id).length, 'their data is still there until the server has been told')
    // the server looks every minute and at start
    await ignite.exit()
    ignite = await startIgnite({ ALLOW_SIGNUP: '' }, { dataDir: ignite.dir })
    await until(() => !filesNaming(ignite.dir, id).some((f) => /workspaces|backups|removed/.test(f)), 'their data to go')
    assert.notEqual(cli('password', emailOf('anna')).status, 0)
    assert.match(cli('nonsense').stderr, /usage/)
  } finally { await ignite.stop() }
})

test('a server with accounts never offers the setup code again', async () => {
  const ignite = await startIgnite()
  try {
    await signIn(ignite.base, 'ann')
    assert.match(runCli(ignite.dir, 'setup-code').stdout, /no setup code is needed/)
    assert.ok(!readFileSync(join(ignite.dir, 'users.json'), 'utf8').includes(PASSWORD))
  } finally { await ignite.stop() }
})
