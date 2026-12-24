// This app as an MCP server for a person's own AI assistant (Claude, ChatGPT, Cursor, Claude Code): the OAuth
// authorization server (dynamic client registration, authorization code with PKCE, rotating refresh tokens), the
// consent page, the protocol over Streamable HTTP and the limits. The person signs in with their own account here; a
// connection ends when they disconnect it, change their password or delete their account. No tool deletes anything.
//
// Imports only node: modules; problem.js, the rate limiter and net.js are passed in.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const PATHS = Object.freeze({
  mcp: '/mcp',
  resourceMetadata: '/.well-known/oauth-protected-resource',
  serverMetadata: '/.well-known/oauth-authorization-server',
  register: '/oauth/register',
  authorize: '/oauth/authorize',
  consent: '/oauth/consent',
  token: '/oauth/token',
  revoke: '/oauth/revoke',
})

/** The MCP protocol versions this module speaks, newest first; the client's version is used when it is one of them. */
export const PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26'])
export const SCOPES = Object.freeze(['read', 'write'])
export const TYPES = Object.freeze({ off: 'urn:mcp:off' })
export const ACCESS_TTL_MS = 3600e3
export const IDLE_MS = 90 * 86400e3
export const TOUCH_MS = 3600e3
export const CODE_TTL_MS = 60e3
export const PENDING_TTL_MS = 10 * 60e3
export const CLIENT_IDLE_MS = 30 * 86400e3
export const MAX_CLIENTS = 500
const MAX_REDIRECT_CHARS = 512
export const MAX_GRANTS_PER_PERSON = 20
export const LIMITS = Object.freeze({
  call: Object.freeze({ max: 120, windowMs: 60e3 }),
  day: Object.freeze({ max: 2000, windowMs: 86400e3 }),
  register: Object.freeze({ max: 20, windowMs: 3600e3 }),
  oauth: Object.freeze({ max: 60, windowMs: 60e3 }),
  heavyConcurrent: 2,
})
export const BODY_LIMIT = 64 * 1024

const MAX_PENDING = 1000
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/
const LANGS = ['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl']
// A name that deletes, removes or destroys is refused when the tools are made: no tool deletes data.
const FORBIDDEN_TOOL = /(^|_)(delete|remove|destroy|purge|wipe|drop|erase|export|share|invite|publish|checkout|subscribe)(_|$)/

const hashOf = (text) => createHash('sha256').update(String(text)).digest('hex')
const s256 = (verifier) => createHash('sha256').update(verifier).digest('base64url')
const sameText = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y) }
const grantKey = (grantId) => hashOf(`mcp:${grantId}`)
const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, ' ').replace(/\s+/g, ' ').trim()
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const urlOf = (req) => new URL(req.originalUrl || req.url || '/', 'http://localhost')
const headerOf = (req, name) => { const v = req.headers?.[name]; return Array.isArray(v) ? v[0] : v }

/** An error a tool raises on purpose: its message, a plain sentence for the person, goes to the assistant as the result. */
export class ToolError extends Error {
  constructor(message) { super(message); this.name = 'ToolError' }
}

// ---- JSON Schema subset for tool inputs ----------------------------------------------------------------------------

/** null when `value` fits `schema`, else a plain sentence. Supports type, enum, required, properties, additionalProperties:false, items, min/max, pattern. */
export function validate(schema, value, path = 'input') {
  if (!schema || typeof schema !== 'object') return null
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value
  if (types.length && !types.some((t) => t === kind || (t === 'number' && kind === 'integer'))) return `${path} must be ${types.join(' or ')}.`
  if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of: ${schema.enum.join(', ')}.`
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${path} is too short.`
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} is too long (at most ${schema.maxLength} characters).`
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${path} is not in the expected form.`
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}.`
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}.`
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} has too many items (at most ${schema.maxItems}).`
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} items.`
    if (schema.items) for (let i = 0; i < value.length; i++) { const e = validate(schema.items, value[i], `${path}[${i}]`); if (e) return e }
  }
  if (kind === 'object') {
    const props = schema.properties || {}
    for (const k of schema.required || []) if (value[k] === undefined) return `${path}.${k} is required.`
    for (const k of Object.keys(value)) {
      if (!Object.hasOwn(props, k)) { if (schema.additionalProperties === false) return `${path}.${k} is not an input of this tool.`; continue }
      const e = validate(props[k], value[k], `${path}.${k}`)
      if (e) return e
    }
  }
  return null
}

// ---- the consent page's words (the app's ten languages) ------------------------------------------------------

