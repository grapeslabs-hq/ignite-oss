import type { Flow, OneOff, Resolved } from './types.ts'
import { DEFAULT_BAND, DEFAULT_GUARDRAILS, TAX, perMonth, toBase, yearOneSpend, ymToIndex } from './simulate.ts'
import { addMonths, applyPatch, assess, LITTLE_EFFECT, type Assessment, type Lever, type ScenarioPatch } from './stress.ts'
import { uid } from './seed.ts'
import { t } from '../i18n.ts'

// AI-suggested levers . The model proposes operations in a small vocabulary; this file turns each into a
// ScenarioPatch and MEASURES it with the same simulation as the built-in levers. No number from the model is ever used.

export type AiOpName = 'scaleFlows' | 'shiftFlow' | 'shiftOneOff' | 'endFlow' | 'startFlow' | 'removeItem' | 'addIncome' | 'setAssumption'
/** A validated operation as the server returns it (ids are the opaque aliases that were sent). */
export interface AiOp {
  op: AiOpName
  label: string
  reason: string
  ids: string[]
  category: string
  factor: number
  months: number
  month: string
  endMonth: string
  name: string
  percent: number
  assumption: string
  value: string
}
export interface AiSuggestions { operations: AiOp[]; notes: string[]; dropped: number; provider: string; model: string; createdAt: number }

/** alias -> real id, kept in the browser so the model never sees real ids. */
export interface Aliases { flows: Map<string, string>; oneOffs: Map<string, string> }

export interface PayloadOptions {
  /** Send real (base-currency) amounts too. Off by default: shares are enough. */
  includeAmounts?: boolean
  /** Items the user unticked: left out of the payload entirely. */
  excludeFlows?: Set<string>
  excludeOneOffs?: Set<string>
  /** Holdings notes after the user edited them in the consent sheet, by holding id (omitted = no note). */
  holdingNotes?: Record<string, string>
}

const monthly = (f: Flow, r: Resolved) => toBase(perMonth(f), f.currency, r.assumptions)

/** What gets sent: names, categories, dates and share of spending; never the username, check-ins or other scenarios. */
export function buildLeversPayload(r: Resolved, builtIn: Pick<Lever, 'label' | 'success'>[], baseSuccess: number, opts: PayloadOptions = {}) {
  const a = r.assumptions
  const aliases: Aliases = { flows: new Map(), oneOffs: new Map() }
  const spend = r.flows.filter((f) => f.kind === 'expense' && f.category !== TAX).reduce((s, f) => s + monthly(f, r), 0)
  const flows = r.flows.filter((f) => !opts.excludeFlows?.has(f.id)).map((f, i) => {
    const id = `f${i + 1}`
    aliases.flows.set(id, f.id)
    const share = spend > 0 ? (monthly(f, r) / spend) * 100 : 0
    return {
      id, name: f.name, category: f.category, kind: f.kind, frequency: f.frequency, ...(f.start ? { start: f.start } : {}), ...(f.end ? { end: f.end } : {}),
      sharePct: Math.round(share * 10) / 10, indexed: f.indexed, ...(f.flexible !== undefined ? { flexible: f.flexible } : {}),
      ...(f.untilStopWork ? { endsWithStopWork: true } : {}), ...(f.taxFree ? { taxFree: true } : {}), ...(opts.includeAmounts ? { monthlyAmount: Math.round(monthly(f, r)) } : {}),
    }
  })
  const oneOffs = r.oneOffs.filter((o) => !opts.excludeOneOffs?.has(o.id)).map((o, i) => {
    const id = `o${i + 1}`
    aliases.oneOffs.set(id, o.id)
    const v = toBase(o.amount, o.currency, a)
    return { id, name: o.name, category: o.category, kind: o.kind, date: o.date, ...(o.taxFree ? { taxFree: true } : {}), sharePct: a.startAssets > 0 ? Math.round((v / a.startAssets) * 1000) / 10 : 0, ...(opts.includeAmounts ? { amount: Math.round(v) } : {}) }
  })
  const total = r.estimate?.total ?? 0
  const payload = {
    flows, oneOffs,
    assumptions: {
      baseCurrency: a.baseCurrency, startDate: a.startDate, horizonAge: a.horizonAge, currentAge: Number(a.startDate.slice(0, 4)) - a.birthYear,
      inflation: a.inflation, returnRate: a.returnRate, volatility: a.volatility, spendingRule: a.spendingRule?.kind ?? 'fixed',
      ...(a.stopWorkDate ? { stopWorkDate: a.stopWorkDate } : {}),
      // Taxes as a share of income: recurring Taxes flows are then not counted, one-time tax bills still are.
      ...(a.taxMode === 'rate' ? { taxes: { mode: 'share of inflows', incomeTaxRate: a.incomeTaxRate ?? 0, gainsAboveInflationTaxRate: a.gainsTaxRate ?? 0 } } : {}),
    },
    baseSuccess,
    builtIn: builtIn.map((l) => ({ label: l.label, success: l.success })),
    holdings: r.holdings.map((h) => ({
      assetClass: h.assetClass, share: total > 0 ? Math.round((toBase(h.amount, h.currency, a) / total) * 1000) / 1000 : 0,
      notes: (opts.holdingNotes ? opts.holdingNotes[h.id] : h.notes) ?? '',
    })),
    amountsIncluded: !!opts.includeAmounts,
  }
  return { payload, aliases }
}

