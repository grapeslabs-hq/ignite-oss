// The plan report (REPORT): the screen at #/report?scenario=<id>. It is the printed page
// with a toolbar; "Download PDF" is the browser's own print (save as PDF), so nothing is sent or stored.
import { useEffect, useMemo, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useStore } from '../state/store.ts'
import { resolveScenario } from '../engine/resolve.ts'
import { reportHref } from '../state/reportRoute.ts'
import { ReportSheet } from '../components/ReportSheet.tsx'
import { Select } from '../components/ui.tsx'
import { usePageTitle } from '../lib/title.ts'
import { FOOTER_LANGUAGES } from '../components/Landing.tsx'
import { t } from '../i18n.ts'

export function Report({ scenario }: { scenario: string | null }) {
  const scenarios = useStore((s) => s.ws.scenarios)
  const activeId = useStore((s) => s.ws.activeId)
  const id = scenarios.some((s) => s.id === scenario) ? scenario! : activeId
  const name = scenarios.find((s) => s.id === id)?.name ?? ''
  // The browser proposes the page title as the PDF's file name.
  usePageTitle(t('report.page_title', { name }))
  useEffect(() => { window.scrollTo({ top: 0 }) }, [])

  const toolbar = (actions?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-2 py-3 print:hidden">
      <a href="#/overview" className="inline-flex h-10 items-center gap-2 rounded-xl px-2 text-sm text-ink-300 hover:text-ink-100"><ArrowLeft className="size-4 rtl:-scale-x-100" /><span className="max-sm:sr-only">{t('report.back')}</span></a>
      <div className="flex-1" />
      {actions}
    </div>
  )

  return (
    <div className="mx-auto max-w-[880px] px-3 pt-safe sm:px-6 print:max-w-none print:p-0">
      <ScenarioReport id={id} toolbar={toolbar} />
      <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 print:hidden [--ui-footer-width:none] [--ui-footer-padding:24px_0_16px]" />
    </div>
  )
}

/** The scenario picker beside the download button, and the report of the chosen scenario. */
function ScenarioReport({ id, toolbar }: { id: string; toolbar: (actions: ReactNode) => ReactNode }) {
  const scenarios = useStore((s) => s.ws.scenarios)
  const fx = useStore((s) => s.fx)
  const r = useMemo(() => resolveScenario(scenarios, id), [scenarios, id, fx])
  const display = useStore((s) => s.ws.displayCurrency)
  const realTerms = useStore((s) => s.ws.realTerms)
  const withSwr = useStore((s) => s.features.withdrawalRate)
  return (
    <ReportSheet r={r} display={display} realTerms={realTerms} withSwr={withSwr} toolbar={(download) => toolbar(<>
      {scenarios.length > 1 && (
        <label className="flex min-w-0 items-center gap-2 text-sm text-ink-400">
          <span className="max-sm:sr-only">{t('report.scenario')}</span>
          <Select value={id} onChange={(v) => { location.hash = reportHref(v) }} options={scenarios.map((s) => ({ value: s.id, label: s.name }))} className="h-10 max-w-56" />
        </label>
      )}
      {download}
    </>)} />
  )
}
