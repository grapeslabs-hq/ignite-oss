// Goals on Track (GOALS): named net-worth milestones with progress, the month the plan reaches them and the chance of
// having them in time. A viewer of a shared plan sees them and changes nothing.
import { useState } from 'react'
import { Pencil, Plus, Target } from 'lucide-react'
import type { Currency, Goal } from '../engine/types.ts'
import { MAX_GOALS, MAX_NAME, type GoalProgress } from '../engine/goals.ts'
import { fmtYm } from '../engine/simulate.ts'
import { uid } from '../engine/seed.ts'
import { useActive } from '../state/derived.ts'
import { useGoalsAccess, type TrackModel } from '../state/goals.ts'
import { deleteGoal, saveGoal } from '../state/store.ts'
import { num, useMoney } from '../lib/format.ts'
import { rich } from '../lib/rich.tsx'
import { t } from '../i18n.ts'
import { Button, Card, CurrencySelect, Field, MonthInput, NumberInput, Segmented, Sheet, TextInput, Toggle, cx } from './ui.tsx'

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

/** "about 7 in 10", and "more than 9 in 10" / "fewer than 1 in 10" at the ends: the simulation is not that exact. */
function oddsText(o: NonNullable<GoalProgress['odds']>): string {
  if (o.high) return t('goals.odds_high')
  if (o.low) return t('goals.odds_low')
  return t('goals.odds_in_ten', { count: Math.min(9, Math.max(1, Math.round(o.share * 10))) })
}

