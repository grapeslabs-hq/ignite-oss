// The report over one analysis of one scenario: the toolbar's actions (with Download PDF, the browser's own print) and
// the printed page. Used by the report screen (views/Report.tsx) and the adviser's page (views/Shared.tsx).
import { useEffect, useMemo, type ReactNode } from 'react'
import { Download, Loader2 } from 'lucide-react'
import type { Currency, Resolved } from '../engine/types.ts'
import { useAnalysis } from '../state/analysis.ts'
import { useInsights } from '../state/stress.ts'
import { ReportDocument } from './ReportDocument.tsx'
import { Button } from './ui.tsx'
import { t } from '../i18n.ts'

export function ReportSheet({ r, display, realTerms, withSwr, toolbar }: {
  r: Resolved; display: Currency; realTerms: boolean; withSwr: boolean
  /** Lays out the row above the page around the download button. */
  toolbar: (download: ReactNode) => ReactNode
}) {
  const an = useAnalysis(r)
  const { result, stale, running, run } = useInsights(r)
  const date = useMemo(() => new Date(), [])
  useEffect(() => { if ((!result || stale) && !running) run() }, [result, stale, running, run])
  const ready = !!result && !stale && !an.pending
  return (
    <>
      {/* It waits for the whole report: the changes that would help most are measured in a worker. */}
      {toolbar(
        <Button variant="primary" disabled={!ready} onClick={() => window.print()}>
          {ready ? <Download className="size-4" /> : <Loader2 className="size-4 animate-spin" />}{t('report.download')}
        </Button>,
      )}
      <div className="rounded-3xl border border-fg/10 bg-ink-850 p-4 sm:p-8 print:rounded-none print:border-0 print:bg-transparent print:p-0">
        <ReportDocument r={r} an={an} levers={result && !stale ? { base: result.base.success, rows: result.levers.slice(0, 5) } : null}
          display={display} realTerms={realTerms} withSwr={withSwr} date={date} />
      </div>
    </>
  )
}
