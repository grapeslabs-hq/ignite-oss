// Shared plans (SHARING=true): who may do what with another person's
// plan, and the routes that manage it. The stores are server/shares.js (who and invites), server/prefs.js (each
// person's view) and server/activity.js (who changed what). Every plan is named by its owner's user ID; access comes
// only from Ignite's own records, and someone without it gets the same 404 as for a plan that does not exist.
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { CLASSES } from '../src/engine/marketAssumptions.ts'
import { createActivity, changedAreas } from './activity.js'
import { createPrefs, prefsOf, withPrefs } from './prefs.js'
import { goalsRefusal, goalsShapeOk } from './goals.js'
import { createShares, MAX_PEOPLE, ROLES } from './shares.js'
import { readJson, writeJson } from './store.js'

const ID = '[A-Za-z0-9_-]{1,32}'
export const PLAN_ID_RE = new RegExp(`^${ID}$`)

/** The part of a plan that is the plan: what an edit changes. The rest of the document is each person's view. */
const planData = (doc) => ({ version: doc.version, scenarios: doc.scenarios, actuals: doc.actuals ?? [], goals: doc.goals ?? [], baselines: doc.baselines ?? [] })

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const isList = (v) => v === undefined || (isObject(v) && Array.isArray(v.items) && v.items.every(isObject) && Array.isArray(v.removed))
// The values the engine and the screens read: a wrong type here would stop the owner's app from opening the plan.
const opt = (check) => (v) => v === undefined || v === null || check(v)
const text = opt((v) => typeof v === 'string')
const number = opt(Number.isFinite)
const currency = opt((v) => /^[A-Z]{3}$/.test(v))
const month = (v) => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v)
const optMonth = opt((v) => v === '' || month(v))
const within = (min, max) => opt((v) => Number.isFinite(v) && v >= min && v <= max)

const ITEM = { name: text, category: text, kind: text, frequency: text, notes: text, currency, start: optMonth, end: optMonth, amount: number, growth: number, stopWorkOffset: number, returnRate: number, volatility: number }
const ACTUAL = { date: month, currency, note: text, spending: number }
const ASSUMPTION = {
  startDate: (v) => v === undefined || month(v), baseCurrency: (v) => v === undefined || (typeof v === 'string' && currency(v)), startAssetsCurrency: currency,
  stopWorkDate: optMonth, compounding: text, marketModel: text, taxMode: text,
  // Bounded: the simulation runs month by month up to the horizon.
  birthYear: within(0, 3000), horizonAge: within(0, 1000),
  startAssets: number, inflation: number, returnRate: number, volatility: number, swr: number, usdPerSgd: number, equityShare: number, incomeTaxRate: number, gainsTaxRate: number,
}
const fits = (value, rules) => Object.entries(rules).every(([key, ok]) => ok(value[key]))
const item = (x) => typeof x.id === 'string' && x.id.length > 0 && fits(x, ITEM)
const listFits = (list, extra = () => true) => (list?.items ?? []).every((x) => item(x) && extra(x))
const scenarioFits = (s) => text(s.description) && text(s.color) && fits(s.assumptions, ASSUMPTION)
  && listFits(s.flows) && listFits(s.oneOffs, (o) => month(o.date)) && listFits(s.holdings, (h) => Object.hasOwn(CLASSES, h.assetClass))

/**
 * A partner's save goes into someone else's plan, so its shape is checked (as an import is, src/state/store.ts): the
 * app of the owner must still open it. The values of what differs from the saved plan (`current`) are checked too;
 * what the owner already has never refuses a save.
 */
export function validPlan(doc, current) {
  const scenario = (s) => isObject(s) && typeof s.id === 'string' && s.id.length > 0 && s.id.length <= 64 && typeof s.name === 'string'
    && (s.parentId === null || s.parentId === undefined || typeof s.parentId === 'string') && isObject(s.assumptions)
    && isObject(s.flows) && isList(s.flows) && isObject(s.oneOffs) && isList(s.oneOffs) && isList(s.holdings)
  const actual = (a) => isObject(a) && typeof a.id === 'string' && typeof a.date === 'string' && Number.isFinite(a.netWorth)
  if (!goalsShapeOk(doc)) return false
  if (!doc.scenarios.every(scenario) || !(doc.actuals === undefined || (Array.isArray(doc.actuals) && doc.actuals.every(actual)))) return false
  const changed = (list, saved) => {
    const before = new Map((saved ?? []).map((x) => [x.id, x]))
    return (list ?? []).filter((x) => !isDeepStrictEqual(x, before.get(x.id)))
  }
  return changed(doc.scenarios, current?.scenarios).every(scenarioFits) && changed(doc.actuals, current?.actuals).every((a) => fits(a, ACTUAL))
}

