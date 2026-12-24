import type { ListOverride, Scenario, Workspace } from '../engine/types.ts'
import { resolveScenario } from '../engine/resolve.ts'
import { MAX_BASELINES, MAX_GOALS } from '../engine/goals.ts'
import { t } from '../i18n.ts'

export interface MergeResult {
  ws: Workspace
  /** Scenarios where both sides changed the same thing: the saved version is kept and the local one added as a copy. */
  conflicts: string[]
  /** Something from the other side was taken in. */
  tookRemote: boolean
}

/** Equal whatever order an object's keys are in (a merged scenario may hold them in another one). */
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]))
    : v)
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

/** The same scenarios and check-ins: nothing of the plan itself differs (view preferences may). */
export const samePlan = (a: Workspace, b: Workspace) => same(a.scenarios, b.scenarios) && same(a.actuals ?? [], b.actuals ?? []) && same(a.goals ?? [], b.goals ?? []) && same(a.baselines ?? [], b.baselines ?? [])

/**
 * Three-way merge of a list of `{ id }` records. `base` is the last version both sides agreed on.
 * Returns the merged list plus the records that changed on both sides in different ways.
 * `combine` may put two changes to one record together (null: it cannot).
 */
function mergeById<T extends { id: string }>(base: T[], local: T[], remote: T[], combine?: (b: T, l: T, r: T) => T | null) {
  const B = new Map(base.map((x) => [x.id, x]))
  const L = new Map(local.map((x) => [x.id, x]))
  const R = new Map(remote.map((x) => [x.id, x]))
  // Keep a stable order: remote order first, then anything only local.
  const ids = [...new Set([...remote.map((x) => x.id), ...local.map((x) => x.id), ...base.map((x) => x.id)])]
  const out: T[] = []
  const both: { local: T; remote: T }[] = []
  let tookRemote = false
  for (const id of ids) {
    const b = B.get(id), l = L.get(id), r = R.get(id)
    const lChanged = !same(l, b)
    const rChanged = !same(r, b)
    if (!lChanged && !rChanged) { if (l) out.push(l); continue }
    if (lChanged && !rChanged) { if (l) out.push(l); continue } // includes local deletes
    if (!lChanged && rChanged) { tookRemote = true; if (r) out.push(r); continue } // includes remote deletes
    // Changed on both sides.
    if (same(l, r)) { if (l) out.push(l); continue }
    tookRemote = true
    if (!l) { out.push(r!); continue } // deleted here, edited there: keep the edit
    if (!r) { out.push(l); continue } // edited here, deleted there: keep the edit
    const combined = b && combine?.(b, l, r)
    if (combined) { out.push(combined); continue }
    out.push(r)
    both.push({ local: l, remote: r })
  }
  return { out, both, tookRemote }
}

/** One value changed on at most one side (or the same way on both): that change. Otherwise null. */
function pick<T>(b: T, l: T, r: T): { value: T } | null {
  if (same(l, b)) return { value: r }
  if (same(r, b) || same(l, r)) return { value: l }
  return null
}

/** Key by key: null when both sides changed one key differently. */
function mergeKeys<T extends object>(b: T, l: T, r: T, deeper: Partial<Record<keyof T, (b: never, l: never, r: never) => unknown>> = {}): T | null {
  const out: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(r), ...Object.keys(l), ...Object.keys(b)]) as Set<keyof T & string>) {
    const [bv, lv, rv] = [b[key], l[key], r[key]]
    let value: unknown
    const one = pick(bv, lv, rv)
    if (one) value = one.value
    else {
      value = deeper[key]?.(bv as never, lv as never, rv as never)
      if (value === undefined || value === null) return null
    }
    if (value !== undefined) out[key] = value
  }
  return out as T
}

const noList = <T>(): ListOverride<T> => ({ items: [], removed: [] })

/** A scenario's items (spending, income, events, holdings), item by item; null when both changed one item differently. */
function mergeList<T extends { id: string }>(b: ListOverride<T> | undefined, l: ListOverride<T> | undefined, r: ListOverride<T> | undefined): ListOverride<T> | null {
  const [base, local, remote] = [b ?? noList<T>(), l ?? noList<T>(), r ?? noList<T>()]
  const items = mergeById(base.items, local.items, remote.items)
  if (items.both.length) return null
  const hidden = [...new Set([...remote.removed, ...local.removed])].filter((id) => {
    const was = base.removed.includes(id)
    // Hidden by one side now, or hidden before and put back by neither.
    return was ? local.removed.includes(id) && remote.removed.includes(id) : true
  })
  return { items: items.out, removed: hidden }
}

