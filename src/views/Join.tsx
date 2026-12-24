// /join#<secret>, the page of a plan invite (SHARING). The secret is the address' fragment, which
// the browser never sends; it is kept in this tab while the person signs in, and posted to be looked up and accepted.
// A wrong, used, expired or withdrawn invite gets one answer.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Loader2, Users } from 'lucide-react'
import { Logo } from '../components/Logo.tsx'
import { Button } from '../components/ui.tsx'
import { FOOTER_LANGUAGES } from '../components/Landing.tsx'
import { usePageTitle } from '../lib/title.ts'
import { apiFetch, t } from '../i18n.ts'

const KEY = 'ignite.invite'
type State =
  | { kind: 'loading' | 'signed_out' | 'gone' | 'failed' }
  | { kind: 'open'; ownerName: string; role: 'editor' | 'viewer' }
  | { kind: 'refused'; message: string }

/** The secret from the address (then removed from it) or, after signing in, the one kept in this tab. */
function takeToken() {
  const fromAddress = window.location.hash.slice(1)
  if (fromAddress) {
    sessionStorage.setItem(KEY, fromAddress)
    window.history.replaceState(null, '', window.location.pathname)
  }
  return sessionStorage.getItem(KEY) ?? ''
}

const post = (path: string, token: string) => apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })

export function Join() {
  const [token] = useState(takeToken)
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  usePageTitle(t('join.title'))
  // The server leaves the static landing out of /join; this removes it should a cached shell hold one.
  useEffect(() => { document.getElementById('landing-static')?.remove() }, [])

  /** What the server said no with. */
  const refusal = useCallback(async (res: Response): Promise<State> => {
    if (res.status === 401) return { kind: 'signed_out' }
    if (res.status === 404) return { kind: 'gone' }
    const { error } = await res.json().catch(() => ({}))
    return typeof error === 'string' ? { kind: 'refused', message: error } : { kind: 'failed' }
  }, [])

  useEffect(() => {
    if (!token) { setState({ kind: 'gone' }); return }
    post('/api/invites/open', token)
      .then(async (res): Promise<State> => {
        if (!res.ok) return refusal(res)
        const found = await res.json()
        return found.signIn ? { kind: 'signed_out' } : { kind: 'open', ownerName: found.ownerName, role: found.role }
      })
      .catch((): State => ({ kind: 'failed' }))
      .then(setState)
  }, [token, refusal])

  const done = () => { sessionStorage.removeItem(KEY); window.location.assign('/') }
  const accept = async () => {
    setBusy(true)
    const res = await post('/api/invites/accept', token).catch(() => null)
    if (res?.ok) {
      const { ownerId } = await res.json()
      sessionStorage.setItem('ignite.openPlan', ownerId)
      done()
      return
    }
    setState(res ? await refusal(res) : { kind: 'failed' })
    setBusy(false)
  }

  const page = (title: string, text: string, actions?: ReactNode) => (
    <>
      <h1 className="mt-6 font-display text-2xl">{title}</h1>
      <p className="mt-2 text-sm text-ink-300">{text}</p>
      {actions && <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{actions}</div>}
    </>
  )
  const home = <a href="/" onClick={() => sessionStorage.removeItem(KEY)} className="text-sm text-ink-200 underline">{t('join.home')}</a>

  return (
    <div className="mx-auto max-w-[880px] px-3 pt-safe sm:px-6">
      <main className="grid min-h-[70dvh] place-items-center">
        <div className="max-w-md text-center">
          <div className="flex justify-center"><Logo /></div>
          {state.kind === 'loading' && <Loader2 role="status" aria-label={t('sync.loading')} className="mx-auto mt-6 size-5 animate-spin text-ink-400" />}
          {state.kind === 'signed_out' && page(t('join.signed_out_title'), t('join.signed_out_text'), (
            <Button variant="primary" onClick={() => window.location.assign('/?next=%2Fjoin')}>{t('join.sign_in')}</Button>
          ))}
          {state.kind === 'open' && page(t('join.invited_title', { name: state.ownerName }), state.role === 'editor' ? t('join.invited_edit') : t('join.invited_view'), (
            <>
              <Button variant="ghost" disabled={busy} onClick={done}>{t('join.decline')}</Button>
              <Button variant="primary" disabled={busy} onClick={() => void accept()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Users className="size-4" />}{t('join.accept')}</Button>
            </>
          ))}
          {state.kind === 'gone' && page(t('shared.gone_title'), t('join.gone'), home)}
          {state.kind === 'refused' && page(t('join.title'), state.message, home)}
          {state.kind === 'failed' && page(t('join.title'), t('shared.failed'), home)}
        </div>
      </main>
      <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 [--ui-footer-width:none] [--ui-footer-padding:24px_0_16px]" />
    </div>
  )
}