const WORDS = {
  en: {
    title: 'Connect {client}', lead: '{client} wants to connect to your {app}.', reads: 'It will be able to read what is in your {app}.',
    writes: 'Also allow it to make changes: add and edit, never delete.', note: 'What it reads is sent to that assistant, at your request. You can disconnect it at any time in {app}, Settings, AI assistants.',
    unverified: 'The name was given by the assistant itself and is not checked.', back: 'After you choose, you return to {host}.',
    allow: 'Allow', deny: 'Cancel',
    bad: 'This connection request is not valid or has expired. Start again from your assistant.', off: 'Connecting an AI assistant is not available right now.',
  },
  es: {
    title: 'Conectar {client}', lead: '{client} quiere conectarse a tu {app}.', reads: 'Podrá leer lo que hay en tu {app}.',
    writes: 'Permitir también que haga cambios: añadir y editar, nunca borrar.', note: 'Lo que lea se envía a ese asistente, a petición tuya. Puedes desconectarlo en cualquier momento en {app}, Ajustes, Asistentes de IA.',
    unverified: 'El nombre lo da el propio asistente y no está verificado.', back: 'Después de elegir, volverás a {host}.',
    allow: 'Permitir', deny: 'Cancelar',
    bad: 'Esta solicitud de conexión no es válida o ha caducado. Empieza de nuevo desde tu asistente.', off: 'Conectar un asistente de IA no está disponible ahora mismo.',
  },
  fr: {
    title: 'Connecter {client}', lead: '{client} souhaite se connecter à votre {app}.', reads: 'Il pourra lire ce qui se trouve dans votre {app}.',
    writes: 'Autoriser aussi les modifications : ajouter et modifier, jamais supprimer.', note: 'Ce qu’il lit est envoyé à cet assistant, à votre demande. Vous pouvez le déconnecter à tout moment dans {app}, Réglages, Assistants IA.',
    unverified: 'Le nom est donné par l’assistant lui-même et n’est pas vérifié.', back: 'Après votre choix, vous revenez à {host}.',
    allow: 'Autoriser', deny: 'Annuler',
    bad: 'Cette demande de connexion n’est pas valide ou a expiré. Recommencez depuis votre assistant.', off: 'La connexion d’un assistant IA n’est pas disponible pour le moment.',
  },
  pt: {
    title: 'Ligar {client}', lead: '{client} quer ligar-se ao seu {app}.', reads: 'Poderá ler o que está no seu {app}.',
    writes: 'Permitir também alterações: adicionar e editar, nunca apagar.', note: 'O que ler é enviado a esse assistente, a seu pedido. Pode desligá-lo a qualquer momento em {app}, Definições, Assistentes de IA.',
    unverified: 'O nome foi dado pelo próprio assistente e não é verificado.', back: 'Depois de escolher, volta para {host}.',
    allow: 'Permitir', deny: 'Cancelar',
    bad: 'Este pedido de ligação não é válido ou expirou. Comece de novo a partir do seu assistente.', off: 'Ligar um assistente de IA não está disponível neste momento.',
  },
  it: {
    title: 'Collega {client}', lead: '{client} vuole collegarsi al tuo {app}.', reads: 'Potrà leggere ciò che c’è nel tuo {app}.',
    writes: 'Consenti anche di fare modifiche: aggiungere e modificare, mai eliminare.', note: 'Ciò che legge viene inviato a quell’assistente, su tua richiesta. Puoi scollegarlo in qualsiasi momento in {app}, Impostazioni, Assistenti IA.',
    unverified: 'Il nome è dato dall’assistente stesso e non è verificato.', back: 'Dopo la scelta, torni a {host}.',
    allow: 'Consenti', deny: 'Annulla',
    bad: 'Questa richiesta di collegamento non è valida o è scaduta. Ricomincia dal tuo assistente.', off: 'Collegare un assistente IA non è disponibile in questo momento.',
  },
  de: {
    title: '{client} verbinden', lead: '{client} möchte sich mit deinem {app} verbinden.', reads: 'Es kann lesen, was in deinem {app} steht.',
    writes: 'Auch Änderungen erlauben: hinzufügen und bearbeiten, niemals löschen.', note: 'Was es liest, wird auf deine Anfrage an diesen Assistenten gesendet. Du kannst ihn jederzeit in {app}, Einstellungen, KI-Assistenten trennen.',
    unverified: 'Der Name stammt vom Assistenten selbst und wird nicht geprüft.', back: 'Nach deiner Wahl kehrst du zu {host} zurück.',
    allow: 'Erlauben', deny: 'Abbrechen',
    bad: 'Diese Verbindungsanfrage ist ungültig oder abgelaufen. Starte erneut in deinem Assistenten.', off: 'Das Verbinden eines KI-Assistenten ist gerade nicht verfügbar.',
  },
  sv: {
    title: 'Anslut {client}', lead: '{client} vill ansluta till din {app}.', reads: 'Den kan läsa det som finns i din {app}.',
    writes: 'Tillåt också ändringar: lägga till och redigera, aldrig ta bort.', note: 'Det den läser skickas till den assistenten, på din begäran. Du kan koppla från den när som helst i {app}, Inställningar, AI-assistenter.',
    unverified: 'Namnet kommer från assistenten själv och är inte kontrollerat.', back: 'När du har valt går du tillbaka till {host}.',
    allow: 'Tillåt', deny: 'Avbryt',
    bad: 'Den här anslutningsbegäran är ogiltig eller har gått ut. Börja om från din assistent.', off: 'Det går inte att ansluta en AI-assistent just nu.',
  },
  da: {
    title: 'Forbind {client}', lead: '{client} vil forbinde til din {app}.', reads: 'Den kan læse det, der er i din {app}.',
    writes: 'Tillad også ændringer: tilføje og redigere, aldrig slette.', note: 'Det, den læser, sendes til den assistent, på din anmodning. Du kan afbryde den når som helst i {app}, Indstillinger, AI-assistenter.',
    unverified: 'Navnet kommer fra assistenten selv og er ikke kontrolleret.', back: 'Efter dit valg vender du tilbage til {host}.',
    allow: 'Tillad', deny: 'Annuller',
    bad: 'Denne forbindelsesanmodning er ugyldig eller udløbet. Start forfra fra din assistent.', off: 'Det er ikke muligt at forbinde en AI-assistent lige nu.',
  },
  hi: {
    title: '{client} को जोड़ें', lead: '{client} आपके {app} से जुड़ना चाहता है।', reads: 'यह आपके {app} में जो है उसे पढ़ सकेगा।',
    writes: 'बदलाव करने की अनुमति भी दें: जोड़ना और संपादित करना, कभी हटाना नहीं।', note: 'जो यह पढ़ता है वह आपके अनुरोध पर उस असिस्टेंट को भेजा जाता है। आप इसे कभी भी {app}, सेटिंग, AI असिस्टेंट में डिस्कनेक्ट कर सकते हैं।',
    unverified: 'नाम असिस्टेंट ने खुद दिया है और जाँचा नहीं गया है।', back: 'चुनने के बाद आप {host} पर लौट जाएँगे।',
    allow: 'अनुमति दें', deny: 'रद्द करें',
    bad: 'यह कनेक्शन अनुरोध मान्य नहीं है या समाप्त हो गया है। अपने असिस्टेंट से फिर शुरू करें।', off: 'AI असिस्टेंट जोड़ना अभी उपलब्ध नहीं है।',
  },
  pl: {
    title: 'Połącz {client}', lead: '{client} chce połączyć się z Twoim {app}.', reads: 'Będzie mógł czytać to, co jest w Twoim {app}.',
    writes: 'Zezwól też na zmiany: dodawanie i edytowanie, nigdy usuwanie.', note: 'To, co odczyta, trafia do tego asystenta na Twoją prośbę. Możesz go odłączyć w dowolnej chwili w {app}, Ustawienia, Asystenci AI.',
    unverified: 'Nazwę podał sam asystent i nie jest ona sprawdzona.', back: 'Po wyborze wrócisz do {host}.',
    allow: 'Zezwól', deny: 'Anuluj',
    bad: 'To żądanie połączenia jest nieprawidłowe lub wygasło. Zacznij od nowa w swoim asystencie.', off: 'Łączenie asystenta AI jest teraz niedostępne.',
  },
}
export const consentWords = WORDS

