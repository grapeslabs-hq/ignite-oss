// Types of i18n-core.js (plain JavaScript, because the server runs it too).
export type Params = Record<string, string | number>
export type Translator = (key: string, params?: Params) => string
export const LANGUAGES: Readonly<Record<string, string>>
export const SOURCE: string
export const COOKIE: string
export const HEADER: string
export function dirOf(lang: string): 'ltr' | 'rtl'
export function matchLanguage(tag: unknown, supported?: string[]): string | null
export function parseAcceptLanguage(header: unknown): string[]
export function pickLanguage(candidates: unknown[], supported?: string[]): string
export function langHeaders(headers?: Record<string, string>, lang?: string): Record<string, string>
export function cookieLanguage(cookieHeader: unknown): string | null
export function translator(lang: string, messages: Record<string, string>, fallback?: Record<string, string>): Translator
