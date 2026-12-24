// The monthly check-in email: what moved the score, one email a month (server/checkin.js), and against the real server
// who may turn it on, the stop page, and that turning it off, Reset Ignite and account deletion forget everything.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeCheckin, createCheckin, whatMoved } from './checkin.js'
import { translatorFor } from './i18n.js'
import { seedWorkspace } from '../src/engine/seed.ts'
import { PASSWORD, client, emailOf, idOf, mailServer, signIn, startIgnite, until } from '../test/harness.js'

const record = (inputs = {}, extra = {}) => ({ score: 5, plan: 'p1', inputs: { currency: 'EUR', assets: 1_000_000, spending: 4000, returnRate: 0.05, inflation: 0.02, horizonAge: 90, stopWorkDate: null, startDate: '2027-01', ...inputs }, ...extra })

test('what moved it names the biggest change', () => {
  const now = (inputs, extra) => record(inputs, { plan: 'p2', score: 6, ...extra })
  assert.deepEqual(whatMoved(record(), record()), ['nothing'])
  assert.deepEqual(whatMoved(record(), record({}, { score: 5.2 })), ['rates'])
  assert.deepEqual(whatMoved(record(), now({})), ['details'])
  assert.deepEqual(whatMoved(record(), now({ spending: 3000, assets: 1_050_000 })), ['spending', 4000, 3000])
  assert.deepEqual(whatMoved(record(), now({ spending: 4100, assets: 1_500_000 })), ['assets', 1_000_000, 1_500_000])
  assert.deepEqual(whatMoved(record(), now({ returnRate: 0.03, spending: 4100 })), ['return', 0.05, 0.03])
  assert.deepEqual(whatMoved(record(), now({ inflation: 0.04 })), ['inflation', 0.02, 0.04])
  assert.deepEqual(whatMoved(record(), now({ horizonAge: 100 })), ['horizon', 90, 100])
  assert.deepEqual(whatMoved(record(), now({ stopWorkDate: '2030-01' })), ['stop_work', null, '2030-01'])
  assert.deepEqual(whatMoved(record(), now({ startDate: '2028-01' })), ['start', '2027-01', '2028-01'])
  // Another plan currency: the amounts cannot be compared.
  assert.deepEqual(whatMoved(record(), now({ currency: 'USD', assets: 9 })), ['details'])
})

test('a plan without spending gets no score in the email, and the month after it counts as the first', () => {
  const words = { t: translatorFor('en'), lang: 'en', planName: 'Mine', greeting: () => 'Hello', appUrl: 'https://ignite.example/', stopUrl: 'https://ignite.example/stop' }
  const month = (extra) => record({}, { score: 10, success: 1, horizonAge: 90, period: '2027-02', ...extra })
  const blank = composeCheckin({ ...words, record: month({ untested: true }), before: month({ score: 6, period: '2027-01' }) })
  assert.equal(blank.subject, 'Your Ignite check-in')
  assert.match(blank.text, /no regular spending yet/)
  assert.doesNotMatch(blank.text, /10|100%|is up|is down/)
  const after = composeCheckin({ ...words, record: month({ score: 6, success: 0.7 }), before: month({ untested: true, period: '2027-01' }) })
  assert.match(after.subject, /6\.0 out of 10/)
  assert.match(after.text, /From next month/)
  assert.doesNotMatch(after.text, /is down/)
})

const at = (iso) => Date.parse(iso)

