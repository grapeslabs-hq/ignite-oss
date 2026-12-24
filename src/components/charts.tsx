import { useMemo, type ReactNode } from 'react'
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell,
} from 'recharts'
import type { SimResult } from '../engine/simulate.ts'
import { rich } from '../lib/rich.tsx'
import type { MonteCarloResult } from '../engine/montecarlo.ts'
import { compact, fmtYm, monthShort, pct, compactMoney } from '../lib/format.ts'
import { t } from '../i18n.ts'
import { useLight } from '../lib/scheme.ts'

export const C = {
  axis: 'var(--ink-400)', // chart labels: the text grey, so it follows the scheme
  text: '#cdc8e0',
  ember: '#e76624',
  blue: '#338ced',
  aqua: '#00a888',
  yellow: '#d28e05',
  magenta: '#e24d8b',
  violet: '#9887ef',
  inflow: '#2fc58f',
  outflow: '#f0716b',
  critical: '#dc3c3d',
}

/** The chart colours that follow the light or dark scheme: grid and zero lines, the hover cursor, outlines in the card's colour. */
const SCHEME = {
  dark: { grid: 'rgba(255,255,255,0.06)', zero: 'rgba(255,255,255,0.2)', cursor: 'rgba(255,255,255,0.25)', cursorFill: 'rgba(255,255,255,0.04)', surface: '#13111c', fire: '#fde047', runsOut: '#fca5a5' },
  light: { grid: 'rgba(29,25,48,0.08)', zero: 'rgba(29,25,48,0.25)', cursor: 'rgba(29,25,48,0.3)', cursorFill: 'rgba(29,25,48,0.05)', surface: '#ffffff', fire: '#b45309', runsOut: '#dc2626' },
} as const
export const useChart = () => SCHEME[useLight() ? 'light' : 'dark']

