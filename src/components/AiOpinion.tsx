import { useMemo, useRef, useState } from 'react'
import { Bot, Loader2, X } from 'lucide-react'
import type { AssumptionOpinion, Holding } from '../engine/types.ts'
import { useActive } from '../state/derived.ts'
import { applyEstimate, setAiOpinion, useStore } from '../state/store.ts'
import { useViewOnly } from '../state/store.ts'
import { toBase } from '../engine/currency.ts'
import { CLASSES } from '../engine/marketAssumptions.ts'
import { holdingsHash } from '../engine/composition.ts'
import { applyPatch } from '../engine/stress.ts'
import { monteCarlo } from '../engine/montecarlo.ts'
import { formatDate, formatMoney, pct } from '../lib/format.ts'
import { apiFetch, t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { AiBadge, Button, Sheet, cx } from './ui.tsx'
import { aiApplied } from '../lib/ai.ts'

const DIVERGE = { returnRate: 0.03, volatility: 0.1 }

/** Optional AI second opinion on return and volatility. Hidden entirely while no AI service is set up (`ai` null). */
export function AiOpinionPanel() {
  const ai = useStore((s) => s.ai)
  const r = useActive()
  const viewOnly = useViewOnly()
  const [consent, setConsent] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const est = r.estimate
  const op = r.scenario.aiOpinion
  const hash = useMemo(() => holdingsHash(r.holdings, r.assumptions), [r.holdings, r.assumptions])
  // Someone who may only look at a shared plan asks nothing. A saved opinion stays visible while no AI is set up.
  if (!est || (!op && (!ai || viewOnly))) return null
  const stale = !!op && op.inputHash !== hash
  const diverges = !!op && (Math.abs(op.returnRate - est.returnRate) > DIVERGE.returnRate || Math.abs(op.volatility - est.volatility) > DIVERGE.volatility)

  return (
    <div className="mt-4 border-t border-fg/[0.06] pt-4">
      {!op ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-300">{t('ai.opinion.offer')}</p>
          <Button variant="subtle" size="sm" onClick={() => setConsent(true)}><Bot className="size-4" />{t('ai.opinion.get')}</Button>
        </div>
      ) : (
        <OpinionCard op={op} stale={stale} diverges={diverges} confirm={confirm} setConfirm={setConfirm} onAsk={ai ? () => setConsent(true) : undefined} />
      )}
      {consent && <ConsentSheet onClose={() => setConsent(false)} />}
    </div>
  )
}