test('one email a month, only with the setting on; turning it off forgets everything', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ignite-checkin-'))
  let clock = at('2026-12-10T10:00:00Z')
  let on = true
  const sent = []
  const logs = []
  const user = { id: 'u1', name: 'Ana Example' }
  let workspace = seedWorkspace()
  const checkin = createCheckin({
    dir,
    mailer: { enabled: true, send: async (message) => { sent.push(message); return { status: 'sent' } } },
    publicUrl: 'https://ignite.example/',
    enabled: () => on,
    userById: (id) => (id === user.id ? user : undefined),
    workspaceOf: async () => workspace,
    rates: () => null,
    withSwr: () => true,
    translatorFor,
    now: () => clock,
    log: { info: (m, f) => logs.push([m, f]), warn: (m, f) => logs.push([m, f]), error: (m, f) => logs.push([m, f]) },
  })
  const scores = () => readFile(join(dir, 'scores', 'u1.json'), 'utf8').then(JSON.parse, () => null)

  checkin.enable('u1', { email: 'ana@mail.example', language: 'en' })
  await checkin.tick()
  assert.equal(sent.length, 0, 'the first one comes next month')

  clock = at('2027-01-01T01:00:00Z')
  on = false
  await checkin.tick()
  assert.equal(sent.length, 0, 'switched off, no job')
  assert.equal(await scores(), null)
  on = true
  await checkin.tick()
  await checkin.tick()
  assert.equal(sent.length, 1)
  const first = sent[0]
  assert.equal(first.idempotencyKey, 'ignite-checkin-u1-2027-01')
  assert.equal(first.to, 'ana@mail.example')
  assert.match(first.subject, /^Your Ignite check-in: \d+\.\d out of 10$/)
  assert.match(first.text, /^Hello Ana Example,\n\n/)
  assert.match(first.text, /From next month this email also says/)
  assert.match(first.text, /Open Ignite: https:\/\/ignite\.example\/\n/)
  assert.match(first.text, /https:\/\/ignite\.example\/email\/stop\?t=[A-Za-z0-9_-]{43}&lang=en/)
  // The html holds the stop link too.
  assert.match(first.html, /<h1 class="score"[^>]*>\d+\.\d<\/h1>/)
  assert.ok(first.html.includes(first.text.match(/https:\/\/ignite\.example\/email\/stop\?t=[\w-]+/)[0]))
  const january = (await scores()).months
  assert.deepEqual(january.map((m) => m.period), ['2027-01'])

  // Spending less: the next email compares and names it.
  workspace = structuredClone(workspace)
  for (const f of workspace.scenarios[0].flows.items) if (f.kind === 'expense') f.amount = Math.round(f.amount / 2)
  clock = at('2027-02-01T01:00:00Z')
  await checkin.tick()
  assert.equal(sent.length, 2)
  assert.match(sent[1].text, /” is up \d+\.\d since January 2027\./)
  assert.match(sent[1].text, /What moved it\nYour monthly spending went down\.\nJanuary: SGD\s?[\d,]+\nFebruary: SGD\s?[\d,]+\n/)
  assert.deepEqual((await scores()).months.map((m) => m.period), ['2027-01', '2027-02'])
  clock = at('2027-03-01T01:00:00Z')
  await checkin.tick()
  assert.match(sent[2].text, /” has the same score as in February 2027\./)
  assert.match(sent[2].text, /Nothing in your plan changed since then\./)
  assert.deepEqual((await scores()).months.map((m) => m.period), ['2027-02', '2027-03'], 'only the last two months are kept')

  // An address changed on the server's command line is where the next one goes.
  user.email = 'ana@new.example'
  clock = at('2027-04-01T01:00:00Z')
  await checkin.tick()
  assert.equal(sent[3].to, 'ana@new.example')

  // No plan: nothing to say.
  workspace = null
  clock = at('2027-05-01T01:00:00Z')
  await checkin.tick()
  assert.equal(sent.length, 4)

  assert.equal(await checkin.disable(user), true)
  assert.deepEqual(checkin.status('u1'), { on: false, email: null })
  assert.equal(await scores(), null)
  assert.doesNotMatch(await readFile(join(dir, 'mailing.json'), 'utf8'), /ana@/)
  await checkin.remove(user)
  assert.doesNotMatch(await readFile(join(dir, 'mailing.json'), 'utf8'), /"u1"/)
  assert.doesNotMatch(JSON.stringify(logs), /ana@|mail\.example|t=[A-Za-z0-9_-]{20}/, 'no address or stop token in the log')
  await rm(dir, { recursive: true, force: true })
})

const mailing = (dir) => readFile(join(dir, 'mailing.json'), 'utf8').then((s) => JSON.parse(s).subs, () => ({}))
const tokenOf = async (dir, id) => (await mailing(dir))[id].checkin.token
const form = (token) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `t=${token}` })

test('switched off (the default), or without a mail server, there is no check-in', async () => {
  const mail = await mailServer()
  try {
    for (const env of [mail.env, { CHECKIN_EMAIL: 'true' }]) {
      const ignite = await startIgnite(env)
      try {
        // (with a mail server, a new account confirms its address first: made and read by hand)
        const api = env.SMTP_HOST ? await confirmed(ignite, mail, 'ann') : client(ignite.base, await signIn(ignite.base, 'ann'))
        assert.equal((await api('/api/auth/me')).json.features.checkin, false)
        assert.equal((await api('/api/checkin')).status, 404)
        assert.equal((await api('/api/checkin', { method: 'PUT', body: { on: true } })).status, 404)
        assert.deepEqual(await mailing(ignite.dir), {})
        assert.ok(!(await readdir(ignite.dir)).includes('scores'))
      } finally {
        await ignite.stop()
      }
    }
  } finally {
    await mail.close()
  }
})

