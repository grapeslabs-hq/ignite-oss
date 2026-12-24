import { useSyncExternalStore } from 'react'
import type { Actual, Assumptions, AssumptionOpinion, Baseline, Currency, Flow, Goal, Holding, ListOverride, OneOff, Scenario, Workspace } from '../engine/types.ts'
import { MAX_BASELINES, MAX_GOALS, MAX_NAME } from '../engine/goals.ts'
import { currentRates, setRates, type FxTable } from '../engine/currency.ts'
import { resolveScenario } from '../engine/resolve.ts'
import { SCENARIO_COLORS, seedWorkspace, uid } from '../engine/seed.ts'
import { mergeWorkspaces, samePlan, type MergeResult } from './merge.ts'
import { apiFetch, t } from '../i18n.ts'
import { list } from '../lib/format.ts'
import { followProfileTheme } from './theme.ts'

/**
 * offline: the server could not be reached; failed: it answered with an error (a deploy, say) and the save is retried;
 * rejected: it refused this plan (too large, invalid), so retrying the same plan cannot help. In all three the plan is
 * kept on this device.
 */
export type SyncStatus = 'loading' | 'saved' | 'saving' | 'offline' | 'failed' | 'rejected' | 'conflict' | 'auth'

export interface User {
  id: string; email: string; name?: string | null; createdAt: number
  /** When the person first entered Ignite (server/auth.js publicUser); until then `/` shows the landing page. */
  enteredAt?: number | null
  language?: string | null
  timeZone?: string | null
}
/** The name people see: their name, else their email address. */
export const displayName = (u: User | null | undefined): string => u?.name?.trim() || u?.email || ''
export interface Features {
  /** The safe withdrawal rate: its input, the FIRE number and its part of the score (WITHDRAWAL_RATE). */
  withdrawalRate: boolean
  /** The plan report as a PDF (REPORT). */
  report: boolean
  /** Read-only links for an adviser (ADVISER_LINKS). */
  adviserLinks: boolean
  /** The monthly check-in email (CHECKIN_EMAIL, and a mail server is set). */
  checkin: boolean
  /** A plan shared with up to three people (SHARING). */
  sharing: boolean
  /** Goals, the simulated range and kept plans on Track (GOALS). */
  goals: boolean
  /** Connecting an AI assistant, in Settings (MCP). */
  mcp: boolean
}

/** A plan someone shared with this person (GET /api/plans). */
export interface SharedPlanRef { id: string; name: string; role: 'editor' | 'viewer' }
/** What another person changed last on the shared plan on screen (GET /api/workspace/activity). */
export interface LastChange { name: string; at: number; areas: string[] }

/** Null while no AI service is set up on the server (AI_BASE_URL). */
export interface AiInfo { enabled: true }

interface StoreState {
  ws: Workspace
  ai: AiInfo | null
  status: SyncStatus
  user: User | null
  /** Anyone may create an account (ALLOW_SIGNUP). An invite to a shared plan opens sign-up for that person anyway. */
  registrationOpen: boolean
  /** No account exists yet: the first one needs the setup code the server printed. */
  setupNeeded: boolean
  /** The server can send email (SMTP_HOST): confirmation and password reset links work. */
  mail: boolean
  /** The features the server has turned on, read when the app opens. */
  features: Features
  /** Guided setup overlay. */
  wizard: boolean
  /** Settings sheet: your data, email, AI, assistants and the danger zone; the account has a page of its own (/account). */
  settings: boolean
  /** Which Settings tab opens first. */
  settingsTab: SettingsTab
  /** Short message shown as a toast (sync merges, restores, deletions). `undo` adds an Undo button. */
  notice: { text: string; undo?: boolean } | null
  /** Exchange rates in use (refreshed daily by the server). */
  fx: FxTable
  past: Workspace[]
  future: Workspace[]
  /** Plans shared with this person. */
  plans: SharedPlanRef[]
  /** The person's own plan is shared, or has an invite waiting. */
  mineShared: boolean
  /** The shared plan on screen; null: the person's own. */
  open: SharedPlanRef | null
  lastChange: LastChange | null
  /** The Sharing sheet (the owner's side). */
  sharingSheet: boolean
}

let serverUpdatedAt = 0
/** The last workspace this device and the server agreed on: the base for three-way merges. */
let serverBase: Workspace | null = null
let state: StoreState = { ws: emptyWorkspace(), status: 'loading', user: null, registrationOpen: false, setupNeeded: false, mail: false, features: { withdrawalRate: false, report: false, adviserLinks: false, checkin: false, sharing: false, goals: false, mcp: false }, ai: null, wizard: false, settings: false, settingsTab: 'data', notice: null, fx: currentRates(), past: [], future: [], plans: [], mineShared: false, open: null, lastChange: null, sharingSheet: false }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const set = (patch: Partial<StoreState>) => {
  state = { ...state, ...patch }
  emit()
}

export function useStore<T>(sel: (s: StoreState) => T): T {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => sel(state),
  )
}
export const getState = () => state

// ---------- persistence (per user; local cache keyed by user id) ----------

// A shared plan has copies of its own, under its owner's ID.
const planSuffix = () => (state.open ? `.${state.open.id}` : '')
const lsKey = () => (state.user ? `ignite.ws.${state.user.id}${planSuffix()}` : '')
const baseKey = () => (state.user ? `ignite.base.${state.user.id}${planSuffix()}` : '')
/** Which plan this person had open on this device: 'own' or the SharedPlanRef. */
const openKey = () => (state.user ? `ignite.plan.${state.user.id}` : '')
/** The workspace routes of the plan on screen. */
const planUrl = (path = '/api/workspace') => (state.open ? `${path}?plan=${encodeURIComponent(state.open.id)}` : path)
const LAST_USER = 'ignite.lastUser'
/** Changes when the plan on screen changes (switch, reset, sign-out): an answer for another plan is dropped. */
let generation = 0
/** An edit the server has not confirmed yet. */
let dirty = false
/** The ETag of the plan as last read, so asking again costs nothing while it is unchanged. */
let etag: string | null = null
/** Remember the last version agreed with the server, so edits made offline merge correctly later. */
function rememberBase(ws: Workspace | null) {
  serverBase = ws
  serverUpdatedAt = ws?.updatedAt ?? 0
  if (!state.user) return
  if (ws) localStorage.setItem(baseKey(), JSON.stringify(ws))
  else localStorage.removeItem(baseKey())
}
const jsonHeaders = { 'Content-Type': 'application/json' }

