// A plan shared with a partner (SHARING). The owner's Sharing sheet makes
// invite links (shown once; the server keeps only the hash), lists people and removes them. A partner gets the plan
// switcher and the bar saying whose plan is open. The server decides every permission; this only offers what it allows.
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, History, UserPlus, Users } from 'lucide-react'
import { closeSharing, leavePlan, openSharing, refreshPlans, switchPlan, useStore } from '../state/store.ts'
import { Button, Segmented, Select, Sheet, TextInput, cx } from './ui.tsx'
import { formatDate, list } from '../lib/format.ts'
import { ago } from '../lib/ago.ts'
import { apiFetch, t } from '../i18n.ts'

type Role = 'editor' | 'viewer'
interface Member { userId: string; name: string; role: Role; addedAt: number }
interface Invite { id: string; role: Role; createdAt: number; expiresAt: number }
interface Shares { members: Member[]; invites: Invite[]; max: number }

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** One request; answers the body, or throws the server's own words. */
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await apiFetch(path, { method, headers: JSON_HEADERS, ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }) }).catch(() => null)
  if (!res) throw new Error(t('sync.offline'))
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error((json as { error?: string } | null)?.error ?? t('store.error.generic'))
  return json as T
}

const roleLabel = (role: Role) => (role === 'editor' ? t('share.role.editor') : t('share.role.viewer'))

/** The Sharing sheet, opened from the Overview and from Settings. */
export function SharingSheet() {
  const open = useStore((s) => s.sharingSheet)
  return (
    <Sheet open={open} onClose={closeSharing} title={t('share.title')}>
      {open && <Sharing />}
    </Sheet>
  )
}

/** The small link beside the plan's name that opens it. */
export function SharingLink({ className }: { className?: string }) {
  return (
    <button type="button" onClick={openSharing} className={className}><Users className="size-4" />{t('share.button')}</button>
  )
}

function Sharing() {
  const [data, setData] = useState<Shares | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [role, setRole] = useState<Role>('editor')
  const [made, setMade] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = useCallback(() => call<Shares>('/api/shares').then(setData).catch((e: Error) => setError(e.message)), [])
  useEffect(() => { void load() }, [load])

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null); setConfirming(null)
    try { await work() } catch (e) { setError((e as Error).message) }
    await load()
    await refreshPlans()
    setBusy(false)
  }
  const invite = () => act(async () => {
    const r = await call<{ token: string }>('/api/invites', 'POST', { role })
    setMade(`${window.location.origin}/join#${r.token}`)
    setCopied(false)
  })
  const full = !!data && data.members.length + data.invites.length >= data.max

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-300">{t('share.intro')}</p>

      {made && (
        <div role="status" className="rounded-2xl border border-emerald-300/30 bg-fg/[0.04] p-4">
          <p className="text-sm font-medium text-ink-100">{t('share.made')}</p>
          <div className="mt-2 flex gap-2">
            <TextInput readOnly value={made} aria-label={t('share.link')} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 text-sm" />
            <Button variant="primary" onClick={() => { void navigator.clipboard.writeText(made).then(() => setCopied(true)).catch(() => {}) }}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? t('adviser.copied') : t('adviser.copy')}
            </Button>
          </div>
          <p className="mt-2 text-sm text-ink-400">{t('share.once')}</p>
        </div>
      )}

      {data && data.members.length + data.invites.length > 0 && (
        <ul className="divide-y divide-fg/[0.06] rounded-2xl border border-fg/[0.08] px-3">
          {data.members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink-100">{m.name}</p>
                <p className="text-sm text-ink-400">{roleLabel(m.role)}</p>
              </div>
              <Button variant={confirming === m.userId ? 'danger' : 'ghost'} size="sm" disabled={busy}
                onClick={() => (confirming === m.userId ? act(() => call(`/api/shares/${m.userId}`, 'DELETE')) : setConfirming(m.userId))}>
                {confirming === m.userId ? t('share.remove_confirm') : t('share.remove')}
              </Button>
            </li>
          ))}
          {data.invites.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="text-sm text-ink-200">{t('share.pending')}</p>
                <p className="text-sm text-ink-400">{roleLabel(i.role)} · {t('adviser.until', { date: formatDate(i.expiresAt) })}</p>
              </div>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => act(async () => { await call(`/api/invites/${i.id}`, 'DELETE'); setMade(null) })}>
                {t('share.withdraw')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {data && data.members.length + data.invites.length === 0 && !made && <p className="text-sm text-ink-400">{t('share.none')}</p>}

      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}

      {full ? (
        <p className="text-sm text-ink-300">{t('errors.share.limit', { max: data.max })}</p>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void invite() }} className="space-y-3 rounded-2xl border border-fg/[0.08] p-4">
          <p className="text-sm font-medium text-ink-100">{t('share.invite')}</p>
          <Segmented className="w-full" value={role} onChange={setRole} options={[{ value: 'editor', label: t('share.role.editor') }, { value: 'viewer', label: t('share.role.viewer') }]} />
          <p className="text-sm text-ink-400">{role === 'editor' ? t('share.role.editor_hint') : t('share.role.viewer_hint')}</p>
          <Button variant="primary" type="submit" disabled={busy || !data}><UserPlus className="size-4" />{t('share.create')}</Button>
        </form>
      )}
    </div>
  )
}

