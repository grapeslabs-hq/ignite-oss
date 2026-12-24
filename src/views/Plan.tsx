import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDownLeft, ArrowUpRight, CalendarClock, ChevronDown, PieChart, Link2, Plus, Repeat, RotateCcw, Trash2, Undo2, Zap } from 'lucide-react'
import type { Assumptions, Currency, Flow, FlowKind, OneOff, Origin, SpendingRule } from '../engine/types.ts'
import { useActive } from '../state/derived.ts'
import { notify, removeItem, resetAssumption, collapseHoldings, resetItem, restoreItem, setAssumption, setBaseCurrency, setStartAssets, upsertItem, useStore } from '../state/store.ts'
import { currenciesInUse } from '../engine/currency.ts'
import { FxReference } from '../components/FxReference.tsx'
import { aiApplied } from '../lib/ai.ts'
import { HoldingsCard } from '../components/Holdings.tsx'
import { useViewOnly } from '../state/store.ts'
import { uid } from '../engine/seed.ts'
import { RULE_INFO } from '../lib/ruleInfo.ts'
import { DEFAULT_BAND, DEFAULT_GUARDRAILS, TAX, fmtYm, isFlexible, perMonth, simulate, toBase, yearOneSpend, ymToIndex } from '../engine/simulate.ts'
import { useAnalysis } from '../state/analysis.ts'
import { ADD_SPENDING } from '../state/reportRoute.ts'
import { formatMoney, monthShort, num, pct, useMoney } from '../lib/format.ts'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { categoryLabel } from '../lib/labels.ts'
import { CATEGORIES, categoryColor, C } from '../components/charts.tsx'
import {
  Button, Card, CurrencySelect, Field, InfoTip, MoneyInput, MonthInput, NumberInput, OriginBadge, Segmented, Select, Sheet, TextInput, Toggle, cx,
  AiBadge, ReadOnly,
} from '../components/ui.tsx'

export function Plan() {
  // A plan shared to look at: the same page with its inputs off and nothing to add, open or remove.
  const viewOnly = useViewOnly()
  return (
    <ReadOnly.Provider value={viewOnly}>
      <div className="space-y-4 sm:space-y-5">
        <AssumptionsCard />
        <HoldingsCard />
        <SpendingRuleCard />
        <CashFlows />
        <TaxesCard />
      </div>
    </ReadOnly.Provider>
  )
}

// ---------------------------------------------------------------- assumptions

/** The help text of each assumption (a function: t() runs at render time, in the language in use). */
const info = (): Record<keyof Assumptions, string> => ({
  startAssets: t('plan.info.start_assets'),
  startDate: t('plan.info.start_date'),
  birthYear: t('plan.info.birth_year'),
  horizonAge: t('plan.info.horizon_age'),
  returnRate: t('plan.info.return_rate'),
  inflation: t('plan.info.inflation'),
  volatility: t('plan.info.volatility'),
  swr: t('plan.info.swr'),
  compounding: t('plan.info.compounding'),
  baseCurrency: t('plan.info.base_currency'),
  startAssetsCurrency: t('plan.info.start_assets_currency'),
  fxRates: t('plan.info.fx_rates'),
  spendingRule: t('plan.info.spending_rule'),
  stopWorkDate: t('plan.info.stop_work_date'),
  finderTarget: t('plan.info.finder_target'),
  marketModel: t('plan.info.market_model'),
  equityShare: t('plan.info.equity_share'),
  followHoldings: t('plan.info.follow_holdings'),
  usdPerSgd: t('plan.info.usd_per_sgd'),
  taxMode: t('plan.info.tax_mode'),
  incomeTaxRate: t('plan.info.income_tax_rate'),
  gainsTaxRate: t('plan.info.gains_tax_rate'),
})

function F({ k, label, hint, className, children }: { k: keyof Assumptions; label: React.ReactNode; hint?: string; className?: string; children: React.ReactNode }) {
  const r = useActive()
  const isChild = r.chain.length > 1
  return (
    <Field label={label} hint={hint} className={className} info={info()[k]} origin={isChild ? r.assumptionOrigin[k] : undefined} onReset={() => resetAssumption(r.scenario.id, k)}>
      {children}
    </Field>
  )
}

