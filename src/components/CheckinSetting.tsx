// The monthly check-in email's switch (CHECKIN_EMAIL; Settings, Email): off until the person turns it on.
import { useEffect, useState } from 'react'
import { Toggle } from './ui.tsx'
import { apiFetch, t } from '../i18n.ts'

interface State { on: boolean; email: string | null }

export function CheckinSetting() {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    apiFetch('/api/checkin')
      .then(async (res) => (res.ok ? setState(await res.json()) : setError(t('adviser.failed'))))
      .catch(() => setError(t('sync.offline')))
  }, [])

  const change = async (on: boolean) => {
    setBusy(true); setError(null)
    const res = await apiFetch('/api/checkin', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (res?.ok) setState(body as State)
    else setError(!res ? t('sync.offline') : (body as { error?: string } | null)?.error ?? t('adviser.failed'))
    setBusy(false)
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">{t('checkin.title')}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-400">{t('checkin.hint')}</p>
      </div>
      {state && (
        <div className={busy ? 'pointer-events-none opacity-60' : undefined}>
          <Toggle checked={state.on} onChange={(v) => { void change(v) }} label={t('checkin.toggle')} />
          {state.on && state.email && <p className="mt-2 text-sm text-ink-300">{t('checkin.sent_to', { email: state.email })}</p>}
          {!state.on && !state.email && <p className="mt-2 text-sm text-amber-300">{t('checkin.no_email')}</p>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <p className="text-sm leading-relaxed text-ink-400">{t('checkin.privacy')}</p>
    </div>
  )
}