let saveTimer: ReturnType<typeof setTimeout> | undefined
function scheduleSave() {
  if (!state.user) return
  dirty = true
  localStorage.setItem(lsKey(), JSON.stringify(state.ws))
  clearTimeout(saveTimer)
  set({ status: 'saving' })
  saveTimer = setTimeout(pushToServer, 700)
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined
export function notify(message: string, opts: { undo?: boolean } = {}) {
  clearTimeout(noticeTimer)
  set({ notice: { text: message, undo: opts.undo } })
  noticeTimer = setTimeout(() => set({ notice: null }), opts.undo ? 9000 : 7000)
}
export const dismissNotice = () => { clearTimeout(noticeTimer); set({ notice: null }) }

// One save at a time: a second save started mid-flight would carry a stale version and conflict with ourselves.
let inFlight = false
let again = false

// A save that failed (offline or a server error) is retried by itself, backing off up to a minute.
const RETRY_SECONDS = [5, 15, 30, 60]
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retries = 0
function retryLater() {
  clearTimeout(retryTimer)
  const wait = RETRY_SECONDS[Math.min(retries, RETRY_SECONDS.length - 1)] * 1000
  retries++
  retryTimer = setTimeout(retryNow, wait)
}
function retryNow() {
  if (!state.user || (state.status !== 'offline' && state.status !== 'failed')) return
  // A shared plan with nothing of ours to send is read again: there may be no copy of it here to send.
  void (state.open && !dirty ? loadWorkspace() : pushToServer())
}
function savedOk() { retries = 0; clearTimeout(retryTimer) }

let flight: Promise<void> = Promise.resolve()
/** Save now; resolves when this and any edit made meanwhile have been tried. */
function pushToServer(): Promise<void> {
  if (inFlight) { again = true; return flight }
  inFlight = true
  flight = (async () => {
    try {
      do { again = false; await pushOnce() } while (again)
    } finally { inFlight = false }
  })()
  return flight
}

async function pushOnce() {
  const sent = state.ws
  const gen = generation
  try {
    const res = await apiFetch(planUrl(), {
      method: 'PUT',
      headers: { ...jsonHeaders, 'If-Match-Updated': String(serverUpdatedAt) },
      body: JSON.stringify(sent),
    })
    if (gen !== generation) return
    // Any other 404 on a shared plan (sharing switched off) says nothing about it: the edit stays and is tried again.
    const removed = await removedFromPlan(res)
    if (gen !== generation) return
    if (removed) { again = false; return await lostAccess() }
    if (res.status === 401) { set({ status: 'auth', user: null }); return }
    if (res.status === 409) {
      // Another device saved in the meantime. Merge instead of overwriting either side.
      const remote = (await res.json()) as Workspace
      // The body came after the headers: left, reset or switched meanwhile, this plan belongs to another screen.
      if (gen !== generation) return
      const m = mergeWorkspaces(serverBase ?? emptyWorkspace(), state.ws, remote, uid, mergeName())
      rememberBase(remote)
      set({ ws: m.ws, status: 'saving', past: [], future: [] })
      void loadActivity()
      localStorage.setItem(lsKey(), JSON.stringify(m.ws))
      notifyMerge(m)
      again = true // save the merged result
      return
    }
    if (res.status === 410) {
      // The plan this page holds was reset (here or on another device): start again from blank
      // instead of saving the old plan back.
      forgetLocal()
      set({ ws: emptyWorkspace(), status: 'saved', past: [], future: [], wizard: false })
      notify(t('store.notice.account_reset'))
      return
    }
    if (res.status === 403 && state.open) {
      const { kind } = await res.clone().json().catch(() => ({}))
      // Not allowed on someone else's plan (made a viewer meanwhile, or emptying it): back to what is saved.
      if (kind === 'read_only' || kind === 'owner_only') {
        dirty = false
        again = false
        // Refused for good: the copy goes back to what was agreed, so loading does not merge the edit in again.
        if (serverBase) localStorage.setItem(lsKey(), JSON.stringify(serverBase))
        notify(t(kind === 'read_only' ? 'errors.share.read_only' : 'errors.share.owner_only'))
        await refreshPlans()
        await loadWorkspace()
        return
      }
    }
    if (res.status === 403 && (await res.clone().json().catch(() => ({}))).kind === 'goals_refused') {
      // A goal or a kept plan made here is not allowed (the feature was turned off): what was added is taken
      // back, and what was saved before stays, so the rest of the edit goes through.
      if (gen !== generation) return
      const saved = new Set([...(serverBase?.goals ?? []), ...(serverBase?.baselines ?? [])].map((x) => x.id))
      const ws = structuredClone(state.ws)
      if (ws.goals) { ws.goals = ws.goals.filter((x) => saved.has(x.id)); if (!ws.goals.length) delete ws.goals }
      if (ws.baselines) { ws.baselines = ws.baselines.filter((x) => saved.has(x.id)); if (!ws.baselines.length) delete ws.baselines }
      set({ ws, status: 'saving' })
      localStorage.setItem(lsKey(), JSON.stringify(ws))
      notify(state.open ? t('store.notice.goals_refused_shared') : t('store.notice.goals_refused'))
      again = true
      return
    }
    if (res.status === 400 || res.status === 413) { // the same plan would fail again: say so once, and wait for the next edit
      if (state.status !== 'rejected') notify(res.status === 413
        ? t('store.notice.too_large')
        : t('store.notice.refused'))
      set({ status: 'rejected' })
      return
    }
    if (!res.ok) { set({ status: 'failed' }); retryLater(); return }
    const { updatedAt } = await res.json()
    if (gen !== generation) return
    rememberBase({ ...sent, updatedAt })
    savedOk()
    if (state.ws === sent) { dirty = false; set({ status: 'saved' }) }
  } catch {
    if (gen !== generation) return
    set({ status: 'offline' })
    retryLater()
  }
}

async function loadWorkspace(): Promise<void> {
  const gen = generation
  try {
    const res = await apiFetch(planUrl())
    if (gen !== generation) return
    if (res.status === 401) return set({ status: 'auth', user: null })
    const removed = await removedFromPlan(res)
    if (gen !== generation) return
    if (removed) return await lostAccess()
    dirty = false
    etag = res.headers.get('etag')
    if (res.status === 204) {
      // First login: start empty so onboarding can offer the wizard, an import or the example.
      rememberBase(null)
      set({ ws: emptyWorkspace(), status: 'saved', past: [], future: [] })
      return
    }
    if (!res.ok) throw new Error(String(res.status))
    const ws = (await res.json()) as Workspace
    if (gen !== generation) return
    if (state.open) savedOk()
    const unsent = state.open ? unsentCopy() : null
    if (unsent) {
      // An edit to a shared plan that could not be sent (before a reload, say): merged into what is there now and saved.
      const m = mergeWorkspaces(unsent.base, unsent.local, ws, uid, mergeName())
      rememberBase(ws)
      dirty = true
      set({ ws: m.ws, status: 'saving', past: [], future: [] })
      localStorage.setItem(lsKey(), JSON.stringify(m.ws))
      notifyMerge(m)
      void loadActivity()
      void pushToServer()
      return
    }
    rememberBase(ws)
    set({ ws, status: 'saved', past: [], future: [] })
    // Keep a device copy of what was loaded too (not just of local edits), so the app opens offline.
    localStorage.setItem(lsKey(), JSON.stringify(ws))
    void loadActivity()
  } catch {
    loadOffline()
  }
}

/** Open the copy saved on this device (and the last server-agreed version, for merging later). */
function loadOffline() {
  const local = localStorage.getItem(lsKey())
  const base = localStorage.getItem(baseKey())
  if (base) { serverBase = JSON.parse(base) as Workspace; serverUpdatedAt = serverBase.updatedAt }
  if (local) set({ ws: JSON.parse(local), status: 'offline' })
  else set({ status: 'offline' })
  // A shared plan that cannot be had now (no network, or the server cannot say who may open it): ask until it can.
  if (state.open) {
    dirty = !!unsentCopy()
    retryLater()
  }
}

/** This device's copy of the plan on screen with an edit the server has not had, and the version it started from. */
function unsentCopy(): { local: Workspace; base: Workspace } | null {
  const [local, base] = [localStorage.getItem(lsKey()), localStorage.getItem(baseKey())]
  if (!local) return null
  const found = { local: JSON.parse(local) as Workspace, base: base ? (JSON.parse(base) as Workspace) : emptyWorkspace() }
  return samePlan(found.local, found.base) ? null : found
}

/** Tell the person what a merge did with their edits. */
function notifyMerge(m: MergeResult) {
  const names = () => list(m.conflicts.map((n) => t('store.notice.quoted', { name: n })))
  if (m.conflicts.length)
    notify(mergeName()
      ? t('store.notice.conflicts_shared', { names: names() })
      : t('store.notice.conflicts', { names: names(), mark: t('store.merge.my_edits', { name: '' }).trim() }))
  else if (m.tookRemote) notify(t('store.notice.merged'))
}

// ---------- shared plans ----------

/** The name a conflict copy carries while a plan is shared; undefined on a plan only its owner opens. */
const mergeName = () => (state.open || state.mineShared ? displayName(state.user) : undefined)

function rememberOpen() {
  if (state.user) localStorage.setItem(openKey(), state.open ? JSON.stringify(state.open) : 'own')
}
function storedOpen(): SharedPlanRef | 'own' | null {
  const raw = localStorage.getItem(openKey())
  if (raw === 'own') return 'own'
  try { const v = raw ? JSON.parse(raw) : null; return v && typeof v.id === 'string' ? (v as SharedPlanRef) : null } catch { return null }
}

/** The server saying this plan is not shared with me. */
const notShared = async (res: Response) => res.status === 404 && (await res.clone().json().catch(() => null))?.kind === 'not_shared'
/** That answer about the shared plan on screen. */
const removedFromPlan = async (res: Response) => !!state.open && await notShared(res)

/** Which plans are shared with me, and whether mine is shared. False when the server could not say. */
export async function refreshPlans(): Promise<boolean> {
  if (!state.user || !state.features.sharing) return false
  try {
    const res = await apiFetch('/api/plans')
    if (!res.ok) return false
    const { plans, shared } = (await res.json()) as { plans?: SharedPlanRef[]; shared?: boolean }
    if (!Array.isArray(plans)) return false
    set({ plans, mineShared: shared === true })
    forgetSharedCopies(plans.map((x) => x.id))
    if (!state.open) return true
    const now = plans.find((x) => x.id === state.open!.id)
    if (!now) await lostAccess()
    else if (JSON.stringify(now) !== JSON.stringify(state.open)) { set({ open: now }); rememberOpen() }
    return true
  } catch { return false /* offline: keep what is known */ }
}

/** At start: the plan this person had open, the one they just joined, or a shared one if they have none of their own. */
async function choosePlan() {
  if (!state.features.sharing) return
  const joined = sessionStorage.getItem('ignite.openPlan')
  sessionStorage.removeItem('ignite.openPlan')
  const listed = await refreshPlans()
  const stored = storedOpen()
  if (!listed) {
    // The list could not be had: the plan open last stays (from this device's copy), and the choice is not rewritten.
    if (stored && stored !== 'own') set({ open: stored })
    return
  }
  const want = joined ?? (stored && stored !== 'own' ? stored.id : null)
  let open = state.plans.find((x) => x.id === want) ?? null
  if (!open && stored === null && state.plans.length && (await apiFetch('/api/workspace')).status === 204) open = state.plans[0]
  set({ open })
  if (open || stored) rememberOpen()
}

/** Show another plan (null: my own). An edit still unsaved is saved first, or the switch waits. */
export async function switchPlan(id: string | null) {
  const next = id ? state.plans.find((x) => x.id === id) ?? null : null
  if ((id && !next) || (next?.id ?? null) === (state.open?.id ?? null)) return
  clearTimeout(saveTimer)
  if (dirty) await pushToServer()
  if (dirty) { notify(t('store.notice.switch_unsaved')); return }
  generation++
  serverBase = null
  serverUpdatedAt = 0
  etag = null
  set({ open: next, ws: emptyWorkspace(), status: 'loading', past: [], future: [], wizard: false, settings: false, sharingSheet: false, lastChange: null })
  rememberOpen()
  await loadWorkspace()
}

/** The plan on screen is no longer shared with me: its copy goes and my own plan opens. */
async function lostAccess(): Promise<void> {
  const name = state.open?.name ?? ''
  forgetLocal()
  generation++
  etag = null
  set({ open: null, ws: emptyWorkspace(), status: 'loading', past: [], future: [], wizard: false, sharingSheet: false, lastChange: null })
  rememberOpen()
  notify(t('store.notice.share_ended', { name }))
  await refreshPlans()
  await loadWorkspace()
}

/** Leave the shared plan on screen. Returns an error message or null. */
export async function leavePlan(): Promise<string | null> {
  const plan = state.open
  if (!plan) return null
  clearTimeout(saveTimer)
  const res = await apiFetch(`/api/plans/${encodeURIComponent(plan.id)}`, { method: 'DELETE', headers: jsonHeaders, body: '{}' }).catch(() => null)
  if (!res || !(res.ok || await notShared(res))) return t('store.error.generic')
  forgetLocal()
  generation++
  etag = null
  set({ open: null, ws: emptyWorkspace(), status: 'loading', past: [], future: [], wizard: false, lastChange: null })
  rememberOpen()
  await refreshPlans()
  await loadWorkspace()
  notify(t('store.notice.share_left', { name: plan.name }))
  return null
}

async function loadActivity() {
  if (!state.features.sharing || !(state.open || state.mineShared)) return set({ lastChange: null })
  const gen = generation
  try {
    const res = await apiFetch(planUrl('/api/workspace/activity'))
    if (!res.ok || gen !== generation) return
    const { entries = [] } = (await res.json()) as { entries?: (LastChange & { mine: boolean })[] }
    set({ lastChange: entries.find((e) => !e.mine) ?? null })
  } catch { /* offline: keep the line shown */ }
}

let pulling = false
/**
 * While a plan is shared: take in what others saved. Only with nothing unsaved here (otherwise the save finds the newer
 * version and merges it).
 */
export async function syncShared(): Promise<void> {
  if (pulling || inFlight || dirty || state.status !== 'saved' || !state.user || !state.features.sharing || !(state.open || state.mineShared)) return
  pulling = true
  const gen = generation
  const seen = serverUpdatedAt
  try {
    const res = await apiFetch(planUrl(), { headers: etag ? { 'If-None-Match': etag } : {} })
    if (gen !== generation || res.status === 304) return
    if (res.status === 401) return set({ status: 'auth', user: null })
    const removed = await removedFromPlan(res)
    if (gen !== generation) return
    if (removed) return await lostAccess()
    if (!res.ok || res.status === 204) return
    const remote = (await res.json()) as Workspace
    // Something happened here while asking: the next round (or the save) sorts it out.
    if (gen !== generation || inFlight || dirty || serverUpdatedAt !== seen) return
    etag = res.headers.get('etag')
    if (remote.updatedAt !== seen) {
      const m = mergeWorkspaces(serverBase ?? emptyWorkspace(), state.ws, remote, uid, mergeName())
      rememberBase(remote)
      // Undo would take back the other person's changes too, so it starts over.
      set({ ws: m.ws, past: [], future: [] })
      localStorage.setItem(lsKey(), JSON.stringify(m.ws))
      void loadActivity()
    }
    const role = res.headers.get('plan-role')
    if (state.open && role && role !== state.open.role) await refreshPlans()
  } catch { /* offline: the next round */ } finally { pulling = false }
}

const SYNC_EVERY_MS = 20_000
let watching = false
/** Ask every 20 seconds, and when the person comes back to the tab. */
function watchShared() {
  if (watching || typeof document === 'undefined') return
  watching = true
  setInterval(() => { if (document.visibilityState === 'visible') void syncShared() }, SYNC_EVERY_MS)
  const back = () => { if (document.visibilityState === 'visible' && state.user) void refreshPlans().then(syncShared) }
  window.addEventListener('focus', back)
  document.addEventListener('visibilitychange', back)
}

export const openSharing = () => set({ sharingSheet: true, settings: false })
export const closeSharing = () => set({ sharingSheet: false })

// Back online: push anything saved locally (conflicts are merged, never overwritten).
if (typeof window !== 'undefined') {
  window.addEventListener('online', retryNow)
}

const FX_KEY = 'ignite.fx'
/** Load today's exchange rates (server refreshes them daily); keep a device copy for offline use. */
async function loadFx() {
  const cached = localStorage.getItem(FX_KEY)
  if (cached) { setRates(JSON.parse(cached) as FxTable); set({ fx: currentRates() }) }
  try {
    const res = await apiFetch('/api/fx')
    const body = await res.json()
    if (body.perUsd) {
      setRates({ perUsd: body.perUsd, date: body.date, source: body.source })
      localStorage.setItem(FX_KEY, JSON.stringify(currentRates()))
      set({ fx: currentRates() })
    }
  } catch { /* offline: cached or built-in rates */ }
}

export async function bootstrap() {
  void loadFx()
  try {
    const res = await apiFetch('/api/auth/me')
    const { user, registrationOpen, setupNeeded, mail, ai = null, features, theme = null } = await res.json()
    set({ user, registrationOpen: registrationOpen === true, setupNeeded: setupNeeded === true, mail: mail === true, ai, features: { withdrawalRate: features?.withdrawalRate === true, report: features?.report === true, adviserLinks: features?.adviserLinks === true, checkin: features?.checkin === true, sharing: features?.sharing === true, goals: features?.goals === true, mcp: features?.mcp === true } })
    if (!user) { localStorage.removeItem(LAST_USER); return set({ status: 'auth' }) }
    // The theme kept on the account (the server wrote it in the page already; a page from the offline cache may be older).
    followProfileTheme(theme)
    localStorage.setItem(LAST_USER, JSON.stringify(user))
    await choosePlan()
    await loadWorkspace()
    if (state.features.sharing) watchShared()
  } catch {
    // No network: reopen the last signed-in account's local copy instead of showing the sign-in screen.
    const last = localStorage.getItem(LAST_USER)
    // Someone who used Ignite on this device goes straight back to their plan offline, not to the landing page.
    if (last) {
      const u = JSON.parse(last) as User
      set({ user: { ...u, enteredAt: u.enteredAt ?? u.createdAt } })
      const open = storedOpen()
      if (open && open !== 'own') set({ open })
      loadOffline()
    }
    else set({ status: 'offline' })
  }
}

// ---------- accounts ----------

export interface AuthAnswer {
  /** Null on success; otherwise what to show. */
  error: string | null
  /** A link was emailed: nothing happens until it is opened. */
  checkMail?: boolean
}

async function post(path: string, body: unknown, method = 'POST'): Promise<{ ok: boolean; status: number; body: Record<string, unknown>; error: string | null }> {
  const res = await apiFetch(path, { method, headers: jsonHeaders, body: JSON.stringify(body) }).catch(() => null)
  if (!res) return { ok: false, status: 0, body: {}, error: t('store.error.generic') }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: res.ok, status: res.status, body: data, error: res.ok ? null : typeof data.error === 'string' ? data.error : t('store.error.generic') }
}

