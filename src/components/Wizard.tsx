import { useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Area, AreaChart, ResponsiveContainer, ReferenceLine, XAxis, YAxis } from 'recharts'
import {
  ArrowDown, ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, CalendarClock, Check, Hash, Percent, PieChart, Plus, ReceiptText, Sparkles, Trash2, X,
} from 'lucide-react'
import type { AssetClass, Assumptions, Currency, Flow, FlowKind, Holding, OneOff, Scenario } from '../engine/types.ts'
import { estimateFromHoldings } from '../engine/composition.ts'
import { CLASSES, CLASS_ORDER } from '../engine/marketAssumptions.ts'
import { MixBar } from './Holdings.tsx'
import { resolveScenario } from '../engine/resolve.ts'
import { RULE_INFO } from '../lib/ruleInfo.ts'
import { DEFAULT_BAND, DEFAULT_GUARDRAILS, isFlexible, simulate, yearOneSpend, toBase, fmtYm, indexToYm, perMonth, ymToIndex } from '../engine/simulate.ts'
import { uid } from '../engine/seed.ts'
import { DEFAULT_TARGET, ROBUST, findStopWorkDate } from '../engine/finder.ts'
import { addScenario, getState, useStore } from '../state/store.ts'
import { formatMoney, num, pct } from '../lib/format.ts'
import { CATEGORIES, useChart } from './charts.tsx'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { categoryLabel } from '../lib/labels.ts'
import { Button, CurrencySelect, useDialog, Field, IconButton, InfoTip, MoneyInput, MonthInput, NumberInput, Segmented, Select, Sheet, TextInput, cx } from './ui.tsx'
import { currenciesInUse } from '../engine/currency.ts'
import { FxReference } from './FxReference.tsx'
import { Logo } from './Logo.tsx'

// ------------------------------------------------------------------ draft model

interface Row extends Flow { custom?: boolean; showDates?: boolean; work?: boolean }

const nextYear = new Date().getFullYear() + 1
/** The plan starts next month by default, as the "Plan starts" tip says. */
const nextMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })()
const ruleName = (kind: 'fixed' | 'guardrails' | 'band') =>
  kind === 'guardrails' ? t('wizard.rule.guardrails') : kind === 'band' ? t('wizard.rule.band') : t('wizard.rule.fixed')
const row = (name: string, category: string, kind: FlowKind, frequency: Flow['frequency'] = 'monthly', x: Partial<Row> = {}): Row => ({
  id: uid(), name, category, kind, amount: 0, frequency, currency: 'SGD', indexed: kind === 'expense', ...x,
})

// Preset names become the person's own rows, so they are written in their language when the draft is created.
const SPEND_PRESETS = (): Row[] => [
  row(t('wizard.preset.spend.rent'), 'Housing', 'expense'),
  row(t('wizard.preset.spend.utilities'), 'Housing', 'expense'),
  row(t('wizard.preset.spend.cleaner'), 'Housing', 'expense'),
  row(t('wizard.preset.spend.groceries'), 'Food', 'expense'),
  row(t('wizard.preset.spend.dining'), 'Food', 'expense'),
  row(t('wizard.preset.spend.holidays'), 'Travel', 'expense', 'yearly'),
  row(t('wizard.preset.spend.transport'), 'Transport', 'expense'),
  row(t('wizard.preset.spend.health_insurance'), 'Health', 'expense', 'yearly'),
  row(t('wizard.preset.spend.gym'), 'Health', 'expense'),
  row(t('wizard.preset.spend.tech'), 'Tech', 'expense'),
  row(t('wizard.preset.spend.clothes'), 'Lifestyle', 'expense'),
  row(t('wizard.preset.spend.gifts'), 'Lifestyle', 'expense', 'yearly'),
  row(t('wizard.preset.spend.everything_else'), 'Misc', 'expense'),
]

const TAX_PRESETS = (): Row[] => [
  row(t('wizard.preset.tax.income'), 'Taxes', 'expense', 'yearly', { indexed: false }),
  row(t('wizard.preset.tax.property'), 'Taxes', 'expense', 'yearly'),
  row(t('wizard.preset.tax.other_taxes'), 'Taxes', 'expense', 'yearly', { indexed: false }),
]

const INCOME_PRESETS = (): Row[] => [
  row(t('wizard.preset.income.salary'), 'Income', 'income', 'monthly', { indexed: false, end: `${nextYear}-12`, showDates: true, work: true }),
  row(t('wizard.preset.income.partner'), 'Income', 'income', 'monthly', { indexed: false }),
  row(t('wizard.preset.income.rental'), 'Income', 'income'),
  row(t('wizard.preset.income.pension'), 'Income', 'income', 'monthly', { start: '2050-01', showDates: true }),
  row(t('wizard.preset.income.dividends'), 'Income', 'income', 'yearly'),
]

type OneOffChip = { id: string; label: string; category: string; kind: FlowKind; taxFree?: boolean }
const oneOffChips = (): OneOffChip[] => [
  { id: 'tax_bill', label: t('wizard.one_offs.chip.tax_bill'), category: 'Taxes', kind: 'expense' },
  { id: 'bonus', label: t('wizard.one_offs.chip.bonus'), category: 'Income', kind: 'income' },
  { id: 'vest', label: t('wizard.one_offs.chip.vest'), category: 'Income', kind: 'income' },
  { id: 'inheritance', label: t('wizard.one_offs.chip.inheritance'), category: 'Income', kind: 'income', taxFree: true },
  { id: 'property_sale', label: t('wizard.one_offs.chip.property_sale'), category: 'Income', kind: 'income', taxFree: true },
  { id: 'home_purchase', label: t('wizard.one_offs.chip.home_purchase'), category: 'Housing', kind: 'expense' },
  { id: 'renovation', label: t('wizard.one_offs.chip.renovation'), category: 'Housing', kind: 'expense' },
  { id: 'car', label: t('wizard.one_offs.chip.car'), category: 'Transport', kind: 'expense' },
  { id: 'wedding', label: t('wizard.one_offs.chip.wedding'), category: 'Lifestyle', kind: 'expense' },
  { id: 'big_trip', label: t('wizard.one_offs.chip.big_trip'), category: 'Travel', kind: 'expense' },
]

const PRESETS = {
  cautious: { returnRate: 0.04, volatility: 0.07 },
  balanced: { returnRate: 0.055, volatility: 0.11 },
  growth: { returnRate: 0.07, volatility: 0.16 },
} as const
/** The growth presets' names and descriptions, read at render time. */
const presetText = (k: keyof typeof PRESETS) =>
  k === 'cautious' ? { label: t('wizard.growth.preset.cautious.label'), desc: t('wizard.growth.preset.cautious.desc') }
    : k === 'balanced' ? { label: t('wizard.growth.preset.balanced.label'), desc: t('wizard.growth.preset.balanced.desc') }
    : { label: t('wizard.growth.preset.growth.label'), desc: t('wizard.growth.preset.growth.desc') }

interface Draft {
  name: string
  a: Assumptions
  spend: Row[]
  income: Row[]
  /** Recurring taxes (category Taxes), kept apart from spending. */
  tax: Row[]
  oneOffs: OneOff[]
  /** Still earning: income rows marked as work income end at the stop-work month instead of a fixed date. */
  working: boolean
  /** Describe assets as holdings (by type) instead of a single number. */
  breakdown: boolean
  holdings: Holding[]
}

/** `currency` is the user's primary currency: every row, picker and display starts in it (each can still be changed). */
function initialDraft(currency: Currency = 'SGD'): Draft {
  return {
    name: t('wizard.default_plan_name'),
    a: {
      startDate: nextMonth, startAssets: 0, birthYear: 1985, horizonAge: 95, stopWorkDate: `${nextYear + 4}-12`,
      inflation: 0.025, returnRate: 0.055, volatility: 0.11, swr: 0.035, compounding: 'monthly',
      baseCurrency: currency, fxRates: {},
    },
    spend: SPEND_PRESETS().map((r) => ({ ...r, currency })),
    income: INCOME_PRESETS().map((r) => ({ ...r, currency })),
    tax: TAX_PRESETS().map((r) => ({ ...r, currency })),
    oneOffs: [],
    // Most people planning for financial independence still work; "yes" also unlocks the stop-date finder.
    working: true,
    breakdown: false,
    holdings: [],
  }
}

const strip = ({ custom: _c, showDates: _s, work: _w, ...f }: Row): Flow => {
  void _c; void _s; void _w
  const out = { ...f }
  if (!out.start) delete out.start
  if (!out.end) delete out.end
  return out
}

