import { apiFetch } from '../i18n.ts'
import { getState } from './store.ts'

/**
 * The footer's language picker (<ui-footer>) has set the ui_lang cookie and fires ui-language-change. Signed out, the
 * landing's footer goes to the language's own address by itself (language-path). Signed in, the choice is also saved on the
 * account (PUT /api/account/language), so emails and other devices follow it; then the page reloads in the new language.
 */
export function listenForLanguageChange() {
  document.addEventListener('ui-language-change', (event) => {
    if (!getState().user) return
    event.preventDefault()
    const lang = (event as CustomEvent<{ lang: string }>).detail.lang
    apiFetch('/api/account/language', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: lang }), signal: AbortSignal.timeout(4000),
    }).catch(() => {}).finally(() => window.location.reload())
  })
}
