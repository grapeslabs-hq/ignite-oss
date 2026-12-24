// The AI second opinion on return and volatility and the AI-suggested levers, through the model server you chose
// (AI_BASE_URL, AI_MODEL; server/lib/ai.js). Ignite sends the messages (prompt.js, levers.js) and gets JSON back in the
// schema it sent. Who runs the server picks the provider, and what that provider keeps is between them.
//
// The split of trust: the model PROPOSES, Ignite VALIDATES (validateOpinion, validateLeversReply) and measures every
// answer before anything changes. The browser never talks to the model server. No prompt or answer is logged.
import { KINDS } from '../lib/ai.js'
import { AiError, STATUS, SYSTEM_PROMPT, OUTPUT_SCHEMA, USER_MESSAGES, buildUserMessage, validateOpinion, validatePayload } from './prompt.js'
import * as levers from './levers.js'

export { AiError, STATUS }

/** The limits a limit_reached can name (server/lib/ai.js); each has its own message. */
const SCOPES = ['user_day', 'total_day']

/** When a cap resets, as people read it: the language of the request, in UTC (the periods are UTC calendar periods). */
export function resetTime(iso, lang) {
  const at = new Date(iso)
  if (!iso || Number.isNaN(at.getTime())) return ''
  try { return `${new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at)} UTC` } catch { return at.toISOString() }
}

/**
 * What the model server's client answered when it did not give an answer, as an AiError the route sends: each problem `kind` has its own
 * plain text, in the language of the request. A bug in Ignite (invalid_request, conflict, a refused key, no answer at all)
 * reads as unavailable to the person and is logged for whoever runs the server (kind and status only).
 */
export function failure(r, { log, lang } = {}) {
  switch (r.kind) {
    case KINDS.limitReached: {
      const scope = SCOPES.includes(r.scope) ? r.scope : 'generic'
      return new AiError('limit_reached', `errors.ai.limit.${scope}`, { scope: r.scope ?? '', resetsAt: r.resetsAt ?? '', params: { when: resetTime(r.resetsAt, lang) } })
    }
    case KINDS.busy: return new AiError('busy', USER_MESSAGES.busy)
    case KINDS.tooLarge: return new AiError('too_large', USER_MESSAGES.too_large)
    case KINDS.badOutput: return new AiError('bad_output', USER_MESSAGES.bad_output)
    case KINDS.refused: return new AiError('refused', USER_MESSAGES.refused)
    case KINDS.unavailable: return new AiError('unavailable', USER_MESSAGES.unavailable)
    default:
      log?.error('the AI request was refused', { event: 'ai.client_error', status: r.status, kind: r.kind || 'unknown' })
      return new AiError('unavailable', USER_MESSAGES.unavailable)
  }
}

/**
 * `llm` is createLlm() of server/lib/ai.js; `language()` the language of the request (the
 * model is told to answer in it); `log` Ignite's logger.
 */
export function createAi({ llm, log, language = () => 'en' }) {
  async function ask({ userID, purpose, system, user, schema }) {
    const lang = language()
    const r = await llm.complete({
      userID, purpose,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      output: { type: 'json_schema', name: purpose, schema },
      language: lang,
    })
    if (!r.ok) throw failure(r, { log, lang })
    return r
  }

  return {
    /** A model server is set (AI_BASE_URL and AI_MODEL): without one there is no AI to offer. */
    enabled: llm.enabled,

    /** The second opinion: the opinion (numbers, ranges and text, checked) and what the person has left. Throws AiError. */
    async opinion(userID, body) {
      const payload = validatePayload(body)
      const r = await ask({ userID, purpose: 'assumptions_opinion', system: SYSTEM_PROMPT, user: buildUserMessage(payload), schema: OUTPUT_SCHEMA })
      return { opinion: { ...validateOpinion(r.output, payload.baseline), createdAt: Date.now() }, remaining: r.remaining }
    },

    /** AI-suggested levers: validated operations (no outcome numbers). Ignite measures each one itself, client-side. */
    async levers(userID, body) {
      const payload = levers.validateLeversPayload(body)
      const r = await ask({ userID, purpose: 'lever_ideas', system: levers.SYSTEM_PROMPT, user: levers.buildUserMessage(payload), schema: levers.OUTPUT_SCHEMA })
      return { suggestions: { ...levers.validateLeversReply(r.output, payload), createdAt: Date.now() }, remaining: r.remaining }
    },

    /** What the person has left today (null when there is no limit). Throws AiError. */
    async usage(userID) {
      const r = await llm.usage(userID)
      if (!r.ok) throw failure(r, { log, lang: language() })
      return { remaining: r.remaining, resetsAt: r.resetsAt }
    },

    /** Reset and account deletion: the person's count of the day is forgotten. */
    async deleteUser(userID) {
      await llm.deleteUser(userID)
    },
  }
}