/** Which plan is on screen, once someone has shared one with this person. */
export function PlanSwitcher({ className, onPick }: { className?: string; onPick?: () => void }) {
  const plans = useStore((s) => s.plans)
  const open = useStore((s) => s.open)
  if (!plans.length && !open) return null
  const options = [{ value: '', label: t('share.mine') }, ...plans.map((p) => ({ value: p.id, label: p.role === 'editor' ? t('share.option_edit', { name: p.name }) : t('share.option_view', { name: p.name }) }))]
  // Offline, only the plan open on this device may be known.
  if (open && !plans.some((p) => p.id === open.id)) options.push({ value: open.id, label: t('share.option_view', { name: open.name }) })
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-xs font-medium uppercase tracking-[0.16em] text-ink-400">{t('share.switcher')}</span>
      <Select className="!h-9 !text-sm" value={open?.id ?? ''} onChange={(id) => { onPick?.(); void switchPlan(id || null) }} options={options} />
    </label>
  )
}

/** On a shared plan: whose it is, what I may do with it, and the way out. */
export function SharedBar() {
  const open = useStore((s) => s.open)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setAsking(false); setError(null) }, [open?.id])
  if (!open) return null
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-sky-300/25 bg-sky-400/[0.07] px-4 py-3 text-sm text-ink-100">
      <Users className="size-4 shrink-0 text-sky-300" />
      <p className="min-w-0 flex-1">{open.role === 'editor' ? t('share.banner_edit', { name: open.name }) : t('share.banner_view', { name: open.name })}
        {error && <span role="alert" className="block text-red-300">{error}</span>}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="subtle" size="sm" onClick={() => void switchPlan(null)}>{t('share.mine')}</Button>
        <Button variant={asking ? 'danger' : 'ghost'} size="sm" onClick={() => (asking ? void leavePlan().then(setError) : setAsking(true))}>
          {asking ? t('share.leave_confirm') : t('share.leave')}
        </Button>
      </div>
    </div>
  )
}

/** What another person changed last: the parts of the plan, never its names or amounts. */
export function ActivityLine() {
  const last = useStore((s) => s.lastChange)
  if (!last) return null
  const names: Record<string, string> = {
    scenarios: t('share.area.scenarios'), spending: t('share.area.spending'), income: t('share.area.income'), events: t('share.area.events'),
    holdings: t('share.area.holdings'), assumptions: t('share.area.assumptions'), checkins: t('share.area.checkins'), goals: t('share.area.goals'),
  }
  const areas = last.areas.map((a) => names[a]).filter(Boolean)
  if (!areas.length) return null
  return (
    <p className="mb-3 flex items-center gap-2 text-sm text-ink-400">
      <History className="size-3.5 shrink-0" />{t('share.activity', { name: last.name, areas: list(areas), ago: ago(last.at) })}
    </p>
  )
}
