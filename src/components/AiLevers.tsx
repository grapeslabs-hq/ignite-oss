import { useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import type { Resolved } from '../engine/types.ts'
import type { Assessment, Lever } from '../engine/stress.ts'
import { buildLeversPayload } from '../engine/aiLevers.ts'
import { CLASSES } from '../engine/marketAssumptions.ts'
import { fmtYm } from '../engine/simulate.ts'
import { formatMoney, num, pct } from '../lib/format.ts'
import { categoryLabel } from '../lib/labels.ts'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { Button, Sheet, cx } from './ui.tsx'

/** Consent for "Ask AI for more ideas": shows exactly what will be sent, lets the user untick flows, then sends. */
export function AiLeversConsent({ r, builtIn, base, ask, onClose }: {
  r: Resolved; builtIn: Lever[]; base: Assessment; ask: (opts: { includeAmounts: boolean; excludeFlows: Set<string>; excludeOneOffs: Set<string>; holdingNotes: Record<string, string> }, signal: AbortSignal) => Promise<void>; onClose: () => void
}) {
  const [skipF, setSkipF] = useState<Set<string>>(new Set())
  const [skipO, setSkipO] = useState<Set<string>>(new Set())
  const [withAmounts, setWithAmounts] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(r.holdings.map((h) => [h.id, h.notes ?? ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ctl = useRef<AbortController | null>(null)
  const a = r.assumptions
  const toggle = (set: Set<string>, id: string, put: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); put(n) }
  const { payload } = buildLeversPayload(r, builtIn, base.success, { includeAmounts: withAmounts, excludeFlows: skipF, excludeOneOffs: skipO, holdingNotes: notes })
  const sent = payload.flows.length + payload.oneOffs.length
  // Per-row preview data comes from an unfiltered payload (same order as r.flows), so unticked rows still show their share.
  const full = buildLeversPayload(r, [], base.success, { includeAmounts: true }).payload

  const send = async () => {
    setBusy(true); setError(null)
    const c = new AbortController()
    ctl.current = c
    const timer = setTimeout(() => c.abort(), 35_000)
    try {
      await ask({ includeAmounts: withAmounts, excludeFlows: skipF, excludeOneOffs: skipO, holdingNotes: notes }, c.signal)
      onClose()
    } catch (e) {
      setError(c.signal.aborted ? t('ai.levers.cancelled') : e instanceof Error ? e.message : t('ai.levers.failed'))
    } finally { clearTimeout(timer); setBusy(false) }
  }
  const cancel = () => { ctl.current?.abort(); onClose() }
  const period = (x: { start?: string; end?: string }) => (x.start || x.end ? t('ai.levers.period', { from: x.start ? fmtYm(x.start) : t('ai.levers.period_start'), to: x.end ? fmtYm(x.end) : '∞' }) : '')

  return (
    <Sheet open onClose={cancel} title={t('ai.levers.title')}
      footer={<div className="flex w-full items-center gap-2"><div className="flex-1" />
        <Button variant="ghost" onClick={cancel}>{busy ? <><X className="size-4" />{t('common.cancel')}</> : t('common.cancel')}</Button>
        <Button variant="primary" onClick={send} disabled={busy || !sent}>{busy ? <><Loader2 className="size-4 animate-spin" />{t('ai.levers.asking')}</> : t('ai.send')}</Button></div>}>
      <div className="space-y-4 text-sm text-ink-200">
        <p>{t('ai.levers.intro')}</p>
        <p className="rounded-xl bg-fg/[0.04] px-3 py-2 text-sm text-ink-300">{rich(t('ai.levers.only_proposes'), { em: 'not-italic font-bold' })}</p>

        <div>
          <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('ai.levers.flows')}</p>
          <ul className="max-h-56 space-y-1 overflow-y-auto rounded-xl bg-shade/20 p-2">
            {r.flows.map((f, i) => {
              const row = full.flows[i]
              return (
                <li key={f.id}><label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="accent-[#e76624]" checked={!skipF.has(f.id)} onChange={() => toggle(skipF, f.id, setSkipF)} />
                  <span className={cx('min-w-0 flex-1 truncate', skipF.has(f.id) && 'text-ink-500 line-through')}>{f.name || t('ai.levers.untitled')} <span className="text-ink-500">· {categoryLabel(f.category)}{period(f) && ` · ${period(f)}`}</span></span>
                  <span className="tnum text-ink-400">{row ? t('ai.levers.share_of_spending', { share: num(row.sharePct / 100, { style: 'percent', maximumFractionDigits: 1 }) }) : ''}{withAmounts && row?.monthlyAmount !== undefined ? ` · ${t('ai.levers.per_month', { amount: formatMoney(row.monthlyAmount, a.baseCurrency) })}` : ''}</span>
                </label></li>
              )
            })}
          </ul>
        </div>
        {r.oneOffs.length > 0 && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('ai.levers.one_offs')}</p>
            <ul className="space-y-1 rounded-xl bg-shade/20 p-2">
              {r.oneOffs.map((o) => (
                <li key={o.id}><label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="accent-[#e76624]" checked={!skipO.has(o.id)} onChange={() => toggle(skipO, o.id, setSkipO)} />
                  <span className={cx('min-w-0 flex-1 truncate', skipO.has(o.id) && 'text-ink-500 line-through')}>{o.name || t('ai.levers.untitled')} <span className="text-ink-500">· {categoryLabel(o.category)} · {fmtYm(o.date)}</span></span>
                </label></li>
              ))}
            </ul>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm text-ink-300">
          <input type="checkbox" className="accent-[#e76624]" checked={withAmounts} onChange={(e) => setWithAmounts(e.target.checked)} />
          {t('ai.levers.with_amounts', { currency: a.baseCurrency })}
        </label>

        {r.holdings.length > 0 && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('ai.levers.holdings')}</p>
            <ul className="space-y-2">
              {r.holdings.map((h) => (
                <li key={h.id} className="rounded-xl bg-shade/20 p-2.5">
                  <div className="flex items-center justify-between text-sm"><span>{CLASSES[h.assetClass].label}</span><span className="tnum text-ink-300">{pct(payload.holdings[r.holdings.indexOf(h)]?.share ?? 0, 0)}</span></div>
                  <textarea value={notes[h.id] ?? ''} maxLength={500} rows={2} onChange={(e) => setNotes({ ...notes, [h.id]: e.target.value })} placeholder={t('ai.levers.no_note')}
                    className="mt-1.5 w-full resize-none rounded-lg border border-fg/[0.08] bg-shade/25 px-2 py-1.5 text-sm focus:border-ember-500/70" />
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('ai.levers.also_sent')}</p>
          <ul className="list-disc space-y-0.5 ps-4 text-sm text-ink-300">
            <li>{a.stopWorkDate
              ? t('ai.levers.sent_basics_stop', { currency: a.baseCurrency, age: payload.assumptions.currentAge, horizon: a.horizonAge, stop: fmtYm(a.stopWorkDate) })
              : t('ai.levers.sent_basics', { currency: a.baseCurrency, age: payload.assumptions.currentAge, horizon: a.horizonAge })}</li>
            <li>{t('ai.levers.sent_assumptions', { ret: pct(a.returnRate), vol: pct(a.volatility), inflation: pct(a.inflation), rule: payload.assumptions.spendingRule })}</li>
            <li>{t('ai.levers.sent_results', { success: pct(base.success, 0), count: builtIn.length })}</li>
          </ul>
          <p className="mt-2 text-sm text-ink-300">{rich(withAmounts ? t('ai.levers.never_sent') : t('ai.levers.never_sent_amounts'), { em: 'not-italic font-bold' })}</p>
          <p className="mt-1 text-sm text-ink-500">{t('ai.levers.sending', { count: sent })}</p>
        </div>
        {error && <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <p className="text-sm text-ink-500">{t('ai.levers.disclaimer')}</p>
      </div>
    </Sheet>
  )
}
