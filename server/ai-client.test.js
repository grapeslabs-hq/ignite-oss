// server/lib/ai.js: what goes to the model server, what counts as an answer, and the daily limits.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createLlm, fits } from './lib/ai.js'

const quiet = { warn() {} }
const SCHEMA = { type: 'object', additionalProperties: false, required: ['tags'], properties: { tags: { type: 'array', maxItems: 3, items: { type: 'string', maxLength: 10 } } } }
const INPUT = { userID: 'u1', messages: [{ role: 'user', content: 'Hello' }] }
const JSON_INPUT = { ...INPUT, output: { type: 'json_schema', name: 'tags', schema: SCHEMA } }
const answer = (content, extra = {}) => ({ status: 200, body: { id: 'a1', choices: [{ message: { content }, ...extra }], usage: { prompt_tokens: 3, completion_tokens: 2 } } })

function server(...answers) {
  const calls = []
  return {
    calls,
    fetchImpl: async (url, options) => {
      calls.push({ url, headers: options.headers, body: JSON.parse(options.body) })
      const a = answers[Math.min(calls.length - 1, answers.length - 1)]
      if (a instanceof Error) throw a
      return new Response(JSON.stringify(a.body), { status: a.status })
    },
  }
}
const client = (s, extra = {}) => createLlm({ url: 'https://ai.example/v1/', key: 'k-test', model: 'm1', fetchImpl: s.fetchImpl, log: quiet, ...extra })

test('without an address and a model AI is off and nothing is called', async () => {
  for (const settings of [{ url: '', model: 'm' }, { url: 'https://ai.example/v1', model: '' }]) {
    const s = server(answer('x'))
    const ai = createLlm({ ...settings, key: 'k', fetchImpl: s.fetchImpl, log: quiet })
    assert.equal(ai.enabled, false)
    assert.equal((await ai.complete(INPUT)).kind, 'unavailable')
    assert.equal(s.calls.length, 0)
  }
})

test('plain http is only for this machine and its own network', () => {
  for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1/v1', 'http://192.168.1.5/v1', 'http://ollama:11434/v1']) assert.equal(createLlm({ url, model: 'm' }).enabled, true, url)
  for (const url of ['http://ai.example/v1', 'ftp://localhost/', 'https://user:pass@ai.example/v1', 'nonsense']) assert.throws(() => createLlm({ url, model: 'm' }), /AI_BASE_URL/, url)
})

test('a text answer, with the key, the model and the language', async () => {
  const s = server(answer('Ciao'))
  const r = await client(s).complete({ ...INPUT, language: 'it', maxOutputTokens: 50 })
  assert.deepEqual([r.ok, r.output, r.usage.inputTokens, r.remaining.dayRequests], [true, 'Ciao', 3, 99])
  const [call] = s.calls
  assert.equal(call.url, 'https://ai.example/v1/chat/completions')
  assert.equal(call.headers.authorization, 'Bearer k-test')
  assert.deepEqual([call.body.model, call.body.max_tokens, call.body.messages.at(-1).content], ['m1', 50, 'Write every answer in the language with code it.'])
})

test('a structured answer must fit its schema: asked once more, then refused', async () => {
  const good = server(answer('{"tags":["a"]}'))
  assert.deepEqual((await client(good).complete(JSON_INPUT)).output, { tags: ['a'] })
  const fenced = server(answer('```json\n{"tags":[]}\n```'))
  assert.deepEqual((await client(fenced).complete(JSON_INPUT)).output, { tags: [] })
  const second = server(answer('{"tags":"no"}'), answer('{"tags":["b"]}'))
  assert.deepEqual((await client(second).complete(JSON_INPUT)).output, { tags: ['b'] })
  const never = server(answer('not json'))
  assert.equal((await client(never).complete(JSON_INPUT)).kind, 'bad_output')
  assert.equal(never.calls.length, 2)
})

test('a server without structured output is asked for plain JSON instead', async () => {
  const s = server({ status: 400, body: { error: 'response_format not supported' } }, answer('{"tags":["a"]}'))
  assert.equal((await client(s).complete(JSON_INPUT)).ok, true)
  assert.equal(s.calls[1].body.response_format.type, 'json_object')
  assert.match(s.calls[1].body.messages.at(-1).content, /JSON Schema/)
  const newer = server({ status: 400, body: { error: 'use max_completion_tokens' } }, answer('ok'))
  assert.equal((await client(newer).complete(INPUT)).ok, true)
  assert.equal(newer.calls[1].body.max_completion_tokens, 2000)
})

test('failures say why, and no log line holds the key, the prompt or the answer', async () => {
  const lines = []
  const log = { warn: (m) => lines.push(m) }
  for (const [a, kind] of [[{ status: 429, body: {} }, 'busy'], [{ status: 500, body: {} }, 'unavailable'], [{ status: 413, body: {} }, 'too_large'], [new Error('Hello k-test'), 'unavailable'], [answer('x', { finish_reason: 'content_filter' }), 'refused']]) {
    assert.equal((await client(server(a), { log }).complete(INPUT)).kind, kind)
  }
  for (const line of lines) assert.doesNotMatch(line, /k-test|Hello/)
  assert.equal((await client(server(answer('x'))).complete({ ...INPUT, messages: [{ role: 'user', content: 'x'.repeat(200_001) }] })).kind, 'too_large')
})

test('daily limits per person and in all, also for calls at once; they survive a restart and end at midnight UTC', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-'))
  const stateFile = path.join(dir, 'ai.json')
  let t = Date.UTC(2027, 0, 1, 23)
  const make = () => client(server(answer('x')), { perPerson: '2', total: '3', stateFile, now: () => t })
  const ai = make()
  const results = await Promise.all([1, 2, 3].map(() => ai.complete(INPUT)))
  assert.deepEqual(results.map((r) => r.ok), [true, true, false])
  assert.deepEqual([results[2].kind, results[2].scope, results[2].resetsAt], ['limit_reached', 'user_day', '2027-01-02T00:00:00.000Z'])
  const again = make()
  assert.equal((await again.complete(INPUT)).scope, 'user_day')
  assert.equal((await again.complete({ ...INPUT, userID: 'u2' })).ok, true)
  assert.equal((await again.complete({ ...INPUT, userID: 'u3' })).scope, 'total_day')
  t += 2 * 3600e3
  assert.equal((await again.complete(INPUT)).ok, true)
  await again.deleteUser('u1')
  assert.equal((await again.usage('u1')).remaining.dayRequests, 2)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a person\'s ID cannot reach into the object that counts', async () => {
  const ai = client(server(answer('x')), { perPerson: '1' })
  for (const userID of ['__proto__', 'constructor', 'toString']) {
    assert.equal((await ai.complete({ ...INPUT, userID })).ok, true, userID)
    assert.equal((await ai.complete({ ...INPUT, userID })).kind, 'limit_reached', userID)
  }
})

test('fits() checks what structured answers use', () => {
  assert.equal(fits({ tags: ['a', 'b', 'c', 'd'] }, SCHEMA), false)
  assert.equal(fits({ tags: ['a'], more: 1 }, SCHEMA), false)
  assert.equal(fits({}, SCHEMA), false)
  assert.equal(fits(null, { type: ['string', 'null'] }), true)
  assert.equal(fits('z', { enum: ['a'] }), false)
})