const plain = <T extends object>(x: T): T => { const { origin: _o, ...rest } = x as T & { origin?: unknown }; void _o; return rest as T }

/** Turn one validated operation into a patch, or null if it can't be applied to this plan (the suggestion is then skipped). */
export function opToPatch(r: Resolved, op: AiOp, aliases: Aliases): ScenarioPatch | null {
  const a = r.assumptions
  const flow = (alias: string) => { const id = aliases.flows.get(alias); return id ? r.flows.find((f) => f.id === id) : undefined }
  const oneOff = (alias: string) => { const id = aliases.oneOffs.get(alias); return id ? r.oneOffs.find((o) => o.id === id) : undefined }
  const planStart = a.startDate
  switch (op.op) {
    case 'scaleFlows': {
      const targets = op.ids.length ? op.ids.map(flow).filter((f): f is NonNullable<ReturnType<typeof flow>> => !!f) : r.flows.filter((f) => f.category === op.category)
      const eligible = targets.filter((f) => f.category !== TAX) // taxes are obligations, not choices
      if (!eligible.length || op.factor <= 0) return null
      return { flows: eligible.map((f) => plain({ ...f, amount: Math.round(f.amount * op.factor) })) }
    }
    case 'shiftFlow': {
      const f = flow(op.ids[0] ?? '')
      if (!f || !op.months || f.untilStopWork) return null
      if (f.afterStopWork) return { flows: [plain({ ...f, afterStopWork: { ...f.afterStopWork, offset: f.afterStopWork.offset + op.months } })] }
      const start = f.start ? addMonths(f.start, op.months) : op.months > 0 ? addMonths(planStart, op.months) : undefined
      const next: Flow = { ...plain(f), ...(start ? { start } : {}), ...(f.end ? { end: addMonths(f.end, op.months) } : {}) }
      if (!f.start && !start && !f.end) return null
      return { flows: [next] }
    }
    case 'shiftOneOff': {
      const o = oneOff(op.ids[0] ?? '')
      if (!o || !op.months) return null
      return { oneOffs: [o.stopWorkOffset !== undefined ? { ...plain(o), stopWorkOffset: o.stopWorkOffset + op.months } : { ...plain(o), date: addMonths(o.date, op.months) }] }
    }
    case 'endFlow': {
      const f = flow(op.ids[0] ?? '')
      if (!f || f.untilStopWork || ymToIndex(op.month) < ymToIndex(planStart) || (f.start && ymToIndex(op.month) < ymToIndex(f.start))) return null
      if (f.end === op.month) return null
      return { flows: [{ ...plain(f), end: op.month }] }
    }
    case 'startFlow': {
      const f = flow(op.ids[0] ?? '')
      if (!f || f.afterStopWork || (f.end && ymToIndex(op.month) > ymToIndex(f.end))) return null
      if (f.start === op.month) return null
      return { flows: [{ ...plain(f), start: op.month }] }
    }
    case 'removeItem': {
      const id = op.ids[0] ?? ''
      if (flow(id)) return { removeFlows: [aliases.flows.get(id)!] }
      if (oneOff(id)) return { removeOneOffs: [aliases.oneOffs.get(id)!] }
      return null
    }
    case 'addIncome': {
      const amount = Math.round((op.percent / 100) * yearOneSpend(r).monthly)
      if (amount <= 0) return null
      const start = ymToIndex(op.month) < ymToIndex(planStart) ? planStart : op.month
      if (op.endMonth && ymToIndex(op.endMonth) < ymToIndex(start)) return null
      const income: Flow = {
        id: uid(), name: op.name || t('lever.ai.extra_income'), category: 'Income', kind: 'income', amount, frequency: 'monthly', currency: a.baseCurrency,
        indexed: false, start, ...(op.endMonth ? { end: op.endMonth } : {}),
      }
      return { flows: [income] }
    }
    case 'setAssumption': {
      if (op.assumption === 'horizonAge') {
        const n = Number(op.value)
        return Number.isInteger(n) && n !== a.horizonAge ? { assumptions: { horizonAge: n } } : null
      }
      if (op.assumption === 'stopWorkDate') {
        const tagged = r.flows.some((f) => f.untilStopWork || f.afterStopWork)
        if (!tagged || !a.stopWorkDate || op.value === a.stopWorkDate || ymToIndex(op.value) < ymToIndex(planStart)) return null
        return { assumptions: { stopWorkDate: op.value } }
      }
      if (op.assumption === 'spendingRule') {
        if ((a.spendingRule?.kind ?? 'fixed') !== 'fixed') return null
        return { assumptions: { spendingRule: op.value === 'band' ? DEFAULT_BAND : DEFAULT_GUARDRAILS } }
      }
      return null
    }
  }
}

/** Measure each suggestion with the same Monte Carlo as the built-in levers. Operations that can't apply are skipped. */
export function scoreAiOps(r: Resolved, ops: AiOp[], aliases: Aliases, base: Assessment, runs = 400): Lever[] {
  const out: Lever[] = []
  ops.forEach((op, i) => {
    const patch = opToPatch(r, op, aliases)
    if (!patch) return
    const m = assess(applyPatch(r, patch), runs)
    const delta = m.success - base.success
    out.push({ id: `ai-${i}`, label: op.label, detail: op.reason, patch, success: m.success, lasts: m.lasts, delta, little: delta < LITTLE_EFFECT, ai: true })
  })
  return out
}

export type { OneOff }
