// Goals and kept plans (GOALS=true) live in the plan file next to the check-ins. This file decides what the server
// accepts: the shape and limits of what is saved, and whether new ones may be made. Reading, editing and deleting what
// exists always works, also with goals turned off.
import { MAX_BASELINES, MAX_BASELINE_MONTHS, MAX_GOALS, MAX_NAME } from '../src/engine/goals.ts'

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const month = (v) => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v)
const money = (v) => Number.isFinite(v) && Math.abs(v) < 1e15
const code = (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v)
const id = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64
const name = (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_NAME
const line = (v, max) => Array.isArray(v) && v.length >= 1 && v.length <= max && v.every(money)

function goal(g) {
  if (!isObject(g) || !id(g.id) || !name(g.name) || !month(g.createdAt)) return false
  if (g.by !== undefined && !month(g.by)) return false
  if (g.real !== undefined && typeof g.real !== 'boolean') return false
  if (g.kind === 'fire') return true
  return g.kind === 'amount' && money(g.amount) && g.amount > 0 && code(g.currency)
}

function baseline(b) {
  if (!isObject(b) || !id(b.id) || !name(b.name) || !id(b.scenarioId) || !month(b.takenAt) || !month(b.start) || !code(b.currency)) return false
  if (!line(b.path, MAX_BASELINE_MONTHS) || !(Number.isFinite(b.success) && b.success >= 0 && b.success <= 1) || !isObject(b.range)) return false
  const years = Math.ceil(MAX_BASELINE_MONTHS / 12) + 1
  return ['p10', 'p25', 'p50', 'p75', 'p90'].every((k) => line(b.range[k], years))
}

/** True when `goals` and `baselines` of a plan document are absent or well formed and within the limits. */
export function goalsShapeOk(doc) {
  const { goals, baselines, trackAgainst } = doc ?? {}
  if (goals !== undefined && !(Array.isArray(goals) && goals.length <= MAX_GOALS && goals.every(goal) && new Set(goals.map((g) => g.id)).size === goals.length)) return false
  if (baselines !== undefined && !(Array.isArray(baselines) && baselines.length <= MAX_BASELINES && baselines.every(baseline) && new Set(baselines.map((b) => b.id)).size === baselines.length)) return false
  return trackAgainst === undefined || id(trackAgainst)
}

const ids = (list) => new Set((Array.isArray(list) ? list : []).map((x) => x?.id))

/** The goals and kept plans `doc` has that the saved plan `current` does not: what is being made by this save. */
export function made(current, doc) {
  const had = { goals: ids(current?.goals), baselines: ids(current?.baselines) }
  return {
    goals: (doc?.goals ?? []).filter((g) => !had.goals.has(g.id)),
    baselines: (doc?.baselines ?? []).filter((b) => !had.baselines.has(b.id)),
  }
}

/**
 * Whether this save may go through: null, or the reason it may not: 'shape' (400) or 'switch' (something new is made
 * while goals are turned off).
 */
export function goalsRefusal({ current, doc, on }) {
  if (!goalsShapeOk(doc)) return 'shape'
  const m = made(current, doc)
  return (!m.goals.length && !m.baselines.length) || on ? null : 'switch'
}
