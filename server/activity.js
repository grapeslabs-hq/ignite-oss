// Who changed what, lately, on a shared plan: activity/<owner id>.json,
// { entries: [{ userId, at, areas }] }, the last 20, written only while the plan is shared. An area is a part of the plan
// ('spending', 'holdings', …): never a name, an amount or anything typed.
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readJson, withLock, writeJson } from './store.js'

export const MAX_ENTRIES = 20
/** Saves this close together by one person are one entry. */
export const SAME_ENTRY_MS = 10 * 60_000
export const AREAS = Object.freeze(['scenarios', 'spending', 'income', 'events', 'holdings', 'assumptions', 'checkins', 'goals'])

const byId = (list) => new Map((Array.isArray(list) ? list : []).filter(Boolean).map((x) => [x.id, x]))
/** The items added, changed or dropped between two lists (both sides of a changed one). */
function differing(before, after) {
  const a = byId(before), b = byId(after)
  return [...new Set([...a.keys(), ...b.keys()])].filter((id) => !isDeepStrictEqual(a.get(id), b.get(id))).flatMap((id) => [a.get(id), b.get(id)].filter(Boolean))
}
const listChanged = (a, b) => !isDeepStrictEqual(a?.items ?? [], b?.items ?? []) || !isDeepStrictEqual(a?.removed ?? [], b?.removed ?? [])

/** The parts of the plan that differ between two saved versions. */
export function changedAreas(before, after) {
  const areas = new Set()
  const old = byId(before?.scenarios), next = byId(after?.scenarios)
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(id), b = next.get(id)
    if (!a || !b) { areas.add('scenarios'); continue }
    if (isDeepStrictEqual(a, b)) continue
    if (a.name !== b.name || a.description !== b.description || a.color !== b.color || a.parentId !== b.parentId) areas.add('scenarios')
    if (!isDeepStrictEqual(a.assumptions, b.assumptions) || !isDeepStrictEqual(a.aiOpinion, b.aiOpinion)) areas.add('assumptions')
    if (listChanged(a.flows, b.flows)) {
      const kinds = differing(a.flows?.items, b.flows?.items).map((f) => f.kind)
      if (kinds.includes('income')) areas.add('income')
      // An item hidden in a what-if names no kind here: it counts as spending.
      if (kinds.includes('expense') || !kinds.length) areas.add('spending')
    }
    if (listChanged(a.oneOffs, b.oneOffs)) areas.add('events')
    if (listChanged(a.holdings, b.holdings)) areas.add('holdings')
  }
  if (!isDeepStrictEqual(before?.actuals ?? [], after?.actuals ?? [])) areas.add('checkins')
  if (!isDeepStrictEqual(before?.goals ?? [], after?.goals ?? []) || !isDeepStrictEqual(before?.baselines ?? [], after?.baselines ?? [])) areas.add('goals')
  return AREAS.filter((a) => areas.has(a))
}

export function createActivity({ dir, now = Date.now }) {
  const file = (ownerId) => join(dir, `${ownerId}.json`)
  const locked = (ownerId, fn) => withLock(`activity:${ownerId}`, fn)
  const read = async (ownerId) => (await readJson(file(ownerId), null))?.entries ?? []
  async function write(ownerId, entries) {
    if (!entries.length) return rm(file(ownerId), { force: true })
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeJson(file(ownerId), { entries })
  }
  const owners = async () => (await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json') && !n.startsWith('.')).map((n) => n.slice(0, -'.json'.length))
  return {
    /** Newest first. */
    list: read,
    record: (ownerId, userId, areas) => locked(ownerId, async () => {
      if (!areas.length) return
      const entries = await read(ownerId)
      const last = entries[0]
      const same = last?.userId === userId && now() - last.at < SAME_ENTRY_MS
      const entry = { userId, at: now(), areas: same ? AREAS.filter((a) => areas.includes(a) || last.areas.includes(a)) : areas }
      await write(ownerId, [entry, ...entries.slice(same ? 1 : 0)].slice(0, MAX_ENTRIES))
    }),
    clear: (ownerId) => locked(ownerId, () => rm(file(ownerId), { force: true })),
    /** Account deletion: the plan's own log, and this person's entries in everyone else's. */
    async removeUser(userId) {
      await locked(userId, () => rm(file(userId), { force: true }))
      for (const owner of await owners()) {
        await locked(owner, async () => {
          const entries = await read(owner)
          if (entries.some((e) => e.userId === userId)) await write(owner, entries.filter((e) => e.userId !== userId))
        })
      }
    },
  }
}
