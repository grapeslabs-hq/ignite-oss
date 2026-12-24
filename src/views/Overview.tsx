import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { AlertTriangle, CheckCircle2, FileText, Flame, Scissors, GitBranch, Plus, RotateCcw, Sparkles } from 'lucide-react'
import { useActive, applyWhatIf, NO_WHATIF, type WhatIf } from '../state/derived.ts'
import { useAnalysis } from '../state/analysis.ts'
import { createScenario, setAssumption, setDisplay, transaction, upsertItem, useStore } from '../state/store.ts'
import { useMoney, pct, full, num, list, fmtYm } from '../lib/format.ts'
import { DEFAULT_GUARDRAILS, toBase, type SimResult } from '../engine/simulate.ts'
import { categoryColor, WealthChart, AnnualFlowChart, SpendBandChart, TradeoffChart, RunwayChart, Legend, C } from '../components/charts.tsx'
import { yearOneSpend } from '../engine/simulate.ts'
import { AiBadge, Button, Card, InfoTip, Segmented, Select, Toggle, cx, ReadOnly } from '../components/ui.tsx'
import { aiApplied } from '../lib/ai.ts'
import { useFinder } from '../state/finder.ts'
import { DEFAULT_TARGET, ROBUST } from '../engine/finder.ts'
import type { FinderTarget, Resolved } from '../engine/types.ts'
import { LeversCard } from '../components/Levers.tsx'
import { AdviserLinksButton } from '../components/AdviserLinks.tsx'
import { SharingLink } from '../components/Sharing.tsx'
import { useViewOnly } from '../state/store.ts'
import { ADD_SPENDING, reportHref } from '../state/reportRoute.ts'
import { forkWithPatch } from '../state/forks.ts'
import { useTracking } from '../state/tracking.ts'
import { nudgeMonth, useGoals, useGoalsAccess } from '../state/goals.ts'
import { goalProgress, nearestGoal } from '../engine/goals.ts'
import { mcShort, MonteCarloLink } from '../components/MonteCarlo.tsx'
import { monthsShort, scoreExplainer, scoreGradeLabel, scoreOf, spends, untested, type PlanScore } from '../engine/score.ts'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { categoryLabel } from '../lib/labels.ts'

const B = 'not-italic font-bold'

