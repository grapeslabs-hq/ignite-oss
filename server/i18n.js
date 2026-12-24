// Ignite's translations on the server: server/lib/i18n-server.js over locales/<code>.json, given src/lib/i18n-core.js
// (the shared core, also bundled into the browser app). The language of each request is i18n.requestLanguage
// (server/index.js).
import * as core from '../src/lib/i18n-core.js'
import { createI18n } from './lib/i18n-server.js'

export const i18n = createI18n({ core, locales: new URL('../locales/', import.meta.url) })
export const { t, currentLanguage, translatorFor, withLanguage, addressLanguage, landingPath, codes, source } = i18n
