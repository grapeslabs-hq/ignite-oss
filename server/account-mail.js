// The emails about an account (server/auth.js): confirm an address, choose a new password, "you have an account
// already". The same words as plain text and as HTML (server/mail-html.js).
import { translatorFor, codes, source } from './i18n.js'
import { accountHtml } from './mail-html.js'

const BUTTONS = { verify: 'mail.btn.verify', reset: 'mail.btn.reset', exists: 'mail.btn.signin' }
// Stands where a text has its {link}, so that the page can show it as a button.
const LINK_HERE = '\u0000'

/** { subject, text, html, language } of the email `kind` ('verify', 'reset' or 'exists') in `lang`. */
export function accountMail(kind, lang, { link }) {
  if (!Object.hasOwn(BUTTONS, kind)) throw new Error(`no email of kind ${kind}`)
  const language = codes.includes(lang) ? lang : source
  const t = translatorFor(language)
  const subject = t(`mail.${kind}.subject`)
  const [before, after] = t(`mail.${kind}.body`, { link: LINK_HERE }).split(LINK_HERE).map((part) => part.trim())
  return {
    subject, language,
    text: t(`mail.${kind}.body`, { link }),
    html: accountHtml({ language, subject, title: subject, paragraphs: [before], action: { label: t(BUTTONS[kind]), href: link }, notes: after ? [after] : [] }),
  }
}