/** Two people's changes to one scenario, when they are to different things (fields, assumptions, items). */
function combine(base: Scenario, local: Scenario, remote: Scenario): Scenario | null {
  return mergeKeys<Scenario>(base, local, remote, {
    assumptions: (b: Scenario['assumptions'], l: Scenario['assumptions'], r: Scenario['assumptions']) => mergeKeys(b, l, r),
    flows: mergeList,
    oneOffs: mergeList,
    holdings: mergeList,
  })
}

/** A scenario whose parent is gone becomes a plan of its own, with what it inherited written into it. */
function detach(orphan: Scenario, known: Scenario[]): Scenario {
  const chain = new Map(known.map((s) => [s.id, s]))
  chain.set(orphan.id, orphan)
  if (!orphan.parentId || !chain.has(orphan.parentId)) return { ...orphan, parentId: null }
  const r = resolveScenario([...chain.values()], orphan.id)
  const strip = <T>(items: (T & { origin?: unknown })[]) => ({ items: items.map(({ origin: _, ...item }) => item as T), removed: [] })
  return {
    ...orphan,
    parentId: null,
    assumptions: { ...r.assumptions },
    flows: strip(r.flows),
    oneOffs: strip(r.oneOffs),
    ...(r.holdings.length ? { holdings: strip(r.holdings) } : {}),
  }
}

/** `who`: the person at this device, to name their copy with when the plan is shared ("Plan (Ana's edits)"). */
export function mergeWorkspaces(base: Workspace, local: Workspace, remote: Workspace, newId: () => string, who?: string): MergeResult {
  const s = mergeById(base.scenarios, local.scenarios, remote.scenarios, combine)
  const scenarios = [...s.out]
  const conflicts: string[] = []
  for (const { local: l } of s.both) {
    // Keep both: the saved version stays under the original id; ours becomes a sibling copy.
    const name = who ? t('store.merge.edits_by', { name: l.name, who }) : t('store.merge.my_edits', { name: l.name })
    scenarios.push({ ...l, id: newId(), name, createdAt: Date.now() })
    conflicts.push(l.name)
  }
  // Re-root children of scenarios that no longer exist.
  const ids = new Set(scenarios.map((x) => x.id))
  const known = [...base.scenarios, ...remote.scenarios, ...local.scenarios]
  for (let i = 0; i < scenarios.length; i++) {
    const sc = scenarios[i]
    if (sc.parentId && !ids.has(sc.parentId)) scenarios[i] = detach(sc, known)
  }

  // Check-ins: same three-way rule; if both edited the same one, keep ours. One per month, ours first.
  const a = mergeById(base.actuals ?? [], local.actuals ?? [], remote.actuals ?? [])
  const actuals = [...a.out]
  for (const { local: l, remote: r } of a.both) {
    const i = actuals.findIndex((x) => x.id === r.id)
    if (i >= 0) actuals[i] = l
  }
  // Another record of a month goes only when ours for that month stays in the result: a check-in recorded again on the
  // other side (a new id) must not be dropped because this device still knows the old one.
  const mine = new Set((local.actuals ?? []).map((x) => x.id))
  const taken = new Set(actuals.filter((x) => mine.has(x.id)).map((x) => x.date))

  // Goals and kept plans : the same rule, and the limits hold after a merge (the saved ones come first).
  const merged = <T extends { id: string }>(b: T[] | undefined, l: T[] | undefined, r: T[] | undefined, max: number) => {
    const m = mergeById(b ?? [], l ?? [], r ?? [])
    const out = [...m.out]
    for (const { local: x, remote: y } of m.both) { const i = out.findIndex((z) => z.id === y.id); if (i >= 0) out[i] = x }
    return { out: out.slice(0, max), tookRemote: m.tookRemote }
  }
  const g = merged(base.goals, local.goals, remote.goals, MAX_GOALS)
  const k = merged(base.baselines, local.baselines, remote.baselines, MAX_BASELINES)

  const ws: Workspace = {
    ...local, // view preferences (active scenario, currency, compare selection) stay as on this device
    scenarios,
    actuals: actuals.filter((x) => mine.has(x.id) || !taken.has(x.date)).sort((x, y) => x.date.localeCompare(y.date)),
    updatedAt: remote.updatedAt,
  }
  if (g.out.length || local.goals || remote.goals) ws.goals = g.out
  if (k.out.length || local.baselines || remote.baselines) ws.baselines = k.out
  if (!ids.has(ws.activeId)) ws.activeId = scenarios[0]?.id ?? ''
  ws.compareIds = ws.compareIds.filter((id) => ids.has(id))
  return { ws, conflicts, tookRemote: s.tookRemote || a.tookRemote || g.tookRemote || k.tookRemote }
}
