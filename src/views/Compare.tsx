import { useMemo } from 'react'
import { Check, Link2 } from 'lucide-react'
import { resolveScenario } from '../engine/resolve.ts'
import { quickAnalysis } from '../engine/analysis.ts'
import { useAnalysis } from '../state/analysis.ts'
import type { Resolved } from '../engine/types.ts'
import { setActive, setDisplay, useStore } from '../state/store.ts'
import { useMoney, pct, full, fmtYm } from '../lib/format.ts'
import { scoreExplainer, scoreOf, untested } from '../engine/score.ts'
import { t } from '../i18n.ts'
import type { Assumptions, Scenario, SpendingRule } from '../engine/types.ts'
import { CompareChart, Legend } from '../components/charts.tsx'
import { AiBadge, Card, InfoTip, Segmented, cx } from '../components/ui.tsx'
import { mcShort, MonteCarloLink } from '../components/MonteCarlo.tsx'
import { MixBar } from '../components/Holdings.tsx'
import { CLASSES } from '../engine/marketAssumptions.ts'

// What a fork changed, as people read it (evaluated when shown, so in the language in use).
const LABELS: Partial<Record<keyof Assumptions, (v: never) => string>> = {
  returnRate: (v: number) => t('compare.change.return', { value: pct(v) }),
  inflation: (v: number) => t('compare.change.inflation', { value: pct(v) }),
  startAssets: (v: number) => t('compare.change.start_assets', { value: full(v) }),
  horizonAge: (v: number) => t('compare.change.horizon_age', { age: v }),
  startDate: (v: string) => t('compare.change.start_date', { date: fmtYm(v) }),
  volatility: (v: number) => t('compare.change.volatility', { value: pct(v) }),
  swr: (v: number) => t('compare.change.swr', { value: pct(v) }),
  stopWorkDate: (v: string) => t('compare.change.stop_work', { date: fmtYm(v) }),
  taxMode: (v: string) => (v === 'rate' ? t('compare.change.tax_rate') : t('compare.change.tax_amounts')),
  incomeTaxRate: (v: number) => t('compare.change.income_tax', { value: pct(v) }),
  gainsTaxRate: (v: number) => t('compare.change.gains_tax', { value: pct(v) }),
  spendingRule: (v: SpendingRule) => v.kind === 'guardrails' ? t('compare.change.guardrails', { cut: pct(v.cut, 0), trigger: pct(v.trigger, 0) })
    : v.kind === 'band' ? t('compare.change.band', { floor: pct(v.floor, 0), ceiling: pct(v.ceiling, 0) }) : t('compare.change.never_cut'),
}

