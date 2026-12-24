// The account page (/account): your name, language and time zone, your password, and deleting the account.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { changePassword, deleteAccount, logout, saveProfile, useStore, type User } from '../state/store.ts'
import { Logo } from '../components/Logo.tsx'
import { Button, TextInput } from '../components/ui.tsx'
import { FOOTER_LANGUAGES } from '../components/Landing.tsx'
import { FormError, Line, MIN_PASSWORD } from '../components/AuthScreen.tsx'
import { usePageTitle } from '../lib/title.ts'
import { LANGUAGES, language, t } from '../i18n.ts'

export function Account() {
  const user = useStore((s) => s.user)
  const status = useStore((s) => s.status)
  usePageTitle(t('auth.account.title'))
  // Signed out (or signed out just now): the sign-in card, which brings the person back here.
  useEffect(() => { if (!user && status === 'auth') window.location.assign('/?next=%2Faccount') }, [user, status])
  return (
    <div className="mx-auto max-w-[640px] px-3 pt-safe sm:px-6">
      <header className="flex items-center justify-between gap-3 py-4">
        <a href="/"><Logo /></a>
        {user && <Button variant="ghost" onClick={() => void logout()}>{t('auth.account.sign_out')}</Button>}
      </header>
      <main className="space-y-4">
        <h1 className="font-display text-3xl tracking-tight">{t('auth.account.title')}</h1>
        {user ? <><Profile user={user} /><Password /><Delete user={user} /></> : <Loader2 role="status" aria-label={t('sync.loading')} className="size-5 animate-spin text-ink-400" />}
      </main>
      <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 [--ui-footer-width:none] [--ui-footer-padding:32px_0_16px]" />
    </div>
  )
}

function Box({ title, onSubmit, children }: { title: string; onSubmit: (e: FormEvent) => void; children: ReactNode }) {
  return (
    <form className="glass space-y-3 rounded-2xl p-5" onSubmit={onSubmit}>
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </form>
  )
}

/** One request at a time, with what came of it. */
function useSend() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const send = async (run: () => Promise<string | null>) => {
    setBusy(true); setError(null); setDone(false)
    const failed = await run()
    setError(failed); setDone(!failed); setBusy(false)
    return !failed
  }
  return { busy, error, done, send }
}

const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []

function Profile({ user }: { user: User }) {
  const [name, setName] = useState(user.name ?? '')
  const [lang, setLang] = useState(user.language || language())
  const [zone, setZone] = useState(user.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const { busy, error, done, send } = useSend()
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await send(() => saveProfile({ name, language: lang, timeZone: zone }))
    // the server writes the language into the pages it serves
    if (ok && lang !== language()) {
      document.cookie = `ui_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`
      window.location.reload()
    }
  }
  return (
    <Box title={user.email} onSubmit={save}>
      <Line label={t('auth.name')}><TextInput required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Line>
      <Line label={t('auth.account.language')}>
        <select value={lang} onChange={(e) => setLang(e.target.value)} className="h-11 w-full rounded-xl border border-fg/[0.08] bg-shade/25 px-3 text-base text-ink-100">
          {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{String(name)}</option>)}
        </select>
      </Line>
      <Line label={t('auth.account.time_zone')}>
        <TextInput list="zones" value={zone} onChange={(e) => setZone(e.target.value)} />
      </Line>
      <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
      <FormError>{error}</FormError>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />}{t('auth.account.save')}</Button>
        {done && <span role="status" className="text-sm text-ink-400">{t('auth.account.saved')}</span>}
      </div>
    </Box>
  )
}

function Password() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const { busy, error, done, send } = useSend()
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(() => changePassword(current, next))) { setCurrent(''); setNext('') }
  }
  return (
    <Box title={t('auth.account.password_title')} onSubmit={save}>
      <Line label={t('auth.account.current')}><TextInput type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Line>
      <Line label={t('auth.password.new')} hint={t('auth.password.hint', { count: MIN_PASSWORD })}>
        <TextInput type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </Line>
      <FormError>{error}</FormError>
      <Button type="submit" variant="primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />}{t('auth.account.password_button')}</Button>
      {done && <p role="status" className="text-sm text-ink-400">{t('auth.account.password_saved')}</p>}
    </Box>
  )
}

function Delete({ user }: { user: User }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, send } = useSend()
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(() => deleteAccount(email, password))) window.location.assign('/')
  }
  return (
    <Box title={t('auth.account.delete_title')} onSubmit={save}>
      <p className="text-sm text-ink-400">{t('auth.account.delete_text')}</p>
      <Line label={t('auth.account.delete_email', { email: user.email })}><TextInput type="email" required autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} /></Line>
      <Line label={t('auth.password')}><TextInput type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Line>
      <FormError>{error}</FormError>
      <Button type="submit" variant="danger" disabled={busy || email.trim().toLowerCase() !== user.email.toLowerCase() || !password}>
        {busy && <Loader2 className="size-4 animate-spin" />}{t('auth.account.delete_button')}
      </Button>
    </Box>
  )
}
