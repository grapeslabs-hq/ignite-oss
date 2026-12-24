// The app's connection to a language model: any server that speaks the OpenAI chat completions API, such as OpenRouter,
// OpenAI, or a local one (Ollama, LM Studio, vLLM). Off until AI_BASE_URL and AI_MODEL are set.
//
//   AI_BASE_URL                      the API's address, with its /v1 (https://openrouter.ai/api/v1)
//   AI_API_KEY                       the key, when the server asks for one
//   AI_MODEL                         the model's name there
//   AI_DAILY_REQUESTS_PER_PERSON     default 100; 0 means no limit
//   AI_DAILY_REQUESTS                for everyone together, default 1000; 0 means no limit
//
// complete() never throws, and nothing here logs a key, a prompt or an answer. A failure says why in `kind`:
// 'limit_reached', 'busy', 'too_large', 'invalid_request', 'bad_output', 'refused' or 'unavailable'.
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

export const KINDS = Object.freeze({
  limitReached: 'limit_reached', busy: 'busy', tooLarge: 'too_large', invalidRequest: 'invalid_request',
  badOutput: 'bad_output', refused: 'refused', unavailable: 'unavailable', conflict: 'conflict',
})

const TIMEOUT_MS = 65_000
const MAX_PROMPT_CHARS = 200_000
const MAX_ANSWER_BYTES = 2 * 1024 * 1024
const DEFAULT_MAX_TOKENS = 2000
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/
const PRIVATE_HOST = /^(localhost|127(\.\d+){3}|\[::1\]|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|[^.]+)$/

const count = (value, fallback) => {
  const text = String(value ?? '').trim()
  return /^\d{1,9}$/.test(text) ? Number(text) : fallback
}

/** The address without a trailing slash; '' when unset. Plain http is for this machine and its own network only. */
function baseUrl(value) {
  const text = String(value || '').trim().replace(/\/+$/, '')
  if (!text) return ''
  let url
  try { url = new URL(text) } catch { throw new Error('AI_BASE_URL is not an address') }
  if (url.username || url.password || url.search || url.hash) throw new Error('AI_BASE_URL must be a plain address; put the key in AI_API_KEY')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && PRIVATE_HOST.test(url.hostname))) throw new Error('AI_BASE_URL must use https (http only for this machine or its own network)')
  return text
}

/** Whether `value` fits the schema: the parts of JSON Schema that structured answers use. */
export function fits(value, schema) {
  if (!schema || typeof schema !== 'object') return true
  if (schema.anyOf || schema.oneOf) return (schema.anyOf || schema.oneOf).some((s) => fits(value, s))
  if ('const' in schema && value !== schema.const) return false
  if (schema.enum && !schema.enum.includes(value)) return false
  const types = [schema.type].flat().filter(Boolean)
  const is = { object: value !== null && typeof value === 'object' && !Array.isArray(value), array: Array.isArray(value), string: typeof value === 'string', number: typeof value === 'number', integer: Number.isInteger(value), boolean: typeof value === 'boolean', null: value === null }
  if (types.length && !types.some((t) => is[t])) return false
  if (is.string) {
    const length = [...value].length
    if (length > (schema.maxLength ?? Infinity) || length < (schema.minLength ?? 0)) return false
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) return false
  }
  if (is.number && (value > (schema.maximum ?? Infinity) || value < (schema.minimum ?? -Infinity))) return false
  if (is.array) {
    if (value.length > (schema.maxItems ?? Infinity) || value.length < (schema.minItems ?? 0)) return false
    return value.every((item) => fits(item, schema.items))
  }
  if (is.object) {
    const known = schema.properties || {}
    if ((schema.required || []).some((key) => !Object.hasOwn(value, key))) return false
    if (schema.additionalProperties === false && Object.keys(value).some((key) => !Object.hasOwn(known, key))) return false
    return Object.entries(value).every(([key, v]) => !Object.hasOwn(known, key) || fits(v, known[key]))
  }
  return true
}

