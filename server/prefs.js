// Each person's view of a plan: the scenario open, the ones compared, the display currency and real or nominal money.
// With SHARING=true they are kept per person, not in the plan, so two people
// on one plan do not move each other's screen and switching scenario is not an edit.
//   prefs/<user id>.json: { plans: { <owner id>: { activeId, compareIds, displayCurrency, realTerms, trackAgainst } } }
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readJson, withLock, writeJson } from './store.js'

export const PREF_KEYS = Object.freeze(['activeId', 'compareIds', 'displayCurrency', 'realTerms', 'trackAgainst'])

/** The view preferences in a plan document, checked: only what is well formed. */
export function prefsOf(doc) {
  const out = {}
  if (typeof doc?.activeId === 'string' && doc.activeId.length <= 64) out.activeId = doc.activeId
  if (Array.isArray(doc?.compareIds)) out.compareIds = doc.compareIds.filter((id) => typeof id === 'string' && id.length <= 64).slice(0, 20)
  if (typeof doc?.displayCurrency === 'string' && /^[A-Z]{3}$/.test(doc.displayCurrency)) out.displayCurrency = doc.displayCurrency
  if (typeof doc?.realTerms === 'boolean') out.realTerms = doc.realTerms
  if (typeof doc?.trackAgainst === 'string' && doc.trackAgainst.length > 0 && doc.trackAgainst.length <= 64) out.trackAgainst = doc.trackAgainst
  return out
}

/** A copy of `doc` as one person sees it: their preferences over the plan's, pointing only at scenarios that exist. */
export function withPrefs(doc, prefs) {
  const out = { ...doc, ...prefs }
  const ids = (Array.isArray(out.scenarios) ? out.scenarios : []).map((s) => s?.id)
  if (!ids.includes(out.activeId)) out.activeId = ids[0] ?? ''
  out.compareIds = (Array.isArray(out.compareIds) ? out.compareIds : []).filter((id) => ids.includes(id))
  return out
}

export function createPrefs({ dir }) {
  const file = (userId) => join(dir, `${userId}.json`)
  const locked = (userId, fn) => withLock(`prefs:${userId}`, fn)
  const read = async (userId) => (await readJson(file(userId), null))?.plans ?? {}
  async function write(userId, plans) {
    if (!Object.keys(plans).length) return rm(file(userId), { force: true })
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeJson(file(userId), { plans })
  }
  return {
    /** This person's preferences for the plan of `ownerId`, or null when they have none yet. */
    get: async (userId, ownerId) => { const p = (await read(userId))[ownerId]; return p ? prefsOf(p) : null },
    set: (userId, ownerId, prefs) => locked(userId, async () => {
      const plans = await read(userId)
      const next = prefsOf(prefs)
      if (JSON.stringify(plans[ownerId]) === JSON.stringify(next)) return
      await write(userId, { ...plans, [ownerId]: next })
    }),
    forget: (userId, ownerId) => locked(userId, async () => {
      const plans = await read(userId)
      if (!(ownerId in plans)) return
      delete plans[ownerId]
      await write(userId, plans)
    }),
    removeUser: (userId) => locked(userId, () => rm(file(userId), { force: true })),
  }
}
