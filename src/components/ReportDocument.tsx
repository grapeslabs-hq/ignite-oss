// A plan on paper: score and odds, the projection, stress tests, what would help most and every assumption. Pure: it
// draws what it is given (no store, no requests), so it renders the same on screen, in print and in the tests.
import type { ReactNode } from 'react'
import { fmtYm, toBase } from '../engine/simulate.ts'
import type { Analysis } from '../engine/analysis.ts'
import { CONCENTRATED_SHOCK, SHOCKS, historicalReplays, historyVsPlan, lastsText, shock, type Lever, type Replay } from '../engine/stress.ts'
import { concentratedShare } from '../engine/composition.ts'
import { CLASSES } from '../engine/marketAssumptions.ts'
import { fromBase, symbolOf } from '../engine/currency.ts'
import { scoreGradeLabel, scoreOf, untested } from '../engine/score.ts'
import type { Currency, Flow, OneOff, Resolved } from '../engine/types.ts'
import { compactMoney, formatDate, formatMoney, full, pct } from '../lib/format.ts'
import { categoryLabel, currencyName } from '../lib/labels.ts'
import { rich } from '../lib/rich.tsx'
import { t } from '../i18n.ts'
import { ReportChart } from './ReportChart.tsx'
import { Logo } from './Logo.tsx'

export interface ReportProps {
  r: Resolved
  an: Analysis
  /** The measured changes that would help most; null while they are being worked out. */
  levers: { base: number; rows: Lever[] } | null
  /** The currency and terms the person looks at the plan in. */
  display: Currency
  realTerms: boolean
  withSwr: boolean
  date: Date
}

const th = 'py-1.5 pe-3 text-start text-[10px] font-medium uppercase tracking-wider text-ink-400 last:pe-0'
const td = 'py-1.5 pe-3 align-top last:pe-0 print:py-1'

