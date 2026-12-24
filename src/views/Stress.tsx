import { useMemo, useState } from 'react'
import { untested } from '../engine/score.ts'
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CheckCircle2, GitBranch } from 'lucide-react'
import { useActive } from '../state/derived.ts'
import { useAnalysis } from '../state/analysis.ts'
import { useViewOnly } from '../state/store.ts'
import { forkWithPatch } from '../state/forks.ts'
import { CONCENTRATED_SHOCK, SHOCKS, historicalReplays, historyVsPlan, lastsText, shock, type Replay, type ShockKind } from '../engine/stress.ts'
import { concentratedShare } from '../engine/composition.ts'
import { simulate } from '../engine/simulate.ts'
import { historySource } from '../engine/history.ts'
import { compact, pct, useMoney, compactMoney } from '../lib/format.ts'
import { C, Y_AXIS, useChart, Legend } from '../components/charts.tsx'
import { Button, Card, InfoTip, Toggle, cx } from '../components/ui.tsx'
import { rich } from '../lib/rich.tsx'
import { t } from '../i18n.ts'

type Selection = { type: 'replay'; start: number } | { type: 'shock'; kind: ShockKind } | null

const axis = { stroke: C.axis, tick: { fill: C.axis, fontSize: 12 }, tickLine: false, axisLine: false } as const