/** Sign in or register. On success the app opens, or the page `next` (a path of this app) that asked for a sign-in. */
export async function authenticate(mode: 'login' | 'register', fields: Record<string, string>, next = '/'): Promise<AuthAnswer> {
  const answer = await post(`/api/auth/${mode}`, fields)
  if (!answer.ok) return { error: answer.error }
  if (answer.body.checkMail) return { error: null, checkMail: true }
  if (next !== '/') { window.location.assign(next); return { error: null } }
  set({ user: answer.body.user as User, status: 'loading' })
  localStorage.setItem(LAST_USER, JSON.stringify(answer.body.user))
  await choosePlan()
  await loadWorkspace()
  if (state.features.sharing) watchShared()
  return { error: null }
}

/** The link from a confirmation or reset email: `token` is what came after the #. */
export async function useMailLink(action: 'verify' | 'reset', token: string, password: string): Promise<string | null> {
  return (await post(`/api/auth/${action}`, { token, password })).error
}

export async function askPasswordReset(email: string): Promise<string | null> {
  return (await post('/api/auth/forgot', { email })).error
}

export async function changePassword(current: string, next: string): Promise<string | null> {
  return (await post('/api/auth/password', { current, next })).error
}

export async function saveProfile(profile: { name: string; language: string; timeZone: string }): Promise<string | null> {
  const answer = await post('/api/account/profile', profile, 'PUT')
  if (answer.ok && answer.body.user) {
    set({ user: answer.body.user as User })
    localStorage.setItem(LAST_USER, JSON.stringify(answer.body.user))
  }
  return answer.error
}