/** Fixed category → color mapping (color follows the entity, never its rank). */
const CATEGORY_ORDER = ['Housing', 'Food', 'Travel', 'Lifestyle', 'Health', 'Tech', 'Transport', 'Misc']
const PALETTE = ['#e76624', '#338ced', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
export const categoryColor = (c: string) => {
  const i = CATEGORY_ORDER.indexOf(c)
  return i >= 0 ? PALETTE[i] : '#7a7399'
}
export const CATEGORIES = [...CATEGORY_ORDER, 'Taxes', 'Income', 'Other']

type Conv = (v: number) => number

function TooltipShell({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-fg/10 bg-ink-850/95 px-3.5 py-3 shadow-2xl backdrop-blur-md min-w-44">
      <div className="mb-2 text-sm font-semibold text-ink-100">{title}</div>
      <div className="space-y-1">{children}</div>
    </div>
  )
}
function Row({ color, label, value, dashed }: { color?: string; label: string; value: string; dashed?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="flex items-center gap-1.5 text-ink-300">
        {color && <span className={dashed ? 'w-3 border-t-2 border-dashed' : 'size-2 rounded-full'} style={dashed ? { borderColor: color } : { background: color }} />}
        {label}
      </span>
      <span className="tnum text-ink-100">{value}</span>
    </div>
  )
}

/** Room for the longest amount on an axis at 12px ("10,5 Mio." in German). */
export const Y_AXIS = 62

/** Points are ends of years; the one before the first year is the start of the plan. */
export const yearTick = (firstYear: number) => (v: number) => (v < firstYear ? t('chart.wealth.start') : String(v))

const axisProps = {
  stroke: C.axis, tick: { fill: C.axis, fontSize: 12 }, tickLine: false, axisLine: false,
} as const

export function WealthChart({
  sim, mc, real, conv, symbol, fireLine, birthYear, height = 340, showBands = true,
}: {
  sim: SimResult; mc: MonteCarloResult; real: boolean; conv: Conv; symbol: string
  fireLine?: number; birthYear: number; height?: number; showBands?: boolean
}) {
  const k = useChart()
  const data = useMemo(() => {
    const first = sim.years[0]
    const pts = [{
      year: first.year - 1, age: first.age, first: true, label: String(first.year), value: conv(first.start),
      band: [conv(first.start), conv(first.start)] as [number, number],
      inner: [conv(first.start), conv(first.start)] as [number, number], median: conv(first.start),
    }]
    sim.years.forEach((y, i) => {
      const b = mc.bands[i]
      pts.push({
        year: y.year, age: y.age, first: false, label: String(y.year), value: conv(Math.max(0, real ? y.endReal : y.end)),
        band: b ? [conv(b.p10), conv(b.p90)] : [0, 0],
        inner: b ? [conv(b.p25), conv(b.p75)] : [0, 0],
        median: b ? conv(b.p50) : 0,
      })
    })
    return pts
  }, [sim, mc, real, conv])

  const depletedYear = sim.depletedAt ? Number(sim.depletedAt.slice(0, 4)) : null

  return (
    <div style={{ height }} className="w-full -ml-2">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="g-main" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={C.ember} stopOpacity={0.45} />
              <stop offset="100%" stopColor={C.ember} stopOpacity={0} />
            </linearGradient>
            <linearGradient id="g-stroke" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#fde047" />
              <stop offset="50%" stopColor="#fb923c" />
              <stop offset="100%" stopColor="#e76624" />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={k.grid} />
          <XAxis dataKey="year" {...axisProps} minTickGap={28} tickFormatter={yearTick(sim.years[0].year)} />
          <YAxis {...axisProps} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
          {showBands && <Area dataKey="band" stroke="none" fill={C.violet} fillOpacity={0.12} isAnimationActive={false} />}
          {showBands && <Area dataKey="inner" stroke="none" fill={C.violet} fillOpacity={0.18} isAnimationActive={false} />}
          {showBands && <Line dataKey="median" stroke={C.violet} strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={false} />}
          <Area dataKey="value" stroke="url(#g-stroke)" strokeWidth={2.5} fill="url(#g-main)" dot={false}
            activeDot={{ r: 5, fill: '#fff', stroke: C.ember, strokeWidth: 3 }} animationDuration={700} />
          {fireLine !== undefined && real && (
            <ReferenceLine y={conv(fireLine)} stroke={k.fire} strokeOpacity={0.5} strokeDasharray="2 4"
              label={{ value: t('chart.wealth.fire_number'), fill: k.fire, fontSize: 12, position: 'insideTopLeft', opacity: 0.7 }} />
          )}
          {depletedYear && (
            <ReferenceLine x={depletedYear} stroke={C.critical} strokeDasharray="3 3"
              label={{ value: t('chart.wealth.runs_out', { age: depletedYear - birthYear }), fill: k.runsOut, fontSize: 12, position: 'insideTopRight' }} />
          )}
          <Tooltip
            cursor={{ stroke: k.cursor, strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const p = payload[0].payload as (typeof data)[number]
              return (
                <TooltipShell title={<>{p.first ? t('chart.wealth.start') : t('chart.end_of', { date: p.label })} <span className="text-ink-400 font-normal">· {t('chart.age', { age: p.age })}</span></>}>
                  <Row color={C.ember} label={real ? t('chart.wealth.projected_real') : t('chart.wealth.projected')} value={compactMoney(p.value, symbol)} />
                  {showBands && <Row color={C.violet} dashed label={t('chart.wealth.mc_median')} value={compactMoney(p.median, symbol)} />}
                  {showBands && <Row label={t('chart.wealth.likely_range')} value={t('chart.range', { low: compact(p.band[0]), high: compact(p.band[1]) })} />}
                </TooltipShell>
              )
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export function AnnualFlowChart({ sim, conv, symbol, height = 260 }: { sim: SimResult; conv: Conv; symbol: string; height?: number }) {
  const k = useChart()
  const data = sim.years.map((y) => ({
    year: y.year,
    gains: conv(y.gain),
    income: conv(y.recurringIncome),
    oneIn: conv(y.oneOffIn),
    spend: -conv(y.recurringExpense - y.recurringTax),
    taxes: -conv(y.recurringTax + y.oneOffTax),
    oneOut: -conv(y.oneOffOut - y.oneOffTax),
  }))
  // Stack order (from zero outwards) keeps validated-adjacent colours next to each other.
  const series = [
    { key: 'gains', label: t('chart.flow.gains'), color: C.blue },
    { key: 'income', label: t('chart.flow.income'), color: C.aqua },
    { key: 'oneIn', label: t('chart.flow.one_in'), color: C.yellow },
    { key: 'spend', label: t('chart.flow.spend'), color: C.ember },
    { key: 'taxes', label: t('chart.flow.taxes'), color: C.violet },
    { key: 'oneOut', label: t('chart.flow.one_out'), color: C.magenta },
  ] as const
  // Legend reads top-to-bottom like the bars.
  const legendOrder = [series[2], series[1], series[0], series[3], series[4], series[5]]
  return (
    <div>
      <Legend items={legendOrder.map((s) => ({ label: s.label, color: s.color }))} />
      <div style={{ height }} className="w-full -ml-2 mt-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} stackOffset="sign" margin={{ top: 6, right: 8, bottom: 0, left: 0 }} barCategoryGap="18%">
            <CartesianGrid vertical={false} stroke={k.grid} />
            <XAxis dataKey="year" {...axisProps} minTickGap={24} />
            <YAxis {...axisProps} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
            <ReferenceLine y={0} stroke={k.zero} />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} stackId="a" fill={s.color} stroke={k.surface} strokeWidth={1} maxBarSize={22} isAnimationActive={false} />
            ))}
            <Tooltip
              cursor={{ fill: k.cursorFill }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const p = payload[0].payload as (typeof data)[number]
                const net = p.gains + p.income + p.oneIn + p.spend + p.taxes + p.oneOut
                return (
                  <TooltipShell title={p.year}>
                    {legendOrder.map((s) => p[s.key] !== 0 && <Row key={s.key} color={s.color} label={s.label} value={compactMoney(p[s.key], symbol)} />)}
                    <div className="mt-1.5 border-t border-fg/10 pt-1.5"><Row label={t('chart.flow.net')} value={(net >= 0 ? '+' : '') + compactMoney(net, symbol)} /></div>
                  </TooltipShell>
                )
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function RunwayChart({ sim, conv, symbol, months = 24 }: { sim: SimResult; conv: Conv; symbol: string; months?: number }) {
  const k = useChart()
  const rows = sim.months.slice(0, months)
  const start = sim.years[0]?.start ?? 0
  const data = rows.map((m) => {
    const net = m.income - m.expense + m.oneOffNet
    return { ym: m.ym, label: fmtYm(m.ym), balance: conv(m.balance), net: conv(net), pctOfStart: start ? m.balance / start : 1 }
  })
  const min = Math.min(...data.map((d) => d.balance))
  const max = Math.max(...data.map((d) => d.balance))
  const pad = (max - min) * 0.15 || max * 0.02
  const tick = (ym: string) => { const [y, m] = ym.split('-'); return m === '01' ? y : monthShort(ym) }
  const tip = ({ active, payload }: { active?: boolean; payload?: readonly { payload?: unknown }[] }) => {
    if (!active || !payload?.length) return null
    const p = payload[0].payload as (typeof data)[number]
    return (
      <TooltipShell title={p.label}>
        <Row color={C.ember} label={t('chart.runway.balance')} value={compactMoney(p.balance, symbol)} />
        <Row color={p.net >= 0 ? C.inflow : C.outflow} label={t('chart.runway.net')} value={(p.net >= 0 ? '+' : '') + compactMoney(p.net, symbol)} />
        <Row label={t('chart.runway.vs_start')} value={pct(p.pctOfStart, 2)} />
      </TooltipShell>
    )
  }
  return (
    <div className="space-y-1">
      <div className="h-44 -ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} syncId="runway" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="g-run" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.ember} stopOpacity={0.35} />
                <stop offset="100%" stopColor={C.ember} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke={k.grid} />
            <XAxis dataKey="ym" hide />
            <YAxis {...axisProps} width={Y_AXIS} domain={[min - pad, max + pad]} tickFormatter={(v) => compact(v)} />
            <Area dataKey="balance" type="stepAfter" stroke={C.ember} strokeWidth={2} fill="url(#g-run)"
              activeDot={{ r: 4, fill: '#fff', stroke: C.ember, strokeWidth: 2 }} isAnimationActive={false} />
            <Tooltip cursor={{ stroke: k.cursor }} content={tip} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="h-24 -ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} syncId="runway" margin={{ top: 0, right: 8, bottom: 0, left: 0 }}>
            <XAxis dataKey="ym" {...axisProps} tickFormatter={tick} interval="preserveStartEnd" minTickGap={16} />
            <YAxis {...axisProps} width={Y_AXIS} tickFormatter={(v) => compact(v)} tickCount={3} />
            <ReferenceLine y={0} stroke={k.zero} />
            <Bar dataKey="net" radius={[3, 3, 3, 3]} maxBarSize={14} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.ym} fill={d.net >= 0 ? C.inflow : C.outflow} />)}
            </Bar>
            <Tooltip cursor={{ fill: k.cursorFill }} content={tip} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 text-sm text-ink-300">
          {i.dashed
            ? <span className="w-3.5 border-t-2 border-dashed" style={{ borderColor: i.color }} />
            : <span className="size-2.5 rounded-[3px]" style={{ background: i.color }} />}
          {i.label}
        </span>
      ))}
    </div>
  )
}