export function Compare() {
  const scenarios = useStore((s) => s.ws.scenarios)
  const compareIds = useStore((s) => s.ws.compareIds)
  const real = useStore((s) => s.ws.realTerms)
  const fx = useStore((s) => s.fx)
  const { conv, symbol } = useMoney()

  // Nothing picked yet: start with the active scenario and the next ones, rather than an empty page.
  const activeId = useStore((s) => s.ws.activeId)
  const ids = compareIds.length ? compareIds : [activeId, ...scenarios.map((s) => s.id).filter((x) => x !== activeId)].slice(0, 3)
  const selected = scenarios.filter((s) => ids.includes(s.id))
  const results = useMemo(
    () => selected.map((s) => {
      const r = resolveScenario(scenarios, s.id)
      return { s, r, an: quickAnalysis(r) }
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scenarios, ids.join(), fx],
  )
  const toggle = (id: string) =>
    setDisplay({ compareIds: ids.includes(id) ? (ids.length > 1 ? ids.filter((x) => x !== id) : ids) : [...ids, id] })

  const best = results.length ? Math.max(...results.map((x) => (real ? x.an.sim.endReal : x.an.sim.endBalance))) : 0

  return (
    <div className="space-y-4 sm:space-y-5">
      <Card title={t('compare.title')} subtitle={t('compare.subtitle')}
        action={<Segmented size="sm" value={real ? 'real' : 'nominal'} onChange={(v) => setDisplay({ realTerms: v === 'real' })}
          options={[{ value: 'nominal', label: t('compare.terms.nominal') }, { value: 'real', label: t('compare.terms.real') }]} />}>
        <div className="flex flex-wrap gap-2">
          {scenarios.map((s) => {
            const on = ids.includes(s.id)
            return (
              <button key={s.id} type="button" onClick={() => toggle(s.id)}
                className={cx('inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition',
                  on ? 'border-fg/20 bg-fg/[0.08] text-ink-100' : 'border-fg/[0.06] text-ink-400 hover:text-ink-200')}>
                <span className="grid size-4 place-items-center rounded-full" style={{ background: on ? s.color : 'transparent', boxShadow: `inset 0 0 0 2px ${s.color}` }}>
                  {on && <Check className="size-3 text-night" strokeWidth={3} />}
                </span>
                {s.name}
              </button>
            )
          })}
        </div>
        {results.length > 0 && (
          <div className="mt-5">
            <Legend items={results.map((x) => ({ label: x.s.name, color: x.s.color }))} />
            <div className="mt-2">
              <CompareChart series={results.map((x) => ({ id: x.s.id, name: x.s.name, color: x.s.color, sim: x.an.sim }))} real={real} conv={conv} symbol={symbol} />
            </div>
            <p className="mt-2 flex flex-wrap items-center justify-end gap-x-2 text-sm text-ink-500">
              {t('compare.chart_note')}
              <MonteCarloLink>{t('compare.learn_how')}</MonteCarloLink>
            </p>
          </div>
        )}
      </Card>

      {results.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {results.map(({ s, r, an }) => {
            const end = real ? an.sim.endReal : an.sim.endBalance
            return <ScenarioCard key={s.id} s={s} r={r} highlight={end === best && results.length > 1} scenarios={scenarios} />
          })}
        </div>
      )}
    </div>
  )
}

function Metric({ label, value, tone, highlight, info }: { label: string; value: string; tone?: 'good' | 'warning' | 'critical'; highlight?: boolean; info?: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1 text-sm text-ink-400">{label}{info && <InfoTip text={info} />}</div>
      <div className={cx('mt-0.5 font-display text-xl leading-tight tnum',
        tone === 'good' && 'text-emerald-300', tone === 'warning' && 'text-amber-300', tone === 'critical' && 'text-red-300', highlight && 'ember-text')}>{value.replace('/', '/\u200b') /* a long amount breaks before "month", not inside it */}</div>
    </div>
  )
}

function Diff({ s, scenarios }: { s: Scenario; scenarios: Scenario[] }) {
  const withSwr = useStore((st) => st.features.withdrawalRate)
  if (!s.parentId) {
    const rule = s.assumptions.spendingRule
    return (
      <p className="mt-3 border-t border-fg/[0.06] pt-3 text-sm text-ink-500">
        {t('compare.base')}{rule && rule.kind !== 'fixed' && <span className="ms-2 rounded-md bg-fg/[0.05] px-1.5 py-0.5 text-xs text-ink-300">{LABELS.spendingRule!(rule as never)}</span>}
      </p>
    )
  }
  const parent = scenarios.find((p) => p.id === s.parentId)
  const chips: string[] = []
  for (const [k, v] of Object.entries(s.assumptions)) {
    if (k === 'swr' && !withSwr) continue
    const f = LABELS[k as keyof Assumptions]
    chips.push(f ? f(v as never) : k)
  }
  for (const h of s.holdings?.items ?? []) chips.push(t('compare.change.item', { name: h.name || t('compare.change.holding_unnamed') }))
  if (s.holdings?.removed.length) chips.push(t('compare.change.holdings_removed', { count: s.holdings.removed.length }))
  for (const f of s.flows.items) chips.push(t('compare.change.item', { name: f.name }))
  for (const f of s.oneOffs.items) chips.push(t('compare.change.item', { name: f.name }))
  const removed = s.flows.removed.length + s.oneOffs.removed.length
  if (removed) chips.push(t('compare.change.removed', { count: removed }))
  return (
    <div className="mt-3 border-t border-fg/[0.06] pt-3">
      <p className="flex items-center gap-1 text-sm text-ink-400"><Link2 className="size-3" />{t('compare.vs', { name: parent?.name ?? '' })}</p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {chips.length === 0 && <span className="text-sm text-ink-500">{t('compare.no_changes')}</span>}
        {chips.slice(0, 8).map((c, i) => <span key={i} className="rounded-md bg-fg/[0.05] px-1.5 py-0.5 text-xs text-ink-300">{c}</span>)}
        {chips.length > 8 && <span className="text-sm text-ink-500">+{chips.length - 8}</span>}
      </div>
    </div>
  )
}