function OpinionCard({ op, stale, diverges, confirm, setConfirm, onAsk }: {
  op: AssumptionOpinion; stale: boolean; diverges: boolean; confirm: boolean; setConfirm: (v: boolean) => void; onAsk?: () => void
}) {
  const r = useActive()
  const id = r.scenario.id
  const est = r.estimate!
  const label = t('ui.ai_badge.label')
  const [open, setOpen] = useState(false)
  const inUse = aiApplied(r)
  const viewOnly = useViewOnly()
  // Success under each set of numbers: the comparison the user actually cares about.
  const rows = useMemo(() => {
    const at = (returnRate: number, volatility: number) => monteCarlo(applyPatch(r, { assumptions: { returnRate, volatility } }), { runs: 400 }).success
    return [
      { name: t('ai.opinion.col_yours'), ret: r.assumptions.returnRate, vol: r.assumptions.volatility },
      { name: t('ai.opinion.col_rules'), ret: est.returnRate, vol: est.volatility },
      { name: t('ai.opinion.col_ai'), ret: op.returnRate, vol: op.volatility },
    ].map((x) => ({ ...x, success: at(x.ret, x.vol) }))
  }, [r, est, op, label])
  const apply = () => { applyEstimate(id, op.returnRate, op.volatility, true); setConfirm(false) }
  return (
    <div className={cx('rounded-xl bg-fg/[0.04] p-3', stale && 'opacity-70')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs uppercase tracking-wider text-ink-400"><AiBadge />{t('ai.opinion.heading')} · {formatDate(op.createdAt, { day: 'numeric', month: 'short', year: 'numeric' })}</p>
        {inUse && !stale && <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs text-emerald-300">{t('ai.opinion.in_use')}</span>}
        {stale && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300">{t('ai.opinion.stale')}</span>}
      </div>
      <p className="mt-1 font-display text-xl tnum">
        {pct(op.returnRate)} <span className="text-sm text-ink-400 font-sans">{op.returnRange ? t('ai.opinion.return_range', { from: pct(op.returnRange[0]), to: pct(op.returnRange[1]) }) : t('ai.opinion.return')}</span>
        <span className="mx-2 text-ink-600">·</span>
        {pct(op.volatility)} <span className="text-sm text-ink-400 font-sans">{op.volatilityRange ? t('ai.opinion.volatility_range', { from: pct(op.volatilityRange[0], 0), to: pct(op.volatilityRange[1], 0) }) : t('ai.opinion.volatility')}</span>
      </p>
      {diverges && !stale && <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-sm text-amber-200">{t('ai.opinion.diverges', { ret: pct(est.returnRate), vol: pct(est.volatility) })}</p>}
      {op.comparedToRules && <p className="mt-2 text-sm text-ink-200">{rich(t('ai.opinion.compared'), { slots: { text: op.comparedToRules } })}</p>}
      <button type="button" onClick={() => setOpen(!open)} className="mt-2 text-sm text-sky-300 hover:underline">{open ? t('ai.opinion.hide_reasoning') : t('ai.opinion.show_reasoning')}</button>
      {open && (
        <div className="mt-2 space-y-2 text-sm text-ink-300">
          {op.rationale && <p className="whitespace-pre-line">{op.rationale}</p>}
          {!!op.assumptions?.length && <List title={t('ai.opinion.assumptions')} items={op.assumptions} />}
          {!!op.caveats?.length && <List title={t('ai.opinion.caveats')} items={op.caveats} />}
          {!!op.questions?.length && <List title={t('ai.opinion.questions')} items={op.questions} />}
        </div>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[20rem] text-sm">
          <thead><tr className="text-start text-xs uppercase tracking-wider text-ink-400"><th className="py-1 font-medium" />{rows.map((x) => <th key={x.name} className="text-end font-medium">{x.name}</th>)}</tr></thead>
          <tbody className="divide-y divide-fg/[0.04] tnum">
            <tr><td className="py-1 text-ink-400">{t('ai.opinion.row_return')}</td>{rows.map((x) => <td key={x.name} className="text-end">{pct(x.ret)}</td>)}</tr>
            <tr><td className="py-1 text-ink-400">{t('ai.opinion.row_volatility')}</td>{rows.map((x) => <td key={x.name} className="text-end">{pct(x.vol)}</td>)}</tr>
            <tr><td className="py-1 text-ink-400">{t('ai.opinion.row_success')}</td>{rows.map((x) => <td key={x.name} className="text-end font-medium text-ink-100">{pct(x.success, 0)}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {viewOnly ? null : confirm ? (
          <>
            <span className="text-sm text-amber-200">{t('ai.opinion.confirm_apply')}</span>
            <Button variant="primary" size="sm" onClick={apply}>{t('ai.opinion.yes_apply')}</Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>{t('common.no')}</Button>
          </>
        ) : (
          <>
            <Button variant="primary" size="sm" onClick={() => (diverges ? setConfirm(true) : apply())}>{t('common.apply')}</Button>
            <Button variant="ghost" size="sm" onClick={() => setAiOpinion(id, undefined)}>{t('ai.opinion.keep_mine')}</Button>
            {onAsk && <Button variant="subtle" size="sm" onClick={onAsk}>{stale ? t('ai.opinion.ask_again') : t('ai.opinion.reask')}</Button>}
          </>
        )}
      </div>
      <p className="mt-2 text-xs text-ink-500">{t('ai.opinion.disclaimer_card')}</p>
    </div>
  )
}

const List = ({ title, items }: { title: string; items: string[] }) => (
  <div><p className="text-xs uppercase tracking-wider text-ink-400">{title}</p><ul className="mt-0.5 list-disc space-y-0.5 ps-4">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
)

/** Shows exactly what will be sent and to which company; nothing leaves the browser until the user confirms. */
function ConsentSheet({ onClose }: { onClose: () => void }) {
  const r = useActive()
  const a = r.assumptions
  const est = r.estimate!
  const [withAmounts, setWithAmounts] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(r.holdings.map((h) => [h.id, h.notes ?? ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ctl = useRef<AbortController | null>(null)
  const total = est.total
  const horizonYears = Math.max(1, a.birthYear + a.horizonAge - Number(a.startDate.slice(0, 4)) + 1)

  const holdings = r.holdings.map((h: Holding) => {
    const v = toBase(h.amount, h.currency, a)
    return { assetClass: h.assetClass, share: total ? v / total : 0, ...(withAmounts ? { amount: Math.round(v) } : {}), notes: notes[h.id] ?? '' }
  })
  const payload = {
    holdings, baseCurrency: a.baseCurrency, horizonYears, inflation: a.inflation, returnRate: a.returnRate, volatility: a.volatility,
    baseline: { returnRate: est.returnRate, volatility: est.volatility, rows: est.rows.map((x) => ({ assetClass: x.assetClass, share: x.share, returnRate: x.returnRate, volatility: x.volatility, riskShare: x.riskShare })) },
  }

  const send = async () => {
    setBusy(true); setError(null)
    const c = new AbortController()
    ctl.current = c
    const timer = setTimeout(() => c.abort(), 35_000)
    try {
      const res = await apiFetch('/api/ai/assumptions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: c.signal })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || t('ai.request_failed', { status: String(res.status) }))
      const o = body.opinion
      const opinion: AssumptionOpinion = {
        source: 'ai', returnRate: o.returnRate, volatility: o.volatility, returnRange: o.returnRange, volatilityRange: o.volatilityRange,
        rationale: o.rationale, comparedToRules: o.comparedToRules, assumptions: o.assumptions, caveats: o.caveats, questions: o.questions,
        createdAt: o.createdAt, inputHash: holdingsHash(r.holdings, a),
      }
      setAiOpinion(r.scenario.id, opinion)
      onClose()
    } catch (e) {
      setError(c.signal.aborted ? t('ai.levers.cancelled') : e instanceof Error ? e.message : t('ai.levers.failed'))
    } finally { clearTimeout(timer); setBusy(false) }
  }
  const cancel = () => { ctl.current?.abort(); onClose() }

  return (
    <Sheet open onClose={cancel} title={t('ai.opinion.title')}
      footer={<div className="flex w-full items-center gap-2"><div className="flex-1" /><Button variant="ghost" onClick={cancel}>{busy ? <><X className="size-4" />{t('common.cancel')}</> : t('common.cancel')}</Button>
        <Button variant="primary" onClick={send} disabled={busy}>{busy ? <><Loader2 className="size-4 animate-spin" />{t('ai.levers.asking')}</> : t('ai.send')}</Button></div>}>
      <div className="space-y-4 text-sm text-ink-200">
        <p>{t('ai.opinion.intro')}</p>

        <div>
          <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('ai.opinion.holdings')}</p>
          <ul className="space-y-2">
            {r.holdings.map((h, i) => (
              <li key={h.id} className="rounded-xl bg-shade/20 p-2.5">
                <div className="flex items-center justify-between text-sm"><span>{CLASSES[h.assetClass].label}</span><span className="tnum text-ink-300">{pct(holdings[i].share, 0)}{withAmounts && ` · ${formatMoney(holdings[i].amount ?? 0, a.baseCurrency)}`}</span></div>
                <textarea value={notes[h.id] ?? ''} maxLength={500} rows={2} onChange={(e) => setNotes({ ...notes, [h.id]: e.target.value })} placeholder={t('ai.levers.no_note')}
                  className="mt-1.5 w-full resize-none rounded-lg border border-fg/[0.08] bg-shade/25 px-2 py-1.5 text-sm focus:border-ember-500/70" />
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2 text-sm text-ink-300">
            <input type="checkbox" className="accent-[#e76624]" checked={withAmounts} onChange={(e) => setWithAmounts(e.target.checked)} />
            {t('ai.opinion.with_amounts', { currency: a.baseCurrency })}
          </label>
        </div>

        <div>
          <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('ai.levers.also_sent')}</p>
          <ul className="list-disc space-y-0.5 ps-4 text-sm text-ink-300">
            <li>{t('ai.opinion.sent_basics', { currency: a.baseCurrency, count: horizonYears, inflation: pct(a.inflation) })}</li>
            <li>{t('ai.opinion.sent_current', { ret: pct(a.returnRate), vol: pct(a.volatility) })}</li>
            <li>{t('ai.opinion.sent_estimate', { ret: pct(est.returnRate), vol: pct(est.volatility) })}</li>
          </ul>
          <p className="mt-2 text-sm text-ink-300">{rich(t('ai.opinion.never_sent'), { em: 'not-italic font-bold' })}</p>
        </div>

        {error && <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <p className="text-sm text-ink-500">{t('ai.opinion.disclaimer_consent')}</p>
      </div>
    </Sheet>
  )
}
