import { useMemo, useState, type ReactNode } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { Dices } from 'lucide-react'
import { useActive } from '../state/derived.ts'
import { monteCarlo } from '../engine/montecarlo.ts'
import { concentratedShare } from '../engine/composition.ts'
import { compact, pct, useMoney } from '../lib/format.ts'
import { C, Y_AXIS, yearTick, useChart, Legend } from './charts.tsx'
import { Sheet, cx } from './ui.tsx'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'

const SAMPLE = 30
const LASTS = '#2fc58f'
const RUNS_OUT = '#f0716b'

/** One-sentence definition used in tooltips across the app. */
export const mcShort = () => t('montecarlo.short')
const B = 'not-italic font-bold'

/** Inline "What's this?" link that opens the Monte Carlo explainer. */
export function MonteCarloLink({ children, className }: { children?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true) }}
        className={cx('inline-flex items-center gap-1 pointer-coarse:py-3.5 pointer-coarse:-my-3.5 text-sm text-sky-300 underline decoration-sky-300/30 underline-offset-2 hover:decoration-sky-300', className)}>
        <Dices className="size-3.5" />{children ?? t('montecarlo.title')}
      </button>
      {open && <MonteCarloSheet onClose={() => setOpen(false)} />}
    </>
  )
}

function MonteCarloSheet({ onClose }: { onClose: () => void }) {
  const k = useChart()
  const r = useActive()
  const { conv, symbol } = useMoney()
  const a = r.assumptions
  const mc = useMemo(() => monteCarlo(r, { keepPaths: SAMPLE }), [r])
  const startYear = Number(a.startDate.slice(0, 4))
  const data = useMemo(() => {
    const rows: Record<string, number>[] = [{ year: startYear - 1, median: conv(a.startAssets), ...Object.fromEntries(mc.paths.map((_, i) => [`p${i}`, conv(a.startAssets)])) }]
    mc.bands.forEach((b, i) => {
      const row: Record<string, number> = { year: startYear + i, median: conv(b.p50) }
      mc.paths.forEach((p, j) => { row[`p${j}`] = conv(p.values[i] ?? 0) })
      rows.push(row)
    })
    return rows
  }, [mc, conv, a.startAssets, startYear])
  const lasted = Math.round(mc.success * mc.runs)
  const sampleOk = mc.paths.filter((p) => p.ok).length
  const concentrated = concentratedShare(r.estimate)
  const ruleOn = !!a.spendingRule && a.spendingRule.kind !== 'fixed'
  const lo = a.returnRate - a.volatility
  const hi = a.returnRate + a.volatility

  return (
    <Sheet open onClose={onClose} title={t('montecarlo.title')}>
      <div className="space-y-4 text-sm leading-relaxed text-ink-200">
        <p>{rich(t('montecarlo.intro', { rate: pct(a.returnRate) }), { em: B })}</p>
        {concentrated > 0.1 && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
            {rich(t('montecarlo.fat_tails', { share: pct(concentrated, 0) }), { em: B })}
          </p>
        )}
        {a.marketModel === 'bootstrap' && (
          <p className="rounded-xl bg-fg/[0.04] px-3 py-2 text-sm text-ink-300">
            {rich(t('montecarlo.bootstrap'), { em: B })}
          </p>
        )}
        <p>
          {rich(t('montecarlo.replays', { runs: mc.runs, rate: pct(a.returnRate), volatility: pct(a.volatility, 0), lo: pct(lo, 0), hi: pct(hi, 0) }), { em: B })}
        </p>

        <div className="rounded-2xl border border-fg/[0.07] bg-shade/20 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-ink-300">{t('montecarlo.sample', { sample: SAMPLE, runs: mc.runs })}</span>
            <Legend items={[
              { label: t('montecarlo.legend.lasts', { age: a.horizonAge, n: sampleOk }), color: LASTS },
              { label: t('montecarlo.legend.runs_out', { n: SAMPLE - sampleOk }), color: RUNS_OUT },
              { label: t('montecarlo.legend.median'), color: C.violet, dashed: true },
            ]} />
          </div>
          <div className="h-56 -ms-2">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke={k.grid} />
                <XAxis dataKey="year" stroke={C.axis} tick={{ fill: C.axis, fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={yearTick(startYear)} />
                <YAxis stroke={C.axis} tick={{ fill: C.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
                {mc.paths.map((p, i) => (
                  <Line key={i} dataKey={`p${i}`} stroke={p.ok ? LASTS : RUNS_OUT} strokeOpacity={0.45} strokeWidth={1.2} dot={false} isAnimationActive={false} />
                ))}
                <Line dataKey="median" stroke={C.violet} strokeWidth={2.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-sm text-ink-500">{t('montecarlo.chart_note', { symbol })}</p>
        </div>

        {ruleOn && <BadReplays mc={mc} startYear={startYear} startAssets={a.startAssets} conv={conv} symbol={symbol} rule={a.spendingRule!.kind} />}

        <Section title={t('montecarlo.success.title')}>
          {rich(t('montecarlo.success.text', { lasted, runs: mc.runs, age: a.horizonAge, success: pct(mc.success, 0) }), { em: B })}
          <ul className="mt-2 space-y-1">
            <li>{rich(t('montecarlo.success.robust', { share: pct(0.85, 0) }), { em: `${B} text-emerald-300` })}</li>
            <li>{rich(t('montecarlo.success.normal', { lo: pct(0.6, 0), hi: pct(0.85, 0) }), { em: `${B} text-amber-300` })}</li>
            <li>{rich(t('montecarlo.success.fragile', { share: pct(0.6, 0) }), { em: `${B} text-red-300` })}</li>
          </ul>
        </Section>

        <Section title={t('montecarlo.bands.title')}>
          {rich(t('montecarlo.bands.text', { share: pct(0.8, 0), rate: pct(a.returnRate) }), { em: B })}
        </Section>

        <Section title={t('montecarlo.moves.title')}>
          {t('montecarlo.moves.text')}
        </Section>

        <p className="rounded-xl bg-fg/[0.04] px-3 py-2 text-sm text-ink-400">
          {t('montecarlo.under_hood')}
        </p>
      </div>
    </Sheet>
  )
}

/** One replay where the spending rule kicked in, with the lean years shaded. */
function BadReplays({ mc, startYear, startAssets, conv, symbol, rule }: {
  mc: ReturnType<typeof monteCarlo>; startYear: number; startAssets: number; conv: (v: number) => number; symbol: string; rule: 'guardrails' | 'band' | 'fixed'
}) {
  const k = useChart()
    const pick = useMemo(() => {
    // A representative one: a replay that survived with a moderate number of lean years (about a quarter of them),
    // so the shading shows when cuts started and stopped instead of covering the whole chart.
    const score = (p: (typeof mc.paths)[number]) => p.lean.filter(Boolean).length
    const dist = (p: (typeof mc.paths)[number]) => Math.abs(score(p) - p.lean.length * 0.25)
    const cands = mc.paths.filter((p) => score(p) > 0)
    return [...cands.filter((p) => p.ok)].sort((x, y) => dist(x) - dist(y))[0] ?? [...cands].sort((x, y) => dist(x) - dist(y))[0]
  }, [mc])
  if (!pick || !pick.lean.some(Boolean)) {
    return <Section title={t('montecarlo.bad.title')}>{t('montecarlo.bad.none')}</Section>
  }
  const data = [{ year: startYear - 1, v: conv(startAssets) }, ...pick.values.map((v, i) => ({ year: startYear + i, v: conv(v) }))]
  const spans: [number, number][] = []
  pick.lean.forEach((l, i) => { if (l) { const last = spans[spans.length - 1]; if (last && last[1] === startYear + i - 1) last[1] = startYear + i; else spans.push([startYear + i - 1, startYear + i]) } })
  const n = pick.lean.filter(Boolean).length
  return (
    <Section title={t('montecarlo.bad.title')}>
      {rule === 'guardrails' ? t('montecarlo.bad.guardrails', { count: n }) : t('montecarlo.bad.band', { count: n })}
      {' '}{pick.ok ? t('montecarlo.bad.lasted') : t('montecarlo.bad.ran_out')}
      <div className="mt-2 rounded-2xl border border-fg/[0.07] bg-shade/20 p-3">
        <div className="h-44 -ms-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={k.grid} />
              <XAxis dataKey="year" type="number" domain={['dataMin', 'dataMax']} stroke={C.axis} tick={{ fill: C.axis, fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={yearTick(startYear)} />
              <YAxis stroke={C.axis} tick={{ fill: C.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={Y_AXIS} tickFormatter={(v) => compact(v)} />
              {spans.map(([x1, x2]) => <ReferenceArea key={x1} x1={x1} x2={x2} fill="#fbb315" fillOpacity={0.16} stroke="none" />)}
              <Line dataKey="v" stroke={pick.ok ? LASTS : RUNS_OUT} strokeWidth={2.2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-1 text-sm text-ink-500">{t('montecarlo.bad.chart_note', { symbol })}</p>
      </div>
    </Section>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="mb-1 text-sm font-semibold text-ink-100">{title}</h4>
      <div className="text-ink-300">{children}</div>
    </div>
  )
}