/** Per-scenario card; its Monte Carlo and solver run in the background worker. */
function ScenarioCard({ s, r, highlight, scenarios }: { s: Scenario; r: Resolved; highlight: boolean; scenarios: Scenario[] }) {
  const an = useAnalysis(r) // same run count as the Overview, so a plan shows the same success rate on both
  const real = useStore((st) => st.ws.realTerms)
  const { money } = useMoney()
  const end = real ? an.sim.endReal : an.sim.endBalance
  const withSwr = useStore((st) => st.features.withdrawalRate)
  const score = scoreOf(r.assumptions, { sim: an.sim, lifestyle: an.lifestyle, mc: { success: an.mc.success, bandsReal: an.mc.bandsReal } }, withSwr)
  const blank = untested(an.sim, an.mc.success) // no spending yet: a dash, not a perfect score
  return (
    <button type="button" onClick={() => setActive(s.id)}
      className="glass flex flex-col justify-start rounded-3xl p-4 text-start transition hover:border-fg/15 hover:-translate-y-0.5">
      <div className="flex items-center gap-2">
        <span className="size-3 rounded-full" style={{ background: s.color, boxShadow: `0 0 12px ${s.color}` }} />
        <span className="truncate font-medium">{s.name}</span>
        {s.aiIdea && <AiBadge label={t('scenarios.ai_idea.label')} title={t('scenarios.ai_idea.title', { label: s.aiIdea.label })} />}
      </div>
      {r.estimate && (
        <div className="mt-3"><MixBar compactLegend shares={r.estimate.rows.map((x) => ({ assetClass: x.assetClass, share: x.share }))} />
          <p className="mt-1 text-xs text-ink-500">{r.estimate.rows.slice(0, 3).map((x) => t('compare.mix_item', { name: CLASSES[x.assetClass].label, share: pct(x.share, 0) })).join(' · ')}</p></div>
      )}
      <div className={cx('mt-3 grid grid-cols-2 gap-3 transition-opacity', an.pending && 'opacity-60')}>
        <Metric label={t('compare.metric.score')} info={t('compare.metric.score_info', { explainer: scoreExplainer(withSwr) })}
          value={blank ? '–' : t('compare.metric.score_value', { score: full(score.score, 1) })} tone={blank ? undefined : score.tone} />
        <Metric label={t('compare.metric.success')} info={t('compare.metric.success_info', { runs: an.mc.runs, mc: mcShort() })}
          value={blank ? '–' : pct(an.mc.success, 0)} tone={blank ? undefined : an.mc.success >= 0.85 ? 'good' : an.mc.success >= 0.6 ? 'warning' : 'critical'} />
        <Metric label={t('compare.metric.expected_at', { age: r.assumptions.horizonAge })} value={money(Math.max(0, end), { compact: true })} highlight={highlight} />
        <Metric label={t('compare.metric.could_spend')} info={t('compare.metric.could_spend_info')} value={blank ? '–' : t('compare.per_month', { amount: money(an.sustainableMonthly, { compact: true }) })} />
      </div>
      <Diff s={s} scenarios={scenarios} />
    </button>
  )
}
