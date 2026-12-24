// Kept plans on Track (GOALS): the plan as it was on a day, so check-ins can be compared with it after the plan changes.
// At most three; a kept plan can be renamed, compared with and deleted.
import { useState } from 'react'
import { Bookmark, Pencil, Trash2 } from 'lucide-react'
import type { Baseline } from '../engine/types.ts'
import { MAX_BASELINES, MAX_NAME, takeBaseline } from '../engine/goals.ts'
import { fmtYm } from '../engine/simulate.ts'
import { uid } from '../engine/seed.ts'
import { useActive } from '../state/derived.ts'
import { useBaselines, useGoalsAccess, type TrackModel } from '../state/goals.ts'
import { deleteBaseline, notify, renameBaseline, saveBaseline, setTrackAgainst } from '../state/store.ts'
import { pct } from '../lib/format.ts'
import { t } from '../i18n.ts'
import { Button, Card, Select, TextInput } from './ui.tsx'

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

/** The plan as it is now, kept: from the range already computed for Track. Null until that is in. */
export function useKeepPlan(model: TrackModel): (() => Baseline) | null {
  const r = useActive()
  const range = model.planRange
  if (!range) return null
  return () => takeBaseline(r, range, thisMonth(), t('baselines.default_name', { date: fmtYm(thisMonth()) }), uid())
}

/** "Compare with": the plan as it is now, or a kept plan. Shown only when there is a kept plan to choose. */
export function CompareWith({ model }: { model: TrackModel }) {
  const baselines = useBaselines()
  if (!baselines.length) return null
  return (
    <label className="flex items-center gap-2 text-sm text-ink-300">
      <span className="shrink-0">{t('baselines.compare_with')}</span>
      <Select className="!h-9 min-w-40 !text-sm" value={model.against?.id ?? ''} onChange={(v) => setTrackAgainst(v || null)}
        options={[{ value: '', label: t('baselines.current') }, ...baselines.map((b) => ({ value: b.id, label: b.name }))]} />
    </label>
  )
}

export function KeptPlans({ model }: { model: TrackModel }) {
  const access = useGoalsAccess()
  const baselines = useBaselines()
  const keep = useKeepPlan(model)
  if (!baselines.length && !access.canMake) return null
  const full = baselines.length >= MAX_BASELINES
  return (
    <Card title={<span className="flex items-center gap-2"><Bookmark className="size-4 text-ink-400" />{t('baselines.title')}</span>} subtitle={t('baselines.subtitle')}
      action={access.canMake ? (
        <Button variant="subtle" size="sm" disabled={!keep} title={full ? t('baselines.replaces_oldest') : undefined}
          onClick={() => { if (!keep) return; saveBaseline(keep()); notify(t('baselines.kept')) }}>
          <Bookmark className="size-3.5" />{t('baselines.keep')}
        </Button>
      ) : undefined}>
      {!baselines.length ? <p className="text-sm text-ink-300">{t('baselines.empty')}</p> : (
        <ul className="divide-y divide-fg/[0.05]">
          {baselines.map((b) => <Row key={b.id} b={b} chosen={model.against?.id === b.id} />)}
        </ul>
      )}
      {full && access.canMake && <p className="mt-3 text-sm text-ink-400">{t('baselines.replaces_oldest')}</p>}
    </Card>
  )
}

function Row({ b, chosen }: { b: Baseline; chosen: boolean }) {
  const access = useGoalsAccess()
  const [name, setName] = useState<string | null>(null)
  const [ask, setAsk] = useState(false)
  if (ask) {
    return (
      <li className="flex flex-wrap items-center justify-between gap-3 py-3">
        <p className="text-sm text-ink-100">{t('baselines.confirm_delete', { name: b.name })}</p>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => setAsk(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" size="sm" onClick={() => { deleteBaseline(b.id); setAsk(false) }}><Trash2 className="size-3.5" />{t('common.delete')}</Button>
        </div>
      </li>
    )
  }
  const commit = () => { if (name !== null) renameBaseline(b.id, name); setName(null) }
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        {name === null ? (
          <div className="truncate text-sm text-ink-100">{b.name}{chosen && <span className="ms-2 text-sm text-ember-300">{t('baselines.in_use')}</span>}</div>
        ) : (
          <TextInput autoFocus value={name} maxLength={MAX_NAME} aria-label={t('baselines.rename')} className="!h-9"
            onChange={(e) => setName(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setName(null) }} />
        )}
        <div className="text-sm text-ink-400">{t('baselines.taken', { date: fmtYm(b.takenAt), odds: pct(b.success, 0) })}</div>
      </div>
      {access.canEdit && (
        <>
          <button type="button" title={t('baselines.rename')} aria-label={t('baselines.rename')} onClick={() => setName(b.name)}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-fg/[0.07] hover:text-ink-100"><Pencil className="size-3.5" /></button>
          <button type="button" title={t('common.delete')} aria-label={t('common.delete')} onClick={() => setAsk(true)}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-red-400/10 hover:text-red-300"><Trash2 className="size-3.5" /></button>
        </>
      )}
    </li>
  )
}
