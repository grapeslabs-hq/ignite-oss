// The report's projection chart: a plain SVG that scales with the page, so it prints the same on A4 and Letter and in
// any window (the app's interactive charts measure the screen, which a printed page does not have).
import type { YearRow } from '../engine/simulate.ts'
import type { MonteCarloResult } from '../engine/montecarlo.ts'
import { t } from '../i18n.ts'

const W = 720, H = 270, LEFT = 66, RIGHT = 10, TOP = 12, BOTTOM = 26

/** A round step (1, 2, 2.5 or 5 times a power of ten) that splits `max` into about four parts. */
export function niceStep(max: number) {
  const raw = max / 4 || 1
  const unit = 10 ** Math.floor(Math.log10(raw))
  return unit * ([1, 2, 2.5, 5, 10].find((m) => raw <= m * unit) ?? 10)
}

export function ReportChart({ years, bands, real, money, birthYear, depletedAge }: {
  years: YearRow[]; bands: MonteCarloResult['bands']; real: boolean
  /** An amount in the plan's base currency, short, in the report's currency. */
  money: (v: number) => string
  birthYear: number; depletedAge: number | null
}) {
  const start = years[0]?.start ?? 0
  const expected = [start, ...years.map((y) => Math.max(0, real ? y.endReal : y.end))]
  const pick = (k: 'p10' | 'p25' | 'p50' | 'p75' | 'p90') => [start, ...years.map((_, i) => bands[i]?.[k] ?? 0)]
  const p10 = pick('p10'), p25 = pick('p25'), p50 = pick('p50'), p75 = pick('p75'), p90 = pick('p90')
  // The widest band can dwarf the expected path: show up to the 90th percentile, but at least the whole expected path.
  const top = Math.max(1, ...expected, ...p90)
  const step = niceStep(top)
  const max = Math.ceil(top / step) * step
  const n = Math.max(1, expected.length - 1)
  const x = (i: number) => LEFT + ((W - LEFT - RIGHT) * i) / n
  const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / max)
  const line = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const area = (lo: number[], hi: number[]) => `${line(hi)} ${lo.map((v, i) => `L${x(i).toFixed(1)} ${y(v).toFixed(1)}`).reverse().join(' ')} Z`
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step)
  const every = n > 40 ? 10 : n > 16 ? 5 : 2
  const first = years[0]
  // Point i is the end of year i (point 0 is the start), labelled like the app's own chart: year and age.
  const marks = Array.from({ length: Math.floor(n / every) + 1 }, (_, i) => i * every)
  const dry = depletedAge === null || !first ? null : years.findIndex((row) => row.age === depletedAge) + 1
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-[34rem] print:min-w-0" role="img" aria-label={t('overview.wealth.title')}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={W - RIGHT} y1={y(v)} y2={y(v)} className="stroke-fg/10" />
          <text x={LEFT - 6} y={y(v) + 3.5} textAnchor="end" className="fill-ink-400 text-[10px]">{money(v)}</text>
        </g>
      ))}
      <path d={area(p10, p90)} className="fill-violet-300/15" />
      <path d={area(p25, p75)} className="fill-violet-300/25" />
      <path d={line(p50)} fill="none" strokeWidth="1.5" strokeDasharray="4 4" className="stroke-violet-300" />
      <path d={line(expected)} fill="none" strokeWidth="2.5" className="stroke-ember-500" />
      {dry !== null && dry > 0 && <line x1={x(dry)} x2={x(dry)} y1={TOP} y2={H - BOTTOM} strokeDasharray="3 3" className="stroke-critical" />}
      {first && marks.map((i) => (
        <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === n ? 'end' : 'middle'} className="fill-ink-400 text-[10px]">
          {i === 0 ? t('chart.wealth.start') : `${first.year + i - 1} · ${first.year + i - 1 - birthYear}`}
        </text>
      ))}
    </svg>
  )
}
