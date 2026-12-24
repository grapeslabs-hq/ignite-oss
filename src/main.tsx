import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { SharedPlan } from './views/Shared.tsx'
import { Join } from './views/Join.tsx'
import { MailLink } from './views/MailLink.tsx'
import { Account } from './views/Account.tsx'
import { bootstrap } from './state/store.ts'
import { LANGUAGES, SOURCE, setLanguage, type Messages } from './i18n.ts'
import { listenForLanguageChange } from './state/language.ts'

// The language the server chose and rendered in <html lang> (server/i18n.js). Its text is loaded before the app draws;
// English is built in. Each other language is its own small file, cached like the other assets.
const locales = import.meta.glob<Messages>(['../locales/*.json', '!../locales/en.json'], { import: 'default' })
const lang = document.documentElement.lang in LANGUAGES ? document.documentElement.lang : SOURCE
if (lang !== SOURCE) {
  // Offline with an old cache: English.
  await locales[`../locales/${lang}.json`]().then((texts) => setLanguage(lang, texts), () => {})
}

const path = window.location.pathname
// /r is an adviser link's page (views/Shared.tsx): for someone without an account, so no session, plan or offline copy.
// /join is a plan invite's page (views/Join.tsx): it asks for the invite only, not for the person's own plan.
// /verify, /reset and /forgot are the pages an email leads to (views/MailLink.tsx).
const alone = path === '/r' ? <SharedPlan /> : path === '/join' ? <Join />
  : path === '/verify' ? <MailLink page="verify" /> : path === '/reset' ? <MailLink page="reset" /> : path === '/forgot' ? <MailLink page="forgot" /> : null
if (!alone) {
  listenForLanguageChange()
  bootstrap()

  // Installable + offline app shell (production builds only; dev uses Vite's live reload).
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
  }
} else {
  // The server leaves the static landing out of these pages; this removes it should a cached shell hold one.
  document.getElementById('landing-static')?.remove()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {alone ?? (path === '/account' ? <Account /> : <App />)}
  </StrictMode>,
)