function AssumptionsCard() {
  const r = useActive()
  const a = r.assumptions
  const id = r.scenario.id
  const o = r.assumptionOrigin
  const isChild = r.chain.length > 1
  const { money } = useMoney()
  const withSwr = useStore((s) => s.features.withdrawalRate)
  const spendNow = yearOneSpend(r).monthly || 1000
  const viewOnly = useViewOnly()
  // The technical fields wait behind "Advanced", unless this scenario overrides one of them (then it is worth seeing).
  const [advanced, setAdvanced] = useState(() => isChild && (['volatility', 'marketModel', 'equityShare', ...(withSwr ? ['swr' as const] : []), 'compounding', 'baseCurrency'] as const).some((k) => o[k] === 'overridden'))
  const set = <K extends keyof Assumptions>(k: K) => (v: Assumptions[K]) => setAssumption(id, k, v)
  const startAge = Number(a.startDate.slice(0, 4)) - a.birthYear
  const hasHoldings = r.holdings.length > 0
  const fromAi = aiApplied(r)
  const breakDown = () => upsertItem(id, 'holdings', { id: uid(), name: t('plan.assumptions.default_holding'), assetClass: 'globalEquity', amount: Math.round(r.startAssetsInput.amount), currency: r.startAssetsInput.currency })
  // Return and volatility can follow holdings; editing either by hand unlinks them (keeping the numbers on screen).
  const following = !!a.followHoldings && hasHoldings
  const setLinked = <K extends 'returnRate' | 'volatility'>(k: K) => (v: Assumptions[K]) => {
    if (following) {
      setAssumption(id, 'returnRate', +a.returnRate.toFixed(4))
      setAssumption(id, 'volatility', +a.volatility.toFixed(4))
      setAssumption(id, 'followHoldings', false)
    }
    setAssumption(id, k, v)
  }
  return (
    <Card title={t('plan.assumptions.title')} subtitle={isChild ? t('plan.assumptions.subtitle_child') : t('plan.assumptions.subtitle')}>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-3 xl:grid-cols-4">
        <F k="startAssets" label={t('plan.assumptions.start_assets')} className="max-sm:col-span-2" hint={hasHoldings ? t('plan.assumptions.from_holdings', { count: r.holdings.length }) : undefined}>
          {hasHoldings ? (
            <>
              <div className="flex h-11 items-center rounded-xl border border-fg/[0.06] bg-shade/15 px-3 text-base tnum text-ink-200">{formatMoney(a.startAssets, a.baseCurrency)}</div>
              {!viewOnly && <button type="button" onClick={() => { collapseHoldings(id); notify(t('holdings.collapsed'), { undo: true }) }} className="mt-1 text-sm text-ink-400 underline hover:text-ink-100 pointer-coarse:py-3 pointer-coarse:-my-2">{t('holdings.collapse')}</button>}
            </>
          ) : (
            <>
              <MoneyInput value={r.startAssetsInput.amount} currency={r.startAssetsInput.currency} inherited={o.startAssets === 'inherited' && isChild}
                onChange={(v) => setStartAssets(id, v, r.startAssetsInput.currency)} onCurrency={(c) => setStartAssets(id, r.startAssetsInput.amount, c)} />
              {!viewOnly && <button type="button" onClick={breakDown} className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-ember-500/10 px-2 py-1 pointer-coarse:min-h-11 text-sm font-medium text-ember-200 transition hover:bg-ember-500/20">
                <PieChart className="size-3.5" />{t('plan.assumptions.break_down')}
              </button>}
            </>
          )}
        </F>
        <F k="startDate" label={t('plan.assumptions.start_date')}>
          <MonthInput value={a.startDate} onChange={(v) => v && set('startDate')(v)} />
        </F>
        <F k="stopWorkDate" label={t('plan.assumptions.stop_work')} className="max-sm:col-span-2" hint={a.stopWorkDate ? t('plan.assumptions.age', { age: Number(a.stopWorkDate.slice(0, 4)) - a.birthYear }) : t('plan.assumptions.stop_work_hint')}>
          <MonthInput value={a.stopWorkDate} onChange={(v) => set('stopWorkDate')(v || undefined)} allowEmpty emptyLabel={t('plan.assumptions.not_set')} pickDefault={`${Number(a.startDate.slice(0, 4)) + 4}-12`} />
        </F>
        <F k="birthYear" label={t('plan.assumptions.birth_year')} hint={t('plan.assumptions.age_at_start', { age: startAge })}>
          <NumberInput grouping={false} value={a.birthYear} onChange={(v) => set('birthYear')(Math.round(v))} inherited={o.birthYear === 'inherited' && isChild} />
        </F>
        <F k="horizonAge" label={t('plan.assumptions.horizon_age')}>
          <NumberInput value={a.horizonAge} onChange={(v) => set('horizonAge')(Math.min(120, Math.max(startAge + 1, Math.round(v))))} inherited={o.horizonAge === 'inherited' && isChild} />
        </F>
        <F k="returnRate" label={<>{t('plan.assumptions.return')}{fromAi && <AiBadge className="ms-1.5" title={t('plan.assumptions.from_ai')} />}</>} hint={following ? t('plan.assumptions.following_holdings') : t('plan.assumptions.return_hint')}>
          <NumberInput value={a.returnRate} onChange={setLinked('returnRate')} scale={100} decimals={2} suffix="%" inherited={(o.returnRate === 'inherited' && isChild) || following} />
        </F>
        <F k="inflation" label={t('plan.assumptions.inflation')} hint={t('plan.assumptions.inflation_hint', { now: money(spendNow), later: money(spendNow * Math.pow(1 + a.inflation, 20), { compact: true }) })}>
          <NumberInput value={a.inflation} onChange={set('inflation')} scale={100} decimals={2} suffix="%" min={-5} inherited={o.inflation === 'inherited' && isChild} />
        </F>
      </div>
      <button type="button" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}
        className="mt-5 flex w-full items-center gap-2 border-t border-fg/[0.06] pt-3 pointer-coarse:min-h-12 text-start text-sm text-ink-400 hover:text-ink-100">
        <ChevronDown className={cx('size-4 shrink-0 transition-transform', advanced && 'rotate-180')} />
        <span className="font-medium text-ink-200">{t('plan.assumptions.advanced')}</span>
        {!advanced && <span className="truncate">{[
          t('plan.assumptions.summary.volatility', { value: pct(a.volatility) }),
          a.marketModel === 'bootstrap' ? t('plan.assumptions.summary.historical') : t('plan.assumptions.summary.random'),
          ...(withSwr ? [t('plan.assumptions.summary.swr', { value: pct(a.swr) })] : []),
          a.compounding === 'monthly' ? t('plan.assumptions.summary.monthly') : t('plan.assumptions.summary.yearly'),
          a.baseCurrency,
        ].join(' · ')}</span>}
      </button>
      {advanced && (
        <div className="mt-4">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-3 xl:grid-cols-4">
        <F k="volatility" label={<>{t('plan.assumptions.volatility')}{fromAi && <AiBadge className="ms-1.5" title={t('plan.assumptions.from_ai')} />}</>} hint={following ? t('plan.assumptions.following_holdings') : t('plan.assumptions.volatility_hint')}>
          <NumberInput value={a.volatility} onChange={setLinked('volatility')} scale={100} decimals={1} suffix="%" min={0} inherited={(o.volatility === 'inherited' && isChild) || following} />
        </F>
        <F k="marketModel" label={t('plan.assumptions.market_model')} hint={a.marketModel === 'bootstrap' ? t('plan.assumptions.market_historical_hint') : t('plan.assumptions.market_random_hint')}>
          <Segmented className="w-full" value={a.marketModel ?? 'lognormal'} onChange={(v) => set('marketModel')(v === 'lognormal' ? undefined : v)}
            options={[{ value: 'lognormal', label: t('plan.assumptions.market_random') }, { value: 'bootstrap', label: t('plan.assumptions.market_historical') }]} />
        </F>
        {a.marketModel === 'bootstrap' && (
          <F k="equityShare" label={t('plan.assumptions.equity_share')} hint={a.equityShare === undefined ? t('plan.assumptions.equity_inferred') : t('plan.assumptions.equity_rest')}>
            <NumberInput value={a.equityShare ?? Math.min(1, a.volatility / 0.17)} onChange={(v) => set('equityShare')(Math.min(1, Math.max(0, v)))} scale={100} decimals={0} suffix="%" min={0} />
          </F>
        )}
        {withSwr && (
          <F k="swr" label={t('plan.assumptions.swr')} hint={t('plan.assumptions.swr_hint')}>
            <NumberInput value={a.swr} onChange={set('swr')} scale={100} decimals={2} suffix="%" min={0.1} inherited={o.swr === 'inherited' && isChild} />
          </F>
        )}
        <F k="compounding" label={t('plan.assumptions.compounding')}>
          <Segmented className="w-full" value={a.compounding} onChange={set('compounding')}
            options={[{ value: 'yearly', label: t('plan.assumptions.yearly') }, { value: 'monthly', label: t('plan.assumptions.monthly') }]} />
        </F>
        <F k="baseCurrency" label={t('plan.assumptions.base_currency')}>
          <CurrencySelect className="w-full" value={a.baseCurrency} onChange={(c) => setBaseCurrency(id, c)} />
        </F>
                </div>
          <FxRates />
        </div>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- spending rule


function SpendingRuleCard() {
  const r = useActive()
  const id = r.scenario.id
  const isChild = r.chain.length > 1
  const origin = r.assumptionOrigin.spendingRule
  const rule: SpendingRule = r.assumptions.spendingRule ?? { kind: 'fixed' }
  const set = (v: SpendingRule) => setAssumption(id, 'spendingRule', v)
  const flexMonthly = useMemo(() => {
    let flex = 0, ess = 0
    for (const f of r.flows) {
      if (f.kind !== 'expense' || f.category === 'Taxes' || f.start || f.end) continue
      const m = toBase(perMonth(f), f.currency, r.assumptions)
      if (isFlexible(f)) flex += m
      else ess += m
    }
    return { flex, ess }
  }, [r])
  const { money } = useMoney()
  // Preview: same market histories with and without the rule, in the background worker, with the Overview's run count
  // (the "with" figure is the Overview's own number). The variant gets its own cache id.
  const fixedR = useMemo(() => (rule.kind === 'fixed' ? r : { ...r, scenario: { ...r.scenario, id: `${r.scenario.id}:fixed` }, assumptions: { ...r.assumptions, spendingRule: { kind: 'fixed' as const } } }), [r, rule.kind])
  const withRule = useAnalysis(r).mc
  const fixed = useAnalysis(fixedR).mc
  const preview = rule.kind === 'fixed' ? null : { before: fixed.success, after: withRule.success, share: withRule.leanShare }
  return (
    <Card title={t('plan.rule.title')} subtitle={t('plan.rule.subtitle')}>
      <Field label={t('plan.rule.when')} info={RULE_INFO[rule.kind]} origin={isChild ? origin : undefined} onReset={() => resetAssumption(id, 'spendingRule')}>
        <Segmented className="w-full sm:w-auto" value={rule.kind}
          onChange={(k) => set(k === 'fixed' ? { kind: 'fixed' } : k === 'guardrails' ? DEFAULT_GUARDRAILS : DEFAULT_BAND)}
          options={[{ value: 'fixed', label: t('plan.rule.fixed') }, { value: 'guardrails', label: t('plan.rule.guardrails') }, { value: 'band', label: t('plan.rule.band') }]} />
      </Field>
      <p className="mt-2 text-sm text-ink-400">{RULE_INFO[rule.kind]}</p>
      {rule.kind === 'guardrails' && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('plan.rule.cut')} info={t('plan.rule.cut_info')}>
            <NumberInput value={rule.cut} scale={100} suffix="%" min={1} onChange={(v) => set({ ...rule, cut: Math.min(0.9, v) })} />
          </Field>
          <Field label={t('plan.rule.trigger')} info={t('plan.rule.trigger_info')}>
            <NumberInput value={rule.trigger} scale={100} suffix="%" min={1} onChange={(v) => set({ ...rule, trigger: Math.min(0.9, v), restore: Math.min(rule.restore, Math.min(0.9, v)) })} />
          </Field>
          <Field label={t('plan.rule.restore')} info={t('plan.rule.restore_info')}>
            <NumberInput value={rule.restore} scale={100} suffix="%" min={0} onChange={(v) => set({ ...rule, restore: Math.min(v, rule.trigger) })} />
          </Field>
        </div>
      )}
      {rule.kind === 'band' && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('plan.rule.floor')} hint={t('plan.rule.share_hint')} info={t('plan.rule.floor_info')}>
            <NumberInput value={rule.floor} scale={100} suffix="%" min={0} onChange={(v) => set({ ...rule, floor: Math.min(v, rule.ceiling) })} />
          </Field>
          <Field label={t('plan.rule.ceiling')} hint={t('plan.rule.share_hint')} info={t('plan.rule.ceiling_info')}>
            <NumberInput value={rule.ceiling} scale={100} suffix="%" min={50} onChange={(v) => set({ ...rule, ceiling: Math.max(v, rule.floor) })} />
          </Field>
          <Field label={t('plan.rule.sensitivity')} hint={t('plan.rule.sensitivity_hint')} info={t('plan.rule.sensitivity_info')}>
            <NumberInput value={rule.sensitivity} decimals={1} min={0.1} onChange={(v) => set({ ...rule, sensitivity: Math.min(3, v) })} />
          </Field>
        </div>
      )}
      <div className="mt-4 rounded-xl bg-fg/[0.04] px-3 py-2.5 text-sm text-ink-200">
        {preview ? (
          rich(rule.kind === 'guardrails'
            ? (preview.share > 0 ? t('plan.rule.preview_guardrails_cut', { years: num(Math.round(preview.share * 10)) }) : t('plan.rule.preview_guardrails'))
            : (preview.share > 0 ? t('plan.rule.preview_band_cut', { years: num(Math.round(preview.share * 10)) }) : t('plan.rule.preview_band')),
          { slots: { before: <b className="text-ink-100 tnum">{pct(preview.before, 0)}</b>, after: <b className="text-ink-100 tnum">{pct(preview.after, 0)}</b> } })
        ) : (
          t('plan.rule.never_cut')
        )}
        <span className="mt-1 block text-sm text-ink-400">
          {t('plan.rule.split', { essential: money(flexMonthly.ess), flexible: money(flexMonthly.flex) })}
        </span>
      </div>
    </Card>
  )
}

