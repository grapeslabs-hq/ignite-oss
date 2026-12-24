import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { authenticate, displayName, enterApp, useStore } from '../state/store.ts'
import { TextInput } from './ui.tsx'
import { Landing } from './Landing.tsx'
import { nextFrom } from '../lib/next.ts'
import { language, t } from '../i18n.ts'

/** The invite a person arrived with (views/Join.tsx keeps it in this tab): it opens sign-up for them. */
const invite = () => sessionStorage.getItem('ignite.invite') ?? ''
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * The landing page with its card: signed out, sign in or create an account; signed in (never entered Ignite, or at
 * /about), the one "Enter Ignite" button. App.tsx decides when it is shown.
 */
export function AuthScreen() {
  const user = useStore((s) => s.user)
  // The landing's own title (the server's too), also after signing out without a reload.
  useEffect(() => { document.title = t('landing.meta.title') }, [])
  return <Landing card={user ? <EnterCard /> : <SignInCard />} />
}

export function FormError({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="rounded-xl bg-critical/10 border border-critical/30 px-3 py-2 text-sm text-red-300">{children}</p> : null
}

/** A field with its label. */
export function Line({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-300">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-ink-400">{hint}</span>}
    </label>
  )
}

/** Signed in but not in the app: one button, which records the first entry and opens the app. */
function EnterCard() {
  const user = useStore((s) => s.user)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enter = async () => {
    setBusy(true)
    setError(await enterApp())
    setBusy(false)
  }
  return (
    <div className="ui-card">
      <h2 className="ui-card-title">{t('onboarding.welcome', { name: displayName(user) })}</h2>
      <FormError>{error}</FormError>
      <button type="button" className="ui-btn ui-btn-primary ui-card-enter" disabled={busy} onClick={enter}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        {t('landing.enter')}
      </button>
    </div>
  )
}

function SignInCard() {
  const setupNeeded = useStore((s) => s.setupNeeded)
  const registrationOpen = useStore((s) => s.registrationOpen)
  const mail = useStore((s) => s.mail)
  const canRegister = setupNeeded || registrationOpen || !!invite()
  const [chosen, setChosen] = useState<'login' | 'register' | null>(null)
  // The first account, and someone holding an invite, start on the sign-up form.
  const mode = chosen ?? (setupNeeded || (!!invite() && !registrationOpen) ? 'register' : 'login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const swap = (next: 'login' | 'register') => { setChosen(next); setError(null) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    const fields: Record<string, string> = mode === 'register'
      ? { name, email, password, code, invite: invite(), language: language(), timeZone: timeZone() }
      : { email, password, timeZone: timeZone() }
    const answer = await authenticate(mode, fields, nextFrom(window.location.search))
    if (answer.error) setError(answer.error)
    if (answer.checkMail) setSent(true)
    if (answer.error || answer.checkMail) setBusy(false)
  }

  if (sent) {
    return (
      <div className="ui-card" role="status">
        <h2 className="ui-card-title">{t('auth.check_mail.title')}</h2>
        <p className="ui-card-text">{t('auth.check_mail.text', { email })}</p>
        {!!invite() && <p className="ui-card-text">{t('auth.join.reopen')}</p>}
      </div>
    )
  }

  return (
    <form className="ui-card" onSubmit={submit}>
      <h2 className="ui-card-title">{mode === 'login' ? t('auth.welcome') : t('auth.create_title')}</h2>
      <p className="ui-card-text">{mode === 'login' ? t('auth.login_intro') : t('auth.register_intro')}</p>
      {mode === 'register' && (
        <Line label={t('auth.name')}>
          <TextInput autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Line>
      )}
      <Line label={t('auth.email')}>
        <TextInput type="email" autoComplete="email" required maxLength={254} autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} />
      </Line>
      <Line label={t('auth.password')} hint={mode === 'register' ? t('auth.password.hint', { count: MIN_PASSWORD }) : undefined}>
        <TextInput type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required
          minLength={mode === 'register' ? MIN_PASSWORD : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Line>
      {mode === 'register' && setupNeeded && (
        <Line label={t('auth.signup.code')} hint={t('auth.signup.code_hint')}>
          <TextInput autoComplete="off" required autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
        </Line>
      )}
      <FormError>{error}</FormError>
      <button type="submit" className="ui-btn ui-btn-primary" disabled={busy}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        {mode === 'login' ? t('auth.sign_in') : t('auth.create_account')}
      </button>
      {mode === 'login' && mail && <p className="ui-card-alt"><a href="/forgot">{t('auth.forgot.link')}</a></p>}
      {mode === 'login' && canRegister && (
        <p className="ui-card-alt">{t('auth.new_here')}{' '}<a href="#signin" onClick={(e) => { e.preventDefault(); swap('register') }}>{t('auth.create_account')}</a></p>
      )}
      {mode === 'login' && !canRegister && <p className="text-center text-sm text-ink-400">{t('auth.by_invitation')}</p>}
      {mode === 'register' && !setupNeeded && <p className="ui-card-alt"><a href="#signin" onClick={(e) => { e.preventDefault(); swap('login') }}>{t('auth.signin.have_account')}</a></p>}
    </form>
  )
}

/** As server/password.js. */
export const MIN_PASSWORD = 10