/** Delete the account and everything in it. */
export async function deleteAccount(confirm: string, password: string): Promise<string | null> {
  clearTimeout(saveTimer)
  const answer = await post('/api/account/delete', { confirm, password })
  if (!answer.ok) return answer.error
  forgetAllPlans()
  localStorage.removeItem(LAST_USER)
  return null
}

/**
 * "Enter Ignite" on the landing page: the server records the date (POST /api/account/enter), then the app opens. At the
 * about page the browser goes to `/`, the app's address. Returns an error message or null.
 */
export async function enterApp(): Promise<string | null> {
  if (!state.user?.enteredAt) {
    const res = await apiFetch('/api/account/enter', { method: 'POST', headers: jsonHeaders, body: '{}' }).catch(() => null)
    if (!res?.ok) return t('store.error.generic')
    const body = await res.json().catch(() => ({}))
    const user = (body.user ?? { ...state.user, enteredAt: Date.now() }) as User
    localStorage.setItem(LAST_USER, JSON.stringify(user))
    if (window.location.pathname === '/' || window.location.pathname === '/index.html') {
      window.history.replaceState(null, '', '/')
      window.scrollTo({ top: 0 })
      set({ user })
      return null
    }
  }
  window.location.assign('/')
  return null
}

export async function logout() {
  clearTimeout(saveTimer)
  if (state.status === 'saving') await pushToServer()
  await apiFetch('/api/auth/logout', { method: 'POST', headers: jsonHeaders, body: '{}' }).catch(() => null)
  forgetAllPlans()
  localStorage.removeItem(LAST_USER)
  serverUpdatedAt = 0
  serverBase = null
  set({ user: null, status: 'auth', ai: null, ws: emptyWorkspace(), past: [], future: [], wizard: false, settings: false, plans: [], mineShared: false, open: null, lastChange: null, sharingSheet: false })
}