export function Overview() {
  const r = useActive()
  const real = useStore((s) => s.ws.realTerms)
  const { money, conv, symbol } = useMoney()
  // A what-if belongs to the scenario it was made on: switching scenario starts clean.
  const [wi, setWi] = useState<{ id: string; w: WhatIf }>({ id: r.scenario.id, w: NO_WHATIF })
  if (wi.id !== r.scenario.id) setWi({ id: r.scenario.id, w: NO_WHATIF }) // adjust state during render, React's pattern for this
  const whatIf = wi.id === r.scenario.id ? wi.w : NO_WHATIF
  const setWhatIf = (w: WhatIf) => setWi({ id: r.scenario.id, w })
  const deferred = useDeferredValue(whatIf)
  const adjusted = useMemo(() => applyWhatIf(r, deferred), [r, deferred])
  const an = useAnalysis(adjusted, deferred.spendFactor)
  const [bands, setBands] = useState(true)
  const a = adjusted.assumptions
  const dirty = whatIf !== NO_WHATIF && (whatIf.returnDelta || whatIf.inflationDelta || whatIf.spendFactor !== 1 || whatIf.cutBack || whatIf.patch)

  const lasts = an.sim.depletedAt === null
  const success = an.mc.success
  const simBands = real ? an.mcReal.bands : an.mc.bands
  const withSwr = useStore((s) => s.features.withdrawalRate)
  const score = useMemo(() => scoreOf(a, { sim: an.sim, lifestyle: an.lifestyle, mc: { success, bandsReal: an.mcReal.bands } }, withSwr), [a, an.sim, an.lifestyle, success, an.mcReal.bands, withSwr])
  const tone = score.tone
  const blank = untested(an.sim, success) // no spending yet: no score, and adding some is the thing to do
  const viewOnly = useViewOnly()
  const endAge = a.horizonAge
  const ruleOn = !!a.spendingRule && a.spendingRule.kind !== 'fixed'
  const reportOn = useStore((s) => s.features.report)
  // Adviser links and inviting are about one's own plan: not offered on a shared one.
  const mine = useStore((s) => s.open === null)
  const linksOn = useStore((s) => s.features.adviserLinks) && mine
  const sharingOn = useStore((s) => s.features.sharing) && mine

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* HERO */}
      <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
        className="glass relative overflow-hidden rounded-[28px] p-5 sm:p-7">
        <div className="pointer-events-none absolute -end-24 -top-24 size-80 rounded-full blur-3xl opacity-40"
          style={{ background: `radial-gradient(circle, ${blank || tone === 'good' ? '#fb923c' : tone === 'warning' ? '#fbb315' : '#dc3c3d'}, transparent 70%)` }} />
        <div className="relative">
            <div className="flex flex-wrap items-center gap-2 text-sm text-ink-300">
              <span className="size-2 rounded-full" style={{ background: r.scenario.color }} />
              <span className="truncate">{r.scenario.name}</span>
              {aiApplied(r) && <AiBadge label={t('overview.ai_return.label')} title={t('overview.ai_return.title')} />}
              {r.scenario.aiIdea && <AiBadge label={t('scenarios.ai_idea.label')} title={t('scenarios.ai_idea.title', { label: r.scenario.aiIdea.label })} />}
              {r.chain.length > 1 && <span className="hidden sm:inline">{t('overview.forked_from', { name: r.chain[r.chain.length - 2].name })}</span>}
              {dirty && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-ember-500/15 px-2.5 py-0.5 text-ember-200">
                  {whatIf.patchLabel ? t('overview.whatif.includes_named', { label: whatIf.patchLabel }) : t('overview.whatif.includes')}
                  <button type="button" className="underline hover:text-ember-50" onClick={() => setWhatIf(NO_WHATIF)}>{t('common.reset')}</button>
                </span>
              )}
              {(reportOn || linksOn || sharingOn) && (
                <span className="ms-auto flex flex-wrap justify-end gap-2 max-sm:ms-0 max-sm:w-full max-sm:flex-nowrap max-sm:justify-start max-sm:overflow-x-auto no-scrollbar">
                  {sharingOn && <SharingLink className="inline-flex items-center gap-1.5 rounded-lg border border-fg/10 px-3 py-1.5 pointer-coarse:min-h-10 shrink-0 whitespace-nowrap text-sm text-ink-200 transition hover:bg-fg/[0.06]" />}
                  {linksOn && <AdviserLinksButton variant="link" label={t('adviser.share')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-fg/10 px-3 py-1.5 pointer-coarse:min-h-10 shrink-0 whitespace-nowrap text-sm text-ink-200 transition hover:bg-fg/[0.06]" />}
                  {reportOn && (
                    <a href={reportHref(r.scenario.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-fg/10 px-3 py-1.5 pointer-coarse:min-h-10 shrink-0 whitespace-nowrap text-sm text-ink-200 transition hover:bg-fg/[0.06]">
                      <FileText className="size-4" />{t('report.button')}
                    </a>
                  )}
                </span>
              )}
            </div>
          <div className={cx('mt-5 grid gap-7 lg:items-start lg:gap-10 xl:gap-14', !blank && 'lg:grid-cols-[minmax(0,1fr)_minmax(19rem,26rem)]')}>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-base text-ink-300">
              {t('overview.score.title')}
              <InfoTip text={scoreExplainer(withSwr)} />
            </p>
            {blank ? (
              <>
                <h1 className="font-display text-[64px] leading-[0.7] tracking-tight text-ink-400" aria-label={t('overview.no_spending.title')}>–</h1>
                <p className="mt-3 font-display text-2xl leading-snug sm:text-[28px]">{t('overview.no_spending.title')}</p>
                <p className="mt-2 max-w-2xl text-base text-ink-300">{t('overview.no_spending.text')}</p>
                {!viewOnly && <Button variant="primary" className="mt-5" onClick={() => { location.hash = ADD_SPENDING }}><Plus className="size-4" />{t('overview.no_spending.add')}</Button>}
              </>
            ) : (
              <>
                <div className={cx('flex flex-wrap items-end gap-x-4 gap-y-2 transition-opacity', an.pending && 'opacity-60')}>
                  <h1 className={cx('font-display text-[64px] sm:text-[88px] leading-[0.95] tracking-tight tnum', TONE_TEXT[tone])}>
                    {full(score.score, 1)}<span className="ms-1 text-3xl sm:text-4xl text-ink-400">{t('overview.score.out_of')}</span>
                  </h1>
                  <span className={cx('mb-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium', TONE_PILL[tone])}>
                    {tone === 'good' ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}{scoreGradeLabel(score.label)}
                  </span>
                </div>
                <p className="mt-5 font-display text-2xl leading-snug sm:text-[28px]">
                  {rich(t('overview.succeeds.headline', { runs: an.mc.runs }), { slots: { share: <span className={cx('tnum', TONE_TEXT[tone])}>{pct(success, 0)}</span> } })}
                </p>
                <p className="mt-2 text-base text-ink-300">{rich(t('overview.succeeds.means', { age: endAge }), { em: 'not-italic font-medium text-ink-100' })} <MonteCarloLink>{t('overview.succeeds.what')}</MonteCarloLink></p>
              </>
            )}

            {/* Scored because it can fail anyway (no assets, a large one-off): spending is still what is missing. */}
            {!blank && !spends(an.sim) && !viewOnly && <Button variant="primary" className="mt-5" onClick={() => { location.hash = ADD_SPENDING }}><Plus className="size-4" />{t('overview.no_spending.add')}</Button>}
          </div>
          {!blank && <ScoreBreakdown score={score} fire={withSwr && an.lifestyle > 0 ? { number: money(an.fireNumber, { compact: true }), funded: an.fiRatio, swr: a.swr } : null} />}
          </div>
            {!blank && <OutcomeSpread success={success} runs={an.mc.runs} ages={an.mc.runOutAges} horizonAge={endAge} typicalDry={ageDry(simBands, 'p50', a.birthYear)} worstDry={ageDry(simBands, 'p10', a.birthYear)} />}
            <ExpectedPath r={r} a={a} an={an} blank={blank} lasts={lasts} success={success} real={real} money={money} endAge={endAge} />
            {ruleOn && (
              <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-fg/[0.05] px-3 py-1.5 text-sm text-ink-300">
                <Scissors className="size-3.5" />{t('overview.cuts', { count: Math.round(an.mc.leanYearsMedian), share: pct(an.mc.leanShare, 0), worst: Math.round(an.mc.leanYearsP90), worst_share: pct(0.1, 0) })}
              </span>
            )}
        </div>
      </motion.section>

      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[1fr_340px]">
        <Card
          title={t('overview.wealth.title')}
          subtitle={real ? t('overview.wealth.subtitle_real') : t('overview.wealth.subtitle_nominal')}
          action={
            <div className="flex items-center gap-2">
              <Segmented size="sm" value={real ? 'real' : 'nominal'} onChange={(v) => setDisplay({ realTerms: v === 'real' })}
                options={[{ value: 'nominal', label: t('overview.terms.nominal') }, { value: 'real', label: t('overview.terms.real') }]} />
            </div>
          }
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <Legend items={[
              { label: t('overview.wealth.legend.expected'), color: C.ember },
              ...(bands ? [{ label: t('overview.wealth.legend.median'), color: C.violet, dashed: true }, { label: t('overview.wealth.legend.range'), color: 'rgba(152,135,239,0.45)' }] : []),
            ]} />
            <span className="flex items-center gap-1.5">
              <Toggle checked={bands} onChange={setBands} label={<span className="text-sm">{t('overview.wealth.bands')}</span>} />
              <InfoTip text={t('overview.wealth.bands_info', { mc: mcShort(), share: pct(0.8, 0) })} />
            </span>
          </div>
          <WealthChart sim={an.sim} mc={real ? an.mcReal : an.mc} real={real} conv={conv} symbol={symbol}
            fireLine={withSwr ? an.fireNumber : undefined} birthYear={a.birthYear} showBands={bands} />
          {bands && <div className="mt-2 flex justify-end"><MonteCarloLink>{t('overview.wealth.bands_link')}</MonteCarloLink></div>}
        </Card>

        <WhatIfPanel value={whatIf} onChange={setWhatIf} dirty={!!dirty} />
      </div>


      <CheckInStrip />

      {!blank && r.flows.some((f) => f.untilStopWork) && <FinderCard />}

      {!blank && <LeversCard r={r} fragile={success < 0.85} trying={whatIf.patchLabel} onTry={(patch, label, ai) => setWhatIf({ ...whatIf, patch, patchLabel: label, patchAi: ai })} />}

      <div className={cx('grid gap-4 sm:gap-5', !blank && 'lg:grid-cols-2')}>
        <Card title={t('overview.runway.title')} subtitle={t('overview.runway.subtitle')}>
          <RunwayChart sim={an.sim} conv={conv} symbol={symbol} />
        </Card>
        {!blank && <SpendingCard />}
      </div>

      <Card title={t('overview.annual.title')} subtitle={t('overview.annual.subtitle')}>
        <AnnualFlowChart sim={an.sim} conv={conv} symbol={symbol} />
      </Card>

      {ruleOn && (
        <Card title={t('overview.spend_band.title')} subtitle={t('overview.spend_band.subtitle')}>
          <SpendBandChart sim={an.sim} mc={an.mc} inflation={a.inflation} conv={conv} symbol={symbol} />
        </Card>
      )}
    </div>
  )
}

/** The smooth projection, with the plan's own inputs spelled out so it is clear what "expected" is built from. */
function ExpectedPath({ r, a, an, blank, lasts, success, real, money, endAge }: {
  r: Resolved; a: Resolved['assumptions']; an: { sim: SimResult; lifestyle: number; sustainableMonthly: number }
  /** No score yet: nothing about the simulations, which are not shown either. */
  blank: boolean
  lasts: boolean; success: number; real: boolean; money: (n: number, o?: { compact?: boolean }) => string; endAge: number
}) {
  const income = r.flows.filter((f) => f.kind === 'income' && f.amount > 0)
  const start = toBase(a.startAssets, a.startAssetsCurrency ?? a.baseCurrency, a)
  const factors: [string, ReactNode][] = [
    [t('overview.expected.returns'), t('overview.expected.returns_value', { rate: pct(a.returnRate) })],
    [t('overview.expected.inflation'), t('overview.expected.inflation_value', { rate: pct(a.inflation) })],
    [t('overview.expected.start'), money(start, { compact: true })],
    [t('overview.expected.spending'), t('overview.expected.spending_value', { amount: money(an.lifestyle, { compact: true }) })],
    [t('overview.expected.income'), income.length
      ? (a.stopWorkDate ? t('overview.expected.income_until', { count: income.length, date: fmtYm(a.stopWorkDate) }) : t('overview.expected.income_value', { count: income.length }))
      : t('overview.expected.none')],
    [t('overview.expected.one_offs'), r.oneOffs.length ? t('overview.expected.one_offs_value', { count: r.oneOffs.length }) : t('overview.expected.none')],
  ]
  const change = an.lifestyle > 0 ? an.sustainableMonthly / an.lifestyle - 1 : 0
  // How far short, in months: the plan runs to the end of the year you reach the horizon age, so "age 90" can mean a few months short.
  const shortMonths = monthsShort(lasts ? null : an.sim.depletedAt, a.birthYear, a.horizonAge)
  const near = !lasts && shortMonths < 12 // essentially makes it: short by under a year
  const shortText = shortMonths < 12
    ? t('overview.expected.short_months', { count: Math.max(1, shortMonths) })
    : t('overview.expected.short_years', { count: Math.round(shortMonths / 12), age: endAge })
  const digits = Math.abs(change) < 0.01 ? 1 : 0
  const changeText = num(change, { style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: digits, maximumFractionDigits: digits })
  const precise = Math.abs(change) < 0.05 // close call: show full amounts so the two figures visibly differ
  // The smooth path can last while most simulated markets fail. Then "you could spend more" would contradict the
  // score, so that line is kept for plans that also pass the simulations.
  const robust = success >= ROBUST
  const runsOut = { date: lasts ? '' : fmtYm(an.sim.depletedAt!), age: an.sim.depletedAge ?? '', short: shortText }
  const spends = an.lifestyle > 0
  return (
    <div className={cx('mt-6 rounded-2xl border p-4 sm:p-5', lasts ? 'border-fg/[0.07] bg-fg/[0.03]' : near ? 'border-amber-300/25 bg-amber-300/[0.05]' : 'border-red-400/20 bg-red-400/[0.05]')}>
      <h3 className="text-lg font-semibold text-ink-100">{t('overview.expected.title')}</h3>
      <p className="mt-0.5 text-sm text-ink-400">{t('overview.expected.subtitle')}</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 2xl:grid-cols-6">
        {factors.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-sm text-ink-400">{k}</dt>
            <dd className="mt-0.5 text-base leading-snug text-ink-100">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 border-t border-fg/[0.07] pt-4 text-base leading-relaxed text-ink-300">
        {lasts ? (
          <>
            <p>{rich(real ? t('overview.expected.lasts_real', { age: endAge }) : t('overview.expected.lasts', { age: endAge }), {
              em: cx(B, robust ? 'text-emerald-300' : 'text-ink-100'),
              slots: { amount: <b className="text-ink-100">{money(real ? an.sim.endReal : an.sim.endBalance, { compact: true })}</b> },
            })}</p>
            {robust && spends && <p className="mt-1">{rich(t('overview.expected.could_spend', { change: changeText, current: money(an.lifestyle, { compact: !precise }) }), {
              slots: { amount: <b className="text-ink-100">{t('overview.per_month', { amount: money(an.sustainableMonthly, { compact: !precise }) })}</b> },
            })}</p>}
            {!robust && <p className="mt-1">{rich(t('overview.expected.hopeful'), {
              em: 'not-italic text-ink-200',
              slots: { share: <b className="text-ink-100">{pct(1 - success, 0)}</b> },
            })}</p>}
          </>
        ) : (
          <>
            <p>
              {rich(near ? t('overview.expected.runs_out_near', runsOut) : t('overview.expected.runs_out', runsOut), {
                em: cx(B, near ? 'text-amber-300' : 'text-red-300'),
              })}
            </p>
            <p className="mt-1">{rich(near
              ? t('overview.expected.trim', { current: money(an.lifestyle, { compact: !precise }), change: changeText })
              : t('overview.expected.to_last', { age: endAge, current: money(an.lifestyle, { compact: !precise }), change: changeText }), {
              slots: { amount: <b className="text-ink-100">{t('overview.per_month', { amount: money(an.sustainableMonthly, { compact: !precise }) })}</b> },
            })}</p>
          </>
        )}
        {(robust || !lasts) && !blank && <p className="mt-2 text-sm text-ink-400">{t('overview.expected.footnote')}</p>}
      </div>
    </div>
  )
}

const TONE_TEXT = { good: 'text-emerald-300', warning: 'text-amber-300', critical: 'text-red-300' } as const
const TONE_PILL = { good: 'bg-good/15 text-emerald-300', warning: 'bg-warning/15 text-amber-300', critical: 'bg-critical/15 text-red-300' } as const
const TONE_BAR = { good: 'bg-emerald-400', warning: 'bg-amber-400', critical: 'bg-red-400' } as const

type Bands = { year: number; p10: number; p50: number }[]
/** Age (at the end of that year) when the given percentile path runs out of money, or null if it never does. */
const ageDry = (bands: Bands, k: 'p10' | 'p50', birthYear: number) => {
  const b = bands.find((x) => x[k] <= 0)
  return b ? b.year - birthYear : null
}

const SPREAD_COLORS = ['#34d399', '#fbbf24', '#fb923c', '#f87171']

/** Where all the simulations end up: lasts to the horizon, or runs out in the last 5 years, 5-15 years early, or earlier still. */
function OutcomeSpread({ success, runs, ages, horizonAge, typicalDry, worstDry }: {
  success: number; runs: number; ages: number[]; horizonAge: number; typicalDry: number | null; worstDry: number | null
}) {
  const n = Math.max(1, runs)
  const count = (lo: number, hi: number) => ages.filter((x) => x >= lo && x < hi).length
  // The horizon is the end of the year you reach that age, so running out in that final year is age === horizonAge.
  const near = count(horizonAge - 5, horizonAge + 1)
  const segs = [
    { label: t('overview.spread.lasts', { age: horizonAge }), share: success, color: SPREAD_COLORS[0] },
    { label: t('overview.spread.runs_out_between', { from: horizonAge - 5, to: horizonAge }), share: near / n, color: SPREAD_COLORS[1] },
    { label: t('overview.spread.runs_out_between', { from: horizonAge - 15, to: horizonAge - 5 }), share: count(horizonAge - 15, horizonAge - 5) / n, color: SPREAD_COLORS[2] },
    { label: t('overview.spread.runs_out_before', { age: horizonAge - 15 }), share: count(0, horizonAge - 15) / n, color: SPREAD_COLORS[3] },
  ].filter((x) => x.share > 0.0005)
  return (
    <div className="mt-7 border-t border-fg/[0.07] pt-6">
      <p className="text-lg font-semibold text-ink-100">{t('overview.spread.title', { runs })}</p>
      <div className="mt-3.5 flex h-4 gap-1 overflow-hidden rounded-full" role="img" aria-label={list(segs.map((x) => t('overview.spread.aria_item', { label: x.label, share: pct(x.share, 0) })))}>
        {segs.map((x) => <motion.div key={x.label} className="h-full" style={{ background: x.color }} initial={false} animate={{ width: `${x.share * 100}%` }} transition={{ duration: 0.8, ease: 'easeOut' }} />)}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        {segs.map((x) => (
          <li key={x.label} className="min-w-0">
            <div className="flex items-baseline gap-1.5"><i className="size-2 shrink-0 rounded-full" style={{ background: x.color }} /><span className="font-display text-[28px] leading-none tnum text-ink-50">{pct(x.share, 0)}</span></div>
            <div className="mt-1.5 ps-3.5 text-sm leading-tight text-ink-300">{x.label}</div>
          </li>
        ))}
      </ul>
      <p className="mt-5 text-base leading-relaxed text-ink-300">
        {rich(typicalDry !== null
          ? (worstDry !== null && worstDry !== typicalDry
            ? t('overview.spread.typical_worst', { typical: typicalDry, worst: worstDry, share: pct(0.1, 0) })
            : t('overview.spread.typical', { typical: typicalDry }))
          : (worstDry !== null ? t('overview.spread.lasts_worst', { worst: worstDry, share: pct(0.1, 0) }) : t('overview.spread.typical_lasts')),
        { em: 'not-italic font-bold text-ink-100' })}{' '}
        {near / n >= 0.1 && <><br />{t('overview.spread.close_calls', { share: pct(near / n, 0), age: horizonAge })}</>}
      </p>
    </div>
  )
}

/** The four ingredients of the plan score, each on its own 0-10 scale. */
function ScoreBreakdown({ score, fire }: { score: PlanScore; fire: { number: string; funded: number; swr: number } | null }) {
  return (
    <div className="w-full rounded-2xl border border-fg/[0.07] bg-shade/20 p-4 sm:p-5">
      <p className="text-lg font-semibold text-ink-100">{t('overview.breakdown.title')}</p>
      <ul className="mt-4 space-y-4">
        {score.parts.map((p) => {
          const pt = p.value >= 7 ? 'good' : p.value >= 4 ? 'warning' : 'critical'
          return (
            <li key={p.key}>
              <div className="flex items-baseline justify-between gap-2 text-base">
                <span className="text-ink-100">{p.label} <span className="text-sm text-ink-400">· {pct(p.weight, 0)}</span></span>
                <span className={cx('tnum font-medium', TONE_TEXT[pt])}>{full(p.value, 1)}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-fg/[0.08]">
                <motion.div className={cx('h-full rounded-full', TONE_BAR[pt])} initial={false} animate={{ width: `${p.value * 10}%` }} transition={{ duration: 0.7, ease: 'easeOut' }} />
              </div>
              <p className="mt-1.5 text-sm leading-snug text-ink-400">{p.note}</p>
            </li>
          )
        })}
      </ul>
      {fire && (
        <p className="mt-4 border-t border-fg/[0.07] pt-3 text-sm text-ink-300">
          <span className="flex items-center gap-1">{rich(t('overview.fire.number'), { slots: { amount: <b className="tnum text-ink-100">{fire.number}</b> } })}<InfoTip text={t('overview.fire.info', { rate: pct(fire.swr) })} /></span>
          <span className={cx('tnum', fire.funded >= 1 ? 'text-emerald-300' : 'text-ink-400')}>{t('overview.fire.funded', { share: pct(Math.min(fire.funded, 9.99), 0) })}</span>
        </p>
      )}
    </div>
  )
}

function Slider({ label, info, value, min, max, step, format, onChange }: {
  label: string; info: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void
}) {
  const p = ((value - min) / (max - min)) * 100
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="flex items-center gap-1.5 text-sm text-ink-300">{label}<InfoTip text={info} /></span>
        <span className={cx('text-sm tnum font-medium', value === (min + max) / 2 || value === 1 || value === 0 ? 'text-ink-300' : 'text-ember-300')}>{format(value)}</span>
      </div>
      <input type="range" className="slider pointer-coarse:mt-3" min={min} max={max} step={step} value={value}
        style={{ ['--p' as string]: `${p}%` }} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}

/** The default guardrails' percentages, for the sentence that explains them. */
function guardrailParams() {
  const g = DEFAULT_GUARDRAILS.kind === 'guardrails' ? DEFAULT_GUARDRAILS : { cut: 0.25, trigger: 0.15, restore: 0.05 }
  return { cut: pct(g.cut, 0), trigger: pct(g.trigger, 0), restore: pct(g.restore, 0) }
}

function WhatIfPanel({ value, onChange, dirty }: { value: WhatIf; onChange: (w: WhatIf) => void; dirty: boolean }) {
  const r = useActive()
  const viewOnly = useViewOnly()
  const a = r.assumptions
  const signed = (v: number) => t('overview.whatif.points', { value: num(v * 100, { signDisplay: 'exceptZero', minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
  const save = () => transaction(() => {
    const name = value.patchLabel
      ? t('overview.whatif.fork_name', { name: r.scenario.name, change: value.patchLabel })
      : t('scenarios.default.fork', { name: r.scenario.name })
    const id = forkWithPatch(r, value.patch, name, value.patchAi)
    if (!id) return
    if (value.returnDelta) setAssumption(id, 'returnRate', +(a.returnRate + value.returnDelta).toFixed(4))
    if (value.inflationDelta) setAssumption(id, 'inflation', +(a.inflation + value.inflationDelta).toFixed(4))
    if (value.cutBack && (a.spendingRule?.kind ?? 'fixed') === 'fixed') setAssumption(id, 'spendingRule', DEFAULT_GUARDRAILS)
    if (value.spendFactor !== 1) {
      for (const f of r.flows) if (f.kind === 'expense' && f.category !== 'Taxes') upsertItem(id, 'flows', { ...f, amount: Math.round(f.amount * value.spendFactor) })
    }
    onChange(NO_WHATIF)
  })
  return (
    <Card title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-ember-400" />{t('overview.whatif.title')}</span>}
      subtitle={t('overview.whatif.subtitle')}
      action={dirty ? <button type="button" onClick={() => onChange(NO_WHATIF)} title={t('common.reset')} className="text-ink-400 hover:text-ink-100"><RotateCcw className="size-4" /></button> : undefined}>
      {value.patch && (
        <div className="mb-3 flex items-start justify-between gap-2 rounded-xl bg-ember-500/10 px-3 py-2 text-sm text-ember-200">
          <span>{rich(t('overview.whatif.trying'), { slots: { label: <b>{value.patchLabel}</b> } })} {value.patchAi && <AiBadge label={t('scenarios.ai_idea.label')} />}</span>
          <button type="button" className="shrink-0 underline" onClick={() => onChange({ ...value, patch: undefined, patchLabel: undefined, patchAi: undefined })}>{t('overview.whatif.clear')}</button>
        </div>
      )}
      <div className="space-y-4">
        <Slider label={t('overview.whatif.returns', { rate: pct(a.returnRate) })} info={t('overview.whatif.returns_info')} value={value.returnDelta} min={-0.04} max={0.04} step={0.0025}
          format={signed} onChange={(v) => onChange({ ...value, returnDelta: v })} />
        <Slider label={t('overview.whatif.inflation', { rate: pct(a.inflation) })} info={t('overview.whatif.inflation_info')} value={value.inflationDelta} min={-0.02} max={0.02} step={0.0025}
          format={signed} onChange={(v) => onChange({ ...value, inflationDelta: v })} />
        <Slider label={t('overview.whatif.spending')} info={t('overview.whatif.spending_info')} value={value.spendFactor} min={0.5} max={1.5} step={0.05}
          format={(v) => num(v - 1, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 0 })} onChange={(v) => onChange({ ...value, spendFactor: v })} />
        {(a.spendingRule?.kind ?? 'fixed') === 'fixed' && <div className="flex items-center gap-1.5">
          <Toggle checked={!!value.cutBack}
            onChange={(cutBack) => onChange({ ...value, cutBack })} label={<span className="text-sm text-ink-300">{t('overview.whatif.cut_back')}</span>} />
          <InfoTip text={t('overview.whatif.cut_back_info', guardrailParams())} />
        </div>}
      </div>
      {!viewOnly && (
        <>
          <Button variant={dirty ? 'primary' : 'subtle'} disabled={!dirty} className="mt-5 w-full" onClick={save}>
            <GitBranch className="size-4" />{t('overview.whatif.save')}
          </Button>
          <p className="mt-2 text-sm text-ink-500 flex items-center gap-1.5"><Flame className="size-3" />{t('overview.whatif.save_note')}</p>
        </>
      )}
    </Card>
  )
}

function SpendingCard() {
  const r = useActive()
  const { money } = useMoney()
  const { categories: rows, monthly: total } = yearOneSpend(r)
  return (
    <Card title={t('overview.spending.title')} subtitle={t('overview.spending.subtitle', { amount: money(total, { compact: true }) })}>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full">
        {rows.map((x) => (
          <motion.div key={x.category} title={t('overview.spending.item_title', { category: categoryLabel(x.category), amount: money(x.monthly) })} className="h-full first:rounded-s-full last:rounded-e-full"
            style={{ background: categoryColor(x.category) }} initial={{ width: 0 }} animate={{ width: `${(x.monthly / total) * 100}%` }} transition={{ duration: 0.6 }} />
        ))}
      </div>
      <ul className="mt-4 space-y-2.5">
        {rows.map((x) => (
          <li key={x.category} className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 text-sm">
            <span className="size-2.5 rounded-[3px]" style={{ background: categoryColor(x.category) }} />
            <span className="truncate text-ink-200">{categoryLabel(x.category)}</span>
            <span className="tnum text-ink-100">{money(x.monthly)}</span>
            <span className="w-11 text-end tnum text-sm text-ink-400">{pct(x.monthly / total, 0)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** One-line "how am I doing vs plan" summary once the user has check-ins. */
function CheckInStrip() {
  const tracking = useTracking()
  const { money } = useMoney()
  const r = useActive()
  const access = useGoalsAccess()
  const goals = useGoals()
  const viewOnly = useViewOnly()
  const row = tracking.latestComparable
  // The closest goal still to reach (only what exists, no simulation here).
  const near = useMemo(() => (access.on && tracking.rows.length ? nearestGoal(goals.map((goal) => ({ goal, progress: goalProgress(goal, r, tracking, null) }))) : null), [access.on, goals, r, tracking])
  const nudge = viewOnly ? null : nudgeMonth(tracking.latest?.actual.date)
  if (!row || row.diff === null) return null
  const ahead = row.diff >= 0
  const tone = ahead ? 'good' : row.diffPct! > -0.05 ? 'warning' : 'critical'
  const diff = {
    amount: money(Math.abs(row.diff), { compact: true }),
    share: num(ahead ? Math.abs(row.diffPct!) : -Math.abs(row.diffPct!), { style: 'percent', signDisplay: 'always', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  }
  return (
    <a href={nudge ? `#/track?add=${nudge}` : '#/track'} className="glass flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-4 py-3 text-sm transition hover:border-fg/15">
      <span className={cx('size-2 rounded-full', tone === 'good' ? 'bg-good' : tone === 'warning' ? 'bg-warning' : 'bg-critical')} />
      <span className="text-ink-300">{t('overview.checkin.latest', { date: fmtYm(row.actual.date) })}</span>
      <b className="tnum">{money(row.value, { compact: true })}</b>
      <span className={cx(tone === 'good' ? 'text-emerald-300' : tone === 'warning' ? 'text-amber-300' : 'text-red-300')}>
        {ahead ? t('overview.checkin.ahead', diff) : t('overview.checkin.behind', diff)}
      </span>
      {near && <span className="text-ink-300">{t('overview.checkin.goal', { name: near.goal.name, share: num(Math.min(near.progress.share!, 0.99), { style: 'percent', maximumFractionDigits: 0 }) })}</span>}
      {nudge && <span className="text-amber-300">{t('overview.checkin.nudge', { month: fmtYm(nudge) })}</span>}
      <span className="ms-auto text-sm text-ink-400">{t('overview.checkin.view')}</span>
    </a>
  )
}

// ---------------------------------------------------------------- retirement date finder

const TARGETS: { value: string; target: FinderTarget }[] = [
  { value: '75', target: { kind: 'success', min: 0.75 } },
  { value: '85', target: DEFAULT_TARGET },
  { value: '95', target: { kind: 'success', min: 0.95 } },
  { value: 'det', target: { kind: 'deterministic' } },
]
const targetKey = (x: FinderTarget) => (x.kind === 'deterministic' ? 'det' : String(Math.round(x.min * 100)))
const targetLabel = (x: FinderTarget) => (x.kind === 'deterministic' ? t('overview.finder.target_det') : t('overview.finder.target_success', { share: pct(x.min, 0) }))

function monthsLabel(n: number) {
  const m = Math.abs(n)
  const y = Math.floor(m / 12)
  const rest = m % 12
  const years = t('overview.finder.span_years', { count: y })
  const months = t('overview.finder.span_months', { count: rest })
  return y && rest ? t('overview.finder.span_both', { years, months }) : y ? years : months
}

function FinderCard() {
  const viewOnly = useViewOnly()
  const r = useActive()
  const { money, conv, symbol } = useMoney()
  const [capAge, setCapAge] = useState(70)
  const f = useFinder(r, capAge)
  const a = r.assumptions
  const id = r.scenario.id
  const res = f.result
  const target = f.target
  const points = f.running ? f.progress : res?.points ?? []
  const setTarget = (v: string) => setAssumption(id, 'finderTarget', TARGETS.find((x) => x.value === v)!.target)
  const e = res?.earliest ?? null
  const use = () => e && setAssumption(id, 'stopWorkDate', e.date)
  const fork = () => {
    if (!e) return
    transaction(() => {
      const nid = createScenario('fork', id, t('overview.finder.fork_name', { name: r.scenario.name, date: fmtYm(e.date) }))
      if (nid) setAssumption(nid, 'stopWorkDate', e.date)
    })
  }
  const last = res?.points[res.points.length - 1]
  return (
    <Card title={<span className="flex items-center gap-2"><Flame className="size-4 text-ember-400" />{t('overview.finder.title')}</span>}
      subtitle={t('overview.finder.subtitle')}
      action={
        <div className="flex items-center gap-2">
          <ReadOnly.Provider value={viewOnly}>
            <Select className="!h-9 !text-sm" value={targetKey(target)} onChange={setTarget} options={TARGETS.map((x) => ({ value: x.value, label: targetLabel(x.target) }))} />
          </ReadOnly.Provider>
          <Select className="!h-9 !text-sm" value={String(capAge)} onChange={(v) => setCapAge(Number(v))}
            options={[60, 65, 70, 75].map((v) => ({ value: String(v), label: t('overview.finder.cap_age', { age: v }) }))} />
        </div>
      }>
      {!res && !f.running && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={f.run}><Sparkles className="size-4" />{t('overview.finder.run')}</Button>
          <p className="text-sm text-ink-300">{target.kind === 'success'
            ? t('overview.finder.intro_success', { age: capAge, share: pct(target.min, 0) })
            : t('overview.finder.intro_det', { age: capAge })}</p>
        </div>
      )}
      {f.running && <p className="text-sm text-ink-300">{t('overview.finder.searching', { count: f.progress.length })}</p>}
      {res && !f.running && (
        <div className={cx(f.stale && 'opacity-60')}>
          {res.status === 'found' && e && (
            <p className="text-lg leading-snug">{rich(t('overview.finder.earliest'), { slots: { date: <b className="font-display text-2xl ember-text">{fmtYm(e.date)}</b> } })} <span className="text-ink-300">{t('overview.finder.age', { age: e.age })}</span>
              {res.deltaMonths !== null && res.deltaMonths !== 0 && <span className="block text-sm text-ink-300">{res.deltaMonths < 0 ? t('overview.finder.earlier', { span: monthsLabel(res.deltaMonths) }) : t('overview.finder.later', { span: monthsLabel(res.deltaMonths) })}</span>}
            </p>
          )}
          {res.status === 'already' && e && (
            <p className="text-lg leading-snug">{rich(target.kind === 'success'
              ? t('overview.finder.already_success', { share: pct(e.success, 0), target: pct(target.min, 0) })
              : t('overview.finder.already_det', { share: pct(e.success, 0) }), { em: cx(B, 'ember-text') })}</p>
          )}
          {res.status === 'unreachable' && last && (
            <p className="text-sm leading-snug text-ink-200">{rich(target.kind === 'success'
              ? t('overview.finder.unreachable_success', { age: res.capAge, share: pct(last.success, 0) })
              : t('overview.finder.unreachable_det', { age: res.capAge }), {
              slots: { amount: <b className="text-ink-100">{t('overview.per_month_long', { amount: money(last.sustainableMonthly, { compact: true }) })}</b> },
            })}</p>
          )}
          <div className="mt-3">
            <TradeoffChart points={points} target={target.kind === 'success' ? target.min : undefined} currentDate={a.stopWorkDate} solvedDate={e?.date}
              conv={conv} symbol={symbol} birthYear={a.birthYear} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!viewOnly && e && res.status !== 'already' && <Button variant="primary" disabled={e.date === a.stopWorkDate} onClick={use}>{t('overview.finder.use')}</Button>}
            {!viewOnly && e && <Button onClick={fork}><GitBranch className="size-4" />{t('overview.finder.save')}</Button>}
            {f.stale && <Button variant="subtle" onClick={f.run}><RotateCcw className="size-4" />{t('overview.finder.recalculate')}</Button>}
            {!f.stale && <Button variant="ghost" onClick={f.run}>{t('overview.finder.run_again')}</Button>}
          </div>
        </div>
      )}
      {f.running && points.length > 0 && <div className="mt-3"><TradeoffChart points={points} target={target.kind === 'success' ? target.min : undefined} currentDate={a.stopWorkDate} conv={conv} symbol={symbol} birthYear={a.birthYear} /></div>}
    </Card>
  )
}
