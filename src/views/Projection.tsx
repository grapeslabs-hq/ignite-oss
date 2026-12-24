import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { useActive } from '../state/derived.ts'
import { useStore, setDisplay } from '../state/store.ts'
import { simulate, fmtYm } from '../engine/simulate.ts'
import { useMoney, pct, compact } from '../lib/format.ts'
import { Button, Card, Segmented, cx } from '../components/ui.tsx'
import { t } from '../i18n.ts'

/** A CSV field: quoted when it holds a comma, a quote or a line break (translated headers can). */
const csvField = (v: string | number) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v))

export function Projection() {
  const r = useActive()
  const sim = useMemo(() => simulate(r), [r])
  const real = useStore((s) => s.ws.realTerms)
  const withSwr = useStore((s) => s.features.withdrawalRate)
  const { money, conv, display } = useMoney()
  const [mode, setMode] = useState<'yearly' | 'monthly'>('yearly')
  const a = r.assumptions

  const downloadCsv = () => {
    const rows: (string | number)[][] = []
    if (mode === 'yearly') {
      rows.push([t('projection.csv.year'), t('projection.csv.age'), t('projection.csv.start'), t('projection.csv.spend'), t('projection.csv.taxes'), t('projection.csv.income'), t('projection.csv.one_in'), t('projection.csv.one_out'), t('projection.csv.gain'), t('projection.csv.end'), t('projection.csv.end_real'), t('projection.csv.withdrawal_rate')])
      for (const y of sim.years) {
        const money = [y.start, y.recurringExpense - y.recurringTax, y.recurringTax + y.oneOffTax, y.recurringIncome, y.oneOffIn, y.oneOffOut - y.oneOffTax, y.gain, y.end, y.endReal]
        rows.push([y.year, y.age, ...money.map((v) => conv(v).toFixed(2)), y.withdrawalRate.toFixed(4)])
      }
    } else {
      rows.push([t('projection.csv.month'), t('projection.csv.age'), t('projection.csv.month_income'), t('projection.csv.month_spend'), t('projection.csv.one_off_net'), t('projection.csv.gain'), t('projection.csv.balance'), t('projection.csv.balance_real')])
      for (const m of sim.months) rows.push([m.ym, m.age, ...[m.income, m.expense, m.oneOffNet, m.gain, m.balance, m.real].map((v) => conv(v).toFixed(2))])
    }
    const blob = new Blob([rows.map((r) => r.map(csvField).join(',')).join('\n')], { type: 'text/csv' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `${r.scenario.name.replace(/[^\w]+/g, '-')}-${mode}-${display}.csv`
    link.click()
  }

  const th = 'px-3 py-2.5 text-end text-xs font-medium uppercase tracking-wider text-ink-400 whitespace-nowrap'
  const td = 'px-3 py-2 text-end tnum whitespace-nowrap'
  const neg = (v: number) => (v < 0 ? 'text-red-300' : '')
  return (
    <Card pad={false} title={t('projection.title')} subtitle={real ? t('projection.subtitle_real', { name: r.scenario.name, currency: display }) : `${r.scenario.name} · ${display}`}
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Segmented size="sm" value={mode} onChange={setMode} options={[{ value: 'yearly', label: t('projection.mode.yearly') }, { value: 'monthly', label: t('projection.mode.monthly') }]} />
          <Segmented size="sm" value={real ? 'real' : 'nominal'} onChange={(v) => setDisplay({ realTerms: v === 'real' })}
            options={[{ value: 'nominal', label: t('projection.terms.nominal') }, { value: 'real', label: t('projection.terms.real') }]} />
          <Button variant="ghost" size="sm" onClick={downloadCsv} title={t('projection.download_csv')}><Download className="size-4" /></Button>
        </div>
      }>
      <div className="max-h-[calc(100dvh-220px)] overflow-auto scrollbar-thin border-t border-fg/[0.06]">
        {mode === 'yearly' ? (
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-ink-850/95 backdrop-blur">
              <tr>
                <th className={cx(th, 'sticky start-0 bg-ink-850 text-start')}>{t('projection.col.year')}</th>
                <th className={th}>{t('projection.col.age')}</th>
                <th className={th}>{t('projection.col.start')}</th>
                <th className={th}>{t('projection.col.spend')}</th>
                <th className={th}>{t('projection.col.taxes')}</th>
                <th className={th}>{t('projection.col.income')}</th>
                <th className={th}>{t('projection.col.one_time')}</th>
                <th className={th}>{t('projection.col.gain')}</th>
                <th className={th}>{t('projection.col.end')}</th>
                {real && <th className={th}>{t('projection.col.end_real')}</th>}
                <th className={th}>{t('projection.col.withdrawal')}</th>
              </tr>
            </thead>
            <tbody>
              {sim.years.map((y) => {
                const oneNet = y.oneOffIn - (y.oneOffOut - y.oneOffTax)
                const tax = y.recurringTax + y.oneOffTax
                const dead = y.end <= 0
                return (
                  <tr key={y.year} className={cx('border-t border-fg/[0.04] hover:bg-fg/[0.03]', dead && 'bg-critical/[0.06]')}>
                    <td className={cx(td, 'sticky start-0 bg-ink-900/90 text-start font-medium')}>{y.year}</td>
                    <td className={cx(td, 'text-ink-400')}>{y.age}</td>
                    <td className={td}>{money(y.start, { symbol: false })}</td>
                    <td className={cx(td, 'text-ink-300')}>{money(-(y.recurringExpense - y.recurringTax), { symbol: false })}</td>
                    <td className={cx(td, tax ? 'text-violet-300' : 'text-ink-500')}>{tax ? money(-tax, { symbol: false }) : '–'}</td>
                    <td className={cx(td, y.recurringIncome ? 'text-emerald-300' : 'text-ink-500')}>{y.recurringIncome ? money(y.recurringIncome, { symbol: false, sign: true }) : '–'}</td>
                    <td className={cx(td, oneNet > 0 ? 'text-emerald-300' : oneNet < 0 ? 'text-ink-300' : 'text-ink-500')}>{oneNet ? money(oneNet, { symbol: false, sign: true }) : '–'}</td>
                    <td className={cx(td, 'text-sky-300')}>{y.gain ? money(y.gain, { symbol: false, sign: true }) : '–'}</td>
                    <td className={cx(td, 'font-semibold', neg(y.end))}>{money(y.end, { symbol: false })}</td>
                    {real && <td className={cx(td, 'text-ink-300', neg(y.endReal))}>{money(y.endReal, { symbol: false })}</td>}
                    <td className={cx(td, withSwr && y.withdrawalRate > a.swr ? 'text-amber-300' : 'text-ink-400')}>{y.start > 0 ? pct(y.withdrawalRate) : '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-ink-850/95 backdrop-blur">
              <tr>
                <th className={cx(th, 'sticky start-0 bg-ink-850 text-start')}>{t('projection.col.month')}</th>
                <th className={th}>{t('projection.col.in')}</th>
                <th className={th}>{t('projection.col.out')}</th>
                <th className={th}>{t('projection.col.one_time')}</th>
                <th className={th}>{t('projection.col.gain')}</th>
                <th className={th}>{t('projection.col.balance')}</th>
                <th className={th}>{t('projection.col.since_start')}</th>
              </tr>
            </thead>
            <tbody>
              {sim.months.map((m) => (
                <tr key={m.ym} className={cx('border-t border-fg/[0.04] hover:bg-fg/[0.03]', m.ym.endsWith('-12') && 'border-b border-b-fg/10')}>
                  <td className={cx(td, 'sticky start-0 bg-ink-900/90 text-start')}>{fmtYm(m.ym)}</td>
                  <td className={cx(td, m.income ? 'text-emerald-300' : 'text-ink-500')}>{m.income ? compact(conv(m.income)) : '–'}</td>
                  <td className={cx(td, 'text-ink-300')}>{compact(conv(-m.expense))}</td>
                  <td className={cx(td, m.oneOffNet > 0 ? 'text-emerald-300' : m.oneOffNet < 0 ? 'text-red-300' : 'text-ink-500')}>{m.oneOffNet ? money(m.oneOffNet, { symbol: false, sign: true }) : '–'}</td>
                  <td className={cx(td, 'text-sky-300')}>{m.gain ? compact(conv(m.gain)) : '–'}</td>
                  <td className={cx(td, 'font-semibold', neg(m.balance))}>{money(real ? m.real : m.balance, { symbol: false })}</td>
                  <td className={cx(td, 'text-ink-400')}>{pct(m.balance / a.startAssets, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  )
}
