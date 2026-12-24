import { useMemo, useState } from 'react'
import { ChevronDown, Link2, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import type { AssetClass, Holding, Origin } from '../engine/types.ts'
import { useActive } from '../state/derived.ts'
import { applyEstimate, notify, removeItem, resetItem, restoreItem, setAssumption, upsertItem, collapseHoldings } from '../state/store.ts'
import { uid } from '../engine/seed.ts'
import { toBase } from '../engine/currency.ts'
import { ASSUMPTIONS_REVIEWED, CLASSES, CLASS_ORDER } from '../engine/marketAssumptions.ts'
import { pct, formatMoney, fmtYm, list, num } from '../lib/format.ts'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { Button, Card, Field, InfoTip, MoneyInput, NumberInput, OriginBadge, Select, Sheet, TextInput, Toggle, cx } from './ui.tsx'
import { AiOpinionPanel } from './AiOpinion.tsx'
import { useViewOnly } from '../state/store.ts'

const NOTE_MAX = 500

/** Stacked bar of the mix by type, with the percentages as text so nothing relies on colour alone. */
export function MixBar({ shares, compactLegend }: { shares: { assetClass: AssetClass; share: number }[]; compactLegend?: boolean }) {
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full" role="img" aria-label={list(shares.map((s) => t('holdings.mix.item', { label: CLASSES[s.assetClass].label, share: pct(s.share, 0) })))}>
        {shares.map((s) => <div key={s.assetClass} className="h-full" style={{ width: `${s.share * 100}%`, background: CLASSES[s.assetClass].color }} />)}
      </div>
      {!compactLegend && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-300">
          {shares.map((s) => (
            <li key={s.assetClass} className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-[3px]" style={{ background: CLASSES[s.assetClass].color }} />{CLASSES[s.assetClass].label} <b className="tnum text-ink-100">{pct(s.share, 0)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function HoldingsCard() {
  const viewOnly = useViewOnly()
  const r = useActive()
  const id = r.scenario.id
  const isChild = r.chain.length > 1
  const [editing, setEditing] = useState<{ item: Holding; isNew: boolean; origin: Origin } | null>(null)
  const a = r.assumptions
  const est = r.estimate
  const valueOf = (h: Holding) => toBase(h.amount, h.currency, a)
  const shares = useMemo(() => (est ? est.rows.map((x) => ({ assetClass: x.assetClass, share: x.share })) : []), [est])
  if (!r.holdings.length && !r.removedHoldings.length) return null
  const total = est?.total ?? 0
  const newHolding = (): Holding => ({ id: uid(), name: '', assetClass: 'globalEquity', amount: 0, currency: a.baseCurrency })

  return (
    <>
      <Card title={t('holdings.title')} subtitle={isChild ? t('holdings.subtitle_child') : t('holdings.subtitle')}
        action={viewOnly ? undefined : <Button variant="subtle" size="sm" onClick={() => setEditing({ item: newHolding(), isNew: true, origin: 'own' })}><Plus className="size-3.5" />{t('common.add')}</Button>}>
        {shares.length > 0 && <MixBar shares={shares} />}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <thead><tr className="text-start text-xs uppercase tracking-wider text-ink-400"><th className="py-1.5 pe-3 text-start font-medium">{t('holdings.table.holding')}</th><th className="px-3 text-start font-medium">{t('holdings.table.type')}</th><th className="px-3 text-end font-medium">{t('holdings.table.amount')}</th><th className="ps-3 text-end font-medium">{t('holdings.table.share')}</th></tr></thead>
            <tbody className="divide-y divide-fg/[0.05]">
              {r.holdings.map((h) => (
                <tr key={h.id} onClick={viewOnly ? undefined : () => setEditing({ item: h, isNew: false, origin: h.origin })} className={viewOnly ? undefined : 'cursor-pointer hover:bg-fg/[0.03]'}>
                  <td className="py-2.5 pe-3">
                    <span className={cx(h.origin === 'inherited' && isChild ? 'text-ink-300' : 'text-ink-100')}>{h.name || t('holdings.untitled')}</span>
                    {h.origin === 'inherited' && isChild && <Link2 className="ms-1.5 inline size-3 text-ink-500" />}
                    {h.origin === 'overridden' && <span className="ms-1.5 text-sm text-ember-300">{t('holdings.origin.override')}</span>}
                    {h.origin === 'own' && isChild && <span className="ms-1.5 text-sm text-ember-300">{t('holdings.origin.new_here')}</span>}
                    {h.notes && <span className="block max-w-xs truncate text-sm text-ink-500">{h.notes}</span>}
                  </td>
                  <td className="px-3 text-ink-300">{CLASSES[h.assetClass].label}</td>
                  <td className="px-3 text-end tnum">{formatMoney(h.amount, h.currency)}</td>
                  <td className="ps-3 text-end tnum text-ink-300">{total ? pct(valueOf(h) / total, 0) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.removedHoldings.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {r.removedHoldings.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => restoreItem(id, 'holdings', h.id)} disabled={viewOnly} className="inline-flex items-center gap-1.5 rounded-full bg-fg/[0.05] px-2.5 py-1 text-sm text-ink-300 line-through hover:no-underline hover:text-ink-100">
                  <Undo2 className="size-3" />{h.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex items-center justify-between text-sm text-ink-400">
          <span>{rich(t('holdings.total', { count: r.holdings.length }), { slots: { amount: <b className="tnum text-ink-100">{formatMoney(total, a.baseCurrency)}</b> } })}</span>
          {!viewOnly && <button type="button" className="underline hover:text-ink-100 pointer-coarse:py-3 pointer-coarse:-my-3" onClick={() => { collapseHoldings(id); notify(t('holdings.collapsed'), { undo: true }) }}>{t('holdings.collapse')}</button>}
        </div>
        {est && <Suggestion />}
      </Card>
      {editing && <HoldingEditor key={editing.item.id} editing={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function Suggestion() {
  const viewOnly = useViewOnly()
  const r = useActive()
  const id = r.scenario.id
  const a = r.assumptions
  const est = r.estimate!
  const [open, setOpen] = useState(false)
  const following = !!a.followHoldings
  const inSync = Math.abs(a.returnRate - est.returnRate) < 0.0005 && Math.abs(a.volatility - est.volatility) < 0.0005
  return (
    <div className="mt-5 rounded-2xl border border-fg/[0.07] bg-shade/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-ink-400">{t('holdings.suggestion.title')}</p>
          <p className="mt-1 font-display text-2xl tnum">
            <span className="text-ink-400 text-sm font-sans">{t('holdings.suggestion.return')}</span> {pct(est.returnRate)} <span className="mx-1 text-ink-600">·</span> <span className="text-ink-400 text-sm font-sans">{t('holdings.suggestion.volatility')}</span> {pct(est.volatility)}
          </p>
          <p className="mt-1 text-sm text-ink-400">{following ? t('holdings.suggestion.following') : t('holdings.suggestion.using', { return: pct(a.returnRate), volatility: pct(a.volatility) })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!viewOnly && !following && !inSync && <Button variant="primary" size="sm" onClick={() => applyEstimate(id, est.returnRate, est.volatility)}>{t('holdings.suggestion.apply')}</Button>}
          {!viewOnly && !following && !inSync && <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>{t('holdings.suggestion.keep')}</Button>}
          {!following && inSync && <span className="text-sm text-emerald-300">{t('holdings.suggestion.in_sync')}</span>}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1.5">
        <Toggle checked={following} onChange={(v) => setAssumption(id, 'followHoldings', v)} label={<span className="text-sm">{t('holdings.suggestion.follow')}</span>} />
        <InfoTip text={t('holdings.suggestion.follow_info')} />
      </div>

      <button type="button" onClick={() => setOpen(!open)} className="mt-3 inline-flex items-center gap-1 pointer-coarse:py-3 pointer-coarse:-my-3 text-sm text-sky-300 hover:underline">
        <ChevronDown className={cx('size-3.5 transition', open && 'rotate-180')} />{t('holdings.suggestion.how')}
      </button>
      {open && <Working />}
      {est.flags.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('holdings.suggestion.flags')}</p>
          <ul className="space-y-1.5 text-sm text-ink-300">{est.flags.map((f) => <li key={f.id} className="flex gap-2"><span className="mt-1 size-1.5 shrink-0 rounded-full bg-amber-400" />{f.text}</li>)}</ul>
        </div>
      )}
      <AiOpinionPanel />
      <p className="mt-3 text-sm text-ink-500">{t('holdings.suggestion.disclaimer')}</p>
    </div>
  )
}

function Working() {
  const r = useActive()
  const est = r.estimate!
  return (
    <div className="mt-2 space-y-3 text-sm text-ink-300">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem]">
          <thead><tr className="text-start text-xs uppercase tracking-wider text-ink-400"><th className="py-1 text-start font-medium">{t('holdings.working.type')}</th><th className="text-end font-medium">{t('holdings.working.share')}</th><th className="text-end font-medium">{t('holdings.working.return')}</th><th className="text-end font-medium">{t('holdings.working.volatility')}</th><th className="text-end font-medium">{t('holdings.working.risk_share')}</th></tr></thead>
          <tbody className="divide-y divide-fg/[0.04]">
            {est.rows.map((x) => (
              <tr key={x.assetClass}>
                <td className="py-1.5"><span className="me-1.5 inline-block size-2 rounded-[3px]" style={{ background: CLASSES[x.assetClass].color }} />{CLASSES[x.assetClass].label}</td>
                <td className="text-end tnum">{pct(x.share, 0)}</td><td className="text-end tnum">{pct(x.returnRate)}</td><td className="text-end tnum">{pct(x.volatility, 0)}</td>
                <td className={cx('text-end tnum', x.riskShare > x.share * 2 && 'text-amber-300')}>{pct(x.riskShare, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {est.undiversifiedVolatility - est.volatility > 0.005
          ? rich(t('holdings.working.diversified'), { slots: { from: <b className="text-ink-100">{pct(est.undiversifiedVolatility)}</b>, to: <b className="text-ink-100">{pct(est.volatility)}</b> } })
          : rich(t('holdings.working.concentrated'), { slots: { volatility: <b className="text-ink-100">{pct(est.volatility)}</b> } })}
      </p>
      <HowWeEstimate />
    </div>
  )
}

export function HowWeEstimate() {
  const r = useActive()
  const infl = r.assumptions.inflation
  return (
    <details className="rounded-xl bg-fg/[0.03] p-3">
      <summary className="cursor-pointer text-ink-200">{t('holdings.estimate.title')}</summary>
      <p className="mt-2 text-ink-400">{t('holdings.estimate.text', { date: fmtYm(ASSUMPTIONS_REVIEWED) })}</p>
      <table className="mt-2 w-full text-sm">
        <thead><tr className="text-start text-xs uppercase tracking-wider text-ink-400"><th className="py-1 text-start font-medium">{t('holdings.estimate.type')}</th><th className="text-end font-medium">{t('holdings.estimate.real_return')}</th><th className="text-end font-medium">{t('holdings.estimate.nominal', { inflation: pct(infl) })}</th><th className="text-end font-medium">{t('holdings.estimate.volatility')}</th></tr></thead>
        <tbody className="divide-y divide-fg/[0.04]">
          {CLASS_ORDER.map((c) => (
            <tr key={c}><td className="py-1">{CLASSES[c].label}{CLASSES[c].setByUser && <span className="ms-1 text-ink-500">{t('holdings.estimate.set_your_own')}</span>}</td>
              <td className="text-end tnum">{pct(CLASSES[c].real)}</td><td className="text-end tnum">{pct((1 + CLASSES[c].real) * (1 + infl) - 1)}</td><td className="text-end tnum">{pct(CLASSES[c].vol, 0)}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

function HoldingEditor({ editing, onClose }: { editing: { item: Holding; isNew: boolean; origin: Origin }; onClose: () => void }) {
  const r = useActive()
  const sid = r.scenario.id
  const isChild = r.chain.length > 1
  const [d, setD] = useState<Holding>(editing.item)
  const patch = (p: Partial<Holding>) => setD({ ...d, ...p })
  const cls = CLASSES[d.assetClass]
  const save = () => {
    const h: Holding = { id: d.id, name: d.name.trim() || cls.label, assetClass: d.assetClass, amount: Math.max(0, d.amount), currency: d.currency }
    if (d.notes?.trim()) h.notes = d.notes.slice(0, NOTE_MAX)
    if (d.returnRate !== undefined) h.returnRate = d.returnRate
    if (d.volatility !== undefined) h.volatility = d.volatility
    upsertItem(sid, 'holdings', h)
    onClose()
  }
  const del = () => { removeItem(sid, 'holdings', d.id); onClose(); notify(d.name ? t('holdings.editor.deleted', { name: d.name }) : t('holdings.editor.deleted_unnamed'), { undo: true }) }
  const reset = () => { resetItem(sid, 'holdings', d.id); onClose() }
  const advanced = d.returnRate !== undefined || d.volatility !== undefined
  return (
    <Sheet open onClose={onClose}
      title={editing.isNew ? t('holdings.editor.new') : t('holdings.editor.edit')}
      footer={
        <div className="flex w-full items-center gap-2">
          {!editing.isNew && <Button variant="ghost" className="text-red-300" onClick={del}><Trash2 className="size-4" /><span className="hidden sm:inline">{editing.origin === 'own' ? t('common.delete') : t('holdings.editor.remove_here')}</span></Button>}
          {editing.origin === 'overridden' && <Button variant="ghost" onClick={reset}><RotateCcw className="size-4" /><span className="hidden sm:inline">{t('holdings.editor.use_parent')}</span></Button>}
          <div className="flex-1" /><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" onClick={save}>{t('common.save')}</Button>
        </div>
      }>
      {isChild && !editing.isNew && <div className="mb-3 flex"><OriginBadge origin={editing.origin} onReset={reset} /></div>}
      <div className="space-y-4">
        <Field label={t('holdings.editor.name')} info={t('holdings.editor.name_info')}>
          <TextInput autoFocus={editing.isNew} value={d.name} onChange={(e) => patch({ name: e.target.value })} placeholder={cls.label} />
        </Field>
        <Field label={t('holdings.editor.type')} info={t('holdings.editor.type_info')}>
          <Select value={d.assetClass} onChange={(assetClass) => patch({ assetClass })} options={CLASS_ORDER.map((c) => ({ value: c, label: CLASSES[c].label }))} />
          <p className="mt-1 text-sm text-ink-400">{cls.examples}</p>
          {cls.setByUser && <p className="mt-1 text-sm text-amber-300">{d.assetClass === 'other' ? t('holdings.editor.set_own_both') : t('holdings.editor.set_own_return')}</p>}
        </Field>
        <Field label={t('holdings.editor.amount')} info={t('holdings.editor.amount_info')}>
          <MoneyInput value={d.amount} currency={d.currency} onChange={(amount) => patch({ amount })} onCurrency={(currency) => patch({ currency })} />
        </Field>
        <Field label={t('holdings.editor.notes')} hint={t('holdings.editor.notes_count', { used: num((d.notes ?? '').length), max: num(NOTE_MAX) })} info={t('holdings.editor.notes_info')}>
          <textarea value={d.notes ?? ''} maxLength={NOTE_MAX} rows={3} onChange={(e) => patch({ notes: e.target.value })} placeholder={cls.notesHint}
            className="w-full resize-none rounded-xl border border-fg/[0.08] bg-shade/25 px-3 py-2 text-sm text-ink-100 placeholder:text-ink-500 focus:border-ember-500/70" />
        </Field>
        <details open={advanced} className="rounded-2xl border border-fg/[0.07] p-3">
          <summary className="cursor-pointer text-sm text-ink-200">{t('holdings.editor.advanced')}</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label={t('holdings.editor.return')} hint={t('holdings.editor.default', { value: pct((1 + cls.real) * (1 + r.assumptions.inflation) - 1) })} info={t('holdings.editor.return_info')}>
              <NumberInput value={d.returnRate ?? (1 + cls.real) * (1 + r.assumptions.inflation) - 1} scale={100} decimals={1} suffix="%" min={-50} onChange={(v) => patch({ returnRate: v })} />
            </Field>
            <Field label={t('holdings.editor.volatility')} hint={t('holdings.editor.default', { value: pct(cls.vol, 0) })} info={t('holdings.editor.volatility_info')}>
              <NumberInput value={d.volatility ?? cls.vol} scale={100} decimals={1} suffix="%" min={0} onChange={(v) => patch({ volatility: v })} />
            </Field>
          </div>
          {advanced && <button type="button" className="mt-2 text-sm underline text-ink-300" onClick={() => patch({ returnRate: undefined, volatility: undefined })}>{t('holdings.editor.back_to_defaults')}</button>}
        </details>
        <p className="text-sm text-ink-500">{t('holdings.editor.footnote', { amount: formatMoney(d.amount, d.currency, { compact: true }) })}</p>
      </div>
    </Sheet>
  )
}
