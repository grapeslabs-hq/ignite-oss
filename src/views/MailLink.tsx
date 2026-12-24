// The pages an email leads to: /verify#<token> (confirm an address), /reset#<token> (choose a new password) and /forgot
// (ask for that link). The token is the address' fragment, which the browser never sends; it is posted when the person
// presses the button.
import { useState, type FormEvent, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { askPasswordReset, useMailLink } from '../state/store.ts'
import { Logo } from '../components/Logo.tsx'
import { TextInput } from '../components/ui.tsx'
import { FOOTER_LANGUAGES } from '../components/Landing.tsx'
import { FormError, Line, MIN_PASSWORD } from '../components/AuthScreen.tsx'
import { usePageTitle } from '../lib/title.ts'
import { t } from '../i18n.ts'

export type MailPage = 'verify' | 'reset' | 'forgot'

export function MailLink({ page }: { page: MailPage }) {
  const [token] = useState(() => window.location.hash.slice(1))
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const title = page === 'verify' ? t('auth.verify.title') : page === 'reset' ? t('auth.reset.title') : t('auth.forgot.title')
  usePageTitle(title)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const failed = page === 'forgot' ? await askPasswordReset(value) : await useMailLink(page, token, value)
    if (failed) { setError(failed); setBusy(false); return }
    if (page === 'verify') { window.location.assign('/'); return }
    setDone(true)
    setBusy(false)
  }

  const noToken = page !== 'forgot' && !token
  return (
    <Page>
      <div className="ui-card">
        <h1 className="ui-card-title">{noToken ? t('auth.expired.title') : title}</h1>
        {noToken ? <p className="ui-card-text">{t('auth.expired.text')}</p> : done ? (
          <p className="ui-card-text" role="status">{page === 'forgot' ? t('auth.forgot.sent', { email: value }) : t('auth.reset.done')}</p>
        ) : (
          <form className="contents" onSubmit={submit}>
            <p className="ui-card-text">{page === 'verify' ? t('auth.verify.text') : page === 'reset' ? t('auth.password.hint', { count: MIN_PASSWORD }) : t('auth.forgot.text')}</p>
            {page === 'forgot' ? (
              <Line label={t('auth.email')}>
                <TextInput type="email" autoComplete="email" required autoCapitalize="none" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
              </Line>
            ) : (
              <Line label={page === 'reset' ? t('auth.password.new') : t('auth.password')}>
                <TextInput type="password" autoComplete={page === 'reset' ? 'new-password' : 'current-password'} required
                  minLength={page === 'reset' ? MIN_PASSWORD : undefined} value={value} onChange={(e) => setValue(e.target.value)} />
              </Line>
            )}
            <FormError>{error}</FormError>
            <button type="submit" className="ui-btn ui-btn-primary" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {page === 'verify' ? t('auth.verify.button') : page === 'reset' ? t('auth.reset.button') : t('auth.forgot.button')}
            </button>
          </form>
        )}
        <p className="ui-card-alt"><a href="/">{t('auth.sign_in')}</a></p>
      </div>
    </Page>
  )
}

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[880px] px-3 pt-safe sm:px-6">
      <main className="grid min-h-[70dvh] place-items-center py-8">
        <div className="w-full max-w-sm">
          <a href="/" className="mb-6 flex justify-center"><Logo /></a>
          {children}
        </div>
      </main>
      <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 [--ui-footer-width:none] [--ui-footer-padding:24px_0_16px]" />
    </div>
  )
}