/** Forget everything this browser holds about the signed-in user (local copy, server baseline, pending save). */
function forgetLocal() {
  clearTimeout(saveTimer)
  if (state.user) { localStorage.removeItem(lsKey()); localStorage.removeItem(baseKey()) }
  serverUpdatedAt = 0
  serverBase = null
  dirty = false
}

/**
 * The copies of other people's plans this device holds, except those of `keep`: a person removed from a plan while the
 * app was closed must not keep it.
 */
function forgetSharedCopies(keep: string[]) {
  if (!state.user) return
  const prefixes = [`ignite.ws.${state.user.id}.`, `ignite.base.${state.user.id}.`]
  const gone: string[] = []
  for (let i = 0; i < (localStorage.length || 0); i++) {
    const key = localStorage.key(i)
    const prefix = key && prefixes.find((x) => key.startsWith(x))
    if (prefix && !keep.includes(key.slice(prefix.length))) gone.push(key)
  }
  for (const key of gone) localStorage.removeItem(key)
}

/** Every plan copy of the signed-in person on this device, their own and shared ones. */
function forgetAllPlans() {
  forgetLocal()
  generation++
  etag = null
  if (!state.user) return
  const id = state.user.id
  for (const prefix of [`ignite.ws.${id}`, `ignite.base.${id}`]) localStorage.removeItem(prefix)
  forgetSharedCopies([])
  localStorage.removeItem(openKey())
}

/**
 * Reset Ignite: delete the plan (every scenario and check-in) and its version history, keeping the
 * account (deleteAccount above removes that too). Returns an error message or null.
 */
export async function resetAccount(confirm: string, password?: string): Promise<string | null> {
  clearTimeout(saveTimer) // an edit still waiting to save must not recreate what is about to be deleted
  const res = await apiFetch('/api/account/reset', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ confirm, password }) }).catch(() => null)
  if (!res) return t('store.error.unreachable_nothing_deleted')
  if (!res.ok) return (await res.json().catch(() => ({}))).error ?? t('store.error.nothing_deleted')
  // Reset also ends every share, both ways.
  forgetAllPlans()
  set({ ws: emptyWorkspace(), past: [], future: [], wizard: false, settings: false, status: 'saved', open: null, plans: [], mineShared: false, lastChange: null })
  notify(t('store.notice.account_reset'))
  return null
}

// ---------- plan file export / import ----------

export const PLAN_FORMAT = 'ignite-plan'

