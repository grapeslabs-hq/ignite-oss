// The page of an adviser link, at /r#<secret>: the shared scenarios' reports, read only, for someone with no account
// here. The secret is the address' fragment (the browser never sends it in an address, so no log keeps it); it goes to
// POST /api/r, which answers the scenarios' inputs, and this browser simulates them with the app's own engine. A wrong,
// revoked or expired link gets one answer. Nothing is stored here.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2, Lock } from 'lucide-react'
import type { Currency, Scenario } from '../engine/types.ts'
import { resolveScenario } from '../engine/resolve.ts'
import { setRates, type FxTable } from '../engine/currency.ts'
import { ReportSheet } from '../components/ReportSheet.tsx'
import { Logo } from '../components/Logo.tsx'
import { Segmented } from '../components/ui.tsx'
import { FOOTER_LANGUAGES } from '../components/Landing.tsx'
import { formatDate } from '../lib/format.ts'
import { usePageTitle } from '../lib/title.ts'
import { apiFetch, t } from '../i18n.ts'

interface Snapshot { scenarios: Scenario[]; displayCurrency: Currency; realTerms: boolean; withSwr: boolean; fx: FxTable | null; expiresAt: number }
type State = { kind: 'loading' | 'gone' | 'failed' } | { kind: 'open'; data: Snapshot }

export function SharedPlan() {
  const [token, setToken] = useState(() => window.location.hash.slice(1))
  const [state, setState] = useState<State>({ kind: 'loading' })
  usePageTitle(t('shared.title'))
  useEffect(() => {
    const on = () => setToken(window.location.hash.slice(1))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  useEffect(() => {
    let current = true
    setState({ kind: 'loading' })
    if (!token) { setState({ kind: 'gone' }); return }
    apiFetch('/api/r', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      .then(async (res) => {
        if (res.status === 404) return { kind: 'gone' as const }
        if (!res.ok) return { kind: 'failed' as const }
        const data = (await res.json()) as Snapshot
        if (data.fx) setRates(data.fx)
        return { kind: 'open' as const, data }
      })
      .catch(() => ({ kind: 'failed' as const }))
      .then((next) => { if (current) setState(next) })
    return () => { current = false }
  }, [token])
  // index.html's static landing is left out by the server for /r; this removes it should a cached shell hold one.
  useEffect(() => { document.getElementById('landing-static')?.remove() }, [])

  return (
    <div className="mx-auto max-w-[880px] px-3 pt-safe sm:px-6 print:max-w-none print:p-0">
      {state.kind === 'open' ? <Shared data={state.data} /> : (
        <main className="grid min-h-[60dvh] place-items-center">
          <div className="max-w-sm text-center">
            <div className="flex justify-center"><Logo /></div>
            {state.kind === 'loading' ? <Loader2 role="status" aria-label={t('sync.loading')} className="mx-auto mt-6 size-5 animate-spin text-ink-400" /> : (
              <>
                <h1 className="mt-6 font-display text-2xl">{state.kind === 'gone' ? t('shared.gone_title') : t('shared.failed_title')}</h1>
                <p className="mt-2 text-sm text-ink-300">{state.kind === 'gone' ? t('shared.gone') : t('shared.failed')}</p>
                <a href="/" className="mt-5 inline-block text-sm text-ink-200 underline">{t('shared.about')}</a>
              </>
            )}
          </div>
        </main>
      )}
      <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 print:hidden [--ui-footer-width:none] [--ui-footer-padding:24px_0_16px]" />
    </div>
  )
}

function Shared({ data }: { data: Snapshot }) {
  const [id, setId] = useState(data.scenarios[0].id)
  const r = useMemo(() => resolveScenario(data.scenarios, data.scenarios.some((s) => s.id === id) ? id : data.scenarios[0].id), [data, id])
  return (
    <main>
      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-fg/10 bg-fg/[0.04] px-4 py-3 text-sm text-ink-200 print:hidden">
        <Lock className="mt-0.5 size-4 shrink-0 text-ink-400" />
        <span>{t('shared.banner', { date: formatDate(data.expiresAt) })}</span>
      </p>
      <ReportSheet key={r.scenario.id} r={r} display={data.displayCurrency} realTerms={data.realTerms} withSwr={data.withSwr}
        toolbar={(download: ReactNode) => (
          <div className="flex flex-wrap items-center justify-between gap-2 py-3 print:hidden">
            {data.scenarios.length > 1
              ? <Segmented value={id} onChange={setId} options={data.scenarios.map((s) => ({ value: s.id, label: s.name }))} className="max-w-full overflow-x-auto" />
              : <span />}
            {download}
          </div>
        )} />
    </main>
  )
}