/** A signed-in browser of a new account on a server that sends mail: the address is confirmed by the link in the email. */
async function confirmed(ignite, mail, name) {
  const anyone = client(ignite.base)
  const code = await readFile(join(ignite.dir, 'setup-code'), 'utf8').then((c) => c.trim(), () => undefined)
  const sentBefore = mail.mails.length
  const made = await anyone('/api/auth/register', { method: 'POST', body: { email: emailOf(name), name: `Person ${name}`, password: PASSWORD, ...(code && { code }) } })
  assert.equal(made.status, 200, made.text)
  await until(() => mail.mails.length > sentBefore, 'the email')
  const token = /\/verify#([\w-]+)/.exec(mail.mails.at(-1).text)[1]
  const done = await anyone('/api/auth/verify', { method: 'POST', body: { token, password: PASSWORD } })
  assert.equal(done.status, 200, done.text)
  return client(ignite.base, done.headers.get('set-cookie').split(';')[0])
}

test('the stop link, Reset Ignite and account deletion forget the address', async () => {
  const mail = await mailServer()
  const ignite = await startIgnite({ ...mail.env, CHECKIN_EMAIL: 'true' })
  try {
    const ann = await confirmed(ignite, mail, 'ann')
    const bob = await confirmed(ignite, mail, 'bob')
    const annId = await idOf(ann)
    const turnOn = (who) => who('/api/checkin', { method: 'PUT', body: { on: true } })
    assert.deepEqual(await mailing(ignite.dir), {}, 'signing in stores no address for the email')

    assert.equal((await client(ignite.base)('/api/checkin')).status, 401)
    assert.deepEqual((await ann('/api/checkin')).json, { on: false, email: emailOf('ann') })
    assert.equal((await ann('/api/checkin', { method: 'PUT', body: '{"on":true}', headers: { 'Content-Type': 'text/plain' } })).status, 403)
    assert.deepEqual((await turnOn(ann)).json, { on: true, email: emailOf('ann') })
    assert.equal((await bob('/api/checkin', { method: 'PUT', body: { on: false } })).status, 200)
    assert.deepEqual(Object.keys(await mailing(ignite.dir)), [annId])

    // The stop page: public; a GET changes nothing; a wrong token answers as the right one.
    const token = await tokenOf(ignite.dir, annId)
    const shown = await fetch(`${ignite.base}/email/stop?t=${token}&lang=de`)
    assert.equal(shown.status, 200)
    assert.equal(shown.headers.get('x-robots-tag'), 'noindex')
    assert.equal(shown.headers.get('cache-control'), 'no-store')
    const page = await shown.text()
    assert.match(page, /<button type="submit" class="ui-mail-stop">E-Mails abbestellen<\/button>/)
    assert.match(page, /<html lang="de"/)
    // A language picked in the footer wins over the email's.
    assert.match(await (await fetch(`${ignite.base}/email/stop?t=${token}&lang=de`, { headers: { cookie: 'ui_lang=fr' } })).text(), /<html lang="fr"/)
    assert.equal((await ann('/api/checkin')).json.on, true, 'a GET stops nothing')
    const wrong = await fetch(`${ignite.base}/email/stop?t=${'x'.repeat(43)}`, form('x'.repeat(43)))
    assert.equal(wrong.status, 200)
    assert.equal((await ann('/api/checkin')).json.on, true)
    const stopped = await fetch(`${ignite.base}/email/stop?t=${token}`, form(token))
    assert.equal(stopped.status, 200)
    assert.equal(await stopped.text(), await (await fetch(`${ignite.base}/email/stop?t=${'y'.repeat(43)}`, form('y'.repeat(43)))).text())
    assert.equal((await ann('/api/checkin')).json.on, false)
    assert.doesNotMatch(JSON.stringify(await mailing(ignite.dir)), /example\.com/)
    assert.ok(!ignite.out().includes(token), 'the token is never logged')
    assert.equal((await fetch(`${ignite.base}/email/stop`, { method: 'PUT' })).status, 405)

    // Reset Ignite and account deletion.
    await turnOn(ann)
    assert.equal((await ann('/api/account/reset', { method: 'POST', body: { confirm: emailOf('ann'), password: PASSWORD } })).status, 200)
    assert.deepEqual(await mailing(ignite.dir), {})
    await turnOn(bob)
    assert.equal((await bob('/api/account/delete', { method: 'POST', body: { confirm: emailOf('bob'), password: PASSWORD } })).status, 200)
    assert.deepEqual(await mailing(ignite.dir), {})

    // The stop page is rate limited.
    const statuses = []
    for (let i = 0; i < 31; i++) statuses.push((await fetch(`${ignite.base}/email/stop?t=z`)).status)
    assert.equal(statuses.at(-1), 429)
  } finally {
    await ignite.stop()
    await mail.close()
  }
})