/** Read-only reference of today's rates, highlighting the currencies this plan touches. */
function FxRates() {
  const r = useActive()
  const display = useStore((s) => s.ws.displayCurrency)
  const actuals = useStore((s) => s.ws.actuals)
  const used = currenciesInUse(r, [display, r.assumptions.baseCurrency, ...(actuals ?? []).map((x) => x.currency)])
  return <FxReference className="mt-5" highlight={[...used, r.assumptions.baseCurrency]} />
}

// ---------------------------------------------------------------- cash flows

type Editing =
  | { type: 'flow'; item: Flow; isNew: boolean; origin: Origin; tax?: boolean }
  | { type: 'oneOff'; item: OneOff; isNew: boolean; origin: Origin; tax?: boolean }

function CashFlows() {
  const viewOnly = useViewOnly()
  const r = useActive()
  const { money } = useMoney()
  const [tab, setTab] = useState<'recurring' | 'oneoff'>('recurring')
  const [editing, setEditing] = useState<Editing | null>(null)
  const a = r.assumptions

  const monthlyOf = (f: Flow) => toBase(perMonth(f), f.currency, a)
  const newFlow = (kind: FlowKind): Flow => ({
    id: uid(), name: '', category: kind === 'income' ? 'Income' : 'Misc', kind, amount: 0, frequency: 'monthly',
    currency: a.baseCurrency, indexed: kind === 'expense',
  })
  const newOneOff = (kind: FlowKind): OneOff => ({
    id: uid(), name: '', category: kind === 'income' ? 'Income' : 'Misc', kind, amount: 0, currency: a.baseCurrency,
    date: a.startDate, indexed: false,
  })

  const groups = useMemo(() => {
    const byKind = (k: FlowKind) => r.flows.filter((f) => f.kind === k && f.category !== TAX)
      .sort((x, y) => x.category.localeCompare(y.category) || monthlyOf(y) - monthlyOf(x))
    return { out: byKind('expense'), in: byKind('income') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r])
  // Asked for from the Overview: the address goes back to plain #/plan, so a reload or Back does not open the form again.
  useEffect(() => {
    if (location.hash !== ADD_SPENDING) return
    history.replaceState(null, '', '#/plan')
    if (!viewOnly) setEditing({ type: 'flow', item: newFlow('expense'), isNew: true, origin: 'own' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const oneOffs = useMemo(() => r.oneOffs.filter((o) => o.category !== TAX).sort((x, y) => x.date.localeCompare(y.date)), [r])
  const totalOut = groups.out.filter((f) => !f.end && !f.start).reduce((s, f) => s + monthlyOf(f), 0)
  const flexOut = groups.out.filter((f) => !f.end && !f.start && isFlexible(f)).reduce((s, f) => s + monthlyOf(f), 0)

  return (
    <>
      <Card
        title={t('plan.flows.title')}
        subtitle={t('plan.flows.subtitle')}
        action={<Segmented size="sm" view value={tab} onChange={setTab} options={[
          { value: 'recurring', label: <span className="flex items-center gap-1.5"><Repeat className="size-3.5" />{t('plan.flows.recurring')}</span> },
          { value: 'oneoff', label: <span className="flex items-center gap-1.5"><Zap className="size-3.5" />{t('plan.flows.one_time')}</span> },
        ]} />}
      >
        <Timeline onEdit={setEditing} />

        <AnimatePresence mode="wait">
          {tab === 'recurring' ? (
            <motion.div key="rec" className="grid grid-cols-1 gap-x-8 xl:grid-cols-2" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              <Group title={t('plan.flows.out')} icon={<ArrowUpRight className="size-4" />} tone="out" summary={t('plan.flows.out_summary', { total: money(totalOut), flexible: money(flexOut) })}
                onAdd={() => setEditing({ type: 'flow', item: newFlow('expense'), isNew: true, origin: 'own' })}>
                {groups.out.map((f) => <FlowRow key={f.id} f={f} onClick={() => setEditing({ type: 'flow', item: f, isNew: false, origin: f.origin })} />)}
              </Group>
              <Group title={t('plan.flows.in')} icon={<ArrowDownLeft className="size-4" />} tone="in" summary={t('plan.flows.in_summary')}
                onAdd={() => setEditing({ type: 'flow', item: newFlow('income'), isNew: true, origin: 'own' })}>
                {groups.in.map((f) => <FlowRow key={f.id} f={f} onClick={() => setEditing({ type: 'flow', item: f, isNew: false, origin: f.origin })} />)}
              </Group>
              <Removed items={r.removedFlows} list="flows" />
            </motion.div>
          ) : (
            <motion.div key="one" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              {!viewOnly && <div className="mt-2 flex flex-wrap gap-2">
                <Button onClick={() => setEditing({ type: 'oneOff', item: newOneOff('expense'), isNew: true, origin: 'own' })}>
                  <ArrowUpRight className="size-4 text-outflow" />{t('plan.flows.one_time_out')}
                </Button>
                <Button onClick={() => setEditing({ type: 'oneOff', item: newOneOff('income'), isNew: true, origin: 'own' })}>
                  <ArrowDownLeft className="size-4 text-inflow" />{t('plan.flows.one_time_in')}
                </Button>
              </div>}
              <ul className="mt-3 divide-y divide-fg/[0.05]">
                {oneOffs.length === 0 && <li className="py-8 text-center text-sm text-ink-400">{t('plan.flows.no_one_offs')}</li>}
                {oneOffs.map((o) => <OneOffRow key={o.id} o={o} onClick={() => setEditing({ type: 'oneOff', item: o, isNew: false, origin: o.origin })} />)}
              </ul>
              <Removed items={r.removedOneOffs} list="oneOffs" />
            </motion.div>
          )}
        </AnimatePresence>
      </Card>
      {editing && <FlowEditor key={editing.item.id} editing={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

// ---------------------------------------------------------------- taxes

/** Taxes are obligations, not lifestyle: they get their own section, and the spending rule never cuts them. */
function TaxesCard() {
  const viewOnly = useViewOnly()
  const r = useActive()
  const { money } = useMoney()
  const [editing, setEditing] = useState<Editing | null>(null)
  const a = r.assumptions
  const recurring = useMemo(() => r.flows.filter((f) => f.category === TAX).sort((x, y) => toBase(perMonth(y), y.currency, a) - toBase(perMonth(x), x.currency, a)), [r, a])
  const oneOffs = useMemo(() => r.oneOffs.filter((o) => o.category === TAX).sort((x, y) => x.date.localeCompare(y.date)), [r])
  const ongoing = recurring.filter((f) => !f.start && !f.end).reduce((s, f) => s + toBase(perMonth(f), f.currency, a), 0)
  const rate = a.taxMode === 'rate'
  const isChild = r.chain.length > 1
  const o = r.assumptionOrigin
  const yearOne = useMemo(() => (rate ? simulate(r, { lean: true }).years[0]?.recurringTax ?? 0 : 0), [r, rate])
  const setMode = (m: 'amounts' | 'rate') => {
    setAssumption(r.scenario.id, 'taxMode', m)
    if (m === 'rate' && a.incomeTaxRate === undefined) setAssumption(r.scenario.id, 'incomeTaxRate', 0.15)
  }
  const newTax = (): Flow => ({ id: uid(), name: '', category: TAX, kind: 'expense', amount: 0, frequency: 'yearly', currency: a.baseCurrency, indexed: false })
  const newOneOff = (): OneOff => ({ id: uid(), name: '', category: TAX, kind: 'expense', amount: 0, currency: a.baseCurrency, date: a.startDate, indexed: false })
  return (
    <>
      <Card title={t('plan.taxes.title')} subtitle={t('plan.taxes.subtitle')}
        action={viewOnly ? undefined : <div className="flex gap-2">
          {!rate && <Button variant="subtle" size="sm" onClick={() => setEditing({ type: 'flow', item: newTax(), isNew: true, origin: 'own', tax: true })}><Repeat className="size-3.5" />{t('plan.flows.recurring')}</Button>}
          <Button variant="subtle" size="sm" onClick={() => setEditing({ type: 'oneOff', item: newOneOff(), isNew: true, origin: 'own', tax: true })}><Zap className="size-3.5" />{t('plan.flows.one_time')}</Button>
        </div>}>
        <div className="mb-4">
          <F k="taxMode" label={t('plan.taxes.mode')}>
            <Segmented className="w-full sm:w-auto" value={rate ? 'rate' : 'amounts'} onChange={setMode}
              options={[{ value: 'amounts', label: t('plan.taxes.mode_amounts') }, { value: 'rate', label: t('plan.taxes.mode_rate') }]} />
          </F>
        </div>
        {rate && (
          <div className="mb-4 rounded-2xl border border-fg/[0.07] p-3">
            <div className="grid grid-cols-2 gap-3">
              <F k="incomeTaxRate" label={t('plan.taxes.income_rate')}>
                <NumberInput value={a.incomeTaxRate ?? 0} onChange={(v) => setAssumption(r.scenario.id, 'incomeTaxRate', Math.min(0.9, v))} scale={100} decimals={1} suffix="%" min={0} inherited={o.incomeTaxRate === 'inherited' && isChild} />
              </F>
              <F k="gainsTaxRate" label={t('plan.taxes.gains_rate')}>
                <NumberInput value={a.gainsTaxRate ?? 0} onChange={(v) => setAssumption(r.scenario.id, 'gainsTaxRate', Math.min(0.9, v))} scale={100} decimals={1} suffix="%" min={0} inherited={o.gainsTaxRate === 'inherited' && isChild} />
              </F>
            </div>
            <p className="mt-2 text-sm text-ink-400">
              {yearOne > 0 ? rich(t('plan.taxes.year_one'), { slots: { amount: <b className="text-ink-200 tnum">{money(yearOne)}</b> } }) : t('plan.taxes.year_one_none')}
              {' '}{t('plan.taxes.mark_tax_free')}
              {recurring.length > 0 && <>{' '}{t('plan.taxes.fixed_kept', { count: recurring.length })}</>}
            </p>
          </div>
        )}
        {(rate ? oneOffs.length === 0 : recurring.length === 0 && oneOffs.length === 0) ? (
          <p className="py-6 text-center text-sm text-ink-400">{rate ? t('plan.taxes.empty_rate') : t('plan.taxes.empty')}</p>
        ) : (
          <>
            {!rate && recurring.length > 0 && (
              <div>
                <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{t('plan.taxes.recurring_ongoing', { amount: money(ongoing) })}</p>
                <ul className="divide-y divide-fg/[0.05]">
                  {recurring.map((f) => <FlowRow key={f.id} f={f} onClick={() => setEditing({ type: 'flow', item: f, isNew: false, origin: f.origin, tax: true })} />)}
                </ul>
              </div>
            )}
            {oneOffs.length > 0 && (
              <div className={!rate && recurring.length ? 'mt-4' : ''}>
                <p className="mb-1 text-xs uppercase tracking-wider text-ink-400">{rate ? t('plan.taxes.one_time_on_top') : t('plan.flows.one_time')}</p>
                <ul className="divide-y divide-fg/[0.05]">
                  {oneOffs.map((o) => <OneOffRow key={o.id} o={o} onClick={() => setEditing({ type: 'oneOff', item: o, isNew: false, origin: o.origin, tax: true })} />)}
                </ul>
              </div>
            )}
          </>
        )}
        {!rate && <p className="mt-3 text-sm text-ink-400">{t('plan.taxes.amounts_hint')}</p>}
      </Card>
      {editing && <FlowEditor key={editing.item.id} editing={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function Group({ title, icon, tone, summary, onAdd, children }: {
  title: string; icon: React.ReactNode; tone: 'in' | 'out'; summary: string; onAdd: () => void; children: React.ReactNode
}) {
  const viewOnly = useViewOnly()
  return (
    <div className="mt-5 first:mt-2 xl:mt-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={cx('grid size-7 place-items-center rounded-lg', tone === 'in' ? 'bg-inflow/15 text-inflow' : 'bg-outflow/15 text-outflow')}>{icon}</span>
          <div>
            <h3 className="text-sm font-semibold">{title}</h3>
            <p className="text-sm text-ink-400">{summary}</p>
          </div>
        </div>
        {!viewOnly && <Button variant="subtle" size="sm" onClick={onAdd}><Plus className="size-3.5" />{t('common.add')}</Button>}
      </div>
      <ul className="divide-y divide-fg/[0.05]">{children}</ul>
    </div>
  )
}

function periodLabel(f: Flow) {
  if (!f.start && !f.end) return null
  if (f.start && f.end) return t('plan.period.between', { start: fmtYm(f.start), end: fmtYm(f.end) })
  if (f.start) return t('plan.period.from', { start: fmtYm(f.start) })
  return t('plan.period.until', { end: fmtYm(f.end!) })
}

function FlowRow({ f, onClick }: { f: Flow & { origin: Origin }; onClick: () => void }) {
  const { money } = useMoney()
  const r = useActive()
  const viewOnly = useViewOnly()
  const base = toBase(f.amount, f.currency, r.assumptions)
  const period = periodLabel(f)
  return (
    <li>
      <button type="button" onClick={onClick} disabled={viewOnly} className="group flex w-full items-center gap-3 rounded-xl px-1.5 py-2.5 text-start enabled:hover:bg-fg/[0.03] transition">
        <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: f.kind === 'income' ? C.inflow : categoryColor(f.category) }} />
        <div className="min-w-0 flex-1">
          <div className={cx('truncate text-sm', f.origin === 'inherited' ? 'text-ink-300' : 'text-ink-100')}>{f.name || t('holdings.untitled')}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-ink-400">
            <span>{categoryLabel(f.category)}</span>
            {period && <span className="inline-flex items-center gap-1 text-ink-300"><CalendarClock className="size-3" />{period}</span>}
            {!f.indexed && <span>{t('plan.row.fixed')}</span>}
            {f.untilStopWork && r.assumptions.stopWorkDate && <span className="text-ink-300">{t('plan.row.until_stop_work')}</span>}
            {f.afterStopWork && r.assumptions.stopWorkDate && <span className="text-ink-300">{t('plan.row.from_stop_work')}</span>}
            {!!f.growth && <span>{t('plan.row.growth', { rate: pct(f.growth) })}</span>}
            {isFlexible(f) && <span className="text-ember-300/80">{t('plan.row.flexible')}</span>}
            {f.origin === 'inherited' && <span className="inline-flex items-center gap-0.5"><Link2 className="size-3" /></span>}
            {f.origin === 'overridden' && <span className="text-ember-300">{t('holdings.origin.override')}</span>}
            {f.origin === 'own' && r.chain.length > 1 && <span className="text-ember-300">{t('holdings.origin.new_here')}</span>}
          </div>
        </div>
        <div className="text-end">
          <div className={cx('text-sm tnum', f.kind === 'income' ? 'text-emerald-300' : 'text-ink-100')}>
            {f.kind === 'income' ? '+' : ''}{money(base)}
          </div>
          <div className="text-sm text-ink-400">{f.frequency === 'yearly' ? t('plan.row.per_year') : f.frequency === 'weekly' ? t('plan.row.per_week') : t('plan.row.per_month')}{f.currency !== r.assumptions.baseCurrency && ` · ${f.currency}`}</div>
        </div>
      </button>
    </li>
  )
}

function OneOffRow({ o, onClick }: { o: OneOff & { origin: Origin }; onClick: () => void }) {
  const { money } = useMoney()
  const r = useActive()
  const age = Number(o.date.slice(0, 4)) - r.assumptions.birthYear
  const viewOnly = useViewOnly()
  return (
    <li>
      <button type="button" onClick={onClick} disabled={viewOnly} className="flex w-full items-center gap-3 rounded-xl px-1.5 py-2.5 text-start enabled:hover:bg-fg/[0.03] transition">
        <div className="w-14 shrink-0 text-center">
          <div className="text-xs uppercase text-ink-400">{monthShort(o.date)}</div>
          <div className="font-display text-lg leading-none tnum">{o.date.slice(0, 4)}</div>
        </div>
        <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg', o.kind === 'income' ? 'bg-inflow/15 text-inflow' : 'bg-outflow/15 text-outflow')}>
          {o.kind === 'income' ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className={cx('truncate text-sm', o.origin === 'inherited' ? 'text-ink-300' : 'text-ink-100')}>{o.name || t('holdings.untitled')}</div>
          <div className="mt-0.5 text-sm text-ink-400">
            {t('plan.row.one_off_meta', { category: categoryLabel(o.category), age })}{o.indexed && ` ${t('plan.row.inflation_adjusted')}`}
            {o.origin === 'inherited' && <Link2 className="ms-1 inline size-3" />}
            {o.origin === 'overridden' && <span className="text-ember-300"> {t('holdings.origin.override')}</span>}
            {o.origin === 'own' && r.chain.length > 1 && <span className="text-ember-300"> {t('holdings.origin.new_here')}</span>}
          </div>
        </div>
        <div className={cx('text-sm tnum', o.kind === 'income' ? 'text-emerald-300' : 'text-ink-100')}>
          {o.kind === 'income' ? '+' : '−'}{money(toBase(o.amount, o.currency, r.assumptions))}
        </div>
      </button>
    </li>
  )
}

function Removed({ items, list }: { items: { id: string; name: string }[]; list: 'flows' | 'oneOffs' }) {
  const viewOnly = useViewOnly()
  const r = useActive()
  if (!items.length) return null
  return (
    <div className="mt-4 rounded-2xl border border-dashed border-fg/10 p-3 xl:col-span-2">
      <p className="mb-2 text-xs uppercase tracking-wider text-ink-400">{t('plan.removed.title')}</p>
      <ul className="flex flex-wrap gap-2">
        {items.map((i) => (
          <li key={i.id}>
            <button type="button" onClick={() => restoreItem(r.scenario.id, list, i.id)} disabled={viewOnly}
              className="inline-flex items-center gap-1.5 rounded-full bg-fg/[0.05] px-2.5 py-1 text-sm text-ink-300 line-through decoration-ink-500 hover:no-underline hover:text-ink-100">
              <Undo2 className="size-3" />{i.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Visual map of time-bound flows and one-time events across the plan. */
function Timeline({ onEdit }: { onEdit: (e: Editing) => void }) {
  const viewOnly = useViewOnly()
  const r = useActive()
  const { money } = useMoney()
  const a = r.assumptions
  const start = ymToIndex(a.startDate)
  const end = (a.birthYear + a.horizonAge) * 12 + 11
  const span = end - start
  const x = (ym?: string, fallback = 0) => {
    if (!ym) return fallback
    return Math.min(100, Math.max(0, ((ymToIndex(ym) - start) / span) * 100))
  }
  const bounded = r.flows.filter((f) => f.start || f.end)
  if (!bounded.length && !r.oneOffs.length) return null
  const decades: number[] = []
  for (let y = Math.ceil(Math.floor(start / 12) / 10) * 10; y * 12 <= end; y += 10) decades.push(y)
  return (
    <div className="mb-4 overflow-hidden rounded-2xl bg-shade/20 border border-fg/[0.05] p-3">
      <div className="mb-2 flex items-center justify-between text-sm text-ink-400">
        <span>{t('plan.timeline.title')}</span>
        <span>{t('plan.timeline.range', { start: fmtYm(a.startDate), age: a.horizonAge })}</span>
      </div>
      <div className="relative">
        {decades.map((d) => (
          <div key={d} className="absolute top-0 bottom-5 border-l border-fg/[0.06]" style={{ left: `${x(`${d}-01`)}%` }}>
            <span className="absolute -bottom-5 -translate-x-1/2 text-xs text-ink-500">{d}</span>
          </div>
        ))}
        {a.stopWorkDate && ymToIndex(a.stopWorkDate) > start && ymToIndex(a.stopWorkDate) < end && (
          <div className="absolute top-0 bottom-5 border-l-2 border-dashed border-ember-400/70" style={{ left: `${x(a.stopWorkDate)}%` }} title={t('plan.timeline.stop_work_title', { date: fmtYm(a.stopWorkDate) })}>
            <span className="absolute -top-0.5 left-1 whitespace-nowrap text-xs font-medium text-ember-300">{t('plan.timeline.stop_work')}</span>
          </div>
        )}
        <div className="relative space-y-1.5 pb-5">
          {bounded.map((f) => {
            const left = x(f.start, 0)
            const width = Math.max(x(f.end, 100) - left, 0.6)
            // Short bars can't fit their name: print it beside the bar instead (or before it near the right edge).
            const outside = width < 18
            const flip = outside && left + width > 70
            return (
              <button key={f.id} type="button" title={t('plan.timeline.flow_title', { name: f.name, period: periodLabel(f) ?? '' })}
                onClick={() => onEdit({ type: 'flow', item: f, isNew: false, origin: f.origin })} disabled={viewOnly}
                className="group relative block h-5 pointer-coarse:h-7 w-full">
                <span className="absolute inset-y-0 flex items-center overflow-hidden rounded-md px-1.5 text-xs font-medium text-white/90 whitespace-nowrap group-hover:brightness-125 light:text-ink-100"
                  style={{
                    left: `${left}%`, width: `${width}%`, minWidth: 6,
                    background: f.kind === 'income' ? 'rgba(47,197,143,0.35)' : 'rgba(240,113,107,0.32)',
                    boxShadow: `inset 0 0 0 1px ${f.kind === 'income' ? 'rgba(47,197,143,0.6)' : 'rgba(240,113,107,0.55)'}`,
                  }}>
                  {!outside && <span className="truncate">{f.name}</span>}
                </span>
                {outside && (
                  <span className={cx('absolute inset-y-0 flex items-center text-xs font-medium text-ink-300 group-hover:text-ink-100', flip && 'justify-end')}
                    style={flip ? { left: 0, right: `${100 - left}%`, paddingRight: 10 } : { left: `${left + width}%`, right: 0, paddingLeft: 10 }}>
                    <span className="truncate">{f.name}</span>
                  </span>
                )}
              </button>
            )
          })}
          {r.oneOffs.length > 0 && (
            <div className="relative h-7 pointer-coarse:h-9">
              {r.oneOffs.map((o) => (
                <button key={o.id} type="button" title={t('plan.timeline.one_off_title', { name: o.name, date: fmtYm(o.date), amount: money(o.kind === 'income' ? toBase(o.amount, o.currency, a) : -toBase(o.amount, o.currency, a), { compact: true, sign: true }) })}
                  onClick={() => onEdit({ type: 'oneOff', item: o, isNew: false, origin: o.origin })} disabled={viewOnly}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 grid place-items-center size-5 pointer-coarse:size-7 rounded-full ring-2 ring-ink-900 hover:scale-125 transition"
                  style={{ left: `${x(o.date)}%`, background: o.kind === 'income' ? C.inflow : C.outflow }}>
                  {o.kind === 'income' ? <ArrowDownLeft className="size-3 text-night" /> : <ArrowUpRight className="size-3 text-night" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- editor

function FlowEditor({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const r = useActive()
  const sid = r.scenario.id
  const isChild = r.chain.length > 1
  const tax = editing.tax ?? editing.item.category === TAX // fixed when the editor opens
  const [type, setType] = useState<'flow' | 'oneOff'>(editing.type)
  const [d, setD] = useState(() => {
    const it = editing.item as Partial<Flow & OneOff>
    return {
      id: it.id!, name: it.name ?? '', category: tax ? TAX : it.category && it.category !== TAX ? it.category : 'Misc', kind: it.kind ?? 'expense', amount: it.amount ?? 0,
      currency: (it.currency ?? r.assumptions.baseCurrency) as Currency, indexed: it.indexed ?? true,
      frequency: (it.frequency ?? 'monthly') as Flow['frequency'], flexible: (it as Partial<Flow>).flexible, untilStopWork: (it as Partial<Flow>).untilStopWork, afterStopWork: (it as Partial<Flow>).afterStopWork, growth: (it as Partial<Flow>).growth, stopWorkOffset: (it as Partial<OneOff>).stopWorkOffset, taxFree: it.taxFree, start: it.start, end: it.end, date: it.date ?? r.assumptions.startDate,
    }
  })
  const patch = (p: Partial<typeof d>) => setD({ ...d, ...p })
  const list = type === 'flow' ? 'flows' : 'oneOffs'
  const effFlexible = d.flexible ?? isFlexible({ category: d.category, kind: 'expense' })
  const typeChanged = type !== editing.type

  const save = () => {
    const name = d.name.trim() || (d.kind === 'income' ? t('plan.editor.default_income') : t('plan.editor.default_expense'))
    if (typeChanged && !editing.isNew) removeItem(sid, editing.type === 'flow' ? 'flows' : 'oneOffs', editing.item.id)
    const id = typeChanged && !editing.isNew ? uid() : d.id
    if (type === 'flow') {
      const f: Flow = { id, name, category: d.category, kind: d.kind, amount: d.amount, frequency: d.frequency, currency: d.currency, indexed: d.indexed }
      // Stored only when it differs from the category default, so a later category change keeps following the default.
      if (d.kind === 'expense' && !tax && effFlexible !== isFlexible({ category: d.category, kind: 'expense' })) f.flexible = effFlexible
      if (d.kind === 'income' && d.untilStopWork) f.untilStopWork = true
      else if (d.afterStopWork) f.afterStopWork = d.afterStopWork
      if (d.kind === 'income' && d.growth) f.growth = d.growth
      if (d.kind === 'income' && d.taxFree) f.taxFree = true
      if (d.start) f.start = d.start
      if (d.end) f.end = d.end
      upsertItem(sid, 'flows', f)
    } else {
      const o: OneOff = { id, name, category: d.category, kind: d.kind, amount: d.amount, currency: d.currency, indexed: d.indexed, date: d.date }
      if (d.stopWorkOffset !== undefined) o.stopWorkOffset = d.stopWorkOffset
      if (d.kind === 'income' && d.taxFree) o.taxFree = true
      upsertItem(sid, 'oneOffs', o)
    }
    onClose()
  }
  const del = () => { removeItem(sid, list, d.id); onClose(); notify(d.name ? t('holdings.editor.deleted', { name: d.name }) : t('plan.editor.deleted_unnamed'), { undo: true }) }
  const reset = () => { resetItem(sid, list, d.id); onClose() }
  const invalidPeriod = type === 'flow' && d.start && d.end && d.start > d.end

  return (
    <Sheet open onClose={onClose}
      title={tax ? (editing.isNew ? t('plan.editor.new_tax') : t('plan.editor.edit_tax')) : editing.isNew ? t('plan.editor.new_flow') : t('plan.editor.edit_flow')}
      footer={
        <div className="flex w-full items-center gap-2">
          {!editing.isNew && (
            <Button variant="ghost" className="text-red-300" onClick={del} title={editing.origin === 'own' ? t('common.delete') : t('plan.editor.remove_title')}>
              <Trash2 className="size-4" /><span className="hidden sm:inline">{editing.origin === 'own' ? t('common.delete') : t('holdings.editor.remove_here')}</span>
            </Button>
          )}
          {editing.origin === 'overridden' && <Button variant="ghost" onClick={reset}><RotateCcw className="size-4" /><span className="hidden sm:inline">{t('holdings.editor.use_parent')}</span></Button>}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={!!invalidPeriod}>{t('common.save')}</Button>
        </div>
      }>
      {/* Where it comes from (own, inherited, changed here), with its reset: first in the dialog, under the heading. */}
      {isChild && !editing.isNew && <div className="mb-3 flex"><OriginBadge origin={editing.origin} onReset={reset} /></div>}
      {editing.origin === 'inherited' && (
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-fg/[0.04] px-3 py-2 text-sm text-ink-300">
          <Link2 className="mt-0.5 size-3.5 shrink-0" />{t('plan.editor.inherited')}
        </p>
      )}
      <div className="space-y-4">
        <div className={cx('grid gap-2', tax ? 'grid-cols-1' : 'sm:grid-cols-2')}>
          {!tax && <Field label={t('plan.editor.direction')} info={t('plan.editor.direction_info')}>
          <Segmented className="w-full" value={d.kind} onChange={(kind) => patch({ kind, category: kind === 'income' ? 'Income' : d.category === 'Income' ? 'Misc' : d.category })}
            options={[{ value: 'expense', label: <span className="flex items-center justify-center gap-1"><ArrowUpRight className="size-3.5 text-outflow" />{t('plan.editor.out')}</span> },
              { value: 'income', label: <span className="flex items-center justify-center gap-1"><ArrowDownLeft className="size-3.5 text-inflow" />{t('plan.editor.in')}</span> }]} />
          </Field>}
          <Field label={t('plan.editor.type')} info={t('plan.editor.type_info')}>
          <Segmented className="w-full" value={type} onChange={setType}
            options={[{ value: 'flow', label: t('plan.flows.recurring') }, { value: 'oneOff', label: t('plan.flows.one_time') }]} />
          </Field>
        </div>

        <Field label={t('plan.editor.name')} info={t('plan.editor.name_info')}>
          <TextInput autoFocus={editing.isNew} value={d.name} onChange={(e) => patch({ name: e.target.value })}
            placeholder={tax ? t('plan.editor.name_placeholder_tax') : d.kind === 'income' ? t('plan.editor.name_placeholder_in') : t('plan.editor.name_placeholder_out')} />
        </Field>

        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field label={type === 'flow' ? (d.frequency === 'yearly' ? t('plan.editor.amount_year') : d.frequency === 'weekly' ? t('plan.editor.amount_week') : t('plan.editor.amount_month')) : t('plan.editor.amount')}
            info={type === 'flow' ? t('plan.editor.amount_info_flow') : t('plan.editor.amount_info_one_off')}>
            <NumberInput value={d.amount} onChange={(amount) => patch({ amount: Math.abs(amount) })} decimals={0} />
          </Field>
          <Field label={t('plan.editor.currency')} info={t('plan.editor.currency_info')}>
            <CurrencySelect value={d.currency} onChange={(currency) => patch({ currency })} />
          </Field>
        </div>

        {type === 'flow' ? (
          <>
            <Field label={t('plan.editor.frequency')} info={t('plan.editor.frequency_info')}>
              <Segmented className="w-full" value={d.frequency} onChange={(frequency) => patch({ frequency })}
                options={[{ value: 'weekly', label: t('plan.editor.every_week') }, { value: 'monthly', label: t('plan.editor.every_month') }, { value: 'yearly', label: t('plan.editor.every_year') }]} />
              {d.frequency === 'weekly' && <p className="mt-1.5 text-sm text-ink-400">{t('plan.editor.weekly_note', { month: formatMoney((d.amount * 52) / 12, d.currency), year: formatMoney(d.amount * 52, d.currency) })}</p>}
              {d.frequency === 'yearly' && <p className="mt-1.5 text-sm text-ink-400">{t('plan.editor.yearly_note', { month: formatMoney(d.amount / 12, d.currency) })}</p>}
            </Field>
            <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3">
              <Field label={t('plan.editor.from')} info={t('plan.editor.from_info')}><MonthInput value={d.start} onChange={(start) => patch({ start })} allowEmpty emptyLabel={t('plan.editor.from_empty')} pickDefault={r.assumptions.startDate} /></Field>
              <Field label={t('plan.editor.until')} info={t('plan.editor.until_info')}><MonthInput value={d.end} onChange={(end) => patch({ end })} allowEmpty emptyLabel={t('plan.editor.until_empty')} pickDefault={`${(d.start ?? r.assumptions.startDate).slice(0, 4)}-12`} /></Field>
            </div>
            {invalidPeriod && <p className="text-sm text-red-300">{t('plan.editor.invalid_period')}</p>}
            {d.kind === 'income' && (
              <div className="rounded-2xl border border-fg/[0.07] p-3">
                <div className="flex items-center gap-1.5">
                  <Toggle checked={!!d.untilStopWork} onChange={(untilStopWork) => patch({ untilStopWork, afterStopWork: untilStopWork ? undefined : d.afterStopWork })} label={t('plan.editor.until_stop_work')} />
                  <InfoTip text={t('plan.editor.until_stop_work_info')} />
                </div>
                <p className="mt-1.5 text-sm text-ink-400">
                  {!d.untilStopWork ? t('plan.editor.uses_until')
                    : r.assumptions.stopWorkDate ? t('plan.editor.ends_before', { date: fmtYm(r.assumptions.stopWorkDate) })
                    : t('plan.editor.set_stop_work_until')}
                </p>
              </div>
            )}
            {!d.untilStopWork && (
              <div className="rounded-2xl border border-fg/[0.07] p-3">
                <div className="flex items-center gap-1.5">
                  <Toggle checked={!!d.afterStopWork} onChange={(on) => patch({ afterStopWork: on ? { offset: 0, months: 36 } : undefined })} label={t('plan.editor.after_stop_work')} />
                  <InfoTip text={t('plan.editor.after_stop_work_info')} />
                </div>
                {d.afterStopWork ? (
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <Field label={t('plan.editor.starts')} hint={d.afterStopWork.offset >= 0 ? t('plan.editor.starts_after') : t('plan.editor.starts_before')}>
                      <NumberInput value={d.afterStopWork.offset} min={-240} onChange={(v) => patch({ afterStopWork: { ...d.afterStopWork!, offset: Math.round(v) } })} suffix={t('plan.editor.months_short')} />
                    </Field>
                    <Field label={t('plan.editor.lasts')} hint={t('plan.editor.lasts_hint')}>
                      <NumberInput value={d.afterStopWork.months ?? 0} min={0} onChange={(v) => patch({ afterStopWork: { ...d.afterStopWork!, months: Math.max(0, Math.round(v)) || undefined } })} suffix={t('plan.editor.months_short')} />
                    </Field>
                    {!r.assumptions.stopWorkDate && <p className="col-span-2 text-sm text-ink-400">{t('plan.editor.set_stop_work_from')}</p>}
                  </div>
                ) : <p className="mt-1.5 text-sm text-ink-400">{t('plan.editor.uses_from_until')}</p>}
              </div>
            )}
            {d.kind === 'income' && (
              <Field label={t('plan.editor.growth')} hint={t('plan.editor.growth_hint')} info={t('plan.editor.growth_info')}>
                <NumberInput value={d.growth ?? 0} scale={100} decimals={1} suffix="%" min={0} onChange={(v) => patch({ growth: v || undefined })} />
              </Field>
            )}
          </>
        ) : (
          <>
            <Field label={t('plan.editor.when')} info={t('plan.editor.when_info')}><MonthInput value={d.date} onChange={(date) => date && patch({ date })} /></Field>
            <div className="rounded-2xl border border-fg/[0.07] p-3">
              <div className="flex items-center gap-1.5">
                <Toggle checked={d.stopWorkOffset !== undefined} onChange={(on) => patch({ stopWorkOffset: on ? 0 : undefined })} label={t('plan.editor.stop_work_offset')} />
                <InfoTip text={t('plan.editor.stop_work_offset_info')} />
              </div>
              {d.stopWorkOffset !== undefined && (
                <div className="mt-2 grid grid-cols-[1fr_auto] items-center gap-2">
                  <NumberInput value={d.stopWorkOffset} onChange={(v) => patch({ stopWorkOffset: Math.round(v) })} suffix={t('plan.editor.months')} min={-240} />
                  <span className="text-sm text-ink-400">{d.stopWorkOffset >= 0 ? t('plan.editor.offset_after') : t('plan.editor.offset_before')}</span>
                </div>
              )}
              {d.stopWorkOffset !== undefined && !r.assumptions.stopWorkDate && <p className="mt-1.5 text-sm text-ink-400">{t('plan.editor.set_stop_work_date')}</p>}
            </div>
          </>
        )}

        {!tax && (
          <Field label={t('plan.editor.category')} info={t('plan.editor.category_info')}>
            <Select value={CATEGORIES.includes(d.category) ? d.category : 'Other'} onChange={(category) => patch({ category })}
              options={CATEGORIES.filter((c) => c !== TAX).map((c) => ({ value: c, label: categoryLabel(c) }))} />
          </Field>
        )}

        {d.kind === 'income' && r.assumptions.taxMode === 'rate' && (
          <div className="rounded-2xl border border-fg/[0.07] p-3">
            <div className="flex items-center gap-1.5">
              <Toggle checked={!d.taxFree} onChange={(on) => patch({ taxFree: !on })} label={t('plan.editor.taxed')} />
              <InfoTip text={t('plan.editor.taxed_info')} />
            </div>
            <p className="mt-1.5 text-sm text-ink-400">
              {d.taxFree ? t('plan.editor.tax_free') : t('plan.editor.taxed_share', { rate: pct(r.assumptions.incomeTaxRate ?? 0) })}
            </p>
          </div>
        )}

        {type === 'flow' && d.kind === 'expense' && !tax && (
          <div className="rounded-2xl border border-fg/[0.07] p-3">
            <div className="flex items-center gap-1.5">
              <Toggle checked={effFlexible} onChange={(flexible) => patch({ flexible })} label={t('plan.editor.flexible')} />
              <InfoTip text={t('plan.editor.flexible_info')} />
            </div>
            <p className="mt-1.5 text-sm text-ink-400">
              {effFlexible ? t('plan.editor.flexible_on') : t('plan.editor.flexible_off')}
            </p>
          </div>
        )}

        <div className="rounded-2xl border border-fg/[0.07] p-3">
          <div className="flex items-center gap-1.5">
            <Toggle checked={d.indexed} onChange={(indexed) => patch({ indexed })} label={t('plan.editor.indexed')} />
            <InfoTip text={t('plan.editor.indexed_info')} />
          </div>
          <p className="mt-1.5 text-sm text-ink-400">
            {d.indexed ? t('plan.editor.indexed_on') : t('plan.editor.indexed_off')}
          </p>
        </div>
      </div>
    </Sheet>
  )
}