export function CompareChart({ series, real, conv, symbol, height = 360 }: {
  series: { id: string; name: string; color: string; sim: SimResult }[]; real: boolean; conv: Conv; symbol: string; height?: number
}) {
  const k = useChart()
  const data = useMemo(() => {
    const byYear = new Map<number, Record<string, number>>()
    for (const s of series) {
      for (const y of s.sim.years) {
        const row = byYear.get(y.year) ?? { year: y.year }
        row[s.id] = conv(Math.max(0, real ? y.endReal : y.end))
        byYear.set(y.year, row)
      }
    }
    return [...byYear.values()].sort((a, b) => a.year - b.year)
  }, [series, real, conv])
  return (
    <div style={{ height }} className="-ml-2">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={k.grid} />
          <XAxis dataKey="year" {...axisProps} minTickGap={28} />
          <YAxis {...axisProps} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
          {series.map((s) => (
            <Line key={s.id} dataKey={s.id} name={s.name} stroke={s.color} strokeWidth={2.25} dot={false}
              activeDot={{ r: 4, stroke: k.surface, strokeWidth: 2 }} connectNulls animationDuration={500} />
          ))}
          <Tooltip
            cursor={{ stroke: k.cursor }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null
              const sorted = [...payload].sort((a, b) => Number(b.value) - Number(a.value))
              return (
                <TooltipShell title={t('chart.end_of', { date: String(label) })}>
                  {sorted.map((p) => (
                    <Row key={String(p.dataKey)} color={String(p.color)} label={String(p.name)} value={compactMoney(Number(p.value), symbol)} />
                  ))}
                </TooltipShell>
              )
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Real (today's money) recurring spending per year across the simulated markets, against the planned line. */
export function SpendBandChart({ sim, mc, inflation, conv, symbol, height = 240 }: {
  sim: SimResult; mc: MonteCarloResult; inflation: number; conv: Conv; symbol: string; height?: number
}) {
  const k = useChart()
  const data = mc.spendBands.map((b, i) => {
    const y = sim.years[i]
    const plan = y ? (y.recurringExpense - y.recurringTax) / Math.pow(1 + inflation, i) : 0
    return { year: b.year, base: conv(b.p10), band: conv(b.p90 - b.p10), p10: conv(b.p10), p50: conv(b.p50), p90: conv(b.p90), plan: conv(plan) }
  })
  return (
    <div>
      <Legend items={[
        { label: t('chart.spend.planned'), color: C.ember, dashed: true },
        { label: t('chart.spend.median_simulated'), color: C.violet },
        { label: t('chart.spend.range'), color: 'rgba(152,135,239,0.35)' },
      ]} />
      <div style={{ height }} className="w-full -ml-2 mt-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={k.grid} />
            <XAxis dataKey="year" {...axisProps} minTickGap={24} />
            <YAxis {...axisProps} width={Y_AXIS} tickFormatter={(v) => compact(v)} domain={[(min: number) => Math.max(0, Math.floor(min * 0.8)), 'auto']} />
            <Area dataKey="base" stackId="b" stroke="none" fill="transparent" isAnimationActive={false} />
            <Area dataKey="band" stackId="b" stroke="none" fill="rgba(152,135,239,0.28)" isAnimationActive={false} />
            <Line dataKey="p50" stroke={C.violet} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="plan" stroke={C.ember} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const p = payload[0].payload as (typeof data)[number]
                return (
                  <TooltipShell title={p.year}>
                    <Row color={C.ember} label={t('chart.spend.planned')} value={compactMoney(p.plan, symbol)} dashed />
                    <Row color={C.violet} label={t('chart.spend.median')} value={compactMoney(p.p50, symbol)} />
                    <Row label={t('chart.spend.range_short')} value={t('chart.range', { low: compactMoney(p.p10, symbol), high: compactMoney(p.p90, symbol) })} />
                  </TooltipShell>
                )
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Stop-work trade-off: success % (top) and sustainable monthly spend (bottom), sharing one time axis. */
export function TradeoffChart({ points, target, currentDate, solvedDate, conv, symbol, birthYear }: {
  points: { date: string; success: number; sustainableMonthly: number }[]
  /** Success threshold to draw (omit for the deterministic target). */
  target?: number
  currentDate?: string
  solvedDate?: string
  conv: Conv
  symbol: string
  birthYear: number
}) {
  const k = useChart()
  const yr = (ym: string) => Number(ym.slice(0, 4)) + (Number(ym.slice(5, 7)) - 1) / 12
  const data = points.map((p) => ({ t: yr(p.date), date: p.date, success: Math.round(p.success * 100), spend: conv(p.sustainableMonthly) }))
  if (!data.length) return null
  const xs = data.map((d) => d.t)
  const domain: [number, number] = [Math.min(...xs), Math.max(...xs)]
  const markers = (
    <>
      {currentDate && <ReferenceLine x={yr(currentDate)} stroke={C.violet} strokeDasharray="4 4" />}
      {solvedDate && <ReferenceLine x={yr(solvedDate)} stroke={C.ember} strokeWidth={2} />}
    </>
  )
  const xAxis = (hide: boolean) => (
    <XAxis dataKey="t" type="number" domain={domain} {...axisProps} hide={hide} tickFormatter={(v) => `${Math.round(v)}`} tickCount={6} minTickGap={24} />
  )
  const tip = (render: (p: (typeof data)[number]) => ReactNode) => (
    <Tooltip cursor={{ stroke: k.zero }} content={({ active, payload }) => {
      if (!active || !payload?.length) return null
      const p = payload[0].payload as (typeof data)[number]
      return <TooltipShell title={t('chart.tradeoff.tip_title', { date: fmtYm(p.date), age: Number(p.date.slice(0, 4)) - birthYear })}>{render(p)}</TooltipShell>
    }} />
  )
  return (
    <div>
      <Legend items={[
        { label: t('chart.tradeoff.success'), color: C.ember },
        { label: t('chart.tradeoff.sustainable_month'), color: C.blue },
        ...(currentDate ? [{ label: t('chart.tradeoff.current_date'), color: C.violet, dashed: true }] : []),
        ...(solvedDate ? [{ label: t('chart.tradeoff.earliest_date'), color: C.ember }] : []),
      ]} />
      <div className="-ml-2 mt-2 h-[120px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }} syncId="finder">
            <CartesianGrid vertical={false} stroke={k.grid} />
            {xAxis(true)}
            <YAxis {...axisProps} width={Y_AXIS} domain={[0, 100]} ticks={[0, 50, 100]} tickFormatter={(v) => pct(v / 100, 0)} />
            {target !== undefined && <ReferenceLine y={Math.round(target * 100)} stroke={C.yellow} strokeDasharray="5 4" />}
            {markers}
            <Line dataKey="success" stroke={C.ember} strokeWidth={2.5} dot={false} isAnimationActive={false} type="monotone" />
            {tip((p) => <Row color={C.ember} label={t('chart.tradeoff.success')} value={pct(p.success / 100, 0)} />)}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="-ml-2 h-[120px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }} syncId="finder">
            <CartesianGrid vertical={false} stroke={k.grid} />
            {xAxis(false)}
            <YAxis {...axisProps} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
            {markers}
            <Bar dataKey="spend" fill={C.blue} barSize={7} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            {tip((p) => <Row color={C.blue} label={t('chart.tradeoff.sustainable_short')} value={compactMoney(p.spend, symbol)} />)}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Tornado: how much success moves when each input shifts by a standard amount. Downside left, upside right. */
export function TornadoChart({ base, rows }: { base: number; rows: { label: string; down: { label: string; success: number }; up: { label: string; success: number } }[] }) {
  const max = Math.max(0.05, ...rows.flatMap((r) => [Math.abs(r.down.success - base), Math.abs(r.up.success - base)]))
  // The bar's share of its half; from `sm` up the half keeps room for the label, so labels stay on one line and bars to scale.
  const w = (v: number) => ({ ['--w' as string]: Math.abs(v - base) / max, minWidth: 2 })
  const pts = (v: number) => `${v - base >= 0 ? '+' : '−'}${Math.abs(Math.round((v - base) * 100))}`
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-sm text-ink-400">
        <span><span className="inline-block rtl:-scale-x-100">←</span> {t('chart.tornado.worse')}</span><span>{rich(t('chart.tornado.today'), { slots: { pct: <b className="text-ink-200">{pct(base, 0)}</b> } })}</span><span>{t('chart.tornado.better')} <span className="inline-block rtl:-scale-x-100">→</span></span>
      </div>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-sm sm:grid-cols-[8rem_1fr]">
            <span className="truncate text-ink-300">{r.label}</span>
            <div className="relative grid h-6 grid-cols-2 items-center">
              <div className="absolute inset-y-0 left-1/2 w-px bg-fg/20" />
              <div className="flex items-center justify-end gap-1.5 pe-px">
                <span className="tnum text-xs text-ink-400 sm:whitespace-nowrap">{r.down.label} <b className="text-ink-200">{pts(r.down.success)}</b></span>
                <div className="h-4 rounded-s-md w-[calc(100%*var(--w))] sm:w-[calc((100%-6.5rem)*var(--w))]" style={{ ...w(r.down.success), background: C.outflow }} />
              </div>
              <div className="flex items-center gap-1.5 ps-px">
                <div className="h-4 rounded-e-md w-[calc(100%*var(--w))] sm:w-[calc((100%-6.5rem)*var(--w))]" style={{ ...w(r.up.success), background: C.blue }} />
                <span className="tnum text-xs text-ink-400 sm:whitespace-nowrap">{r.up.label} <b className="text-ink-200">{pts(r.up.success)}</b></span>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-ink-500">{t('chart.tornado.note')}</p>
    </div>
  )
}