function Section({ title, subtitle, newPage, children }: { title: string; subtitle?: ReactNode; newPage?: boolean; children: ReactNode }) {
  return (
    <section className={newPage ? 'mt-10 print:mt-0 print:break-before-page' : 'mt-8 print:mt-5'}>
      <h2 className="font-display text-xl break-after-avoid">{title}</h2>
      {subtitle && <p className="mt-0.5 text-xs text-ink-400">{subtitle}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Table({ title, head, rows }: { title?: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="mt-4 overflow-x-auto first:mt-0 print:overflow-visible">
      {title && <h3 className="mb-1 text-sm font-semibold break-after-avoid">{title}</h3>}
      <table className="w-full text-xs">
        <thead><tr>{head.map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-fg/10">
          {rows.map((row, i) => <tr key={i} className="break-inside-avoid">{row.map((c, j) => <td key={j} className={td}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  )
}

function Pairs({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-8 sm:grid-cols-2 print:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 border-b border-fg/10 py-1.5 text-xs break-inside-avoid print:py-1">
          <dt className="text-ink-400">{k}</dt><dd className="text-end tnum text-ink-100">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** When a cash flow applies, in words. */
function span(start?: string, end?: string) {
  if (start && end) return t('report.when.range', { from: fmtYm(start), to: fmtYm(end) })
  if (start) return t('report.when.from', { date: fmtYm(start) })
  if (end) return t('report.when.until', { date: fmtYm(end) })
  return t('report.when.always')
}

/** What else holds for a flow or a one-time event, as the plan editor's list words it. */
function notes(f: Partial<Flow> & Partial<OneOff>) {
  return [
    f.indexed ? t('plan.row.inflation_adjusted') : '',
    f.growth ? t('plan.row.growth', { rate: pct(f.growth) }) : '',
    f.flexible === true ? t('plan.row.flexible') : f.flexible === false ? t('plan.row.fixed') : '',
    f.untilStopWork ? t('plan.row.until_stop_work') : '',
    f.afterStopWork || f.stopWorkOffset !== undefined ? t('plan.row.from_stop_work') : '',
    f.taxFree ? t('report.tax_free') : '',
  ].join(' ').replace(/^\s*·\s*/, '').trim() || '–'
}

export function ReportDocument({ r, an, levers, display, realTerms, withSwr, date }: ReportProps) {
  const a = r.assumptions
  const conv = (v: number) => fromBase(v, display, a)
  const money = (v: number) => formatMoney(conv(v), display)
  const short = (v: number) => compactMoney(conv(v), symbolOf(display))
  const score = scoreOf(a, { sim: an.sim, lifestyle: an.lifestyle, mc: { success: an.mc.success, bandsReal: an.mc.bandsReal } }, withSwr)
  const blank = untested(an.sim, an.mc.success)
  const replays = historicalReplays(r)
  const hardest = [...replays.replays].filter((x) => x.dataYears >= Math.min(30, an.sim.years.length))
    .sort((x: Replay, y: Replay) => x.endReal - y.endReal).slice(0, 6)
  const shocks = [...SHOCKS, ...(concentratedShare(r.estimate) > 0.02 ? [CONCENTRATED_SHOCK] : [])].map((s) => ({ ...s, res: shock(r, s.kind) }))
  const history = historyVsPlan(r)
  // Worth explaining only when the two answers clearly disagree and the returns differ enough to be the reason (as in Stress).
  const gap = replays.counted > 0 && Math.abs(replays.survived / replays.counted - an.mc.success) >= 0.15 && Math.abs(history.historyReal - history.planReal) >= 0.005
  const gapParams = { overview: pct(an.mc.success, 0), stocks: pct(history.equityShare, 0), history: pct(history.historyReal), plan: pct(history.planReal) }
  const rule = a.spendingRule
  const foreign = [...new Set([...r.flows, ...r.oneOffs, ...r.holdings, r.startAssetsInput].map((x) => x.currency))].filter((c) => c !== a.baseCurrency)
  const amount = (v: number, c: Currency) => formatMoney(v, c)
  const perFrequency = (f: Flow) => `${amount(f.amount, f.currency)} ${f.frequency === 'yearly' ? t('plan.row.per_year') : f.frequency === 'weekly' ? t('plan.row.per_week') : t('plan.row.per_month')}`
  const flowRows = (list: Flow[]) => list.map((f) => [f.name, categoryLabel(f.category), perFrequency(f), span(f.start, f.end), notes(f)])
  const spendingFlows = r.flows.filter((f) => f.kind === 'expense' && f.category !== 'Taxes')
  const taxFlows = r.flows.filter((f) => f.kind === 'expense' && f.category === 'Taxes')
  const incomeFlows = r.flows.filter((f) => f.kind === 'income')
  const flowHead = [t('report.col.name'), t('report.col.category'), t('report.col.amount'), t('report.col.when'), t('report.col.details')]

  const assumptions: [string, ReactNode][] = [
    [t('plan.assumptions.start_date'), fmtYm(a.startDate)],
    [t('plan.assumptions.start_assets'), amount(r.startAssetsInput.amount, r.startAssetsInput.currency)],
    [t('plan.assumptions.birth_year'), String(a.birthYear)],
    [t('plan.assumptions.horizon_age'), String(a.horizonAge)],
    [t('plan.assumptions.stop_work'), a.stopWorkDate ? fmtYm(a.stopWorkDate) : t('plan.assumptions.not_set')],
    [t('plan.assumptions.return'), pct(a.returnRate)],
    [t('plan.assumptions.volatility'), pct(a.volatility)],
    [t('plan.assumptions.inflation'), pct(a.inflation)],
    [t('plan.assumptions.market_model'), a.marketModel === 'bootstrap' ? t('plan.assumptions.market_historical') : t('plan.assumptions.market_random')],
    [t('plan.assumptions.equity_share'), pct(history.equityShare, 0)],
    [t('plan.assumptions.compounding'), a.compounding === 'monthly' ? t('plan.assumptions.monthly') : t('plan.assumptions.yearly')],
    ...(withSwr ? [[t('plan.assumptions.swr'), pct(a.swr)] as [string, ReactNode]] : []),
    [t('plan.assumptions.base_currency'), currencyName(a.baseCurrency)],
    ...foreign.map((c): [string, ReactNode] => [t('report.fx_rate', { code: c }), `1 ${c} = ${formatMoney(toBase(1, c, a), a.baseCurrency, { digits: 4 })}`]),
    [t('plan.rule.title'), rule?.kind === 'guardrails' ? t('plan.rule.guardrails') : rule?.kind === 'band' ? t('plan.rule.band') : t('plan.rule.fixed')],
    ...(rule?.kind === 'guardrails' ? [
      [t('plan.rule.cut'), pct(rule.cut, 0)], [t('plan.rule.trigger'), pct(rule.trigger, 0)], [t('plan.rule.restore'), pct(rule.restore, 0)],
    ] as [string, ReactNode][] : []),
    ...(rule?.kind === 'band' ? [
      [t('plan.rule.floor'), pct(rule.floor, 0)], [t('plan.rule.ceiling'), pct(rule.ceiling, 0)], [t('plan.rule.sensitivity'), pct(rule.sensitivity, 0)],
    ] as [string, ReactNode][] : []),
    [t('plan.taxes.mode'), a.taxMode === 'rate' ? t('plan.taxes.mode_rate') : t('plan.taxes.mode_amounts')],
    ...(a.taxMode === 'rate' ? [
      [t('plan.taxes.income_rate'), pct(a.incomeTaxRate ?? 0)], [t('plan.taxes.gains_rate'), pct(a.gainsTaxRate ?? 0)],
    ] as [string, ReactNode][] : []),
    ...(a.finderTarget ? [[t('report.finder_target'), a.finderTarget.kind === 'success' ? t('report.finder_success', { share: pct(a.finderTarget.min, 0) }) : t('score.part.expected.label')] as [string, ReactNode]] : []),
  ]

  return (
    <article className="report text-ink-100">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-fg/15 pb-4 print:flex-nowrap">
        <div className="min-w-0">
          <Logo />
          <h1 className="mt-3 font-display text-3xl">{r.scenario.name}</h1>
          {r.scenario.description && <p className="mt-1 text-sm text-ink-300">{r.scenario.description}</p>}
        </div>
        <div className="shrink-0 text-end text-xs text-ink-400">
          <p>{formatDate(date)}</p>
          <p>{realTerms ? t('report.terms_real', { currency: currencyName(display) }) : t('report.terms_nominal', { currency: currencyName(display) })}</p>
        </div>
      </header>

      <Section title={t('overview.score.title')}>
        {blank ? <p className="text-sm"><b>{t('overview.no_spending.title')}.</b> {t('overview.no_spending.text')}</p> : <>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <p className="font-display text-5xl tnum">{full(score.score, 1)}<span className="ms-1 text-xl text-ink-400">{t('overview.score.out_of')}</span></p>
          <p className="text-sm font-medium">{scoreGradeLabel(score.label)}</p>
        </div>
        <p className="mt-2 text-sm">{rich(t('overview.succeeds.headline', { runs: an.mc.runs }), { slots: { share: <b className="tnum">{pct(an.mc.success, 0)}</b> } })}</p>
        <p className="mt-0.5 text-xs text-ink-400">{rich(t('overview.succeeds.means', { age: a.horizonAge }), { em: 'not-italic' })}</p>
        </>}
        <div className="mt-3">
          <Pairs rows={[
            [t('stress.table.lasts'), lastsText(an.sim, a.horizonAge)],
            ...(blank ? [] : [[t('report.sustainable'), t('report.per_month', { amount: money(an.sustainableMonthly) })] as [string, ReactNode]]),
            [t('report.spend_year_one'), t('report.per_month', { amount: money(an.lifestyle) })],
            [t('overview.expected.start'), money(a.startAssets)],
            ...(withSwr && an.lifestyle > 0 ? [[t('chart.wealth.fire_number'), money(an.fireNumber)] as [string, ReactNode]] : []),
          ]} />
        </div>
        {!blank && <Table head={[t('report.col.part'), t('report.col.points'), t('report.col.details')]}
          rows={score.parts.map((p) => [p.label, `${full(p.value, 1)} · ${pct(p.weight, 0)}`, p.note])} />}
      </Section>

      <Section title={t('overview.wealth.title')} subtitle={realTerms ? t('overview.wealth.subtitle_real') : t('overview.wealth.subtitle_nominal')}>
        <div className="break-inside-avoid overflow-x-auto print:overflow-visible">
          <ReportChart years={an.sim.years} bands={realTerms ? an.mc.bandsReal : an.mc.bands} real={realTerms} money={short} birthYear={a.birthYear} depletedAge={an.sim.depletedAge} />
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-300">
            <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-ember-500" />{t('overview.wealth.legend.expected')}</span>
            <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-violet-300" />{t('overview.wealth.legend.median')}</span>
            <span>{t('overview.wealth.legend.range')}</span>
          </p>
        </div>
      </Section>

      <Section newPage title={t('nav.stress_tests')} subtitle={t('stress.replays.subtitle')}>
        <p className="text-sm">{rich(t('stress.replays.survives', { survived: replays.survived, counted: replays.counted }), { em: 'not-italic font-bold' })}</p>
        {gap && <p className="mt-1 text-xs text-ink-300">{rich(t('report.gap', gapParams), { em: 'not-italic font-bold' })}</p>}
        <Table title={t('report.hardest')} head={[t('stress.table.started_in'), t('stress.table.lasts'), t('stress.table.lowest'), t('projection.col.end_real')]}
          rows={hardest.map((x) => [
            `${x.start}${x.label ? ` · ${x.label}` : ''}`,
            x.lasts ? t('stress.table.lasts_beyond', { age: a.horizonAge }) : t('stress.table.lasts_to', { age: x.depletedAge ?? '' }),
            t('stress.table.trough', { pct: pct(x.trough.pct, 0), age: x.trough.age }),
            money(Math.max(0, x.endReal)),
          ])} />
        <Table title={t('stress.shocks.title')} head={[t('report.col.shock'), t('stress.table.lasts'), t('projection.col.end_real')]}
          rows={shocks.map((s) => [
            <><span className="text-ink-100">{s.title}</span><span className="block text-[11px] text-ink-400">{s.desc}</span></>,
            lastsText(s.res.sim, s.res.plan.assumptions.horizonAge),
            money(Math.max(0, s.res.sim.endReal)),
          ])} />
      </Section>

      {!blank && <Section title={t('levers.title')}>
        {!levers ? <p className="text-sm text-ink-400">{t('levers.testing')}</p> : levers.rows.length === 0 ? <p className="text-sm text-ink-400">{t('levers.none')}</p> : (
          <Table head={[t('levers.col.change'), t('levers.col.success'), t('levers.col.lasts')]}
            rows={levers.rows.map((l) => [
              <><span className="text-ink-100">{l.label}</span><span className="block text-[11px] text-ink-400">{l.little ? t('levers.little', { detail: l.detail }) : l.detail}</span></>,
              <span className="whitespace-nowrap tnum">{pct(levers.base, 0)} → {pct(l.success, 0)}</span>,
              l.lasts,
            ])} />
        )}
      </Section>}

      <Section newPage title={t('plan.assumptions.title')}>
        <Pairs rows={assumptions} />
      </Section>

      <Section title={t('report.cash_flows')}>
        {incomeFlows.length > 0 && <Table title={t('overview.expected.income')} head={flowHead} rows={flowRows(incomeFlows)} />}
        {spendingFlows.length > 0 && <Table title={t('overview.expected.spending')} head={flowHead} rows={flowRows(spendingFlows)} />}
        {taxFlows.length > 0 && <Table title={t('plan.taxes.title')} head={flowHead} rows={flowRows(taxFlows)} />}
        {r.oneOffs.length > 0 && (
          <Table title={t('overview.expected.one_offs')} head={flowHead}
            rows={r.oneOffs.map((o) => [o.name, categoryLabel(o.category), `${o.kind === 'income' ? '+' : '−'}${amount(o.amount, o.currency)}`, fmtYm(o.date), notes(o)])} />
        )}
        {r.flows.length + r.oneOffs.length === 0 && <p className="text-sm text-ink-400">{t('overview.expected.none')}</p>}
        {r.holdings.length > 0 && (
          <Table title={t('holdings.title')} head={[t('report.col.name'), t('report.col.category'), t('report.col.amount'), t('report.col.details')]}
            rows={r.holdings.map((h) => [
              h.name, CLASSES[h.assetClass].label, amount(h.amount, h.currency),
              [h.returnRate === undefined ? '' : `${t('plan.assumptions.return')} ${pct(h.returnRate)}`, h.volatility === undefined ? '' : `${t('plan.assumptions.volatility')} ${pct(h.volatility)}`].filter(Boolean).join(' · ') || '–',
            ])} />
        )}
      </Section>

      <footer className="mt-10 border-t border-fg/15 pt-3 text-[11px] text-ink-400 break-inside-avoid print:mt-4 print:break-before-avoid">
        <p>{t('report.prepared', { date: formatDate(date) })}</p>
        <p>{t('report.not_advice')}</p>
      </footer>
    </article>
  )
}