function pickLang(req, preferred) {
  if (preferred && LANGS.includes(String(preferred).slice(0, 2).toLowerCase())) return String(preferred).slice(0, 2).toLowerCase()
  for (const part of String(headerOf(req, 'accept-language') || '').split(',')) {
    const code = part.split(';')[0].trim().slice(0, 2).toLowerCase()
    if (LANGS.includes(code)) return code
  }
  return 'en'
}
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => esc(vars[k] ?? ''))

// ---- the module ----------------------------------------------------------------------------------------------------

/**
 * Options:
 *   app            the app's name (lowercase); title: the name people read
 *   publicUrl      () => the app's own origin (its PUBLIC_URL): never a literal
 *   store          { get, set, delete, entries } for one record per grant (record-store.js jsonFileStore)
 *   clients        the same, for registered clients
 *   tools          [{ name, title, description, scope: 'read'|'write', inputSchema, annotations, heavy?, perHour?, handler(args, ctx) }]
 *                  handler returns { text, data }; ctx is { userID, grantID, scope, client, signal }
 *   identify       async (req) => { userID, name?, lang? } | null: the person signed in to the app's web (its cookie)
 *   signIn         async (req, res, { returnTo }) => void: sends the browser through the app's sign-in and back to returnTo
 *   accountActive  async (userID) => boolean: false for a deleted person; default true
 *   enabled        () => boolean: whether assistants may connect (default false: the module answers 503 / 404)
 *   writeEnabled   () => boolean (default true)
 *   maxScope       'read' | 'write' (default 'write'): 'read' forces read-only grants
 *   defaultWrite   whether "allow changes" starts checked (default true)
 *   net, clientIp, problem, createRateLimiter   the modules of this folder
 *   log            { info, warn, error }: never gets arguments, results, tokens or codes
 *   instructions   a short text the assistant gets on initialize
 *   accent         the page's accent colour (#hex)
 *   now            () => milliseconds (tests)
 */