/** The JSON in an answer, with or without a code fence around it; undefined when there is none. */
function parseAnswer(text) {
  const body = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(body) } catch { return undefined }
}

/**
 * The client. `stateFile`: where the day's counts are kept across restarts (in the app's data folder); without it they
 * are kept in memory.
 */
export function createLlm({
  url = process.env.AI_BASE_URL, key = process.env.AI_API_KEY, model = process.env.AI_MODEL,
  perPerson = process.env.AI_DAILY_REQUESTS_PER_PERSON, total = process.env.AI_DAILY_REQUESTS,
  stateFile = '', fetchImpl = (...a) => fetch(...a), log = console, timeoutMs = TIMEOUT_MS, now = Date.now,
} = {}) {
  const base = baseUrl(url)
  const secret = String(key || '').trim()
  const name = String(model || '').trim()
  const enabled = Boolean(base && name)
  const limits = { person: count(perPerson, 100), total: count(total, 1000) }
  const today = () => new Date(now()).toISOString().slice(0, 10)
  const tomorrow = () => new Date(Math.floor(now() / 86400e3 + 1) * 86400e3).toISOString()

  let state = { day: '', total: 0, people: {} }
  if (stateFile) {
    try { state = { ...state, ...JSON.parse(readFileSync(stateFile, 'utf8')) } } catch (e) { if (e.code !== 'ENOENT') log.warn('ai: the counts could not be read, starting again') }
  }
  const current = () => {
    if (state.day !== today()) state = { day: today(), total: 0, people: {} }
    return state
  }
  const save = () => {
    if (!stateFile) return
    try { writeFileSync(`${stateFile}.tmp`, JSON.stringify(state), { mode: 0o600 }); renameSync(`${stateFile}.tmp`, stateFile) } catch { log.warn('ai: the counts could not be saved') }
  }
  const used = (userID) => (Object.hasOwn(current().people, userID) ? state.people[userID] : 0)
  const remaining = (userID) => ({ dayRequests: limits.person ? Math.max(0, limits.person - used(userID)) : null, dayTokens: null, monthRequests: null, monthTokens: null })
  const fail = (kind, status = 0, extra = {}) => ({ ok: false, status, kind, problem: { kind }, ...extra })

  /** The answer's text, or null once it passes MAX_ANSWER_BYTES: the rest is not read. */
  async function readText(response) {
    if (!response.body) {
      const text = await response.text()
      return text.length > MAX_ANSWER_BYTES ? null : text
    }
    const parts = []
    let size = 0
    for await (const part of response.body) {
      size += part.byteLength
      if (size > MAX_ANSWER_BYTES) return null
      parts.push(part)
    }
    return Buffer.concat(parts).toString('utf8')
  }

  /** One request to the model. */
  async function ask(body) {
    try {
      const response = await fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      const text = await readText(response)
      if (text === null) return fail(KINDS.unavailable, response.status)
      if (!response.ok) {
        const kind = response.status === 429 ? KINDS.busy : response.status === 413 ? KINDS.tooLarge : KINDS.unavailable
        log.warn(`ai: the model server answered ${response.status}`)
        return fail(kind, response.status, { detail: text.slice(0, 2000) })
      }
      return { ok: true, status: response.status, body: JSON.parse(text) }
    } catch (error) {
      log.warn(`ai: the model server did not answer (${error.name === 'TimeoutError' ? 'timeout' : 'network or format error'})`)
      return fail(KINDS.unavailable)
    }
  }

  /**
   * input: { userID, messages: [{ role: 'system' | 'user', content }], output?: { type: 'text' } or
   * { type: 'json_schema', name, schema }, maxOutputTokens?, language? } (`purpose` is accepted and not used).
   * Answers { ok: true, status, id, output, usage: { inputTokens, outputTokens }, remaining, replayed } or
   * { ok: false, status, kind, scope?, resetsAt?, problem }. `output` is a string for text, the JSON value for a schema.
   */
  async function complete(input) {
    const i = input || {}
    if (!enabled) return fail(KINDS.unavailable)
    const userID = String(i.userID || '')
    if (!userID || !Array.isArray(i.messages) || !i.messages.length) return fail(KINDS.invalidRequest)
    if (i.messages.reduce((n, m) => n + String(m.content || '').length, 0) > MAX_PROMPT_CHARS) return fail(KINDS.tooLarge, 413)
    current()
    if (limits.total && state.total >= limits.total) return fail(KINDS.limitReached, 429, { scope: 'total_day', resetsAt: tomorrow() })
    if (limits.person && used(userID) >= limits.person) return fail(KINDS.limitReached, 429, { scope: 'user_day', resetsAt: tomorrow() })
    // counted before the call, so that many calls at once cannot pass the limit
    state.total++
    Object.defineProperty(state.people, userID, { value: used(userID) + 1, writable: true, enumerable: true, configurable: true })
    save()

    const schema = i.output?.type === 'json_schema' ? i.output.schema : null
    const messages = i.messages.map((m) => ({ role: m.role, content: m.content }))
    if (i.language && LANGUAGE.test(i.language)) messages.push({ role: 'system', content: `Write every answer in the language with code ${i.language}.` })
    const maxTokens = Math.max(1, Math.min(Number(i.maxOutputTokens) || DEFAULT_MAX_TOKENS, 8000))

    let mode = schema ? 'schema' : 'text'
    let tokensField = 'max_tokens'
    let mismatches = 0
    // at most four calls: one per thing a server may not accept, and one more for an answer that does not fit
    for (let attempt = 0; attempt < 4; attempt++) {
      const extra = mode === 'object' ? [{ role: 'system', content: `Answer with one JSON value that matches this JSON Schema, and nothing else: ${JSON.stringify(schema)}` }] : []
      const r = await ask({
        model: name,
        messages: [...messages, ...extra],
        [tokensField]: maxTokens,
        ...(mode === 'schema' ? { response_format: { type: 'json_schema', json_schema: { name: i.output.name || 'answer', strict: false, schema } } } : {}),
        ...(mode === 'object' ? { response_format: { type: 'json_object' } } : {}),
      })
      if (!r.ok) {
        if (r.status === 400 && tokensField === 'max_tokens' && r.detail?.includes('max_completion_tokens')) { tokensField = 'max_completion_tokens'; continue }
        if (r.status === 400 && mode === 'schema') { mode = 'object'; continue }
        const { detail, ...rest } = r
        return rest
      }
      const choice = r.body?.choices?.[0]
      if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') return fail(KINDS.refused, 422)
      const content = typeof choice?.message?.content === 'string' ? choice.message.content : ''
      const output = schema ? parseAnswer(content) : content
      if (content && (!schema || (output !== undefined && fits(output, schema)))) {
        return {
          ok: true, status: 200, id: String(r.body.id || randomUUID()), output,
          usage: { inputTokens: Number(r.body.usage?.prompt_tokens) || 0, outputTokens: Number(r.body.usage?.completion_tokens) || 0 },
          remaining: remaining(userID), replayed: false,
        }
      }
      if (++mismatches > 1) break
    }
    return fail(KINDS.badOutput, 502)
  }

  /** What the person has left today. */
  async function usage(userID) {
    if (!enabled) return fail(KINDS.unavailable)
    return { ok: true, status: 200, userID: String(userID), remaining: remaining(String(userID)), resetsAt: { day: tomorrow(), month: '' } }
  }

  /** Forgets the person's count (account deletion). The total stays. */
  async function deleteUser(userID) {
    delete current().people[String(userID)]
    save()
    return { ok: true, status: 204 }
  }

  return { enabled, complete, usage, deleteUser }
}