function toScenario(d: Draft): Omit<Scenario, 'id' | 'color' | 'createdAt' | 'parentId'> {
  return {
    name: d.name.trim() || t('wizard.default_plan_name'),
    description: t('wizard.default_plan_description'),
    assumptions: d.working ? { ...d.a } : { ...d.a, stopWorkDate: undefined },
    flows: { items: [...d.spend, ...d.income, ...(d.a.taxMode === 'rate' ? [] : d.tax)].filter((r) => r.amount > 0).map((r) => (d.working && r.work ? { ...strip(r), untilStopWork: true, end: undefined } : strip(r))), removed: [] },
    oneOffs: { items: d.oneOffs.filter((o) => o.amount > 0), removed: [] },
    ...(d.breakdown && d.holdings.some((h) => h.amount > 0) ? { holdings: { items: d.holdings.filter((h) => h.amount > 0), removed: [] } } : {}),
  }
}

// ------------------------------------------------------------------ component

const BASE_STEPS = ['You', 'Assets', 'Growth', 'Inflation', 'Spending', 'Bad markets', 'Income', 'Taxes', 'One-time'] as const
type StepName = (typeof BASE_STEPS)[number] | 'Review'
/** The step names are ids; this is what people read. */
const stepLabel = (s: StepName) => ({
  You: t('wizard.step.you'), Assets: t('wizard.step.assets'), Growth: t('wizard.step.growth'), Inflation: t('wizard.step.inflation'),
  Spending: t('wizard.step.spending'), 'Bad markets': t('wizard.step.bad_markets'), Income: t('wizard.step.income'),
  Taxes: t('wizard.step.taxes'), 'One-time': t('wizard.step.one_time'), Review: t('wizard.step.review'),
})[s]