export function createMcp({
  app, title, publicUrl, store, clients, tools = [], identify, signIn, accountActive = async () => true,
  enabled = () => false, writeEnabled = () => true, maxScope = 'write', defaultWrite = true,
  net, clientIp, problem, createRateLimiter, log = {}, instructions, accent = '#338ced', now = Date.now, limits = {},
} = {}) {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(String(app || ''))) throw new TypeError('createMcp needs app: the app\'s name (lowercase)')
  if (typeof publicUrl !== 'function') throw new TypeError('createMcp needs publicUrl: () => the app\'s own address')
  for (const [name, v] of [['store', store], ['clients', clients]]) {
    if (!v || !['get', 'set', 'delete', 'entries'].every((m) => typeof v[m] === 'function')) throw new TypeError(`createMcp needs ${name}: { get, set, delete, entries }`)
  }
  for (const [name, v] of [['identify', identify], ['signIn', signIn]]) if (typeof v !== 'function') throw new TypeError(`createMcp needs ${name}`)
  if (!net || typeof net.rateLimitKey !== 'function') throw new TypeError('createMcp needs net: the net.js module (rateLimitKey)')
  const ipOf = typeof clientIp === 'function' ? clientIp : typeof clientIp?.clientIp === 'function' ? (req) => clientIp.clientIp(req) : null
  if (!ipOf) throw new TypeError('createMcp needs clientIp')
  if (!problem || typeof problem.problemAnswer !== 'function') throw new TypeError('createMcp needs problem: the problem.js module')
  if (typeof createRateLimiter !== 'function') throw new TypeError('createMcp needs createRateLimiter (session.js)')
  if (!SCOPES.includes(maxScope)) throw new TypeError('maxScope is read or write')
  const display = title || app

  const byName = new Map()
  for (const t of tools) {
    if (!t || !/^[a-z][a-z0-9_]{1,47}$/.test(t.name || '')) throw new TypeError(`tool name ${JSON.stringify(t?.name)}: lowercase words with underscores`)
    if (FORBIDDEN_TOOL.test(t.name)) throw new TypeError(`tool ${t.name}: no tool deletes, shares, invites, publishes, exports or buys`)
    if (!SCOPES.includes(t.scope)) throw new TypeError(`tool ${t.name}: scope is read or write`)
    if (!t.title || !t.description || t.description.length < 20) throw new TypeError(`tool ${t.name}: a title and a description a model can use`)
    if (!t.inputSchema || t.inputSchema.type !== 'object' || t.inputSchema.additionalProperties !== false) throw new TypeError(`tool ${t.name}: inputSchema is an object with additionalProperties: false`)
    if (!t.annotations || typeof t.annotations.readOnlyHint !== 'boolean' || t.annotations.destructiveHint !== false) throw new TypeError(`tool ${t.name}: annotations need readOnlyHint (boolean) and destructiveHint: false`)
    if ((t.scope === 'read') !== (t.annotations.readOnlyHint === true)) throw new TypeError(`tool ${t.name}: readOnlyHint must be true exactly for read tools`)
    if (typeof t.handler !== 'function') throw new TypeError(`tool ${t.name}: a handler`)
    if (byName.has(t.name)) throw new TypeError(`tool ${t.name} twice`)
    byName.set(t.name, t)
  }

  const lim = { call: { ...LIMITS.call, ...limits.call }, day: { ...LIMITS.day, ...limits.day }, register: { ...LIMITS.register, ...limits.register }, oauth: { ...LIMITS.oauth, ...limits.oauth }, heavyConcurrent: limits.heavyConcurrent ?? LIMITS.heavyConcurrent }
  const perMinute = createRateLimiter({ windowMs: lim.call.windowMs, now })
  const perDay = createRateLimiter({ windowMs: lim.day.windowMs, now })
  const perHour = createRateLimiter({ windowMs: 3600e3, now })
  const perAddress = createRateLimiter({ windowMs: lim.oauth.windowMs, now })
  const registrations = createRateLimiter({ windowMs: lim.register.windowMs, now })
  const pendings = new Map() // authId -> { client, params, userID, expires }
  const codes = new Map() // code -> { userID, clientId, params, expires }
  const ended = new Map() // userID -> how often revokeUser ran: what began before it must not store a grant after it
  let heavyRunning = 0

  const origin = () => String(publicUrl()).replace(/\/+$/, '')
  const resourceUrl = () => `${origin()}${PATHS.mcp}`
  const isOn = () => { try { return enabled() === true } catch { return false } }
  const canWrite = () => { try { return writeEnabled() !== false } catch { return true } }
  const fail = (status, detail, { type, headers, extra, title: t } = {}) => problem.problemAnswer(status, t, detail, { type, headers, extra })
  const json = (status, value, headers = {}) => ({ status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }, body: JSON.stringify(value) })
  const oauthError = (status, error, description, headers = {}) => json(status, { error, error_description: description }, headers)
  const redirect = (location) => ({ status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } })
  const off = () => fail(503, 'Connecting an AI assistant is not available right now.', { type: TYPES.off, title: 'AI assistants unavailable' })

  function send(res, a) {
    if (res.headersSent) { res.end(); return }
    res.writeHead(a.status, a.headers || {})
    res.end(a.body === undefined || res.req?.method === 'HEAD' ? undefined : a.body)
  }
  async function readBody(req, limit = BODY_LIMIT) {
    let raw = req.body
    if (raw !== undefined && raw !== null && typeof raw !== 'string' && !Buffer.isBuffer(raw)) return { value: raw }
    if (raw === undefined || raw === null) {
      const chunks = []
      let size = 0
      for await (const chunk of req) { size += chunk.length; if (size > limit) return { status: 413 }; chunks.push(chunk) }
      raw = Buffer.concat(chunks)
    }
    if (Buffer.byteLength(raw) > limit) return { status: 413 }
    return { text: Buffer.isBuffer(raw) ? raw.toString('utf8') : raw }
  }
  async function readForm(req) {
    const r = await readBody(req)
    if (r.status) return r
    if (r.value) return { value: Object.fromEntries(Object.entries(r.value).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) }
    const type = String(headerOf(req, 'content-type') || '').toLowerCase()
    if (type.includes('application/json')) { try { return { value: JSON.parse(r.text || '{}') } } catch { return { status: 400 } } }
    return { value: Object.fromEntries(new URLSearchParams(r.text)) }
  }

  function sweep() {
    const t = now()
    for (const [k, v] of pendings) if (v.expires <= t) pendings.delete(k)
    for (const [k, v] of codes) if (v.expires <= t) codes.delete(k)
    while (pendings.size >= MAX_PENDING) pendings.delete(pendings.keys().next().value)
    while (codes.size >= MAX_PENDING) codes.delete(codes.keys().next().value)
  }
  function limitAddress(req) {
    const key = `oauth ${net.rateLimitKey(ipOf(req) || '')}`
    return perAddress.limited(key, lim.oauth.max) ? fail(429, 'Too many requests. Try again later.', { headers: { 'Retry-After': String(Math.max(1, perAddress.retryAfter(key))) } }) : null
  }

  // ---- metadata ---------------------------------------------------------------------------------------------------
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' }
  const scopesSupported = () => (maxScope === 'read' ? ['read'] : ['read', 'write'])
  const resourceMetadata = () => ({
    resource: resourceUrl(), authorization_servers: [origin()], scopes_supported: scopesSupported(), bearer_methods_supported: ['header'], resource_name: display,
  })
  const serverMetadata = () => ({
    issuer: origin(), authorization_endpoint: `${origin()}${PATHS.authorize}`, token_endpoint: `${origin()}${PATHS.token}`,
    registration_endpoint: `${origin()}${PATHS.register}`, revocation_endpoint: `${origin()}${PATHS.revoke}`,
    scopes_supported: scopesSupported(), response_types_supported: ['code'], response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: false,
  })

  // ---- registration -----------------------------------------------------------------------------------------------
  const goodRedirect = (u) => {
    let x
    try { x = new URL(u) } catch { return false }
    if (x.hash) return false
    if (x.protocol === 'https:') return !x.username && !x.password
    return x.protocol === 'http:' && (x.hostname === '127.0.0.1' || x.hostname === '[::1]' || x.hostname === 'localhost')
  }
  /** The ids of the clients someone has a live connection with. */
  const connectedClients = () => new Set([...store.entries()].filter(([, r]) => !dead(r, now())).map(([, r]) => r.clientId))
  /** When full, the client used longest ago that nobody is connected with makes room, so registrations cannot shut others out. */
  function makeRoom() {
    if ([...clients.entries()].length < MAX_CLIENTS) return true
    const connected = connectedClients()
    const oldest = [...clients.entries()].filter(([id]) => !connected.has(id)).sort((a, z) => Number(a[1].lastUsedAt) - Number(z[1].lastUsedAt))[0]
    if (oldest) clients.delete(oldest[0])
    return Boolean(oldest)
  }
  function sweepClients() {
    const t = now()
    const all = [...clients.entries()]
    const connected = connectedClients()
    for (const [id, c] of all) if (!c || (!connected.has(id) && t - Number(c.lastUsedAt ?? c.createdAt) > CLIENT_IDLE_MS)) clients.delete(id)
  }
  async function register(req) {
    const key = `register ${net.rateLimitKey(ipOf(req) || '')}`
    if (registrations.limited(key, lim.register.max)) return oauthError(429, 'temporarily_unavailable', 'Too many registrations. Try again later.', { 'Retry-After': String(Math.max(1, registrations.retryAfter(key))) })
    const r = await readBody(req)
    if (r.status === 413) return oauthError(413, 'invalid_client_metadata', 'The body is too large.')
    let b = r.value
    if (!b) { try { b = JSON.parse(r.text || '{}') } catch { return oauthError(400, 'invalid_client_metadata', 'The body is JSON.') } }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return oauthError(400, 'invalid_client_metadata', 'The body is a JSON object.')
    const uris = b.redirect_uris
    if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every((u) => typeof u === 'string' && u.length <= MAX_REDIRECT_CHARS && goodRedirect(u))) {
      return oauthError(400, 'invalid_redirect_uri', 'redirect_uris: one to five https:// addresses, or loopback http:// addresses; no fragment.')
    }
    const method = b.token_endpoint_auth_method
    if (method !== undefined && method !== 'none') return oauthError(400, 'invalid_client_metadata', 'Only public clients: token_endpoint_auth_method is none.')
    const grants = b.grant_types
    if (grants !== undefined && (!Array.isArray(grants) || !grants.every((g) => g === 'authorization_code' || g === 'refresh_token'))) return oauthError(400, 'invalid_client_metadata', 'grant_types are authorization_code and refresh_token.')
    const name = cleanName(b.client_name).slice(0, 80) || 'AI assistant'
    sweepClients()
    if (!makeRoom()) return oauthError(503, 'temporarily_unavailable', 'Too many clients are registered right now.')
    const id = `uic_${randomBytes(18).toString('base64url')}`
    const t = now()
    clients.set(id, { id, name, redirects: [...new Set(uris)], createdAt: t, lastUsedAt: t })
    return json(201, {
      client_id: id, client_id_issued_at: Math.floor(t / 1000), client_name: name, redirect_uris: [...new Set(uris)],
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: scopesSupported().join(' '),
    })
  }

  // ---- authorize and consent --------------------------------------------------------------------------------------
  function page(req, status, bodyHtml, lang, headTitle) {
    const nonce = randomBytes(16).toString('base64')
    const html = `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(headTitle)}</title>` +
      `<style nonce="${nonce}">:root{color-scheme:light dark;--a:${esc(accent)}}*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:Canvas;color:CanvasText}` +
      `main{width:min(30rem,calc(100% - 2rem));padding:1.5rem;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:14px}h1{font-size:1.25rem;margin:0 0 .75rem}p{margin:.5rem 0}.s{font-size:.875rem;opacity:.75}` +
      `label{display:flex;gap:.6rem;align-items:flex-start;margin:1rem 0}input[type=checkbox]{width:1.25rem;height:1.25rem;margin-top:.15rem;accent-color:var(--a)}.row{display:flex;gap:.75rem;margin-top:1.25rem}` +
      `button,a.b{font:inherit;min-height:2.75rem;padding:.5rem 1.1rem;border-radius:10px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:transparent;color:inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}` +
      `.p{background:var(--a);border-color:var(--a);color:#fff}</style></head><body><main>${bodyHtml(nonce)}</main></body></html>`
    return { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }, body: html }
  }
  const errorPage = (req, key = 'bad', lang) => { const w = WORDS[pickLang(req, lang)]; const l = pickLang(req, lang); return page(req, key === 'off' ? 503 : 400, () => `<h1>${esc(fill(w.title, { client: display }))}</h1><p>${esc(w[key])}</p>`, l, display) }

  const clientRecord = (id) => { const c = typeof id === 'string' ? clients.get(id) : undefined; return c && Array.isArray(c.redirects) ? c : null }

  function authorize(req) {
    const limited = limitAddress(req)
    if (limited) return limited
    if (!isOn()) return errorPage(req, 'off')
    const q = urlOf(req).searchParams
    const client = clientRecord(q.get('client_id'))
    const redirectUri = q.get('redirect_uri')
    // Until the client and its redirect are known, an error is shown here and never sent to an address.
    if (!client) return errorPage(req)
    const target = redirectUri ?? (client.redirects.length === 1 ? client.redirects[0] : null)
    if (!target || !client.redirects.includes(target)) return errorPage(req)
    const state = q.get('state')
    const back = (error, description) => redirect(withQuery(target, { error, error_description: description, ...(state ? { state } : {}), iss: origin() }))
    if (q.get('response_type') !== 'code') return back('unsupported_response_type', 'response_type is code.')
    const challenge = q.get('code_challenge')
    if (!challenge || !CHALLENGE.test(challenge) || q.get('code_challenge_method') !== 'S256') return back('invalid_request', 'PKCE with code_challenge_method=S256 is required.')
    const resource = q.get('resource')
    if (resource && resource.replace(/\/+$/, '') !== resourceUrl()) return back('invalid_target', 'resource is this server\'s /mcp address.')
    const asked = String(q.get('scope') || '').split(/\s+/).filter(Boolean)
    if (asked.some((s) => !SCOPES.includes(s))) return back('invalid_scope', 'Scopes are read and write.')
    const wantsWrite = asked.length === 0 ? defaultWrite : asked.includes('write')
    sweep()
    const authId = randomBytes(24).toString('base64url')
    pendings.set(authId, { client, params: { redirectUri: target, challenge, state, resource: resourceUrl(), wantsWrite }, userID: null, expires: now() + PENDING_TTL_MS })
    client.lastUsedAt = now()
    clients.set(client.id, client)
    return redirect(`${PATHS.consent}?id=${authId}`)
  }

  async function consent(req, res) {
    const method = String(req.method || 'GET').toUpperCase()
    if (!isOn()) return errorPage(req, 'off')
    let id
    let form = null
    if (method === 'POST') {
      // only this server's own page may answer: the cookie alone would let a sibling subdomain submit the form
      const site = String(headerOf(req, 'sec-fetch-site') || '').toLowerCase()
      if (site && site !== 'same-origin') return errorPage(req)
      const f = await readForm(req)
      if (f.status || !f.value) return errorPage(req)
      form = f.value
      id = typeof form.id === 'string' ? form.id : ''
    } else {
      id = urlOf(req).searchParams.get('id') || ''
    }
    const pending = pendings.get(id)
    if (!pending || pending.expires <= now()) return errorPage(req)
    const before = ended.get(pending.userID) // of the person the page was shown to; read before anything else is awaited
    const person = await identify(req)
    if (!person?.userID) {
      if (method === 'POST') return errorPage(req)
      await signIn(req, res, { returnTo: `${PATHS.consent}?id=${id}` })
      return 'sent'
    }
    const lang = pickLang(req, person.lang)
    const w = WORDS[lang]
    if (!(await accountActive(person.userID))) return errorPage(req, 'bad', lang)
    const host = new URL(pending.params.redirectUri).host || new URL(pending.params.redirectUri).protocol
    const vars = { client: pending.client.name, app: display, host }
    if (method === 'GET') {
      pending.userID = person.userID
      const canChange = maxScope === 'write' && canWrite()
      return page(req, 200, () =>
        `<h1>${fill(w.title, vars)}</h1><p>${fill(w.lead, vars)}</p><p class="s">${esc(w.unverified)}</p><p>${fill(w.reads, vars)}</p>` +
        `<form method="post" action="${PATHS.consent}"><input type="hidden" name="id" value="${esc(id)}">` +
        (canChange ? `<label><input type="checkbox" name="write" value="1"${pending.params.wantsWrite ? ' checked' : ''}><span>${esc(w.writes)}</span></label>` : '') +
        `<p class="s">${fill(w.note, vars)}</p><p class="s">${fill(w.back, vars)}</p>` +
        `<div class="row"><button class="p" type="submit" name="decision" value="allow">${esc(w.allow)}</button><button type="submit" name="decision" value="deny">${esc(w.deny)}</button></div></form>`, lang, fill(w.title, vars).replace(/&amp;/g, '&'))
    }
    // POST: the person who saw the page is the one who answers; the id is the unguessable proof the page was shown to them.
    if (pending.userID !== person.userID) return errorPage(req, 'bad', lang)
    pendings.delete(id)
    if (ended.get(person.userID) !== before) return errorPage(req, 'bad', lang) // their data was reset or deleted while this waited
    const { redirectUri, state, challenge } = pending.params
    const tail = { ...(state ? { state } : {}), iss: origin() }
    if (form.decision !== 'allow') return redirect(withQuery(redirectUri, { error: 'access_denied', ...tail }))
    const write = maxScope === 'write' && canWrite() && form.write === '1'
    sweep()
    const code = randomBytes(24).toString('base64url')
    codes.set(code, { userID: person.userID, clientId: pending.client.id, params: { redirectUri, challenge, scope: write ? 'read write' : 'read' }, expires: now() + CODE_TTL_MS })
    return redirect(withQuery(redirectUri, { code, ...tail }))
  }

  // ---- tokens -----------------------------------------------------------------------------------------------------
  function issue(grantId, record) {
    const access = `uim_${grantId}_${randomBytes(32).toString('base64url')}`
    const refresh = `uir_${grantId}_${randomBytes(32).toString('base64url')}`
    const t = now()
    record.accessHash = hashOf(access)
    record.accessExp = t + ACCESS_TTL_MS
    record.prevRefreshHash = record.refreshHash
    record.refreshHash = hashOf(refresh)
    store.set(grantKey(grantId), record)
    return { access_token: access, token_type: 'Bearer', expires_in: Math.floor(ACCESS_TTL_MS / 1000), refresh_token: refresh, scope: record.scope }
  }
  const parseToken = (token, prefix) => { const m = new RegExp(`^${prefix}_([A-Za-z0-9_-]{22})_([A-Za-z0-9_-]{43})$`).exec(String(token || '')); return m ? { grantId: m[1] } : null }
  const dead = (r, t) => !r || r.kind !== 'mcp' || typeof r.userID !== 'string' || !(t - Number(r.lastUsedAt) <= IDLE_MS)

  async function token(req) {
    const limited = limitAddress(req)
    if (limited) return limited
    if (!isOn()) return off()
    const f = await readForm(req)
    if (f.status === 413) return oauthError(413, 'invalid_request', 'The body is too large.')
    const b = f.value
    if (!b || typeof b !== 'object') return oauthError(400, 'invalid_request', 'The body is form-encoded.')
    const client = clientRecord(b.client_id)
    if (!client) return oauthError(401, 'invalid_client', 'Unknown client. Register again.')
    if (b.resource && String(b.resource).replace(/\/+$/, '') !== resourceUrl()) return oauthError(400, 'invalid_target', 'resource is this server\'s /mcp address.')
    if (b.grant_type === 'authorization_code') {
      const c = codes.get(b.code)
      if (!c) return oauthError(400, 'invalid_grant', 'This sign-in expired or was already used. Connect again.')
      codes.delete(b.code)
      const verifier = String(b.code_verifier || '')
      if (c.expires <= now() || c.clientId !== client.id || !VERIFIER.test(verifier) || !sameText(s256(verifier), c.params.challenge) || (b.redirect_uri && b.redirect_uri !== c.params.redirectUri)) {
        return oauthError(400, 'invalid_grant', 'This sign-in expired or was already used. Connect again.')
      }
      const before = ended.get(c.userID)
      if (!(await accountActive(c.userID))) return oauthError(400, 'invalid_grant', 'This connection ended. Connect again.')
      if (ended.get(c.userID) !== before) return oauthError(400, 'invalid_grant', 'This connection ended. Connect again.')
      // At most MAX_GRANTS_PER_PERSON live grants: the oldest unused one goes.
      const mine = [...store.entries()].filter(([, r]) => r?.kind === 'mcp' && r.userID === c.userID).sort((a, z) => Number(a[1].lastUsedAt) - Number(z[1].lastUsedAt))
      while (mine.length >= MAX_GRANTS_PER_PERSON) store.delete(mine.shift()[0])
      const grantId = randomBytes(16).toString('base64url')
      const t = now()
      const record = { kind: 'mcp', userID: c.userID, name: `${client.name}`.slice(0, 100), platform: 'mcp', clientId: client.id, scope: c.params.scope, createdAt: t, lastUsedAt: t }
      const out = issue(grantId, record)
      log.info?.(`mcp: connected ${JSON.stringify(client.name)} scope=${c.params.scope}`)
      return json(200, out)
    }
    if (b.grant_type === 'refresh_token') {
      const parsed = parseToken(b.refresh_token, 'uir')
      const bad = () => oauthError(400, 'invalid_grant', 'This connection ended. Connect again.')
      if (!parsed) return bad()
      const key = grantKey(parsed.grantId)
      const record = store.get(key)
      const t = now()
      if (dead(record, t) || record.clientId !== client.id) return bad()
      const presented = hashOf(b.refresh_token)
      if (record.prevRefreshHash && sameText(presented, record.prevRefreshHash) && !sameText(presented, record.refreshHash)) {
        store.delete(key) // an old refresh token came back: someone else holds it, so the whole grant ends
        log.warn?.('mcp: a used refresh token was presented again; the grant was revoked')
        return bad()
      }
      if (!record.refreshHash || !sameText(presented, record.refreshHash)) return bad()
      if (!(await accountActive(record.userID))) { store.delete(key); return bad() }
      if (!store.get(key)) return bad() // ended while the account was asked: issue() would bring it back
      record.lastUsedAt = t
      client.lastUsedAt = t
      clients.set(client.id, client)
      return json(200, issue(parsed.grantId, record))
    }
    return oauthError(400, 'unsupported_grant_type', 'grant_type is authorization_code or refresh_token.')
  }

  async function revokeToken(req) {
    const limited = limitAddress(req)
    if (limited) return limited
    const f = await readForm(req)
    const raw = f.value?.token
    // RFC 7009: the answer is 200 whatever the token was.
    const parsed = parseToken(raw, 'uim') || parseToken(raw, 'uir')
    if (parsed) {
      const key = grantKey(parsed.grantId)
      const r = store.get(key)
      const h = hashOf(raw)
      if (r?.kind === 'mcp' && ((r.accessHash && sameText(h, r.accessHash)) || (r.refreshHash && sameText(h, r.refreshHash)))) store.delete(key)
    }
    return { status: 200, headers: { 'Cache-Control': 'no-store' } }
  }

  /** The grant of a request's Bearer token: { userID, grantID, scope, client, record }, or null. Touches lastUsedAt hourly. */
  function authenticate(req) {
    const m = /^Bearer\s+(\S+)\s*$/i.exec(String(headerOf(req, 'authorization') || ''))
    const parsed = m ? parseToken(m[1], 'uim') : null
    if (!parsed) return null
    const key = grantKey(parsed.grantId)
    const record = store.get(key)
    const t = now()
    if (dead(record, t) || !record.accessHash || !sameText(hashOf(m[1]), record.accessHash) || t >= Number(record.accessExp)) return null
    if (t - Number(record.lastUsedAt) >= TOUCH_MS) { record.lastUsedAt = t; store.set(key, record) }
    return { userID: record.userID, grantID: key.slice(0, 16), key, scope: record.scope, client: record.name, record }
  }

  // ---- the MCP endpoint -------------------------------------------------------------------------------------------
  const unauthorized = (error) => fail(401, 'Connect the assistant again.', {
    headers: { 'WWW-Authenticate': `Bearer resource_metadata="${origin()}${PATHS.resourceMetadata}"${error ? `, error="${error}"` : ''}` },
  })
  const rpc = (id, result) => ({ jsonrpc: '2.0', id, result })
  const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

  function toolList(scope) {
    const write = scope.split(' ').includes('write') && canWrite() && maxScope === 'write'
    return [...byName.values()].filter((t) => t.scope === 'read' || write).map((t) => ({
      name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
      ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}), annotations: { ...t.annotations, title: t.title, openWorldHint: t.annotations.openWorldHint ?? false },
    }))
  }

  async function callTool(grant, params) {
    const tool = byName.get(params?.name)
    const result = (text, data, isError = false) => ({ content: [{ type: 'text', text }], ...(data !== undefined ? { structuredContent: data } : {}), ...(isError ? { isError: true } : {}) })
    if (!tool || (tool.scope === 'write' && (!grant.scope.split(' ').includes('write') || !canWrite() || maxScope !== 'write'))) {
      return result(tool ? 'This connection can only read. Reconnect and allow changes to do this.' : `There is no tool named ${JSON.stringify(String(params?.name).slice(0, 60))}.`, undefined, true)
    }
    const args = params.arguments === undefined ? {} : params.arguments
    const bad = validate(tool.inputSchema, args)
    if (bad) return result(bad, undefined, true)
    if (tool.heavy && heavyRunning >= lim.heavyConcurrent) return result('Busy with other calculations. Try again in a minute.', undefined, true)
    if (tool.perHour && perHour.limited(`${tool.name} ${grant.userID}`, tool.perHour)) return result(`Too many ${tool.name} requests this hour. Try again later.`, undefined, true)
    if (tool.heavy) heavyRunning++
    const started = now()
    let status = 'ok'
    try {
      const out = await tool.handler(args, { userID: grant.userID, grantID: grant.grantID, scope: grant.scope, client: grant.client })
      const text = typeof out?.text === 'string' ? out.text : JSON.stringify(out?.data ?? {})
      return result(text, out?.data)
    } catch (err) {
      if (err instanceof ToolError) { status = 'refused'; return result(err.message, undefined, true) }
      status = 'error'
      log.error?.(`mcp: tool ${tool.name} failed: ${err?.name || 'Error'}`)
      return result('Something went wrong. Try again later.', undefined, true)
    } finally {
      if (tool.heavy) heavyRunning--
      log.info?.(`mcp: tool=${tool.name} status=${status} ms=${now() - started} client=${JSON.stringify(grant.client)}`)
    }
  }

  async function rpcOne(message, grant) {
    // Asked for each message of a batch: the body arrives slowly, and a tool before it can take a while.
    if (!store.get(grant.key)) return 'ended'
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return rpcError(message?.id, -32600, 'Not a JSON-RPC 2.0 request.')
    const isNotification = message.id === undefined || message.id === null
    switch (message.method) {
      case 'initialize': {
        const asked = message.params?.protocolVersion
        const version = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0]
        return rpc(message.id, {
          protocolVersion: version, capabilities: { tools: { listChanged: false } },
          serverInfo: { name: `${app}-mcp`, title: display, version: '1.0.0' },
          ...(instructions ? { instructions } : {}),
        })
      }
      case 'ping': return rpc(message.id, {})
      case 'tools/list': return rpc(message.id, { tools: toolList(grant.scope) })
      case 'tools/call': return rpc(message.id, await callTool(grant, message.params))
      default:
        if (isNotification || message.method.startsWith('notifications/')) return null
        return rpcError(message.id, -32601, `Method not found: ${message.method.slice(0, 60)}`)
    }
  }

  async function mcpEndpoint(req) {
    const method = String(req.method || 'GET').toUpperCase()
    if (method !== 'POST') return fail(405, undefined, { headers: { Allow: 'POST' } })
    if (!isOn()) return off()
    const originHeader = headerOf(req, 'origin')
    if (originHeader && originHeader !== origin()) return fail(403, 'Origin not allowed.')
    const grant = authenticate(req)
    if (!grant) return unauthorized(headerOf(req, 'authorization') ? 'invalid_token' : undefined)
    if (!(await accountActive(grant.userID))) { store.delete(grant.key); return unauthorized('invalid_token') }
    const minuteKey = `call ${grant.grantID}`
    if (perMinute.limited(minuteKey, lim.call.max)) return fail(429, 'Too many requests. Try again in a minute.', { headers: { 'Retry-After': String(Math.max(1, perMinute.retryAfter(minuteKey))) } })
    const dayKey = `day ${grant.grantID}`
    if (perDay.limited(dayKey, lim.day.max)) return fail(429, 'The daily limit of this connection was reached.', { headers: { 'Retry-After': String(Math.max(1, perDay.retryAfter(dayKey))) } })
    const r = await readBody(req)
    if (r.status === 413) return fail(413, 'The body is too large.')
    let body = r.value
    if (body === undefined) { try { body = JSON.parse(r.text) } catch { return json(400, rpcError(null, -32700, 'Parse error')) } }
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return json(400, rpcError(null, -32600, 'A batch holds one to twenty messages.'))
      const out = []
      for (const m of body) {
        const a = await rpcOne(m, grant)
        if (a === 'ended') return unauthorized('invalid_token')
        if (a) out.push(a)
      }
      return out.length ? json(200, out) : { status: 202, headers: { 'Cache-Control': 'no-store' } }
    }
    const answer = await rpcOne(body, grant)
    if (answer === 'ended') return unauthorized('invalid_token')
    return answer ? json(200, answer) : { status: 202, headers: { 'Cache-Control': 'no-store' } }
  }

  // ---- routing ----------------------------------------------------------------------------------------------------
  const notAllowed = (allow) => fail(405, undefined, { headers: { Allow: allow } })

  async function answer(req, res) {
    const path = urlOf(req).pathname.replace(/\/+$/, '') || '/'
    const method = String(req.method || 'GET').toUpperCase()
    if (path === PATHS.resourceMetadata || path === `${PATHS.resourceMetadata}${PATHS.mcp}`) {
      if (method !== 'GET' && method !== 'HEAD') return notAllowed('GET')
      return isOn() ? json(200, resourceMetadata(), cors) : fail(404, 'Not found.')
    }
    if (path === PATHS.serverMetadata) {
      if (method !== 'GET' && method !== 'HEAD') return notAllowed('GET')
      return isOn() ? json(200, serverMetadata(), cors) : fail(404, 'Not found.')
    }
    if (path === PATHS.mcp) return mcpEndpoint(req)
    if (path === PATHS.register) {
      if (method !== 'POST') return notAllowed('POST')
      return isOn() ? register(req) : off()
    }
    if (path === PATHS.authorize) return method === 'GET' || method === 'HEAD' ? authorize(req) : notAllowed('GET')
    if (path === PATHS.consent) {
      if (method !== 'GET' && method !== 'POST') return notAllowed('GET, POST')
      return consent(req, res)
    }
    if (path === PATHS.token) return method === 'POST' ? token(req) : notAllowed('POST')
    if (path === PATHS.revoke) return method === 'POST' ? revokeToken(req) : notAllowed('POST')
    return null
  }

  /** Serves the routes above: resolves true when it answered, false for any other request (let the app's routes go on). */
  async function handle(req, res) {
    const a = await answer(req, res)
    if (a === null) return false
    if (a !== 'sent') send(res, a)
    return true
  }

  /** The grants of a person, for Settings. */
  function grants(userID) {
    const t = now()
    return [...store.entries()].filter(([, r]) => r?.kind === 'mcp' && r.userID === userID && !dead(r, t)).map(([k, r]) => ({ id: k.slice(0, 16), name: r.name, scope: r.scope, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt }))
  }
  /**
   * Ends every grant of a person (reset, password change, account deletion), and the connections being made: a consent
   * page shown to them, a code not exchanged yet, a consent or a token request that waits.
   */
  function revokeUser(userID) {
    ended.set(userID, (ended.get(userID) || 0) + 1)
    for (const [id, p] of pendings) if (p.userID === userID) pendings.delete(id)
    for (const [code, c] of codes) if (c.userID === userID) codes.delete(code)
    const keys = [...store.entries()].filter(([, r]) => r?.kind === 'mcp' && r.userID === userID).map(([k]) => k)
    for (const k of keys) store.delete(k)
    return keys.length
  }

  return { handle, authenticate, grants, revokeUser, resourceUrl, tools: () => [...byName.values()], toolList: (scope = 'read write') => toolList(scope) }
}

function withQuery(link, params) {
  const u = new URL(link)
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v))
  return u.toString()
}