export function GoalsCard({ model, withSwr }: { model: TrackModel; withSwr: boolean }) {
  const access = useGoalsAccess()
  const { money } = useMoney()
  const [editing, setEditing] = useState<Goal | null>(null)
  const items = model.progress
  const hasCheckIn = model.own.rows.length > 0
  const full = items.length >= MAX_GOALS
  const add = access.canMake && (
    <Button variant="subtle" size="sm" disabled={full} title={full ? t('goals.full', { count: MAX_GOALS }) : undefined} onClick={() => setEditing(newGoal())}>
      <Plus className="size-3.5" />{t('goals.add')}
    </Button>
  )
  // Nothing to show and nothing that can be made here: the card stays out of the way.
  if (!items.length && !access.canMake) return null
  return (
    <Card title={<span className="flex items-center gap-2"><Target className="size-4 text-ink-400" />{t('goals.title')}</span>} subtitle={t('goals.subtitle')} action={add || undefined}>
      {!items.length ? (
        <p className="text-sm text-ink-300">{t('goals.empty')}</p>
      ) : (
        <ul className="space-y-4">
          {items.map(({ goal, progress }) => (
            <li key={goal.id} className="group">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-ink-100">{goal.name}</div>
                  <div className="text-sm text-ink-400">
                    {goal.kind === 'fire'
                      ? withSwr ? t('goals.kind_fire') : t('goals.fire_off')
                      : goal.real ? t('goals.target_real', { amount: money(progress.target ?? 0, { compact: true }) }) : t('goals.target', { amount: money(progress.target ?? 0, { compact: true }) })}
                    {goal.by && <> · {t('goals.by', { date: fmtYm(goal.by) })}</>}
                  </div>
                </div>
                {access.canEdit && (
                  <button type="button" aria-label={t('goals.edit')} title={t('goals.edit')} onClick={() => setEditing(goal)}
                    className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-fg/[0.07] hover:text-ink-100"><Pencil className="size-3.5" /></button>
                )}
              </div>
              <Progress goal={goal} progress={progress} withSwr={withSwr} hasCheckIn={hasCheckIn} />
            </li>
          ))}
        </ul>
      )}
      {editing && <GoalSheet key={editing.id} value={editing} isNew={!items.some((x) => x.goal.id === editing.id)} withSwr={withSwr} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function Progress({ goal, progress, withSwr, hasCheckIn }: { goal: Goal; progress: GoalProgress; withSwr: boolean; hasCheckIn: boolean }) {
  const share = progress.share
  const reached = progress.reachedAt !== null
  return (
    <div className="mt-2">
      {share !== null && (
        <div className="flex items-center gap-3">
          <div role="progressbar" aria-label={goal.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(share, 1) * 100)} className="h-2 flex-1 overflow-hidden rounded-full bg-fg/[0.08]">
            <div className={cx('h-full rounded-full', reached ? 'bg-emerald-400' : 'bg-ember-500')} style={{ width: `${Math.min(share, 1) * 100}%` }} />
          </div>
          <span className="w-12 text-end text-sm tnum text-ink-200">{num(Math.min(share, 1), { style: 'percent', maximumFractionDigits: 0 })}</span>
        </div>
      )}
      <p className="mt-1.5 text-sm text-ink-300">
        {!hasCheckIn ? t('goals.no_check_in')
          : goal.kind === 'fire' && !withSwr ? t('goals.fire_off_text')
          : progress.target === null ? t('goals.no_target')
          : reached ? rich(t('goals.reached', { date: fmtYm(progress.reachedAt!) }), { em: 'not-italic font-bold text-emerald-300' })
          : progress.planReaches ? rich(t('goals.plan_reaches', { date: fmtYm(progress.planReaches) }), { em: 'not-italic font-bold text-ink-100' })
          : t('goals.plan_never')}
        {progress.odds && goal.by && !reached && <> {rich(t('goals.odds', { date: fmtYm(goal.by), odds: oddsText(progress.odds) }), { em: 'not-italic font-bold text-ink-100' })}</>}
      </p>
    </div>
  )
}

const newGoal = (): Goal => ({ id: uid(), name: '', kind: 'amount', createdAt: thisMonth(), amount: 0 })

function GoalSheet({ value, isNew, withSwr, onClose }: { value: Goal; isNew: boolean; withSwr: boolean; onClose: () => void }) {
  const r = useActive()
  const [d, setD] = useState<Goal>({ ...value, currency: value.currency ?? r.assumptions.baseCurrency })
  const [ask, setAsk] = useState(false)
  const valid = d.name.trim().length > 0 && (d.kind === 'fire' || (d.amount ?? 0) > 0)
  const save = () => {
    const out: Goal = { id: d.id, name: d.name.trim().slice(0, MAX_NAME), kind: d.kind, createdAt: d.createdAt }
    if (d.kind === 'amount') { out.amount = Math.max(0, d.amount ?? 0); out.currency = d.currency; if (d.real) out.real = true }
    if (d.by) out.by = d.by
    saveGoal(out)
    onClose()
  }
  const kinds = [{ value: 'amount' as const, label: t('goals.sheet.kind_amount') }, ...(withSwr || d.kind === 'fire' ? [{ value: 'fire' as const, label: t('goals.sheet.kind_fire') }] : [])]
  return (
    <Sheet open onClose={onClose} title={isNew ? t('goals.sheet.new_title') : t('goals.sheet.edit_title')}
      footer={
        <div className="flex w-full items-center gap-2">
          {!isNew && (ask
            ? <Button variant="danger" onClick={() => { deleteGoal(d.id); onClose() }}>{t('goals.sheet.really_delete')}</Button>
            : <Button variant="ghost" className="text-red-300" onClick={() => setAsk(true)}>{t('common.delete')}</Button>)}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={!valid}>{t('common.save')}</Button>
        </div>
      }>
      <div className="space-y-4">
        <Field label={t('goals.sheet.name')} info={t('goals.sheet.name_info')}>
          <TextInput value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={MAX_NAME} placeholder={t('goals.sheet.name_placeholder')} />
        </Field>
        {kinds.length > 1 && (
          <Field label={t('goals.sheet.kind')} info={t('goals.sheet.kind_info')}>
            <Segmented value={d.kind} onChange={(kind) => setD({ ...d, kind })} options={kinds} />
          </Field>
        )}
        {d.kind === 'amount' && (
          <>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Field label={t('goals.sheet.amount')} info={t('goals.sheet.amount_info')}>
                <NumberInput value={d.amount ?? 0} onChange={(amount) => setD({ ...d, amount })} />
              </Field>
              <Field label={t('goals.sheet.currency')} info={t('goals.sheet.currency_info')}>
                <CurrencySelect value={d.currency as Currency} onChange={(currency: Currency) => setD({ ...d, currency })} />
              </Field>
            </div>
            <Toggle checked={!!d.real} onChange={(real) => setD({ ...d, real })} label={<span>{t('goals.sheet.real')}</span>} />
            <p className="-mt-2 text-sm text-ink-400">{t('goals.sheet.real_info')}</p>
          </>
        )}
        {d.kind === 'fire' && <p className="text-sm text-ink-300">{t('goals.sheet.fire_text')}</p>}
        <Field label={t('goals.sheet.by')} info={t('goals.sheet.by_info')}>
          <MonthInput value={d.by} onChange={(by) => setD({ ...d, by })} allowEmpty emptyLabel={t('goals.sheet.no_date')} pickDefault={thisMonth()} />
        </Field>
      </div>
    </Sheet>
  )
}