export function Wizard({ onClose, onDone }: { onClose?: () => void; onDone?: () => void }) {
  // A returning user starts from the currency they already use; a new user starts from SGD and picks theirs on the first screen.
  const [d, setD] = useState<Draft>(() => initialDraft(getState().ws.scenarios.length ? getState().ws.displayCurrency : 'SGD'))
  const [step, setStep] = useState(0)
  const [askClose, setAskClose] = useState(false)
  const [askSpending, setAskSpending] = useState(false)
  const STEPS: StepName[] = [...BASE_STEPS, 'Review']
  const [dir, setDir] = useState(1)
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }))
  const setA = (p: Partial<Assumptions>) => setD((x) => {
    if (!p.baseCurrency || p.baseCurrency === x.a.baseCurrency) return { ...x, a: { ...x.a, ...p } }
    // New base currency: rows not filled in yet follow it; anything already entered keeps its currency (and value).
    const old = x.a.baseCurrency
    const nb = p.baseCurrency
    const follow = <T extends { currency: Currency; amount: number }>(r: T): T => (r.currency === old && !r.amount ? { ...r, currency: nb } : r)
    const startCur = x.a.startAssetsCurrency ?? old
    return {
      ...x,
      a: { ...x.a, ...p, startAssetsCurrency: !x.a.startAssets && startCur === old ? undefined : startCur },
      spend: x.spend.map(follow), income: x.income.map(follow), tax: x.tax.map(follow), oneOffs: x.oneOffs.map(follow),
    }
  })

  const preview = usePreview(d)
  const scroller = useRef<HTMLDivElement>(null)
  const go = (n: number) => { setDir(n > step ? 1 : -1); setStep(Math.max(0, Math.min(STEPS.length - 1, n))); scroller.current?.scrollTo({ top: 0 }) }
  const badPeriod = (rows: Row[]) => rows.some((r) => r.amount > 0 && r.start && r.end && r.start > r.end)
  const canNext = (step !== 1 || d.a.startAssets > 0 || (d.breakdown && d.holdings.some((h) => h.amount > 0))) && !(step === 4 && badPeriod(d.spend)) && !(step === 6 && badPeriod(d.income)) && !(step === 7 && d.a.taxMode !== 'rate' && badPeriod(d.tax))
  // Leaving the spending step with nothing entered asks first: without spending the plan has no score.
  const next = () => { if (step === 4 && !d.spend.some((r) => r.amount > 0)) setAskSpending(true); else go(step + 1) }
  const addSpending = () => {
    setAskSpending(false)
    // Once the dialog has closed and given focus back to Next: the first amount is where to type.
    setTimeout(() => scroller.current?.querySelector<HTMLInputElement>('[data-amount] input')?.focus())
  }
  const finish = () => { addScenario(toScenario(d)); onDone?.() }

  // A full-screen dialog: focus inside, Tab kept in, Escape is the close button (it asks first once something is entered).
  useDialog(scroller, true, () => { if (onClose) { if (step > 0) setAskClose(true); else onClose() } })

  return (
    <div ref={scroller} role="dialog" aria-modal="true" aria-label={t('onboarding.wizard.title')} className="fixed inset-0 z-50 overflow-y-auto bg-ink-950">
      <div className="pointer-events-none fixed inset-0" style={{ background: 'radial-gradient(900px 500px at 80% -10%, rgb(231 102 36 / 0.16), transparent 60%), radial-gradient(700px 400px at 0% 20%, rgb(152 135 239 / 0.10), transparent 60%)' }} />
      <div className="relative mx-auto max-w-6xl px-4 pb-32 pt-safe sm:px-6">
        <header className="flex h-16 items-center justify-between">
          <Logo />
          {onClose && (askClose ? (
            <div className="flex items-center gap-2 text-sm text-ink-200">
              <span className="hidden sm:inline">{t('wizard.close.ask')}</span>
              <Button variant="ghost" size="sm" onClick={() => setAskClose(false)}>{t('wizard.close.keep_going')}</Button>
              <Button variant="danger" size="sm" onClick={onClose}>{t('wizard.close.discard')}</Button>
            </div>
          ) : <IconButton title={t('wizard.close.title')} onClick={() => (step > 0 ? setAskClose(true) : onClose())}><X className="size-5" /></IconButton>)}
        </header>

        {/* progress */}
        <div className="mb-6 sm:mb-8">
          <div className="flex items-center justify-between text-sm text-ink-400">
            <span>{t('wizard.progress', { step: step + 1, total: STEPS.length })}</span>
            <span className="font-medium text-ink-200">{stepLabel(STEPS[step])}</span>
          </div>
          <div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${STEPS.length}, 1fr)` }}>
            {STEPS.map((s, i) => (
              <button key={s} type="button" onClick={() => i <= step && go(i)} title={stepLabel(s)}
                className={cx('h-1.5 rounded-full transition-colors', i < step ? 'bg-ember-500' : i === step ? 'bg-gradient-to-r from-ember-500 to-ember-300' : 'bg-fg/10')} />
            ))}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1fr_340px] lg:items-start">
          <div className="min-w-0">
            <AnimatePresence mode="wait" custom={dir}>
              <motion.div key={step} custom={dir}
                initial={{ opacity: 0, x: 24 * dir }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 * dir }}
                transition={{ duration: 0.22 }}>
                {step === 0 && <StepYou d={d} set={set} setA={setA} />}
                {step === 1 && <StepAssets d={d} setA={setA} set={set} />}
                {step === 2 && <StepMarkets d={d} setA={setA} />}
                {step === 3 && <StepInflation d={d} setA={setA} />}
                {step === 4 && <StepRows kind="expense" d={d} setA={setA} rows={d.spend} onChange={(spend) => set({ spend })} />}
{step === 5 && <StepBadMarkets d={d} setA={setA} onChange={(spend) => set({ spend })} />}
                {step === 6 && <StepRows kind="income" d={d} setA={setA} rows={d.income} onChange={(income) => set({ income })} />}
                {step === 7 && <StepTaxes d={d} setA={setA} onChange={(tax) => set({ tax })} />}
                {step === 8 && <StepOneOffs d={d} setA={setA} onChange={(oneOffs) => set({ oneOffs })} />}
                {STEPS[step] === 'Review' && <StepReview d={d} setA={setA} preview={preview} onSpending={() => go(4)} />}
              </motion.div>
            </AnimatePresence>
          </div>
          <aside className="hidden lg:block lg:sticky lg:top-6"><PreviewCard d={d} preview={preview} /></aside>
        </div>
      </div>

      {/* footer nav */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-fg/[0.06] bg-ink-950/85 backdrop-blur-xl pb-safe">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <Button variant="ghost" onClick={() => go(step - 1)} disabled={step === 0}><ArrowLeft className="size-4 rtl:-scale-x-100" />{t('wizard.nav.back')}</Button>
          <div className="min-w-0 flex-1 lg:hidden"><PreviewPill preview={preview} d={d} /></div>
          <div className="hidden flex-1 lg:block" />
          {step < STEPS.length - 1 ? (
            <Button variant="primary" onClick={next} disabled={!canNext}>{t('common.next')}<ArrowRight className="size-4 rtl:-scale-x-100" /></Button>
          ) : (
            <Button variant="primary" onClick={finish}><Check className="size-4" />{t('wizard.nav.create')}</Button>
          )}
        </div>
      </div>
      <Sheet open={askSpending} onClose={() => setAskSpending(false)} title={t('wizard.no_spending.title')}
        footer={<><Button variant="ghost" onClick={() => { setAskSpending(false); go(step + 1) }}>{t('wizard.no_spending.skip')}</Button><Button variant="primary" onClick={addSpending}>{t('wizard.review.add_spending')}</Button></>}>
        <p className="text-sm text-ink-200">{t('wizard.no_spending.text')}</p>
      </Sheet>
    </div>
  )
}

function StepHeader({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6">
      <p className="text-xs font-medium uppercase tracking-wider text-ember-300">{eyebrow}</p>
      <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight sm:text-4xl">{title}</h1>
      {children && <p className="mt-2 max-w-xl text-sm text-ink-300">{children}</p>}
    </div>
  )
}

const Panel = ({ children, className }: { children: ReactNode; className?: string }) =>
  <div className={cx('glass rounded-3xl p-4 sm:p-6', className)}>{children}</div>

// ------------------------------------------------------------------ steps

function StepYou({ d, set, setA }: { d: Draft; set: (p: Partial<Draft>) => void; setA: (p: Partial<Assumptions>) => void }) {
  const age = Number(d.a.startDate.slice(0, 4)) - d.a.birthYear
  return (
    <>
      <StepHeader eyebrow={t('wizard.you.eyebrow')} title={rich(t('wizard.you.title'), { em: 'ember-text italic' })}>
        {t('wizard.you.intro')}
      </StepHeader>
      <Panel className="grid gap-4 sm:grid-cols-2">
        <Field label={t('wizard.you.name.label')} className="sm:col-span-2" info={t('wizard.you.name.info')}>
          <TextInput value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder={t('wizard.you.name.placeholder')} />
        </Field>
        <Field label={t('wizard.you.currency.label')} className="sm:col-span-2" info={t('wizard.you.currency.info')}>
          <CurrencySelect className="w-full" value={d.a.baseCurrency} onChange={(baseCurrency) => setA({ baseCurrency })} />
        </Field>
        <Field label={t('wizard.you.birth_year.label')} hint={t('wizard.you.birth_year.hint', { age })} info={t('wizard.you.birth_year.info')}>
          <NumberInput grouping={false} value={d.a.birthYear} onChange={(v) => setA({ birthYear: Math.round(v) })} />
        </Field>
        <Field label={t('wizard.you.start.label')} info={t('wizard.you.start.info')}>
          <MonthInput value={d.a.startDate} onChange={(v) => v && setA({ startDate: v })} />
        </Field>
        <Field label={t('wizard.you.working.label')} className="sm:col-span-2" info={t('wizard.you.working.info')}>
          <Segmented className="w-full sm:w-64" value={d.working ? 'yes' : 'no'}
            onChange={(v) => { const working = v === 'yes'; set({ working }); if (working && !d.a.stopWorkDate) setA({ stopWorkDate: `${nextYear + 4}-12` }) }}
            options={[{ value: 'yes', label: t('wizard.you.working.yes') }, { value: 'no', label: t('wizard.you.working.no') }]} />
        </Field>
        {d.working && (
          <Field label={t('wizard.you.stop.label')} className="sm:col-span-2" info={t('wizard.you.stop.info')}>
            <MonthInput value={d.a.stopWorkDate ?? `${nextYear + 4}-12`} onChange={(v) => v && setA({ stopWorkDate: v })} />
          </Field>
        )}
        <Field label={t('wizard.you.horizon.label')} className="sm:col-span-2" info={t('wizard.you.horizon.info')}>
          <div className="flex flex-wrap gap-2">
            {[85, 90, 95, 100].map((n) => (
              <button key={n} type="button" onClick={() => setA({ horizonAge: n })}
                className={cx('h-11 flex-1 rounded-xl border text-sm font-medium transition min-w-16',
                  d.a.horizonAge === n ? 'border-ember-500/70 bg-ember-500/15 text-ink-50' : 'border-fg/[0.08] bg-shade/20 text-ink-300 hover:text-ink-100')}>
                {n}
              </button>
            ))}
            <CustomAge value={d.a.horizonAge} presets={[85, 90, 95, 100]} min={age + 1} onChange={(horizonAge) => setA({ horizonAge })} />
          </div>
        </Field>
      </Panel>
    </>
  )
}

/** "Other" option next to the age presets: lights up when the plan age isn't one of them; applied on Enter or when leaving the box. */
function CustomAge({ value, presets, min, onChange }: { value: number; presets: number[]; min: number; onChange: (n: number) => void }) {
  const custom = !presets.includes(value)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const n = parseInt(draft, 10)
    if (!Number.isNaN(n)) onChange(Math.min(120, Math.max(min, n)))
    setDraft(null)
  }
  return (
    <div className="relative min-w-24 flex-1">
      <input
        inputMode="numeric" aria-label={t('wizard.you.horizon.custom_label')} placeholder={t('wizard.you.horizon.custom_placeholder')}
        value={draft ?? (custom ? String(value) : '')}
        onFocus={(e) => { setDraft(custom ? String(value) : ''); e.target.select() }}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className={cx('h-11 w-full rounded-xl border bg-shade/20 text-center text-sm font-medium transition placeholder:text-ink-500 focus:border-ember-500/70',
          custom ? 'border-ember-500/70 bg-ember-500/15 text-ink-50' : 'border-fg/[0.08] text-ink-100')}
      />
    </div>
  )
}

function StepAssets({ d, setA, set }: { d: Draft; setA: (p: Partial<Assumptions>) => void; set: (p: Partial<Draft>) => void }) {
  const cur = d.a.startAssetsCurrency ?? d.a.baseCurrency
  const choose = (split: boolean) => set({ breakdown: split, holdings: split && !d.holdings.length ? [{ id: uid(), name: CLASSES.globalEquity.label, assetClass: 'globalEquity', amount: d.a.startAssets, currency: cur }] : d.holdings })
  return (
    <>
      <StepHeader eyebrow={t('wizard.assets.eyebrow')} title={t('wizard.assets.title')}>
        {t('wizard.assets.intro')}
      </StepHeader>
      <Panel className="space-y-5">
        {/* Two cards rather than a toggle: the breakdown is what earns a suggested return, so it leads and is marked. */}
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('wizard.assets.choice_label')}>
          <AssetChoice selected={d.breakdown} featured onClick={() => choose(true)} icon={<PieChart className="size-5" />}
            title={t('wizard.assets.breakdown.title')} badge={t('wizard.assets.breakdown.badge')}>
            {t('wizard.assets.breakdown.desc')}
          </AssetChoice>
          <AssetChoice selected={!d.breakdown} onClick={() => choose(false)} icon={<Hash className="size-5" />} title={t('wizard.assets.total.title')}>
            {t('wizard.assets.total.desc')}
          </AssetChoice>
        </div>
        {d.breakdown ? (
          <HoldingRows d={d} set={set} setA={setA} />
        ) : (
          <>
            <Field label={t('wizard.assets.start.label')} info={t('wizard.assets.start.info')}>
              <MoneyInput value={d.a.startAssets} currency={cur} onChange={(v) => setA({ startAssets: Math.max(0, v) })}
                onCurrency={(startAssetsCurrency) => setA({ startAssetsCurrency })} className="[&_input]:h-14 [&_input]:text-2xl [&_input]:font-display [&_select]:h-14" />
            </Field>
            <div className="flex flex-wrap gap-2">
              {[500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000].map((v) => (
                <button key={v} type="button" onClick={() => setA({ startAssets: v })}
                  className="rounded-full border border-fg/[0.08] bg-fg/[0.03] px-3 py-1.5 text-sm text-ink-300 hover:text-ink-100 hover:border-fg/20">
                  {formatMoney(v, cur, { compact: true })}
                </button>
              ))}
            </div>
          </>
        )}
        {!(d.a.startAssets > 0 || (d.breakdown && d.holdings.some((h) => h.amount > 0))) && (
          <p className="text-sm text-amber-300">{t('wizard.assets.required')}</p>
        )}
        <DraftRates d={d} setA={setA} />
      </Panel>
    </>
  )
}

/** The breakdown rows in the wizard: type, amount in any currency, a short note. */
function AssetChoice({ selected, featured, onClick, icon, title, badge, children }: {
  selected: boolean; featured?: boolean; onClick: () => void; icon: ReactNode; title: string; badge?: string; children: ReactNode
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onClick}
      className={cx('relative flex flex-col overflow-hidden rounded-2xl border p-4 text-start transition',
        selected ? 'border-ember-500/70 bg-ember-500/[0.08] ring-2 ring-ember-500/40' : featured ? 'border-ember-500/35 bg-fg/[0.03] hover:border-ember-500/60' : 'border-fg/[0.08] bg-fg/[0.02] hover:border-fg/20')}>
      {featured && <div className="pointer-events-none absolute -end-12 -top-12 size-36 rounded-full bg-ember-500/20 blur-3xl" />}
      <div className="relative flex items-center justify-between gap-2">
        <span className={cx('grid size-10 place-items-center rounded-xl', featured ? 'ember-btn text-white' : 'bg-fg/[0.06] text-ink-200')}>{icon}</span>
        {selected ? <Check className="size-5 text-ember-400" />
          : badge && <span className="rounded-full bg-ember-500/15 px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-ember-300">{badge}</span>}
      </div>
      <span className="relative mt-3 flex items-center gap-2 text-base font-semibold text-ink-50">
        {title}
        {selected && badge && <span className="rounded-full bg-ember-500/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-ember-300">{badge}</span>}
      </span>
      <span className="relative mt-1 text-sm leading-snug text-ink-300">{children}</span>
    </button>
  )
}

function HoldingRows({ d, set, setA }: { d: Draft; set: (p: Partial<Draft>) => void; setA: (p: Partial<Assumptions>) => void }) {
  const commit = (holdings: Holding[]) => {
    set({ holdings })
    setA({ startAssets: Math.round(holdings.reduce((s, h) => s + toBase(h.amount, h.currency, d.a), 0)) })
  }
  const patch = (id: string, p: Partial<Holding>) => commit(d.holdings.map((h) => (h.id === id ? { ...h, ...p } : h)))
  const est = estimateFromHoldings(d.holdings, d.a)
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {d.holdings.map((h) => (
          <li key={h.id} className="grid gap-2 rounded-2xl bg-shade/20 p-3 sm:grid-cols-2 sm:grid-rows-[auto_auto]">
            <Select value={h.assetClass} onChange={(assetClass: AssetClass) => patch(h.id, { assetClass, name: CLASSES[assetClass].label })} options={CLASS_ORDER.map((c) => ({ value: c, label: CLASSES[c].label }))} />
            <textarea value={h.notes ?? ''} maxLength={500} onChange={(e) => patch(h.id, { notes: e.target.value })}
              placeholder={t('wizard.assets.notes.placeholder', { hint: CLASSES[h.assetClass].notesHint })}
              aria-label={t('wizard.assets.notes.label')}
              className="min-h-11 w-full resize-none rounded-xl border border-fg/[0.08] bg-shade/25 px-3 py-2.5 text-sm text-ink-100 placeholder:text-ink-500 focus:border-ember-500/70 sm:row-span-2 sm:h-full" />
            <div className="grid grid-cols-[1fr_auto] items-center gap-2">
              <MoneyInput value={h.amount} currency={h.currency} onChange={(amount) => patch(h.id, { amount: Math.max(0, amount) })} onCurrency={(currency) => patch(h.id, { currency })} />
              <IconButton title={t('wizard.remove')} onClick={() => commit(d.holdings.filter((x) => x.id !== h.id))} className="size-9"><Trash2 className="size-4" /></IconButton>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-4 border-t border-fg/10 pt-6">
        <Button variant="subtle" size="sm" onClick={() => commit([...d.holdings, { id: uid(), name: CLASSES.govBonds.label, assetClass: 'govBonds', amount: 0, currency: d.a.baseCurrency }])}><Plus className="size-3.5" />{t('wizard.assets.add_holding')}</Button>
        <div className="ms-auto text-end"><div className="font-display text-3xl leading-none tnum">{formatMoney(d.a.startAssets, d.a.baseCurrency, { compact: true })}</div><div className="mt-2 text-sm text-ink-400">{t('wizard.assets.total_in', { currency: d.a.baseCurrency })}</div></div>
      </div>
      {est && <MixBar shares={est.rows.map((x) => ({ assetClass: x.assetClass, share: x.share }))} />}
      <p className="text-sm text-ink-400">{t('wizard.assets.notes.footnote')}</p>
    </div>
  )
}

/** Read at render time, so the labels are in the language in use. */
const inflationPresets = () => [
  { id: 'low', label: t('wizard.inflation.preset.low.label'), rate: 0.02, desc: t('wizard.inflation.preset.low.desc') },
  { id: 'typical', label: t('wizard.inflation.preset.typical.label'), rate: 0.025, desc: t('wizard.inflation.preset.typical.desc') },
  { id: 'high', label: t('wizard.inflation.preset.high.label'), rate: 0.035, desc: t('wizard.inflation.preset.high.desc') },
]

/** Optional: how spending responds when markets fall. Leaving it on "Keep spending" is the default, so the step can be skipped. */
function StepBadMarkets({ d, setA, onChange }: { d: Draft; setA: (p: Partial<Assumptions>) => void; onChange: (rows: Row[]) => void }) {
  const rule = d.a.spendingRule ?? { kind: 'fixed' as const }
  const set = (spendingRule: Assumptions['spendingRule']) => setA({ spendingRule })
  const rows = d.spend.filter((r) => r.amount > 0 && r.category !== 'Taxes')
  const toggle = (id: string, flexible: boolean) => onChange(d.spend.map((r) => (r.id === id ? { ...r, flexible } : r)))
  return (
    <>
      <StepHeader eyebrow={t('wizard.optional')} title={t('wizard.bad_markets.title')}>
        {t('wizard.bad_markets.intro')}
      </StepHeader>
      <Panel>
        <Field label={t('wizard.bad_markets.rule.label')} info={RULE_INFO[rule.kind]}>
          <Segmented className="w-full sm:w-auto" value={rule.kind}
            onChange={(k) => set(k === 'fixed' ? { kind: 'fixed' } : k === 'guardrails' ? DEFAULT_GUARDRAILS : DEFAULT_BAND)}
            options={[{ value: 'fixed', label: t('wizard.bad_markets.rule.keep') }, { value: 'guardrails', label: t('wizard.rule.guardrails') }, { value: 'band', label: t('wizard.rule.band') }]} />
        </Field>
        <p className="mt-2 text-sm text-ink-400">{RULE_INFO[rule.kind]}</p>
        {rule.kind === 'guardrails' && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('wizard.bad_markets.guardrails.cut')}>
              <NumberInput value={rule.cut} scale={100} suffix="%" min={1} onChange={(v) => set({ ...rule, cut: Math.min(0.9, v) })} />
            </Field>
            <Field label={t('wizard.bad_markets.guardrails.trigger')}>
              <NumberInput value={rule.trigger} scale={100} suffix="%" min={1} onChange={(v) => set({ ...rule, trigger: Math.min(0.9, v), restore: Math.min(rule.restore, Math.min(0.9, v)) })} />
            </Field>
            <Field label={t('wizard.bad_markets.guardrails.restore')}>
              <NumberInput value={rule.restore} scale={100} suffix="%" min={0} onChange={(v) => set({ ...rule, restore: Math.min(v, rule.trigger) })} />
            </Field>
          </div>
        )}
        {rule.kind === 'band' && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('wizard.bad_markets.band.floor')} hint={t('wizard.bad_markets.band.share_hint')}>
              <NumberInput value={rule.floor} scale={100} suffix="%" min={0} onChange={(v) => set({ ...rule, floor: Math.min(v, rule.ceiling) })} />
            </Field>
            <Field label={t('wizard.bad_markets.band.ceiling')} hint={t('wizard.bad_markets.band.share_hint')}>
              <NumberInput value={rule.ceiling} scale={100} suffix="%" min={50} onChange={(v) => set({ ...rule, ceiling: Math.max(v, rule.floor) })} />
            </Field>
            <Field label={t('wizard.bad_markets.band.sensitivity')} hint={t('wizard.bad_markets.band.sensitivity_hint', { one: num(1, { minimumFractionDigits: 1 }) })}>
              <NumberInput value={rule.sensitivity} decimals={1} min={0.1} onChange={(v) => set({ ...rule, sensitivity: Math.min(3, v) })} />
            </Field>
          </div>
        )}
      </Panel>
      {rule.kind !== 'fixed' && (
        <Panel className="mt-4">
          <h2 className="font-medium">{t('wizard.bad_markets.flexible.title')}</h2>
          <p className="mt-1 text-sm text-ink-400">{t('wizard.bad_markets.flexible.hint')}</p>
          {rows.length === 0 ? (
            <p className="mt-3 text-sm text-ink-400">{t('wizard.bad_markets.flexible.empty')}</p>
          ) : (
            <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
              {rows.map((r) => (
                <li key={r.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-fg/[0.04] px-3 py-2 text-sm">
                    <input type="checkbox" className="accent-[#e76624]" checked={isFlexible(r)} onChange={(e) => toggle(r.id, e.target.checked)} />
                    <span className="truncate">{r.name || t('wizard.unnamed')}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </>
  )
}

/** Inflation is about prices, not about how the portfolio grows, so it gets its own step. */
function StepInflation({ d, setA }: { d: Draft; setA: (p: Partial<Assumptions>) => void }) {
  const i = d.a.inflation
  const money = (v: number) => formatMoney(v, d.a.baseCurrency)
  const grow = (years: number) => money(Math.round(1000 * Math.pow(1 + i, years)))
  const presets = inflationPresets()
  const active = presets.find((p) => p.rate === i)
  const bold = (text: string) => <b className="text-ink-100 tnum">{text}</b>
  return (
    <>
      <StepHeader eyebrow={t('wizard.inflation.eyebrow')} title={t('wizard.inflation.title')}>
        {t('wizard.inflation.intro')}
        {' '}{t('wizard.inflation.intro_currency', { currency: d.a.baseCurrency })}
      </StepHeader>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {presets.map((p) => (
          <button key={p.id} type="button" onClick={() => setA({ inflation: p.rate })}
            className={cx('glass rounded-2xl p-4 text-start transition', active?.id === p.id ? 'ring-2 ring-ember-500/70' : 'hover:border-fg/15')}>
            <div className="flex items-center justify-between">
              <span className="font-medium">{p.label}</span>
              {active?.id === p.id && <Check className="size-4 text-ember-400" />}
            </div>
            <p className="mt-0.5 text-sm text-ink-400">{p.desc}</p>
            <p className="mt-3 font-display text-2xl tnum">{pct(p.rate)}</p>
            <p className="text-sm text-ink-400">{t('wizard.inflation.per_year')}</p>
          </button>
        ))}
      </div>
      <Panel>
        <Field label={t('wizard.inflation.field.label')} className="sm:max-w-xs" info={t('wizard.inflation.field.info')}>
          <NumberInput value={i} onChange={(inflation) => setA({ inflation: Math.max(-0.05, Math.min(0.3, inflation)) })} scale={100} decimals={2} suffix="%" min={-5} />
        </Field>
        <p className="mt-4 text-sm text-ink-300">
          {rich(t('wizard.inflation.example', { rate: pct(i) }), { slots: { base: <b className="text-ink-100">{money(1000)}</b>, in10: bold(grow(10)), in25: bold(grow(25)), in40: bold(grow(40)) } })}
        </p>
        <p className="mt-2 text-sm text-ink-400">{t('wizard.inflation.applies')}</p>
      </Panel>
    </>
  )
}

function StepMarkets({ d, setA }: { d: Draft; setA: (p: Partial<Assumptions>) => void }) {
  const withSwr = useStore((s) => s.features.withdrawalRate)
  const active = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((k) =>
    PRESETS[k].returnRate === d.a.returnRate && PRESETS[k].volatility === d.a.volatility)
  return (
    <>
      <StepHeader eyebrow={t('wizard.growth.eyebrow')} title={t('wizard.growth.title')}>
        {t('wizard.growth.intro')}
      </StepHeader>
      {d.breakdown && (() => {
        const est = estimateFromHoldings(d.holdings, d.a)
        if (!est) return null
        const using = !!d.a.followHoldings
        return (
          <Panel className="mb-4 border border-ember-500/30">
            <p className="text-xs uppercase tracking-wider text-ember-300">{t('wizard.growth.suggested.title')}</p>
            <p className="mt-1 font-display text-2xl tnum">{t('wizard.growth.suggested.values', { rate: pct(est.returnRate), volatility: pct(est.volatility) })}</p>
            {est.flags[0] && <p className="mt-1 text-sm text-ink-300">{est.flags[0].text}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant={using ? 'subtle' : 'primary'} size="sm" onClick={() => setA({ returnRate: +est.returnRate.toFixed(4), volatility: +est.volatility.toFixed(4), followHoldings: true })}>{using ? t('wizard.growth.suggested.following') : t('wizard.growth.suggested.use')}</Button>
              {using && <Button variant="ghost" size="sm" onClick={() => setA({ followHoldings: false })}>{t('wizard.growth.suggested.stop')}</Button>}
            </div>
            <p className="mt-2 text-sm text-ink-400">{t('wizard.growth.suggested.or_preset')}</p>
          </Panel>
        )
      })()}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => {
          const p = PRESETS[k]
          const text = presetText(k)
          return (
            <button key={k} type="button" onClick={() => setA({ returnRate: p.returnRate, volatility: p.volatility, followHoldings: false })}
              className={cx('glass rounded-2xl p-4 text-start transition', active === k ? 'ring-2 ring-ember-500/70' : 'hover:border-fg/15')}>
              <div className="flex items-center justify-between">
                <span className="font-medium">{text.label}</span>
                {active === k && <Check className="size-4 text-ember-400" />}
              </div>
              <p className="mt-0.5 text-sm text-ink-400">{text.desc}</p>
              <p className="mt-3 font-display text-2xl tnum">{pct(p.returnRate)}</p>
              <p className="text-sm text-ink-400">{t('wizard.growth.preset.caption', { volatility: pct(p.volatility, 0) })}</p>
            </button>
          )
        })}
      </div>
      <Panel className={cx('grid grid-cols-1 gap-4', withSwr ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        <Field label={t('wizard.growth.return.label')} info={t('wizard.growth.return.info')}>
          <NumberInput value={d.a.returnRate} onChange={(returnRate) => setA({ returnRate })} scale={100} decimals={2} suffix="%" />
        </Field>
        <Field label={t('wizard.growth.volatility.label')} info={t('wizard.growth.volatility.info')}>
          <NumberInput value={d.a.volatility} onChange={(volatility) => setA({ volatility })} scale={100} decimals={1} suffix="%" min={0} />
        </Field>
        {withSwr && (
          <Field label={t('wizard.growth.swr.label')} info={t('wizard.growth.swr.info')}>
            <NumberInput value={d.a.swr} onChange={(swr) => setA({ swr })} scale={100} decimals={2} suffix="%" min={0.1} />
          </Field>
        )}
      </Panel>
    </>
  )
}

/** Taxes: either amounts you enter (the rows), or a share of what comes in. One-time bills go in the next step either way. */
function StepTaxes({ d, setA, onChange }: { d: Draft; setA: (p: Partial<Assumptions>) => void; onChange: (r: Row[]) => void }) {
  const rate = d.a.taxMode === 'rate'
  const yearOne = useMemo(() => {
    if (!rate) return 0
    const sc = toScenario(d)
    return simulate(resolveScenario([{ ...sc, id: 'draft', color: '', createdAt: 0, parentId: null } as Scenario], 'draft'), { lean: true }).years[0]?.recurringTax ?? 0
  }, [d, rate])
  return (
    <>
      <StepHeader eyebrow={t('wizard.taxes.eyebrow')} title={t('wizard.taxes.title')}>
        {t('wizard.taxes.intro')}
      </StepHeader>
      <div role="radiogroup" aria-label={t('wizard.taxes.choice_label')} className="mb-5 grid gap-3 sm:grid-cols-2">
        <AssetChoice selected={!rate} onClick={() => setA({ taxMode: 'amounts' })} icon={<ReceiptText className="size-5" />} title={t('wizard.taxes.amounts.title')}>
          {t('wizard.taxes.amounts.desc')}
        </AssetChoice>
        <AssetChoice selected={rate} onClick={() => setA({ taxMode: 'rate', incomeTaxRate: d.a.incomeTaxRate ?? 0.15, gainsTaxRate: d.a.gainsTaxRate ?? 0 })}
          icon={<Percent className="size-5" />} title={t('wizard.taxes.rate.title')}>
          {t('wizard.taxes.rate.desc')}
        </AssetChoice>
      </div>
      {rate ? (
        <Panel className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('wizard.taxes.income_rate.label')} info={t('wizard.taxes.income_rate.info')}>
              <NumberInput value={d.a.incomeTaxRate ?? 0.15} onChange={(v) => setA({ incomeTaxRate: Math.min(0.9, v) })} scale={100} decimals={1} suffix="%" min={0} />
            </Field>
            <Field label={t('wizard.taxes.gains_rate.label')} info={t('wizard.taxes.gains_rate.info', { zero: pct(0, 0) })}>
              <NumberInput value={d.a.gainsTaxRate ?? 0} onChange={(v) => setA({ gainsTaxRate: Math.min(0.9, v) })} scale={100} decimals={1} suffix="%" min={0} />
            </Field>
          </div>
          <p className="text-sm text-ink-300">
            {yearOne > 0 ? <>{rich(t('wizard.taxes.year_one'), { slots: { amount: <b className="text-ink-100 tnum">{formatMoney(yearOne, d.a.baseCurrency, { compact: true })}</b> } })} </> : null}
            {t('wizard.taxes.one_time_note')}
          </p>
        </Panel>
      ) : (
        <StepRows kind="expense" taxes d={d} setA={setA} rows={d.tax} onChange={onChange} />
      )}
    </>
  )
}

function StepRows({ kind, taxes, d, setA, rows, onChange }: { kind: FlowKind; taxes?: boolean; d: Draft; setA: (p: Partial<Assumptions>) => void; rows: Row[]; onChange: (r: Row[]) => void }) {
  const a = d.a
  const patch = (id: string, p: Partial<Row>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const monthly = rows.reduce((s, r) => s + toBase(perMonth(r), r.currency, a), 0)
  const isSpend = kind === 'expense'
  const money = (v: number) => formatMoney(v, a.baseCurrency, { compact: true })
  // "Entered" = has an amount. Rows still at zero count as zero in the plan, so they are shown as not entered yet.
  const accent = isSpend
    ? { row: 'border-ember-500/60 bg-ember-500/[0.035]', dot: 'bg-ember-500', ring: 'ring-1 ring-ember-500/25', fill: 'bg-ember-500', text: 'text-ember-300' }
    : { row: 'border-emerald-400/60 bg-emerald-400/[0.035]', dot: 'bg-emerald-400', ring: 'ring-1 ring-emerald-400/25', fill: 'bg-emerald-400', text: 'text-emerald-300' }
  const isFilled = (r: Row) => r.amount > 0
  const filled = rows.filter(isFilled).length
  const left = rows.length - filled
  const list = useRef<HTMLUListElement>(null)
  const jumpToNext = () => {
    const next = rows.find((r) => !isFilled(r))
    if (!next) return
    const li = list.current?.querySelector<HTMLElement>(`[data-row="${next.id}"]`)
    li?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    li?.querySelector<HTMLInputElement>('[data-amount] input')?.focus({ preventScroll: true })
  }
  const dim = 'opacity-55 transition-opacity hover:opacity-100 focus-within:opacity-100'
  return (
    <>
      {taxes ? null : isSpend ? (
        <StepHeader eyebrow={t('wizard.spending.eyebrow')} title={t('wizard.spending.title')}>
          {t('wizard.spending.intro')}
        </StepHeader>
      ) : (
        <StepHeader eyebrow={t('wizard.income.eyebrow')} title={t('wizard.income.title')}>
          {t('wizard.income.intro')} {d.working ? t('wizard.income.intro_working') : t('wizard.income.intro_not_working')}
        </StepHeader>
      )}
      <Panel className="p-2 sm:p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 pb-2.5 pt-1">
          <div className="min-w-[12rem] flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="tnum text-ink-400">{rich(t('wizard.rows.entered', { total: rows.length }), { slots: { filled: <span className="font-medium text-ink-100">{num(filled)}</span> } })}</span>
              <span className={cx('text-sm', rows.length > 0 && left === 0 ? accent.text : isSpend && !taxes && filled === 0 ? 'text-amber-300' : 'text-ink-400')}>
                {rows.length === 0 ? '' : left === 0 ? t('wizard.rows.all_entered') : filled === 0 ? (isSpend && !taxes ? t('wizard.rows.none_spending') : t('wizard.rows.none')) : t('wizard.rows.left', { count: left })}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-fg/[0.07]" role="progressbar" aria-label={t('wizard.rows.progress_label')}
              aria-valuemin={0} aria-valuemax={rows.length} aria-valuenow={filled}>
              <div className={cx('h-full rounded-full transition-all duration-300', accent.fill)} style={{ width: `${rows.length ? (filled / rows.length) * 100 : 0}%` }} />
            </div>
          </div>
          {left > 0 && (
            <button type="button" onClick={jumpToNext}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-fg/10 px-3 text-sm text-ink-200 transition hover:border-fg/25 hover:text-ink-50">
              <ArrowDown className="size-3.5" />{t('wizard.rows.next_empty')}
            </button>
          )}
        </div>
        <ul ref={list} className="divide-y divide-fg/[0.05] border-t border-fg/[0.05]">
          {rows.map((r) => (
            <li key={r.id} data-row={r.id} data-filled={isFilled(r)}
              className={cx('border-s-2 px-2 py-2.5 transition-colors', isFilled(r) ? accent.row : 'border-transparent')}>
              {/* By the row's own width, not the screen's: what it is, the amount and how often stack where they would squeeze each other. */}
              <div className="@container"><div className="grid grid-cols-[1fr_auto] items-center gap-2 @[40rem]:grid-cols-[1fr_14rem_auto_auto]">
                <div className="col-span-2 min-w-0 @[40rem]:col-span-1">
                  <div className="flex items-center gap-2">
                    {isFilled(r)
                      ? <span className={cx('grid size-4 shrink-0 place-items-center rounded-full', accent.dot)}><Check className="size-2.5 text-night" strokeWidth={3.5} /><span className="sr-only">{t('wizard.rows.entered_sr')}</span></span>
                      : <span className="size-4 shrink-0 rounded-full border border-dashed border-fg/25"><span className="sr-only">{t('wizard.rows.not_entered_sr')}</span></span>}
                    {r.custom ? (
                      <input value={r.name} onChange={(e) => patch(r.id, { name: e.target.value })} placeholder={t('wizard.rows.name_placeholder')}
                        className={cx('w-full bg-transparent text-sm placeholder:text-ink-500', isFilled(r) ? 'text-ink-100' : 'text-ink-300')} />
                    ) : <div className={cx('min-w-0 text-sm wrap-anywhere', isFilled(r) ? 'font-medium text-ink-100' : 'text-ink-300')}>{r.name}</div>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 ps-6 text-sm text-ink-400">
                    {r.custom && !taxes ? (
                      <select value={r.category} onChange={(e) => patch(r.id, { category: e.target.value })} className="bg-transparent">
                        {CATEGORIES.filter((c) => c !== 'Taxes').map((c) => <option key={c} value={c} className="bg-ink-800">{categoryLabel(c)}</option>)}
                      </select>
                    ) : <span>{categoryLabel(r.category)}</span>}
                    <span className="inline-flex max-w-full items-stretch">
                      <button type="button" onClick={() => patch(r.id, { showDates: !r.showDates })} aria-expanded={!!r.showDates}
                        title={t('wizard.rows.period.tip')}
                        className={cx('inline-flex min-w-0 items-center gap-1 rounded-xl border px-2 py-0.5 text-start leading-snug pointer-coarse:py-2 transition',
                          (r.start || r.end || (d.working && r.work)) ? 'border-ember-500/50 bg-ember-500/10 text-ember-300' : 'border-fg/10 text-ink-300 hover:border-fg/25 hover:text-ink-100',
                          (r.start || r.end) && 'rounded-e-none')}>
                        <CalendarClock className="size-3 shrink-0" />
                        <span className="min-w-0">{d.working && r.work && a.stopWorkDate ? t('wizard.rows.period.until_stop', { date: fmtYm(a.stopWorkDate) })
                          : r.start || r.end ? t('wizard.rows.period.range', { from: r.start ? fmtYm(r.start) : t('wizard.rows.period.from_start'), to: r.end ? fmtYm(r.end) : t('wizard.rows.period.no_end') }) : t('wizard.rows.period.limit')}</span>
                      </button>
                      {(r.start || r.end) && (
                        <button type="button" title={t('wizard.rows.period.remove_title')} aria-label={t('wizard.rows.period.remove_label')} onClick={() => patch(r.id, { start: undefined, end: undefined })}
                          className="flex shrink-0 items-center rounded-e-xl border border-s-0 border-ember-500/50 bg-ember-500/10 px-1.5 py-0.5 pointer-coarse:px-3 text-ember-300 hover:text-ink-50"><X className="size-3" /></button>
                      )}
                    </span>
                    {isFilled(r) && (r.frequency !== 'monthly' || r.currency !== a.baseCurrency) && (
                      <span className={cx('tnum', accent.text)} title={t('wizard.rows.monthly_equiv_tip')}>{t('wizard.rows.monthly_equiv', { amount: money(toBase(perMonth(r), r.currency, a)) })}</span>
                    )}
                  </div>
                </div>
                <div data-amount className={cx('col-span-2 rounded-xl @[40rem]:col-span-1', isFilled(r) ? accent.ring : dim)}>
                  <MoneyInput value={r.amount} currency={r.currency} onChange={(v) => patch(r.id, { amount: Math.max(0, v) })}
                    onCurrency={(currency) => patch(r.id, { currency })} />
                </div>
                <Segmented size="sm" value={r.frequency} onChange={(frequency) => patch(r.id, { frequency })}
                  options={[{ value: 'weekly', label: t('wizard.rows.freq.weekly') }, { value: 'monthly', label: t('wizard.rows.freq.monthly') }, { value: 'yearly', label: t('wizard.rows.freq.yearly') }]}
                  className={cx('justify-self-start', !isFilled(r) && dim)} />
                <IconButton title={t('wizard.remove')} onClick={() => onChange(rows.filter((x) => x.id !== r.id))} className="size-8 pointer-coarse:size-10"><Trash2 className="size-3.5" /></IconButton>
              </div></div>
              {r.showDates && (
                <div className="mt-3 grid grid-cols-1 min-[480px]:grid-cols-2 gap-3 rounded-2xl bg-shade/20 p-3">
                  {!isSpend && d.working && (
                    <label className="min-[480px]:col-span-2 flex items-center gap-2 text-sm text-ink-300">
                      <input type="checkbox" className="accent-[#e76624]" checked={!!r.work} onChange={(e) => patch(r.id, { work: e.target.checked })} />
                      {a.stopWorkDate ? t('wizard.rows.work.label_date', { date: fmtYm(a.stopWorkDate) }) : t('wizard.rows.work.label')}
                      <InfoTip text={t('wizard.rows.work.info')} />
                    </label>
                  )}
                  <p className="min-[480px]:col-span-2 text-sm text-ink-300">{t('wizard.rows.period.intro')}</p>
                  <Field label={t('wizard.rows.period.from')} info={t('wizard.rows.period.from_info')}>
                    <MonthInput value={r.start} onChange={(start) => patch(r.id, { start })} allowEmpty emptyLabel={t('wizard.rows.period.plan_start')} pickDefault={d.a.startDate} />
                  </Field>
                  <Field label={t('wizard.rows.period.to')} info={t('wizard.rows.period.to_info')}>
                    <MonthInput value={r.end} onChange={(end) => patch(r.id, { end })} allowEmpty emptyLabel={t('wizard.rows.period.no_end_label')} pickDefault={`${(r.start ?? d.a.startDate).slice(0, 4)}-12`} />
                  </Field>
                  <div className="min-[480px]:col-span-2 flex flex-wrap items-center gap-2">
                    <span className="text-sm text-ink-400">{t('wizard.rows.period.quick')}</span>
                    {[5, 10, 20].map((y) => (
                      <button key={y} type="button" onClick={() => patch(r.id, { start: a.startDate, end: indexToYm(ymToIndex(a.startDate) + y * 12 - 1) })}
                        className="rounded-full border border-fg/10 px-2 py-0.5 text-sm text-ink-300 hover:border-fg/25 hover:text-ink-100">{t('wizard.rows.period.next_years', { count: y })}</button>
                    ))}
                    {(r.start || r.end) && <button type="button" onClick={() => patch(r.id, { start: undefined, end: undefined })} className="text-sm text-ink-400 underline hover:text-ink-100">{t('wizard.rows.period.no_limit')}</button>}
                  </div>
                  {r.start && r.end && r.start > r.end && <p className="min-[480px]:col-span-2 text-sm text-red-300">{t('wizard.rows.period.order_error')}</p>}
                  <label className="min-[480px]:col-span-2 flex items-center gap-2 text-sm text-ink-300">
                    <input type="checkbox" className="accent-[#e76624]" checked={r.indexed} onChange={(e) => patch(r.id, { indexed: e.target.checked })} />
                    {t('wizard.rows.indexed.label')}
                    <InfoTip text={t('wizard.rows.indexed.info')} />
                  </label>
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-3 gap-y-4 border-t border-fg/10 px-2 pt-6 pb-2">
          <Button variant="subtle" size="sm" onClick={() => onChange([...rows, taxes ? row('', 'Taxes', 'expense', 'yearly', { custom: true, indexed: false }) : row('', isSpend ? 'Misc' : 'Income', kind, 'monthly', { custom: true })])}>
            <Plus className="size-3.5" />{taxes ? t('wizard.rows.add_tax') : isSpend ? t('wizard.rows.add_expense') : t('wizard.rows.add_income')}
          </Button>
          <div className="ms-auto text-end">
            <div className={cx('font-display text-3xl leading-none tnum', !isSpend && 'text-emerald-300')}>{money(monthly)}<span className="ms-0.5 text-base text-ink-400">{t('wizard.unit.per_month')}</span></div>
            <div className="mt-2 text-sm text-ink-400">{t('wizard.rows.total_hint')}</div>
          </div>
        </div>
      </Panel>
      <div className="mt-4"><DraftRates d={d} setA={setA} /></div>
    </>
  )
}

function StepOneOffs({ d, setA, onChange }: { d: Draft; setA: (p: Partial<Assumptions>) => void; onChange: (o: OneOff[]) => void }) {
  const chips = oneOffChips()
  const add = (c: OneOffChip | null) =>
    onChange([...d.oneOffs, {
      id: uid(), name: c?.label ?? '', category: c?.category ?? 'Misc', kind: c?.kind ?? 'expense', amount: 0, ...(c?.taxFree ? { taxFree: true } : {}),
      currency: d.a.baseCurrency, date: d.a.startDate, indexed: false,
    }])
  const patch = (id: string, p: Partial<OneOff>) => onChange(d.oneOffs.map((o) => (o.id === id ? { ...o, ...p } : o)))
  return (
    <>
      <StepHeader eyebrow={t('wizard.one_offs.eyebrow')} title={t('wizard.one_offs.title')}>
        {t('wizard.one_offs.intro')}
      </StepHeader>
      <div className="mb-4 flex flex-wrap gap-2">
        {chips.map((c) => (
          <button key={c.id} type="button" onClick={() => add(c)}
            className="inline-flex items-center gap-1.5 rounded-full border border-fg/[0.08] bg-fg/[0.03] px-3 py-1.5 text-sm text-ink-200 hover:border-fg/20">
            {c.kind === 'income' ? <ArrowDownLeft className="size-3.5 text-inflow" /> : <ArrowUpRight className="size-3.5 text-outflow" />}{c.label}
          </button>
        ))}
        <button type="button" onClick={() => add(null)} className="inline-flex items-center gap-1 rounded-full border border-dashed border-fg/15 px-3 py-1.5 text-sm text-ink-300 hover:text-ink-100">
          <Plus className="size-3.5" />{t('wizard.one_offs.custom')}
        </button>
      </div>
      {d.oneOffs.length === 0 ? (
        <Panel className="py-10 text-center text-sm text-ink-400">{t('wizard.one_offs.empty')}</Panel>
      ) : (
        <div className="space-y-3">
          {d.oneOffs.map((o) => (
            <Panel key={o.id} className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('wizard.one_offs.name.label')} info={t('wizard.one_offs.name.info')}>
                  <TextInput value={o.name} onChange={(e) => patch(o.id, { name: e.target.value })} placeholder={t('wizard.one_offs.name.placeholder')} />
                </Field>
                <Field label={t('wizard.one_offs.direction.label')} info={t('wizard.one_offs.direction.info')}>
                  <Segmented className="w-full" value={o.kind} onChange={(kind) => patch(o.id, { kind })}
                    options={[{ value: 'expense', label: t('wizard.one_offs.direction.out') }, { value: 'income', label: t('wizard.one_offs.direction.in') }]} />
                </Field>
                <Field label={t('wizard.one_offs.amount.label')} info={t('wizard.one_offs.amount.info')}>
                  <MoneyInput value={o.amount} currency={o.currency} onChange={(v) => patch(o.id, { amount: Math.max(0, v) })} onCurrency={(currency) => patch(o.id, { currency })} />
                </Field>
                <Field label={t('wizard.one_offs.when.label')} info={t('wizard.one_offs.when.info')}>
                  <MonthInput value={o.date} onChange={(date) => date && patch(o.id, { date })} />
                </Field>
                <Field label={t('wizard.one_offs.category.label')} info={t('wizard.one_offs.category.info')} className="sm:col-span-2">
                  <Select value={o.category} onChange={(category) => patch(o.id, { category })} options={CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))} />
                </Field>
                {d.a.taxMode === 'rate' && o.kind === 'income' && (
                  <label className="flex items-center gap-2 text-sm text-ink-300 sm:col-span-2">
                    <input type="checkbox" className="accent-[#e76624]" checked={!!o.taxFree} onChange={(e) => patch(o.id, { taxFree: e.target.checked || undefined })} />
                    {t('wizard.one_offs.tax_free.label')}
                    <InfoTip text={t('wizard.one_offs.tax_free.info', { rate: pct(d.a.incomeTaxRate ?? 0) })} />
                  </label>
                )}
              </div>
              <IconButton title={t('wizard.remove')} onClick={() => onChange(d.oneOffs.filter((x) => x.id !== o.id))} className="justify-self-end"><Trash2 className="size-4" /></IconButton>
            </Panel>
          ))}
        </div>
      )}
      <div className="mt-4"><DraftRates d={d} setA={setA} /></div>
    </>
  )
}

function StepReview({ d, setA, preview, onSpending }: { d: Draft; setA: (p: Partial<Assumptions>) => void; preview: Preview; onSpending: () => void }) {
  const money = (v: number) => formatMoney(v, d.a.baseCurrency, { compact: true })
  const sc = toScenario(d)
  const items = [
    { id: 'assets', label: t('wizard.review.item.assets'), value: money(d.a.startAssets) },
    { id: 'spend', label: t('wizard.review.item.spend'), value: t('wizard.amount_per_month', { amount: money(preview.spend) }) },
    { id: 'flows', label: t('wizard.review.item.flows'), value: num(sc.flows.items.length) },
    { id: 'one_offs', label: t('wizard.review.item.one_offs'), value: num(sc.oneOffs.items.length) },
    { id: 'rates', label: t('wizard.review.item.rates'), value: t('wizard.review.item.rates_value', { rate: pct(d.a.returnRate), inflation: pct(d.a.inflation) }) },
    { id: 'horizon', label: t('wizard.review.item.horizon'), value: t('wizard.review.item.horizon_value', { age: d.a.horizonAge }) },
    { id: 'rule', label: t('wizard.review.item.rule'), value: ruleName(d.a.spendingRule?.kind ?? 'fixed') },
  ]
  const stop = useMemo(() => {
    if (!d.working || !sc.flows.items.some((f) => f.untilStopWork) || d.a.startAssets <= 0) return null
    const r = resolveScenario([{ ...sc, id: 'draft', color: '#e76624', createdAt: 0, parentId: null } as Scenario], 'draft')
    return findStopWorkDate(r, DEFAULT_TARGET, { capAge: 70, coarseRuns: 80, runs: 150 })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d])
  return (
    <>
      <StepHeader eyebrow={t('wizard.review.eyebrow')} title={rich(t('wizard.review.title'), { slots: { name: <span className="ember-text italic">{d.name || t('wizard.review.your_plan')}</span> } })}>
        {t('wizard.review.intro')}
      </StepHeader>
      {preview.spend <= 0 && (
        <Panel className="mb-4 border border-amber-300/30">
          <p className="text-sm text-amber-200">{t('wizard.review.no_spending')}</p>
          <Button className="mt-3" onClick={onSpending}>{t('wizard.review.add_spending')}</Button>
        </Panel>
      )}
      {stop && (
        <Panel className="mb-4 border border-ember-500/30">
          <p className="text-xs uppercase tracking-wider text-ember-300">{t('wizard.review.stop.title')}</p>
          <p className="mt-1 font-display text-2xl leading-tight">
            {stop.status === 'found' && stop.earliest ? rich(t('wizard.review.stop.found'), { slots: {
              date: <span className="ember-text italic">{fmtYm(stop.earliest.date)}</span>,
              age: <span className="text-base text-ink-300">{t('wizard.review.stop.age', { age: stop.earliest.age })}</span>,
            } })
              : stop.status === 'already' ? rich(t('wizard.review.stop.already'), { em: 'ember-text italic' })
              : t('wizard.review.stop.not_before', { age: stop.capAge })}
          </p>
          <p className="mt-1 text-sm text-ink-400">{t('wizard.review.stop.note', { share: pct(ROBUST, 0), date: d.a.stopWorkDate ? fmtYm(d.a.stopWorkDate) : '—' })}</p>
        </Panel>
      )}
      <div className="lg:hidden mb-4"><PreviewCard d={d} preview={preview} /></div>
      <Panel className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {items.map((i) => (
          <div key={i.id}>
            <div className="text-xs uppercase tracking-wider text-ink-400">{i.label}</div>
            <div className="mt-1 font-display text-xl tnum">{i.value}</div>
          </div>
        ))}
      </Panel>
      <div className="mt-4"><DraftRates d={d} setA={setA} /></div>
      <p className="mt-4 flex items-center gap-2 text-sm text-ink-400"><Sparkles className="size-3.5 text-ember-400" />{t('wizard.review.tip')}</p>
    </>
  )
}

// ------------------------------------------------------------------ live preview

interface Preview { years: { year: number; v: number }[]; lastsTo: number | null; endAge: number; spend: number; empty: boolean }

function usePreview(d: Draft): Preview {
  return useMemo(() => {
    const s = { ...toScenario(d), id: 'draft', color: '#e76624', createdAt: 0, parentId: null } as Scenario
    const r = resolveScenario([s], 'draft')
    const sim = simulate(r, { lean: false })
    const conv = (v: number) => v
    return {
      years: [{ year: sim.years[0].year, v: conv(d.a.startAssets) }, ...sim.years.map((y) => ({ year: y.year + 1, v: Math.max(0, conv(y.endReal)) }))],
      lastsTo: sim.depletedAge,
      endAge: d.a.horizonAge,
      spend: yearOneSpend(r).monthly,
      empty: d.a.startAssets <= 0,
    }
  }, [d])
}

function PreviewCard({ d, preview }: { d: Draft; preview: Preview }) {
  const k = useChart()
  const money = (v: number) => formatMoney(v, d.a.baseCurrency, { compact: true })
  const ok = preview.lastsTo === null
  return (
    <div className="glass rounded-3xl p-5">
      <p className="text-sm text-ink-400">{t('wizard.preview.title')}</p>
      {preview.empty ? (
        <p className="mt-3 text-sm text-ink-300">{t('wizard.preview.empty')}</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-ink-300">{t('wizard.preview.lasts')}</p>
          <p className="font-display text-4xl leading-tight tracking-tight">
            {ok ? rich(t('wizard.preview.beyond', { age: preview.endAge }), { em: 'ember-text italic' })
              : rich(t('wizard.preview.until', { age: preview.lastsTo ?? 0 }), { em: 'italic text-red-300' })}
          </p>
          <div className="mt-3 h-36 -mx-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={preview.years} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                <defs>
                  <linearGradient id="wiz-g" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#e76624" stopOpacity={0.45} /><stop offset="100%" stopColor="#e76624" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="year" hide />
                <YAxis hide domain={[0, 'auto']} />
                <ReferenceLine y={0} stroke={k.zero} />
                <Area dataKey="v" stroke="#fb923c" strokeWidth={2} fill="url(#wiz-g)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-fg/[0.06] pt-3 text-sm">
            <div><div className="text-ink-400">{t('wizard.preview.spending')}</div><div className="mt-0.5 font-display text-lg tnum">{money(preview.spend)}<span className="text-sm text-ink-400">{t('wizard.unit.per_month')}</span></div></div>
            <div><div className="text-ink-400">{t('wizard.preview.at_age', { age: preview.endAge })}</div><div className="mt-0.5 font-display text-lg tnum">{money(preview.years[preview.years.length - 1]?.v ?? 0)}</div></div>
          </div>
        </>
      )}
    </div>
  )
}

function PreviewPill({ d, preview }: { d: Draft; preview: Preview }) {
  if (preview.empty) return <p className="truncate text-sm text-ink-400">{t('wizard.pill.empty')}</p>
  const ok = preview.lastsTo === null
  return (
    <p className="truncate text-sm text-ink-300">
      {ok ? rich(t('wizard.pill.beyond', { age: preview.endAge }), { em: 'not-italic font-bold text-ember-300' })
        : rich(t('wizard.pill.until', { age: preview.lastsTo ?? 0 }), { em: 'not-italic font-bold text-red-300' })}
      <span className="text-ink-500"> · {t('wizard.amount_per_month', { amount: formatMoney(preview.spend, d.a.baseCurrency, { compact: true }) })}</span>
    </p>
  )
}

/** Read-only rates for the currencies used in the draft (only shown once a non-base currency is used). */
function DraftRates({ d }: { d: Draft; setA?: (p: Partial<Assumptions>) => void }) {
  const flows = [...d.spend, ...d.income, ...d.tax].filter((r) => r.amount > 0)
  const used = currenciesInUse({ assumptions: d.a, flows, oneOffs: d.oneOffs.filter((o) => o.amount > 0),
    startAssetsInput: { currency: d.a.startAssetsCurrency ?? d.a.baseCurrency } })
  if (!used.length) return null
  return <FxReference only={[...new Set([d.a.baseCurrency, ...used])]} highlight={used} />
}
