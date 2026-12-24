// The app's text in the chosen language. The server picks the language and
// renders <html lang>; main.tsx loads that language's locales/<code>.json and calls setLanguage() before the app draws,
// so t() below is in the right language from the first paint. The browser never picks a language of its own.
// English (locales/en.json) is built in: it is the fallback for a missing key, and what t() answers before setLanguage()
// (the engine's unit tests, and the analysis worker until it is told the language). No React here: the engine uses it too.
import { LANGUAGES, SOURCE, dirOf, langHeaders, translator, type Params } from './lib/i18n-core.js'
import en from '../locales/en.json' with { type: 'json' }

export { LANGUAGES, SOURCE, dirOf }
export type Messages = Record<string, string>
export const ENGLISH = en as Messages

let lang = SOURCE
let own: Messages = ENGLISH
let current = translator(SOURCE, ENGLISH, ENGLISH)

/** Use this language from now on (main.tsx, once, before the app renders; the analysis worker when it starts). */
export function setLanguage(code: string, messages: Messages) {
  lang = code
  own = messages
  current = translator(code, messages, ENGLISH)
}
/** The messages in use (handed to the analysis worker, which has its own copy of this module). */
export const messages = () => own
/** The language in use: a code of LANGUAGES ('en', 'de', ...). */
export const language = () => lang

/** The text of a key in the language in use, with {placeholders} and plurals (a number in `count`). */
export const t = (key: string, params?: Params): string => current(key, params)

/** fetch() for the app's own API: carries the page's language (X-UI-Lang), so the server answers in it. */
export function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { ...init, headers: langHeaders({ ...((init.headers as Record<string, string>) || {}) }, lang) })
}