export function exportPlan() {
  const doc = { format: PLAN_FORMAT, version: 1, exportedAt: new Date().toISOString(), workspace: state.ws }
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `ignite-plan-${new Date().toISOString().slice(0, 10)}.ignite.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function parsePlan(text: string): Workspace {
  const doc = JSON.parse(text)
  const ws = (doc?.format === PLAN_FORMAT ? doc.workspace : doc) as Workspace
  if (!ws || ws.version !== 1 || !Array.isArray(ws.scenarios) || !ws.scenarios.length) throw new Error(t('store.import.not_a_plan'))
  for (const s of ws.scenarios) {
    if (!s.id || !s.name || !s.flows || !s.oneOffs || !s.assumptions) throw new Error(t('store.import.malformed', { name: s.name ?? '?' }))
  }
  return ws
}

/** Replace the whole plan, or append the file's scenarios (re-keyed so nothing collides). */
export function importPlan(ws: Workspace, mode: 'replace' | 'merge') {
  update((cur) => {
    if (mode === 'replace') {
      Object.assign(cur, structuredClone(ws))
      cur.actuals = structuredClone(ws.actuals ?? [])
      return
    }
    // Merge check-ins too: keep yours, add the file's for months you haven't recorded.
    const have = new Set((cur.actuals ?? []).map((x) => x.date))
    const extra = (ws.actuals ?? []).filter((x) => !have.has(x.date)).map((x) => ({ ...x, id: uid() }))
    if (extra.length) cur.actuals = [...(cur.actuals ?? []), ...extra]
    const idMap = new Map(ws.scenarios.map((s) => [s.id, uid()]))
    const added = ws.scenarios.map((s) => ({
      ...structuredClone(s),
      id: idMap.get(s.id)!,
      parentId: s.parentId ? idMap.get(s.parentId) ?? null : null,
    }))
    cur.scenarios.push(...added)
    cur.activeId = added[0].id
  })
}

export function emptyWorkspace(): Workspace {
  return { version: 1, scenarios: [], activeId: '', compareIds: [], displayCurrency: 'SGD', realTerms: false, updatedAt: Date.now() }
}

// ---------- mutations ----------

/** Apply an immutable-style edit with undo history. `ui` edits skip history. */
export function update(fn: (ws: Workspace) => void, opts: { ui?: boolean } = {}) {
  // A viewer changes what they look at, never the plan (the server refuses it too).
  if (!opts.ui && state.open?.role === 'viewer') { notify(t('errors.share.read_only')); return }
  const next = structuredClone(state.ws)
  fn(next)
  next.updatedAt = Date.now()
  if (opts.ui) set({ ws: next })
  else set({ ws: next, past: [...state.past.slice(-80), state.ws], future: [] })
  scheduleSave()
}
/** Run several edits as one undo step (a fork plus its changes is one thing to the person). */
export function transaction<T>(fn: () => T): T {
  const before = state.ws
  const past = state.past
  const out = fn()
  if (state.ws !== before) set({ past: [...past.slice(-80), before], future: [] })
  return out
}
export function undo() {
  const prev = state.past[state.past.length - 1]
  if (!prev) return
  set({ ws: prev, past: state.past.slice(0, -1), future: [state.ws, ...state.future] })
  scheduleSave()
}
export function redo() {
  const nxt = state.future[0]
  if (!nxt) return
  set({ ws: nxt, past: [...state.past, state.ws], future: state.future.slice(1) })
  scheduleSave()
}

const find = (ws: Workspace, id: string) => ws.scenarios.find((s) => s.id === id)!

export const setActive = (id: string) => update((ws) => void (ws.activeId = id), { ui: true })
export const setDisplay = (patch: Partial<Pick<Workspace, 'displayCurrency' | 'realTerms' | 'compareIds'>>) =>
  update((ws) => void Object.assign(ws, patch), { ui: true })

export function setAssumption<K extends keyof Assumptions>(id: string, key: K, value: Assumptions[K]) {
  update((ws) => {
    find(ws, id).assumptions[key] = value
  })
}
export function resetAssumption(id: string, key: keyof Assumptions) {
  update((ws) => {
    delete find(ws, id).assumptions[key]
  })
}

type ListKey = 'flows' | 'oneOffs' | 'holdings'
type ItemOf<K extends ListKey> = K extends 'flows' ? Flow : K extends 'oneOffs' ? OneOff : Holding
/** The scenario's override list for a key, created on first use (holdings are optional on a scenario). */
function listOf(s: Scenario, list: ListKey): ListOverride<{ id: string }> {
  if (list === 'holdings') s.holdings ??= { items: [], removed: [] }
  return s[list] as ListOverride<{ id: string }>
}

function existsUpstream(ws: Workspace, s: Scenario, list: ListKey, itemId: string) {
  if (!s.parentId) return false
  const parent = resolveScenario(ws.scenarios, s.parentId)
  return (parent[list] as { id: string }[]).some((i) => i.id === itemId)
}

export function upsertItem<K extends ListKey>(scenarioId: string, list: K, item: ItemOf<K>) {
  update((ws) => {
    const ov = listOf(find(ws, scenarioId), list) as ListOverride<ItemOf<K>>
    const clean = { ...item } as ItemOf<K> & { origin?: unknown }
    delete clean.origin
    const i = ov.items.findIndex((x) => x.id === item.id)
    if (i >= 0) ov.items[i] = clean
    else ov.items.push(clean)
  })
}
export function removeItem(scenarioId: string, list: ListKey, itemId: string) {
  update((ws) => {
    const s = find(ws, scenarioId)
    const ov = listOf(s, list)
    ov.items = ov.items.filter((x) => x.id !== itemId)
    if (existsUpstream(ws, s, list, itemId) && !ov.removed.includes(itemId)) ov.removed.push(itemId)
  })
}
/** Drop this scenario's override so the parent's version shows through again. */
export function resetItem(scenarioId: string, list: ListKey, itemId: string) {
  update((ws) => {
    const ov = listOf(find(ws, scenarioId), list)
    ov.items = ov.items.filter((x) => x.id !== itemId)
  })
}
export function restoreItem(scenarioId: string, list: ListKey, itemId: string) {
  update((ws) => {
    const ov = listOf(find(ws, scenarioId), list)
    ov.removed = ov.removed.filter((x) => x !== itemId)
  })
}

function nextColor(ws: Workspace) {
  const used = new Set(ws.scenarios.map((s) => s.color))
  return SCENARIO_COLORS.find((c) => !used.has(c)) ?? SCENARIO_COLORS[ws.scenarios.length % SCENARIO_COLORS.length]
}

const emptyOverride = () => ({ items: [], removed: [] })

export function createScenario(mode: 'fork' | 'duplicate' | 'blank', fromId: string, name: string) {
  const id = uid()
  update((ws) => {
    const from = find(ws, fromId)
    let s: Scenario
    if (mode === 'fork') {
      s = { id, name, description: t('store.fork.description', { name: from.name }), color: nextColor(ws), parentId: from.id,
        assumptions: {}, flows: emptyOverride(), oneOffs: emptyOverride(), createdAt: Date.now() }
    } else if (mode === 'duplicate') {
      s = { ...structuredClone(from), id, name, color: nextColor(ws), createdAt: Date.now() }
    } else {
      const base = resolveScenario(ws.scenarios, fromId).assumptions
      s = { id, name, description: '', color: nextColor(ws), parentId: null, assumptions: { ...base },
        flows: emptyOverride(), oneOffs: emptyOverride(), createdAt: Date.now() }
    }
    ws.scenarios.push(s)
    ws.activeId = id
    if (!ws.compareIds.includes(id) && ws.compareIds.length < 6) ws.compareIds.push(id)
  })
  return id
}

export function patchScenario(id: string, patch: Partial<Pick<Scenario, 'name' | 'description' | 'color' | 'aiIdea'>>) {
  update((ws) => void Object.assign(find(ws, id), patch))
}

/** Turn a scenario into a standalone root with all inherited values baked in. */
export function detachScenario(id: string) {
  update((ws) => {
    const r = resolveScenario(ws.scenarios, id)
    const s = find(ws, id)
    const strip = <T extends { origin?: unknown }>(x: T) => {
      const c = { ...x }
      delete c.origin
      return c
    }
    s.parentId = null
    s.assumptions = { ...r.assumptions }
    s.flows = { items: r.flows.map(strip) as Flow[], removed: [] }
    s.oneOffs = { items: r.oneOffs.map(strip) as OneOff[], removed: [] }
  })
}

/** Delete a scenario; its children keep working by having its overrides folded in. */
export function deleteScenario(id: string) {
  update((ws) => {
    const gone = find(ws, id)
    for (const child of ws.scenarios.filter((s) => s.parentId === id)) {
      const resolved = resolveScenario(ws.scenarios, child.id)
      if (!gone.parentId) {
        // Child becomes a root: bake everything.
        child.assumptions = { ...resolved.assumptions }
        const strip = <T,>(x: T & { origin?: unknown }) => {
          const c = { ...x }
          delete c.origin
          return c as T
        }
        child.flows = { items: resolved.flows.map((f) => strip<Flow>(f)), removed: [] }
        child.oneOffs = { items: resolved.oneOffs.map((o) => strip<OneOff>(o)), removed: [] }
      } else {
        child.assumptions = { ...gone.assumptions, ...child.assumptions }
        const fold = <T extends { id: string }>(p: ListOverride<T>, c: ListOverride<T>): ListOverride<T> => {
          const cIds = new Set(c.items.map((i) => i.id))
          const cRemoved = new Set(c.removed)
          return {
            items: [...p.items.filter((i) => !cIds.has(i.id) && !cRemoved.has(i.id)), ...c.items],
            removed: [...new Set([...p.removed.filter((r) => !cIds.has(r)), ...c.removed])],
          }
        }
        child.flows = fold(gone.flows, child.flows)
        child.oneOffs = fold(gone.oneOffs, child.oneOffs)
      }
      child.parentId = gone.parentId
    }
    ws.scenarios = ws.scenarios.filter((s) => s.id !== id)
    ws.compareIds = ws.compareIds.filter((c) => c !== id)
    if (ws.activeId === id) ws.activeId = ws.scenarios[0]?.id ?? ''
  })
}

/** Add one scenario from a plan file as a standalone scenario (inherited values baked in). */
export function importScenario(file: Workspace, scenarioId: string, name: string) {
  const r = resolveScenario(file.scenarios, scenarioId)
  const strip = <T,>(x: T & { origin?: unknown }) => {
    const c = { ...x }
    delete c.origin
    return c as T
  }
  const id = uid()
  update((ws) => {
    ws.scenarios.push({
      id, name, description: r.scenario.description, color: nextColor(ws), parentId: null, createdAt: Date.now(),
      assumptions: { ...r.assumptions },
      flows: { items: r.flows.map((f) => strip<Flow>(f)), removed: [] },
      oneOffs: { items: r.oneOffs.map((o) => strip<OneOff>(o)), removed: [] },
    })
    ws.activeId = id
    if (!ws.compareIds.includes(id) && ws.compareIds.length < 6) ws.compareIds.push(id)
  })
  return id
}

/** Remove every scenario for this user (undoable; the server also keeps daily backups). */
export function deleteAllScenarios() {
  update((ws) => {
    ws.scenarios = []
    ws.compareIds = []
    ws.activeId = ''
  })
}

/** Load the bundled example plan (as new scenarios). */
export function addExamplePlan() {
  importPlan(seedWorkspace(), 'merge')
}

/** Add a complete root scenario built elsewhere (e.g. by the setup wizard). */
export function addScenario(s: Omit<Scenario, 'id' | 'color' | 'createdAt' | 'parentId'>) {
  const id = uid()
  update((ws) => {
    // Your first plan's currency becomes the default way amounts are shown everywhere (the header switch can still change it).
    if (ws.scenarios.length === 0 && s.assumptions.baseCurrency) ws.displayCurrency = s.assumptions.baseCurrency
    ws.scenarios.push({ ...s, id, parentId: null, color: nextColor(ws), createdAt: Date.now() })
    ws.activeId = id
    if (!ws.compareIds.includes(id) && ws.compareIds.length < 6) ws.compareIds.push(id)
  })
  return id
}

export type SettingsTab = 'data' | 'email' | 'ai' | 'assistants' | 'danger'
/** Open Settings, optionally on a given tab (e.g. 'ai' from the AI prompts). */
export const openSettings = (tab: SettingsTab = 'data') => set({ settings: true, settingsTab: tab })

export const closeSettings = () => set({ settings: false })
export const openWizard = () => set({ wizard: true })
/** A shared plan this person may only look at: nothing that changes it is offered. */
export const useViewOnly = () => useStore((s) => s.open?.role === 'viewer')
export const closeWizard = () => set({ wizard: false })

// ---------- check-ins (actuals) ----------

/** Add or replace a check-in. One check-in per month: saving a month that already has one replaces it. */
export function saveActual(a: Actual) {
  update((ws) => {
    const list = (ws.actuals ?? []).filter((x) => x.id !== a.id && x.date !== a.date)
    ws.actuals = [...list, a].sort((x, y) => x.date.localeCompare(y.date))
  })
}

// ---------- goals, kept plans and the line Track compares with ----------

/** Add or replace a goal. The limit is checked where the sheet opens and again by the server. */
export function saveGoal(g: Goal) {
  update((ws) => {
    const list = ws.goals ?? []
    ws.goals = list.some((x) => x.id === g.id) ? list.map((x) => (x.id === g.id ? g : x)) : [...list, g].slice(0, MAX_GOALS)
  })
}
export function deleteGoal(id: string) {
  update((ws) => {
    ws.goals = (ws.goals ?? []).filter((x) => x.id !== id)
    if (!ws.goals.length) delete ws.goals
  })
}
/** Keep a plan as it is. At most three: the oldest goes when a fourth is kept. */
export function saveBaseline(b: Baseline) {
  update((ws) => {
    ws.baselines = [...(ws.baselines ?? []).filter((x) => x.id !== b.id), b].slice(-MAX_BASELINES)
  })
}
export function renameBaseline(id: string, name: string) {
  const clean = name.trim().slice(0, MAX_NAME)
  if (!clean) return
  update((ws) => { const b = ws.baselines?.find((x) => x.id === id); if (b) b.name = clean })
}
export function deleteBaseline(id: string) {
  update((ws) => {
    ws.baselines = (ws.baselines ?? []).filter((x) => x.id !== id)
    if (!ws.baselines.length) delete ws.baselines
    if (ws.trackAgainst === id) delete ws.trackAgainst
  })
}
/** Which line Track compares check-ins with: a kept plan's id, or null for the plan as it is now. A view preference, not an edit. */
export function setTrackAgainst(id: string | null) {
  update((ws) => { if (id) ws.trackAgainst = id; else delete ws.trackAgainst }, { ui: true })
}

export function deleteActual(id: string) {
  update((ws) => {
    ws.actuals = (ws.actuals ?? []).filter((x) => x.id !== id)
  })
}

/**
 * Restart a plan from a real number: the root of the given scenario's family starts the month after
 * the check-in, with the check-in's net worth. Forks inherit the new start unless they override it.
 */
export function rebaseFromActual(scenarioId: string, startDate: string, startAssets: number, keep?: Baseline) {
  update((ws) => {
    // The plan as it was, kept in the same step (one undo): the line Track compared with does not move.
    if (keep) ws.baselines = [...(ws.baselines ?? []).filter((x) => x.id !== keep.id), keep].slice(-MAX_BASELINES)
    const byId = new Map(ws.scenarios.map((s) => [s.id, s]))
    let root = byId.get(scenarioId)
    while (root?.parentId && byId.get(root.parentId)) root = byId.get(root.parentId)
    if (!root) return
    root.assumptions.startDate = startDate
    root.assumptions.startAssets = Math.round(startAssets)
    delete root.assumptions.startAssetsCurrency // value is in base currency
  })
}

// ---------- version history ----------

export interface Version {
  name: string
  kind: 'daily' | 'before-restore'
  savedAt: number
  scenarios: number
  checkIns: number
  names: string[]
}

export async function listVersions(): Promise<Version[]> {
  const res = await apiFetch('/api/workspace/versions')
  if (!res.ok) throw new Error(t('store.error.versions'))
  return (await res.json()).versions
}

/** Restore a saved version on the server (which first snapshots the current plan), then reload it. */
export async function restoreVersion(name: string) {
  clearTimeout(saveTimer)
  if (state.status === 'saving') await pushToServer()
  const res = await apiFetch('/api/workspace/restore', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ name }) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? t('store.error.restore'))
  await loadWorkspace()
}

// ---------- currencies ----------

/** Switch a scenario's base currency. Starting assets keep their currency (so their value doesn't change). */
export function setBaseCurrency(scenarioId: string, newBase: Currency) {
  update((ws) => {
    const r = resolveScenario(ws.scenarios, scenarioId)
    if (newBase === r.assumptions.baseCurrency) return
    const s = find(ws, scenarioId)
    s.assumptions.startAssets = r.startAssetsInput.amount
    s.assumptions.startAssetsCurrency = r.startAssetsInput.currency
    s.assumptions.baseCurrency = newBase
  })
}

export function setStartAssets(scenarioId: string, amount: number, currency: Currency) {
  update((ws) => {
    const s = find(ws, scenarioId)
    s.assumptions.startAssets = amount
    s.assumptions.startAssetsCurrency = currency
  })
}

// ---------------------------------------------------------------- holdings helpers

/** Copy the rule-based estimate into return and volatility once (they are then ordinary assumptions). */
export function applyEstimate(id: string, returnRate: number, volatility: number, fromAi = false) {
  update((ws) => {
    const s = find(ws, id)
    if (s.aiOpinion) s.aiOpinion.applied = fromAi // applying the rule-based numbers instead clears the AI mark
    const a = s.assumptions
    a.returnRate = +returnRate.toFixed(4)
    a.volatility = +volatility.toFixed(4)
    a.followHoldings = false
  })
}

/** Stop describing assets as holdings: keep the total as a single number. */
export function collapseHoldings(id: string) {
  update((ws) => {
    const r = resolveScenario(ws.scenarios, id)
    const s = find(ws, id)
    s.assumptions.startAssets = Math.round(r.assumptions.startAssets)
    s.assumptions.startAssetsCurrency = r.assumptions.baseCurrency
    const ov = listOf(s, 'holdings')
    ov.items = []
    ov.removed = [...new Set([...ov.removed, ...r.holdings.filter((h) => existsUpstream(ws, s, 'holdings', h.id)).map((h) => h.id)])]
  })
}

/** Save (or clear) the AI opinion on a scenario. */
export function setAiOpinion(id: string, opinion: AssumptionOpinion | undefined) {
  update((ws) => {
    const s = find(ws, id)
    if (opinion) s.aiOpinion = opinion
    else delete s.aiOpinion
  })
}
