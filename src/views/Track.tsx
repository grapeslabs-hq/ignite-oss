import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import {
  Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { ArrowDownRight, ArrowUpRight, CalendarCheck, History, Minus, Plus, RotateCcw, Trash2 } from 'lucide-react'
import type { Actual, Currency } from '../engine/types.ts'
import { findFromCheckIn, type FinderResult } from '../engine/finder.ts'
import { monthAfter, type CheckInRow } from '../engine/tracking.ts'
import { fmtYm, indexToYm, toBase, ymToIndex } from '../engine/simulate.ts'
import { uid } from '../engine/seed.ts'
import { useActive } from '../state/derived.ts'
import { addRoute, nudgeMonth, useGoalsAccess, useTrackModel, type TrackModel } from '../state/goals.ts'
import type { Tracking } from '../engine/tracking.ts'
import { rangeLine, whatMoved, placeInRange, type Moved } from '../engine/goals.ts'
import { useViewOnly } from '../state/store.ts'
import { deleteActual, notify, rebaseFromActual, saveActual, useStore } from '../state/store.ts'
import { compact, list, monthShort, num, pct, useMoney, compactMoney } from '../lib/format.ts'
import { rich } from '../lib/rich.tsx'
import { t } from '../i18n.ts'
import { C, Y_AXIS, useChart, Legend } from '../components/charts.tsx'
import { Button, Card, CurrencySelect, Field, InfoTip, MonthInput, NumberInput, Sheet, TextInput, Toggle, cx } from '../components/ui.tsx'
import { GoalsCard } from '../components/Goals.tsx'
import { CompareWith, KeptPlans, useKeepPlan } from '../components/Baselines.tsx'

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const NO_ACTUALS: Actual[] = []
type Tone = 'good' | 'warning' | 'critical'
const toneOf = (pctDiff: number | null): Tone => (pctDiff === null || pctDiff >= 0 ? 'good' : pctDiff > -0.05 ? 'warning' : 'critical')

export function Track() {
  const r = useActive()
  const model = useTrackModel()
  const tk = model.tk
  const access = useGoalsAccess()
  const withSwr = useStore((s) => s.features.withdrawalRate)
  const viewOnly = useViewOnly()
  const [editing, setEditing] = useState<Actual | null>(null)
  const [rebase, setRebase] = useState<CheckInRow | null>(null)
  const a = r.assumptions
  const newCheckIn = (date = thisMonth()): Actual => ({
    id: uid(), date, netWorth: Math.round(model.own.latest ? model.own.latest.actual.netWorth : a.startAssets), currency: a.baseCurrency,
  })
  // The monthly email and the nudge open a new check-in for a month: #/track?add=2026-11 (then the address is plain again).
  useEffect(() => {
    const open = () => {
      const ym = addRoute(location.hash)
      if (!ym) return
      history.replaceState(null, '', '#/track')
      if (!viewOnly) setEditing((cur) => cur ?? newCheckIn(ym))
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewOnly])

  return (
    <div className="space-y-4 sm:space-y-5">
      {tk.rows.length === 0 ? (
        <EmptyState onAdd={() => setEditing(newCheckIn())} />
      ) : (
        <>
          <StatusHero tk={tk} model={model} onAdd={(date) => setEditing(newCheckIn(date))} onRebase={(row) => setRebase(row)} />
          {access.on && <GoalsCard model={model} withSwr={withSwr} />}
          <Card title={t('track.chart.title')} subtitle={model.against ? t('track.chart.subtitle_kept', { name: model.against.name }) : a.compounding === 'yearly' ? t('track.chart.subtitle_yearly', { name: r.scenario.name }) : t('track.chart.subtitle', { name: r.scenario.name })}
            action={access.on ? <CompareWith model={model} /> : a.compounding === 'yearly' ? <InfoTip text={t('track.chart.yearly_info')} /> : undefined}>
            <Legend items={[{ label: model.against ? t('track.chart.kept') : t('track.chart.plan'), color: C.ember, dashed: true }, { label: t('track.chart.actual'), color: C.blue },
              ...(model.range ? [{ label: t('track.chart.range'), color: C.violet }] : [])]} />
            <div className="mt-2"><TrackChart tk={tk} model={model} /></div>
          </Card>
          <CheckInTable rows={tk.rows} model={model} onEdit={(x) => setEditing(x)} onRebase={(row) => setRebase(row)} />
          {access.on && <KeptPlans model={model} />}
        </>
      )}
      {editing && <CheckInSheet key={editing.id} value={editing} isNew={!tk.rows.some((x) => x.actual.id === editing.id)} onClose={() => setEditing(null)} />}
      {rebase && <RebaseSheet row={rebase} model={model} onClose={() => setRebase(null)} />}
    </div>
  )
}

// ------------------------------------------------------------------ pieces

function EmptyState({ onAdd }: { onAdd: () => void }) {
  const viewOnly = useViewOnly()
  return (
    <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="glass relative overflow-hidden rounded-[28px] p-6 sm:p-10">
      <div className="pointer-events-none absolute -end-20 -top-24 size-80 rounded-full bg-ember-500/20 blur-3xl" />
      <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center lg:gap-12">
      <div className="max-w-xl">
        <span className="grid size-12 place-items-center rounded-2xl ember-btn text-white"><CalendarCheck className="size-6" /></span>
        <h1 className="mt-5 font-display text-4xl leading-tight tracking-tight sm:text-5xl">{rich(t('track.empty.title'), { em: 'ember-text italic' })}</h1>
        <p className="mt-3 text-ink-300">{t('track.empty.text')}</p>
        {!viewOnly && <Button variant="primary" className="mt-6 h-11" onClick={onAdd}><Plus className="size-4" />{t('track.empty.add')}</Button>}
      </div>
      <SampleChart />
      </div>
    </motion.section>
  )
}

/** What the chart will look like, drawn faded and marked as an example: no number in it is the person's. */
function SampleChart() {
  const plan = [150, 143, 139, 130, 122, 117, 106, 97, 88, 80, 69, 58, 46]
  const actual = [150, 146, 135, 133, 118, 110, 108]
  const x = (i: number) => 8 + i * 37
  const line = (v: number[]) => v.map((y, i) => `${i ? 'L' : 'M'}${x(i)} ${y}`).join(' ')
  const band = `${line(plan.map((y, i) => y - 3 - i * 3))} ${plan.map((y, i) => `L${x(i)} ${y + 3 + i * 3.4}`).reverse().join(' ')} Z`
  return (
    <div aria-hidden className="select-none rounded-3xl border border-fg/[0.07] bg-shade/20 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend items={[{ label: t('track.chart.plan'), color: C.ember, dashed: true }, { label: t('track.chart.actual'), color: C.blue }]} />
        <span className="rounded-md bg-fg/[0.07] px-2 py-0.5 text-xs text-ink-300">{t('track.empty.example')}</span>
      </div>
      <svg viewBox="0 0 460 180" className="mt-3 h-auto w-full opacity-60 [mask-image:linear-gradient(to_right,#000_55%,transparent)] rtl:-scale-x-100">
        {[30, 75, 120, 165].map((y) => <line key={y} x1="0" x2="460" y1={y} y2={y} className="stroke-fg/10" />)}
        <path d={band} fill={C.violet} fillOpacity="0.14" />
        <path d={line(plan)} fill="none" stroke={C.ember} strokeWidth="2.5" strokeDasharray="7 6" />
        <path d={line(actual)} fill="none" stroke={C.blue} strokeWidth="3" strokeLinejoin="round" />
        {actual.map((y, i) => <circle key={i} cx={x(i)} cy={y} r="4.5" fill={C.blue} />)}
      </svg>
    </div>
  )
}

function StatusHero({ tk, model, onAdd, onRebase }: { tk: Tracking; model: TrackModel; onAdd: (date?: string) => void; onRebase: (r: CheckInRow) => void }) {
  const { money } = useMoney()
  const viewOnly = useViewOnly()
  const row = tk.latestComparable
  const latest = tk.latest!
  const prev = tk.rows[1]
  // With goals on the colour follows where the check-in sits among the simulated markets, not the bare difference.
  const place = model.placement
  const tone: Tone = place ? (place.below10 ? 'critical' : place.pct < 25 ? 'warning' : 'good') : toneOf(row?.diffPct ?? null)
  const nudge = nudgeMonth(model.own.latest?.actual.date)
  const ahead = (row?.diff ?? 0) >= 0
  const r = useActive()
  const pace = usePace(r, latest)
  return (
    <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="glass relative overflow-hidden rounded-[28px] p-5 sm:p-7">
      <div className="pointer-events-none absolute -end-24 -top-24 size-80 rounded-full blur-3xl opacity-35"
        style={{ background: `radial-gradient(circle, ${tone === 'good' ? '#2fc58f' : tone === 'warning' ? '#fbb315' : '#dc3c3d'}, transparent 70%)` }} />
      <div className="relative grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="min-w-0">
          <p className="text-sm text-ink-300">{t('track.status.as_of', { date: fmtYm(latest.actual.date) })}</p>
          <h1 className="font-display text-[44px] leading-[1.05] tracking-tight sm:text-6xl tnum">{money(latest.value, { compact: true })}</h1>
          {row ? (
            <p className="mt-3 text-sm text-ink-300">
              {rich((() => {
                const p = {
                  amount: money(Math.abs(row.diff!), { compact: true }),
                  pct: num(row.diffPct!, { style: 'percent', signDisplay: 'always', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
                  date: fmtYm(row.actual.date),
                }
                if (row !== latest) return ahead ? t('track.status.ahead_at', p) : t('track.status.behind_at', p)
                return ahead ? t('track.status.ahead', p) : t('track.status.behind', p)
              })(), { em: cx('not-italic font-bold', tone === 'good' && 'text-emerald-300', tone === 'warning' && 'text-amber-300', tone === 'critical' && 'text-red-300') })}
              {prev && <> {rich(t('track.status.since', { date: fmtYm(prev.actual.date), amount: money(latest.value - prev.value, { compact: true, sign: true }) }), { em: 'not-italic font-bold text-ink-100' })}</>}
            </p>
          ) : (
            <p className="mt-3 text-sm text-ink-300">{t('track.status.outside')}</p>
          )}
          {model.against && <p className="mt-2 text-sm text-ink-300">{t('track.status.vs_kept', { name: model.against.name })}</p>}
          {place && <p className="mt-2 text-sm text-ink-300">{place.below10 ? t('track.range.below') : place.above90 ? t('track.range.above') : t('track.range.within', { count: Math.round(place.pct) })}</p>}
          {pace && <p className="mt-2 text-sm text-ink-300">{pace}</p>}
          {nudge && !viewOnly && <p className="mt-2 text-sm text-amber-300">{t('track.nudge.text', { month: fmtYm(nudge) })} <button type="button" onClick={() => onAdd(nudge)} className="font-semibold underline underline-offset-2 hover:text-amber-200">{t('track.nudge.add')}</button></p>}
          {!viewOnly && <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => onAdd()}><Plus className="size-4" />{t('track.status.new')}</Button>
            <Button onClick={() => onRebase(latest)}><RotateCcw className="size-4" />{t('track.status.rebase', { date: fmtYm(latest.actual.date) })}</Button>
          </div>}
        </div>
        {row && (
          <div className="flex gap-6 lg:flex-col lg:gap-3 lg:text-end">
            <div><div className="text-xs uppercase tracking-wider text-ink-400">{t('track.status.plan_said')}</div><div className="font-display text-2xl tnum">{money(row.planned!, { compact: true })}</div></div>
            <div><div className="text-xs uppercase tracking-wider text-ink-400">{t('track.status.check_ins')}</div><div className="font-display text-2xl tnum">{num(tk.rows.length)}</div></div>
          </div>
        )}
      </div>
    </motion.section>
  )
}

const span = (m: number) => {
  const y = Math.floor(m / 12)
  const mo = m % 12
  const years = t('track.span.years', { count: y })
  const months = t('track.span.months', { count: mo })
  return y && mo ? t('track.span.both', { years, months }) : y ? years : months
}

/** "At this pace you could stop in …": the retirement-date finder re-run from the latest check-in. */
function usePace(r: ReturnType<typeof useActive>, latest: CheckInRow): ReactNode {
  const stop = r.assumptions.stopWorkDate
  const eligible = !!stop && r.flows.some((f) => f.untilStopWork) && ymToIndex(latest.actual.date) < ymToIndex(stop)
  const [res, setRes] = useState<FinderResult | null>(null)
  useEffect(() => {
    if (!eligible) return setRes(null)
    // Off the first paint: it runs a few hundred simulations.
    const timer = setTimeout(() => setRes(findFromCheckIn(r, latest.actual.date, latest.value)), 60)
    return () => clearTimeout(timer)
  }, [r, latest.actual.date, latest.value, eligible])
  if (!eligible || !res || !stop) return null
  if (res.status === 'unreachable') return t('track.pace.unreachable', { age: res.capAge })
  const e = res.earliest!
  const diff = ymToIndex(stop) - ymToIndex(e.date) // positive: you could stop before the planned date
  const when = <b className="text-ink-100">{fmtYm(e.date)}</b>
  if (res.status === 'already') return rich(t('track.pace.already'), { em: 'not-italic font-bold text-ink-100' })
  const p = { age: e.age, span: span(Math.abs(diff)), planned: fmtYm(stop) }
  return rich(diff === 0 ? t('track.pace.on_plan', p) : diff > 0 ? t('track.pace.ahead', p) : t('track.pace.behind', p),
    { em: cx('not-italic font-bold', diff > 0 ? 'text-emerald-300' : 'text-amber-300'), slots: { date: when } })
}

function TrackChart({ tk, model }: { tk: Tracking; model: TrackModel }) {
  const k = useChart()
  const { conv, symbol } = useMoney()
  const data = useMemo(() => {
    const actualByYm = new Map(tk.rows.map((x) => [x.actual.date, x.value]))
    const planByYm = new Map(tk.plan.map((p) => [p.ym, p.planned]))
    const dates = tk.rows.map((x) => ymToIndex(x.actual.date))
    const planStart = ymToIndex(tk.plan[0].ym)
    const planEnd = ymToIndex(tk.plan[tk.plan.length - 1].ym)
    const from = Math.min(planStart, ...dates)
    const to = Math.min(planEnd, Math.max(planStart + 24, ...dates.map((d) => d + 18)))
    const band = new Map((model.range ? rangeLine(model.range.range, model.range.start) : []).map((x) => [x.ym, x]))
    const out: { i: number; ym: string; planned: number | null; actual: number | null; band: [number, number] | null; pct: number | null }[] = []
    for (let i = from; i <= to; i++) {
      const ym = indexToYm(i)
      const p = planByYm.get(ym)
      const v = actualByYm.get(ym)
      const b = band.get(ym)
      const place = v !== undefined && model.range ? placeInRange(model.range.range, model.range.start, ym, v) : null
      out.push({
        i, ym, planned: p === undefined ? null : conv(p), actual: v === undefined ? null : conv(v),
        band: b ? [conv(b.low), conv(b.high)] : null, pct: place ? (place.below10 ? -1 : place.above90 ? 101 : Math.round(place.pct)) : null,
      })
    }
    return { rows: out, from, to }
  }, [tk, model.range, conv])
  const goalLines = model.progress.filter((g) => g.progress.target !== null && g.progress.reachedAt === null)
  const today = ymToIndex(thisMonth())
  // Ticks at each January (or every other year on long ranges).
  const ticks: number[] = []
  const years = (data.to - data.from) / 12
  for (let i = data.from; i <= data.to; i++) if (i % 12 === 0 && (years < 8 || (i / 12) % 2 === 0)) ticks.push(i)
  const monthLabel = (i: number) => fmtYm(indexToYm(i))
  return (
    <div className="h-72 -ml-2">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data.rows} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="g-track" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={C.ember} stopOpacity={0.22} /><stop offset="100%" stopColor={C.ember} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={k.grid} />
          <XAxis dataKey="i" type="number" domain={[data.from, data.to]} ticks={ticks} stroke={C.axis} tick={{ fill: C.axis, fontSize: 12 }}
            tickLine={false} axisLine={false} tickFormatter={(i: number) => String(Math.floor(i / 12))} />
          <YAxis stroke={C.axis} tick={{ fill: C.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={Y_AXIS} tickFormatter={(v) => compact(v)} domain={['auto', 'auto']} />
          {today >= data.from && today <= data.to && (
            <ReferenceLine x={today} stroke={k.zero} strokeDasharray="2 4" label={{ value: t('track.chart.today'), fill: C.axis, fontSize: 12, position: 'insideTopLeft' }} />
          )}
          {model.range && <Area dataKey="band" stroke="none" fill={C.violet} fillOpacity={0.12} isAnimationActive={false} connectNulls />}
          {goalLines.map(({ goal, progress }) => (
            <ReferenceLine key={goal.id} y={conv(progress.target!)} stroke={C.blue} strokeOpacity={0.55} strokeDasharray="6 4" ifOverflow="hidden"
              label={{ value: goal.name, fill: C.axis, fontSize: 12, position: 'insideBottomRight' }} />
          ))}
          <Area dataKey="planned" stroke={C.ember} strokeWidth={2} strokeDasharray="5 4" fill="url(#g-track)" dot={false} isAnimationActive={false} connectNulls />
          <Line dataKey="actual" stroke={C.blue} strokeWidth={2.5} connectNulls isAnimationActive={false}
            dot={{ r: 4.5, fill: C.blue, stroke: k.surface, strokeWidth: 2 }} activeDot={{ r: 6, fill: '#fff', stroke: C.blue, strokeWidth: 3 }} />
          <Tooltip
            cursor={{ stroke: k.cursor }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const p = payload[0].payload as (typeof data.rows)[number]
              const diff = p.actual !== null && p.planned !== null ? p.actual - p.planned : null
              return (
                <div className="rounded-2xl border border-fg/10 bg-ink-850/95 px-3.5 py-3 shadow-2xl backdrop-blur-md min-w-44 text-sm space-y-1">
                  <div className="mb-1.5 font-semibold text-ink-100">{t('chart.end_of', { date: monthLabel(p.i) })}</div>
                  {p.planned !== null && <div className="flex justify-between gap-4"><span className="text-ink-300">{t('track.chart.plan')}</span><span className="tnum">{compactMoney(p.planned, symbol)}</span></div>}
                  {p.actual !== null && <div className="flex justify-between gap-4"><span className="text-ink-300">{t('track.chart.actual')}</span><span className="tnum">{compactMoney(p.actual, symbol)}</span></div>}
                  {p.pct !== null && <div className="flex justify-between gap-4"><span className="text-ink-300">{t('track.chart.range')}</span><span className="tnum">{p.pct < 0 ? t('track.chart.below_range') : p.pct > 100 ? t('track.chart.above_range') : t('track.chart.percentile', { count: p.pct })}</span></div>}
                  {diff !== null && <div className="flex justify-between gap-4 border-t border-fg/10 pt-1"><span className="text-ink-300">{t('track.chart.difference')}</span>
                    <span className={cx('tnum', diff >= 0 ? 'text-emerald-300' : 'text-red-300')}>{diff >= 0 ? '+' : '−'}{compactMoney(Math.abs(diff), symbol)}</span></div>}
                </div>
              )
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

function Delta({ value, pctValue }: { value: number | null; pctValue?: number | null }) {
  const { money } = useMoney()
  if (value === null) return <span className="text-ink-500">–</span>
  const tone = toneOf(pctValue ?? (value >= 0 ? 0 : -1))
  const Icon = Math.abs(value) < 0.5 ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className={cx('inline-flex items-center gap-1 tnum', tone === 'good' ? 'text-emerald-300' : tone === 'warning' ? 'text-amber-300' : 'text-red-300')}>
      <Icon className="size-3.5" />{money(Math.abs(value), { compact: true })}
      {pctValue !== undefined && pctValue !== null && <span className="text-sm opacity-80">{pct(Math.abs(pctValue))}</span>}
    </span>
  )
}

/** Delete a check-in, with an Undo in the notice. */
function removeCheckIn(a: Actual) {
  deleteActual(a.id)
  notify(t('track.deleted', { date: fmtYm(a.date) }), { undo: true })
}

function CheckInTable({ rows, model, onEdit, onRebase }: { rows: CheckInRow[]; model: TrackModel; onEdit: (a: Actual) => void; onRebase: (r: CheckInRow) => void }) {
  const { money } = useMoney()
  const access = useGoalsAccess()
  const r = useActive()
  // What moved between each check-in and the one before it, read from the plan as it is now.
  const moved = useMemo(() => {
    const out = new Map<string, Moved>()
    if (!access.on) return out
    const own = model.own.rows // newest first
    own.forEach((row, i) => { const before = own[i + 1]; const m = before && whatMoved(r, before, row); if (m) out.set(row.actual.id, m) })
    return out
  }, [access.on, model.own, r])
  const [askId, setAskId] = useState<string | null>(null)
  const viewOnly = useViewOnly()
  return (
    <Card title={<span className="flex items-center gap-2"><History className="size-4 text-ink-400" />{t('track.table.title')}</span>} subtitle={t('track.table.subtitle')}>
      <ul className="divide-y divide-fg/[0.05]">
        {rows.map((x) => {
          const spendDiff = x.spend !== null && x.plannedSpend !== null ? x.plannedSpend - x.spend : null
          if (askId === x.actual.id) {
            return (
              <li key={x.actual.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <p className="text-sm text-ink-100">{rich(t('track.table.confirm_delete', { date: fmtYm(x.actual.date), amount: money(x.value, { compact: true }) }), { em: 'not-italic font-bold' })} <span className="text-ink-400">{t('track.table.can_undo')}</span></p>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setAskId(null)}>{t('common.cancel')}</Button>
                  <Button variant="danger" size="sm" onClick={() => { removeCheckIn(x.actual); setAskId(null) }}><Trash2 className="size-3.5" />{t('common.delete')}</Button>
                </div>
              </li>
            )
          }
          return (
            <li key={x.actual.id} className="group flex items-center gap-3 py-3">
              <button type="button" onClick={() => onEdit(x.actual)} disabled={viewOnly} className="grid min-w-0 flex-1 grid-cols-[3.5rem_1fr_auto] items-center gap-3 rounded-xl px-1 text-start hover:bg-fg/[0.03] sm:grid-cols-[3.5rem_1fr_9rem_9rem]">
                <div className="text-center">
                  <div className="text-xs uppercase text-ink-400">{monthShort(x.actual.date)}</div>
                  <div className="font-display text-lg leading-none tnum">{x.actual.date.slice(0, 4)}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-sm tnum text-ink-100">{money(x.value)}</div>
                  <div className="truncate text-sm text-ink-400">
                    {x.planned !== null ? t('track.table.plan', { amount: money(x.planned, { compact: true }) }) : x.where === 'before' ? t('track.table.before_plan') : t('track.table.outside_plan')}
                    {x.actual.note && <> · {x.actual.note}</>}
                  </div>
                  {moved.get(x.actual.id) && <MovedLine m={moved.get(x.actual.id)!} />}
                </div>
                <div className="text-end text-sm"><Delta value={x.diff} pctValue={x.diffPct} /><div className="text-xs text-ink-500 sm:hidden">{t('track.table.vs_plan')}</div></div>
                <div className="hidden text-end text-sm sm:block">
                  {x.spend !== null ? (
                    <>
                      <div className="text-ink-200 tnum">{t('track.table.spent', { amount: money(x.spend, { compact: true }) })}</div>
                      {spendDiff !== null && <div className={cx('tnum', spendDiff >= 0 ? 'text-emerald-300' : 'text-amber-300')}>{spendDiff >= 0 ? t('track.table.under_by', { amount: money(spendDiff, { compact: true }) }) : t('track.table.over_by', { amount: money(-spendDiff, { compact: true }) })}</div>}
                    </>
                  ) : <span className="text-ink-500">{t('track.table.no_spending')}</span>}
                </div>
              </button>
              {!viewOnly && <><button type="button" title={t('track.table.rebase_this')} aria-label={t('track.table.rebase_this')} onClick={() => onRebase(x)}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-fg/[0.07] hover:text-ink-100">
                <RotateCcw className="size-3.5" />
              </button>
              <button type="button" title={t('track.table.delete_this')} aria-label={t('track.table.delete_this')} onClick={() => setAskId(x.actual.id)}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-red-400/10 hover:text-red-300">
                <Trash2 className="size-3.5" />
              </button></>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

/** The change since the check-in before, in three parts that add up to it. */
function MovedLine({ m }: { m: Moved }) {
  const { money } = useMoney()
  const f = (v: number) => money(v, { compact: true, sign: true })
  return (
    <div className="mt-0.5 text-sm text-ink-400" title={t('track.moved.title')}>
      {t('track.moved.line', { flows: f(m.plannedFlows), growth: f(m.expectedGrowth), other: f(m.other) })}
    </div>
  )
}

function CheckInSheet({ value, isNew, onClose }: { value: Actual; isNew: boolean; onClose: () => void }) {
  const actuals = useStore((s) => s.ws.actuals) ?? NO_ACTUALS
  const [d, setD] = useState(value)
  const [spendOn, setSpendOn] = useState(value.spending !== undefined)
  const clash = actuals.find((x) => x.date === d.date && x.id !== d.id)
  const [ask, setAsk] = useState(false)
  const save = () => {
    const out: Actual = { id: d.id, date: d.date, netWorth: Math.max(0, d.netWorth), currency: d.currency }
    if (spendOn && d.spending !== undefined) out.spending = Math.max(0, d.spending)
    if (d.note?.trim()) out.note = d.note.trim()
    saveActual(out)
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={isNew ? t('track.sheet.new_title') : t('track.sheet.edit_title')}
      footer={
        <div className="flex w-full items-center gap-2">
          {!isNew && (ask
            ? <Button variant="danger" onClick={() => { removeCheckIn(value); onClose() }}><Trash2 className="size-4" />{t('track.sheet.really_delete')}</Button>
            : <Button variant="ghost" className="text-red-300" onClick={() => setAsk(true)}><Trash2 className="size-4" />{t('common.delete')}</Button>)}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={d.netWorth <= 0}>{t('common.save')}</Button>
        </div>
      }>
      <div className="space-y-4">
        <Field label={t('track.sheet.month')} info={t('track.sheet.month_info')}>
          <MonthInput value={d.date} onChange={(date) => date && setD({ ...d, date })} />
        </Field>
        {clash && <p className="-mt-2 text-sm text-amber-300">{t('track.sheet.clash', { date: fmtYm(d.date) })}</p>}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field label={t('track.sheet.own')} info={t('track.sheet.own_info')}>
            <NumberInput value={d.netWorth} onChange={(netWorth) => setD({ ...d, netWorth })} />
          </Field>
          <Field label={t('track.sheet.currency')} info={t('track.sheet.currency_info')}>
            <CurrencySelect value={d.currency} onChange={(currency: Currency) => setD({ ...d, currency })} />
          </Field>
        </div>
        <div className="rounded-2xl border border-fg/[0.07] p-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[#e76624]" checked={spendOn} onChange={(e) => { setSpendOn(e.target.checked); if (e.target.checked && d.spending === undefined) setD({ ...d, spending: 0 }) }} />
            {t('track.sheet.spend')}
            <InfoTip text={t('track.sheet.spend_info')} />
          </label>
          {spendOn && <NumberInput className="mt-3" value={d.spending ?? 0} onChange={(spending) => setD({ ...d, spending })} />}
        </div>
        <Field label={t('track.sheet.note')} info={t('track.sheet.note_info')}>
          <TextInput value={d.note ?? ''} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder={t('track.sheet.optional')} maxLength={120} />
        </Field>
      </div>
    </Sheet>
  )
}

function RebaseSheet({ row, model, onClose }: { row: CheckInRow; model: TrackModel; onClose: () => void }) {
  const r = useActive()
  const access = useGoalsAccess()
  const keepPlan = useKeepPlan(model)
  const [keep, setKeep] = useState(true)
  const scenarios = useStore((s) => s.ws.scenarios)
  const { money } = useMoney()
  const root = r.chain[0]
  const forks = scenarios.filter((s) => s.id !== root.id && isDescendant(scenarios, s.id, root.id))
  const overriding = forks.filter((s) => s.assumptions.startDate !== undefined || s.assumptions.startAssets !== undefined)
  const start = monthAfter(row.actual.date)
  const amount = toBase(row.actual.netWorth, row.actual.currency, r.assumptions)
  const rootA = root.assumptions
  return (
    <Sheet open onClose={onClose} title={t('track.rebase.title')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => { rebaseFromActual(r.scenario.id, start, amount, access.canMake && keep && keepPlan ? keepPlan() : undefined); onClose(); notify(t('track.rebase.done', { date: fmtYm(start) }), { undo: true }) }}><RotateCcw className="size-4" />{t('track.rebase.button')}</Button></>}>
      <p className="text-sm text-ink-200">{rich(t('track.rebase.text'), { slots: { name: <b>{root.name}</b> } })}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-fg/[0.07] p-3">
          <div className="text-xs uppercase tracking-wider text-ink-400">{t('track.rebase.now')}</div>
          <div className="mt-1 text-sm">{t('track.rebase.starts', { date: rootA.startDate ? fmtYm(rootA.startDate) : '—' })}</div>
          <div className="font-display text-xl tnum">{rootA.startAssets !== undefined ? money(rootA.startAssets, { compact: true }) : '—'}</div>
        </div>
        <div className="rounded-2xl border border-ember-500/40 bg-ember-500/[0.06] p-3">
          <div className="text-xs uppercase tracking-wider text-ember-300">{t('track.rebase.after')}</div>
          <div className="mt-1 text-sm">{t('track.rebase.starts', { date: fmtYm(start) })}</div>
          <div className="font-display text-xl tnum">{money(amount, { compact: true })}</div>
        </div>
      </div>
      <ul className="mt-4 space-y-1.5 text-sm text-ink-400">
        <li>• {t('track.rebase.drop_out', { date: fmtYm(start) })}</li>
        <li>• {forks.length ? t('track.rebase.forks', { count: forks.length }) : t('track.rebase.no_forks')}
          {overriding.length > 0 && ` ${t('track.rebase.overriding', { count: overriding.length, names: list(overriding.map((s) => t('track.rebase.quoted', { name: s.name }))) })}`}</li>
        <li>• {t('track.rebase.undo')}</li>
      </ul>
      {access.canMake && (
        <div className="mt-4 rounded-2xl border border-fg/[0.07] p-3">
          <Toggle checked={keep && !!keepPlan} onChange={setKeep} label={<span>{t('track.rebase.keep')}</span>} />
          <p className="mt-1.5 text-sm text-ink-400">{keepPlan ? t('track.rebase.keep_info') : t('track.rebase.keep_wait')}</p>
        </div>
      )}
    </Sheet>
  )
}

function isDescendant(all: { id: string; parentId: string | null }[], id: string, ancestor: string) {
  const byId = new Map(all.map((s) => [s.id, s]))
  let cur = byId.get(id)
  const seen = new Set<string>()
  while (cur?.parentId && !seen.has(cur.id)) {
    if (cur.parentId === ancestor) return true
    seen.add(cur.id)
    cur = byId.get(cur.parentId)
  }
  return false
}