/**
 * `users()` answers the accounts by id; `plans` is how index.js keeps workspaces: { file(userId), locked(userId, fn),
 * save(userId, doc), snapshot(userId, name) }. `http` is { send, readJsonBody, t, limitKey }.
 */
export function createSharing({ dir, enabled, unread, unavailable, users, plans, goalsOn = () => false, http, limits, markEntered, log }) {
  const { send, readJsonBody, t, limitKey } = http
  const shares = createShares({ file: join(dir, 'shares.json') })
  const prefs = createPrefs({ dir: join(dir, 'prefs') })
  const activity = createActivity({ dir: join(dir, 'activity') })

  const nameOf = (user) => user.name
  const userById = (id) => (Object.prototype.hasOwnProperty.call(users(), id) ? users()[id] : null)

  /** 'owner', 'editor', 'viewer' or null: what `user` may do with the plan of `ownerId`. Nothing while switched off. */
  function roleFor(user, ownerId) {
    if (ownerId === user.id) return 'owner'
    if (!enabled() || !userById(ownerId)) return null
    return shares.roleOf(ownerId, user.id)
  }

  /**
   * The owner's view preferences, moving them out of the plan the first time:
   * the plan is copied into its history first, and is not rewritten. Call inside the owner's lock.
   */
  async function ownerPrefs(ownerId, doc) {
    const moved = prefsOf(doc)
    const known = await prefs.get(ownerId, ownerId)
    // The plan file keeps a copy of the owner's preferences, and it is the newer one: a version from before sharing
    // (after a rollback) writes only the file. The stored preferences fill in what the file does not say.
    if (known) return { ...known, ...moved }
    await plans.snapshot(ownerId, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-before-sharing`)
    await prefs.set(ownerId, ownerId, moved)
    log.info('view preferences moved out of the plan', { event: 'share.prefs_moved', user: ownerId })
    return moved
  }

  /** The plan as this person sees it; a partner starts from the owner's preferences. Call inside the owner's lock. */
  async function view(user, ownerId, doc) {
    const own = await ownerPrefs(ownerId, doc)
    return withPrefs(doc, user.id === ownerId ? own : (await prefs.get(user.id, ownerId)) ?? own)
  }

  /**
   * One save while sharing is on, inside the owner's lock: { updatedAt, before, after } or why not. `doc` is what the
   * browser sent, `base` the version it last saw.
   */
  async function save(user, ownerId, doc, base) {
    const role = roleFor(user, ownerId) // again: removed or changed while the request waited
    if (!role) return { notFound: true }
    const current = await readJson(plans.file(ownerId), null)
    if (!current) {
      if (role !== 'owner') return { notFound: true }
      if (base > 0) return { gone: true }
    }
    const seen = current && await view(user, ownerId, current)
    const unchanged = !!current && isDeepStrictEqual(planData(doc), planData(current))
    // Changed data on an old version: hand back the newer one to merge. The same data needs no merge.
    if (current && !unchanged && base !== current.updatedAt) return { conflict: seen }
    if (unchanged) {
      // Only the view changed (which scenario, the currency): not an edit, so the version stays.
      await prefs.set(user.id, ownerId, prefsOf(doc))
      // The plan file keeps a copy of the owner's preferences (the check-in email, adviser links, switching off).
      const copy = { ...current, ...prefsOf(doc) }
      if (role === 'owner' && !isDeepStrictEqual(copy, current)) await writeJson(plans.file(ownerId), copy)
      return { updatedAt: current.updatedAt }
    }
    if (role === 'viewer') return { readOnly: true }
    let next = doc
    if (role !== 'owner') {
      if (!validPlan(doc, current)) return { invalid: true }
      // Emptying the whole plan is the owner's.
      if (!doc.scenarios.length && current.scenarios.length) return { ownerOnly: true }
      // Only the plan's own parts come from a partner; the owner's preferences stay theirs.
      next = { ...current, scenarios: doc.scenarios, actuals: doc.actuals, goals: doc.goals, baselines: doc.baselines }
      for (const key of ['actuals', 'goals', 'baselines']) if (next[key] === undefined) delete next[key]
      const { activeId, compareIds } = withPrefs(next, {})
      Object.assign(next, current.activeId === undefined ? {} : { activeId }, current.compareIds === undefined ? {} : { compareIds })
    }
    // Goals and kept plans made by this save need GOALS=true.
    const refused = goalsRefusal({ current, doc: next, on: goalsOn() })
    if (refused === 'shape') return { invalid: true }
    if (refused) return { goalsRefused: refused }
    next.updatedAt = Math.max(Date.now(), (current?.updatedAt || 0) + 1)
    await plans.save(ownerId, next)
    await prefs.set(user.id, ownerId, prefsOf(doc))
    if (current && shares.isShared(ownerId)) await activity.record(ownerId, user.id, changedAreas(current, next))
    return { updatedAt: next.updatedAt, before: current, after: next }
  }

  // ---------- routes ----------

  const gone = (res) => send(res, 404, { error: t('errors.share.invite_gone'), kind: 'invite_gone' })

  /** Invite secrets tried, per person and address. */
  const triedTooOften = (req, res, user) => {
    const keys = [`invite|${user.id}`, `invite|${limitKey(req)}`]
    if (keys.some((k) => limits.invitePerKey.over(k))) { send(res, 429, { error: t('errors.too_many_attempts') }); return true }
    for (const k of keys) limits.invitePerKey.hit(k)
    return false
  }

  /** Remove a person's access to a plan: their share and view go; the activity log goes with the last share. */
  async function drop(ownerId, userId) {
    return plans.locked(ownerId, async () => {
      if (!(await shares.remove(ownerId, userId))) return false
      await prefs.forget(userId, ownerId)
      if (!shares.isShared(ownerId)) await activity.clear(ownerId)
      return true
    })
  }

  /** /api/plans, /api/shares, /api/invites and the activity line; false when the path is none of them. */
  async function api(req, res, pathname, user) {
    if (!/^\/api\/(plans|shares|invites|workspace\/activity)(\/|$)/.test(pathname)) return false
    await route(req, res, pathname, user)
    return true
  }

  async function route(req, res, pathname, user) {
    if (unread()) return unavailable(res)
    if (!enabled()) return send(res, 404)
    const m = req.method

    if (pathname === '/api/plans' && m === 'GET') {
      const list = []
      for (const { ownerId, role } of shares.sharedWith(user.id)) {
        const owner = userById(ownerId)
        if (owner) list.push({ id: ownerId, name: nameOf(owner), role })
      }
      return send(res, 200, { plans: list, shared: shares.isShared(user.id) })
    }

    const left = new RegExp(`^/api/plans/(${ID})$`).exec(pathname)
    if (left && m === 'DELETE') {
      if (!(await drop(left[1], user.id))) return send(res, 404, { kind: 'not_shared' })
      log.info('left a shared plan', { event: 'share.left', user: user.id, owner: left[1] })
      return send(res, 200, { ok: true })
    }

    if (pathname === '/api/workspace/activity' && m === 'GET') {
      const ownerId = new URL(req.url, 'http://x').searchParams.get('plan') ?? user.id
      if (!PLAN_ID_RE.test(ownerId) || !roleFor(user, ownerId)) return send(res, 404)
      const entries = (await activity.list(ownerId)).flatMap((e) => {
        const who = userById(e.userId)
        return who ? [{ name: nameOf(who), mine: e.userId === user.id, at: e.at, areas: e.areas }] : []
      })
      return send(res, 200, { entries })
    }

    if (pathname === '/api/shares' && m === 'GET') {
      const members = shares.members(user.id).flatMap((x) => {
        const who = userById(x.userId)
        return who ? [{ userId: x.userId, name: nameOf(who), role: x.role, addedAt: x.addedAt }] : []
      })
      return send(res, 200, { members, invites: shares.invites(user.id), max: MAX_PEOPLE })
    }

    const person = new RegExp(`^/api/shares/(${ID})$`).exec(pathname)
    if (person && m === 'DELETE') {
      if (!(await drop(user.id, person[1]))) return send(res, 404)
      log.info('removed someone from a plan', { event: 'share.removed', user: user.id, partner: person[1] })
      return send(res, 200, { ok: true })
    }

    if (pathname === '/api/invites' && m === 'POST') {
      const key = `invites|${user.id}`
      if (limits.inviteMakePerUser.over(key)) return send(res, 429, { error: t('errors.too_many_attempts') })
      limits.inviteMakePerUser.hit(key)
      const { role } = await readJsonBody(req, 1024)
      if (!ROLES.includes(role)) return send(res, 400, { error: t('errors.share.role') })
      const made = await plans.locked(user.id, async () => ((await readJson(plans.file(user.id), null)) ? shares.invite(user.id, role) : { empty: true }))
      if (made.empty) return send(res, 409, { error: t('errors.share.no_plan'), kind: 'no_plan' })
      if (made.full) return send(res, 409, { error: t('errors.share.limit', { max: MAX_PEOPLE }), kind: 'share_limit' })
      log.info('invite made', { event: 'share.invited', user: user.id, invite: made.invite.id, role })
      return send(res, 201, made)
    }

    const invite = new RegExp(`^/api/invites/(${ID})$`).exec(pathname)
    if (invite && m === 'DELETE') {
      const done = await plans.locked(user.id, async () => {
        if (!(await shares.withdraw(user.id, invite[1]))) return false
        if (!shares.isShared(user.id)) await activity.clear(user.id)
        return true
      })
      if (!done) return send(res, 404)
      log.info('invite withdrawn', { event: 'share.invite_withdrawn', user: user.id, invite: invite[1] })
      return send(res, 200, { ok: true })
    }

    if ((pathname === '/api/invites/open' || pathname === '/api/invites/accept') && m === 'POST') {
      if (triedTooOften(req, res, user)) return
      const { token } = await readJsonBody(req, 1024)
      const found = shares.peek(token)
      const owner = found && userById(found.planOwnerId)
      if (!owner) return gone(res)
      if (owner.id === user.id) return send(res, 409, { error: t('errors.share.own_invite'), kind: 'own_invite' })
      if (pathname === '/api/invites/open') return send(res, 200, { ownerName: nameOf(owner), role: found.role })
      const done = await plans.locked(owner.id, () => shares.accept(token, user.id))
      if (!done) return gone(res)
      if (done.full) return send(res, 409, { error: t('errors.share.limit', { max: MAX_PEOPLE }), kind: 'share_limit' })
      await markEntered(user, 'invite')
      log.info('joined a shared plan', { event: 'share.joined', user: user.id, owner: owner.id, role: done.role })
      return send(res, 200, { ownerId: done.ownerId, role: done.role })
    }

    send(res, 404)
  }

  return {
    api,
    roleFor,
    /** The open invite a token stands for, or null: while sign-up is closed, its holder may make an account. */
    peek: (token) => shares.peek(token),
    view,
    save,
    /** The owner restored a version: its view comes back with it, and a shared plan says what changed. */
    async restored(ownerId, before, after) {
      if (!enabled()) return prefs.forget(ownerId, ownerId)
      await prefs.set(ownerId, ownerId, prefsOf(after))
      if (shares.isShared(ownerId)) await activity.record(ownerId, ownerId, changedAreas(before, after))
    },
    load: (onError) => shares.load(onError),
    readable: () => shares.readable(),
    sweep: (onError = () => {}) => shares.sweep().catch(onError),
    /** Switched off: a save of one's own plan drops the moved preferences, which are taken from the file again later. */
    forgetOwn: (userId) => prefs.forget(userId, userId),
    /** Reset Ignite and account deletion, both sides: this person's plan is shared with no one, and they with nothing. */
    async removeUser(userId) {
      const { partners, owners } = await shares.removeUser(userId)
      for (const partner of partners) await prefs.forget(partner, userId)
      await prefs.removeUser(userId)
      await activity.removeUser(userId)
      for (const owner of owners) if (!shares.isShared(owner)) await activity.clear(owner)
    },
  }
}