export function Stress() {
  const viewOnly = useViewOnly()
  const k = useChart()
  const r = useActive()
  const { money, conv, symbol } = useMoney()
  const an = useAnalysis(r)
  const [withInflation, setWithInflation] = useState(false)
  const [sel, setSel] = useState<Selection>(null)
  const a = r.assumptions
  const sum = useMemo(() => historicalReplays(r, { withInflation }), [r, withInflation])
  const base = useMemo(() => simulate(r, { lean: true }), [r])
  const shocks = useMemo(() => [...SHOCKS, ...(concentratedShare(r.estimate) > 0.02 ? [CONCENTRATED_SHOCK] : [])].map((s) => ({ ...s, res: shock(r, s.kind) })), [r])

  const replay = sel?.type === 'replay' ? sum.replays.find((x) => x.start === sel.start) : undefined
  const shockSel = sel?.type === 'shock' ? shocks.find((s) => s.kind === sel.kind) : undefined
  const overlayLabel = replay ? t('stress.chart.starting_in', { year: String(replay.start) }) : shockSel?.title

  const chart = useMemo(() => {
    const years = base.years
    const over = replay ? replay.path : shockSel ? shockSel.res.sim.years.map((y) => y.end) : null
    const n = Math.max(years.length, over?.length ?? 0, 1)
    const startYear = years[0]?.year ?? Number(a.startDate.slice(0, 4))
    return Array.from({ length: n }, (_, i) => ({
      year: startYear + i,
      plan: years[i] ? conv(Math.max(0, years[i].end)) : null,
      path: over && over[i] !== undefined ? conv(Math.max(0, over[i])) : null,
      ret: replay ? Math.round((replay.returns[i] ?? 0) * 1000) / 10 : null,
      known: replay ? i < replay.dataYears : true,
    }))
  }, [base, replay, shockSel, conv, a.startDate])

  const hvp = useMemo(() => historyVsPlan(r), [r])
  // Worth explaining only when the two answers clearly disagree and the returns differ enough to be the reason.
  const gap = sum.counted > 0 && Math.abs(sum.survived / sum.counted - an.mc.success) >= 0.15 && Math.abs(hvp.historyReal - hvp.planReal) >= 0.005
  const gapParams = { overview: pct(an.mc.success, 0), stocks: pct(hvp.equityShare, 0), history: pct(hvp.historyReal), plan: pct(hvp.planReal) }
  const survives = (x: Replay) => (x.lasts ? t('stress.table.lasts_beyond', { age: a.horizonAge }) : t('stress.table.lasts_to', { age: x.depletedAge ?? '' }))
  return (
    <div className="space-y-4 sm:space-y-5">
      <Card title={t('stress.replays.title')} subtitle={t('stress.replays.subtitle')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-display text-2xl leading-tight">
              {rich(t('stress.replays.survives', { survived: sum.survived, counted: sum.counted }), { em: 'not-italic font-bold ember-text' })}
              <span className="text-ink-300"> ({sum.counted ? pct(sum.survived / sum.counted, 0) : '—'})</span>
            </p>
            {gap && <p className="mt-2 max-w-2xl text-sm text-ink-200">
              {rich(hvp.planReal < hvp.historyReal ? t('stress.gap.text_cautious', gapParams) : t('stress.gap.text', gapParams), { em: 'not-italic font-bold' })}
            </p>}
            <p className="mt-1 max-w-xl text-sm text-ink-400">
              {!gap && !untested(an.sim, an.mc.success) && <>{t('stress.replays.overview_says', { pct: pct(an.mc.success, 0) })} </>}{t('stress.replays.note', { count: Math.min(30, Math.ceil(an.sim.years.length)) })}
            </p>
          </div>
          <span className="flex items-center gap-1.5">
            <Toggle checked={withInflation} onChange={setWithInflation} label={<span className="text-sm">{t('stress.replays.inflation')}</span>} />
            <InfoTip text={t('stress.replays.inflation_info')} />
          </span>
        </div>

        <div className="mt-4">
          <Legend items={[{ label: t('stress.chart.expected'), color: C.ember }, ...(overlayLabel ? [{ label: overlayLabel, color: C.violet }] : [])]} />
          <div className="-ml-2 mt-2 h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chart} margin={{ top: 6, right: 8, bottom: 0, left: 0 }} syncId="stress">
                <CartesianGrid vertical={false} stroke={k.grid} />
                <XAxis dataKey="year" {...axis} minTickGap={24} hide />
                <YAxis {...axis} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
                <ReferenceLine y={0} stroke={k.zero} />
                <Line dataKey="plan" stroke={C.ember} strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Line dataKey="path" stroke={C.violet} strokeWidth={2.4} dot={false} isAnimationActive={false} connectNulls={false} />
                <Tooltip content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const p = payload[0].payload as (typeof chart)[number]
                  return (
                    <div className="rounded-xl border border-fg/10 bg-ink-900/95 px-3 py-2 text-sm shadow-xl">
                      <div className="mb-1 font-medium">{p.year}</div>
                      {p.plan !== null && <div className="text-ink-300">{t('stress.chart.plan')} <b className="text-ink-100">{compactMoney(p.plan, symbol)}</b></div>}
                      {p.path !== null && <div className="text-ink-300">{overlayLabel} <b className="text-ink-100">{compactMoney(p.path, symbol)}</b></div>}
                    </div>
                  )
                }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {replay && (
            <div className="-ml-2 h-24 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} syncId="stress">
                  <CartesianGrid vertical={false} stroke={k.grid} />
                  <XAxis dataKey="year" {...axis} minTickGap={24} />
                  <YAxis {...axis} width={Y_AXIS} tickFormatter={(v) => pct(v / 100, 0)} />
                  <ReferenceLine y={0} stroke={k.zero} />
                  <Bar dataKey="ret" isAnimationActive={false} maxBarSize={10}
                    shape={(props: unknown) => {
                      const p = props as { x: number; y: number; width: number; height: number; payload: { ret: number; known: boolean } }
                      return <rect x={p.x} y={p.height < 0 ? p.y + p.height : p.y} width={p.width} height={Math.abs(p.height)} rx={2}
                        fill={p.payload.ret >= 0 ? C.inflow : C.outflow} opacity={p.payload.known ? 1 : 0.3} />
                    }} />
                </BarChart>
              </ResponsiveContainer>
              <p className="-mt-1 ms-2 text-xs text-ink-500">{t('stress.chart.returns_note')}</p>
            </div>
          )}
        </div>

        <div className="mt-4 max-h-96 overflow-auto rounded-2xl border border-fg/[0.06]">
          <table className="w-full min-w-[34rem] whitespace-nowrap text-sm">
            <thead className="sticky top-0 bg-ink-900 text-xs uppercase tracking-wider text-ink-400">
              <tr className="[&>th]:text-start"><th className="px-3 py-2 font-medium max-sm:sticky max-sm:start-0 max-sm:bg-ink-900">{t('stress.table.started_in')}</th><th className="px-3 font-medium">{t('stress.table.lasts')}</th><th className="px-3 font-medium">{t('stress.table.lowest')}</th><th className="px-3 font-medium">{t('stress.table.at_age', { age: a.horizonAge })}</th></tr>
            </thead>
            <tbody className="divide-y divide-fg/[0.04]">
              {sum.replays.map((x) => (
                <tr key={x.start} onClick={() => setSel(sel?.type === 'replay' && sel.start === x.start ? null : { type: 'replay', start: x.start })}
                  className={cx('cursor-pointer hover:bg-fg/[0.04]', x.partial && 'text-ink-400', sel?.type === 'replay' && sel.start === x.start && 'bg-ember-500/10')}>
                  <td className="px-3 py-2 max-sm:sticky max-sm:start-0 max-sm:max-w-40 max-sm:whitespace-normal max-sm:bg-ink-900">
                    <span className="tnum font-medium text-ink-100">{x.start}</span>
                    {x.label && <span className="ms-2 text-sm text-ink-300">{x.label}</span>}
                    {x.partial && <span className="ms-2 rounded bg-fg/[0.06] px-1.5 py-0.5 text-xs">{t('stress.table.partial', { count: x.dataYears })}</span>}
                  </td>
                  <td className="px-3"><span className={cx('inline-flex items-center gap-1', x.lasts ? 'text-emerald-300' : 'text-red-300')}>
                    {x.lasts ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}{survives(x)}</span></td>
                  <td className="px-3 tnum">{x.trough.pct === 0 ? '—' : t('stress.table.trough', { pct: pct(x.trough.pct, 0), age: x.trough.age })}</td>
                  <td className="px-3 tnum">{money(Math.max(0, x.endReal), { compact: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm text-ink-500">
          {historySource()} {t('stress.replays.source_note', { share: pct(a.equityShare ?? Math.min(1, a.volatility / 0.17), 0), age: a.horizonAge, currency: a.baseCurrency })}
        </p>
      </Card>

      <Card title={t('stress.shocks.title')} subtitle={t('stress.shocks.subtitle')}>
        <div className="grid gap-3 sm:grid-cols-2">
          {shocks.map((s) => {
            const on = sel?.type === 'shock' && sel.kind === s.kind
            const lasts = lastsText(s.res.sim, s.res.plan.assumptions.horizonAge)
            const bad = s.res.sim.depletedAt !== null
            return (
              <div key={s.kind} className={cx('glass rounded-2xl p-4 transition', on && 'ring-2 ring-ember-500/70')}>
                <button type="button" onClick={() => setSel(on ? null : { type: 'shock', kind: s.kind })} className="block w-full text-start">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{s.title}</span>
                    <span className={cx('text-sm font-medium', bad ? 'text-red-300' : 'text-emerald-300')}>{t('stress.shocks.lasts', { when: lasts })}</span>
                  </div>
                  <p className="mt-1 text-sm text-ink-400">{s.desc}</p>
                  <p className="mt-2 text-sm text-ink-300">{rich(t('stress.shocks.at_age', {
                  age: s.res.plan.assumptions.horizonAge, amount: money(Math.max(0, s.res.sim.endReal), { compact: true }), plan: money(Math.max(0, base.endReal), { compact: true }),
                }), { em: 'not-italic font-bold text-ink-100' })}</p>
                </button>
                {s.kind === 'live100' && !viewOnly && (
                  <Button variant="subtle" size="sm" className="mt-3" onClick={() => forkWithPatch(r, { assumptions: { horizonAge: s.res.plan.assumptions.horizonAge } }, t('stress.shocks.fork_name', { name: r.scenario.name, age: s.res.plan.assumptions.horizonAge }))}>
                    <GitBranch className="size-3.5" />{t('stress.shocks.save')}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
        <p className="mt-3 text-sm text-ink-500">{t('stress.shocks.note')}</p>
      </Card>
    </div>
  )
}
