// Read-only links for an adviser (ADVISER_LINKS): make one for chosen scenarios, see the
// ones there are, renew or revoke them. The link is shown once, when it is made (the server keeps only its hash).
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Link2 } from 'lucide-react'
import { useStore } from '../state/store.ts'
import { Button, Sheet, TextInput, cx } from './ui.tsx'
import { formatDate, list } from '../lib/format.ts'
import { apiFetch, t } from '../i18n.ts'

interface AdviserLink { id: string; label: string; scenarioIds: string[]; createdAt: number; expiresAt: number; lastOpenedAt: number | null; expired: boolean }

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** One request; answers the body, or throws the server's own words. */
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await apiFetch(path, { method, headers: JSON_HEADERS, ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }) }).catch(() => null)
  if (!res) throw new Error(t('sync.offline'))
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error((json as { error?: string } | null)?.error ?? t('adviser.failed'))
  return json as T
}

/** A button that opens the sheet (`link`: the small one beside the plan's name on the Overview). */
export function AdviserLinksButton({ className, label, variant = 'subtle' }: { className?: string; label: string; variant?: 'subtle' | 'link' }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {variant === 'link'
        ? <button type="button" onClick={() => setOpen(true)} className={className}><Link2 className="size-4" />{label}</button>
        : <Button variant="subtle" className={className} onClick={() => setOpen(true)}><Link2 className="size-4" />{label}</Button>}
      <Sheet open={open} onClose={() => setOpen(false)} title={t('adviser.title')}>
        {open && <AdviserLinks />}
      </Sheet>
    </>
  )
}

function AdviserLinks() {
  const scenarios = useStore((s) => s.ws.scenarios)
  const activeId = useStore((s) => s.ws.activeId)
  const [links, setLinks] = useState<AdviserLink[] | null>(null)
  const [max, setMax] = useState(5)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState<string[]>([activeId])
  const [label, setLabel] = useState('')
  const [made, setMade] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = useCallback(() => call<{ links: AdviserLink[]; max: number }>('/api/links')
    .then((r) => { setLinks(r.links); setMax(r.max) })
    .catch((e: Error) => setError(e.message)), [])
  useEffect(() => { void load() }, [load])

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await work() } catch (e) { setError((e as Error).message) }
    await load()
    setBusy(false)
  }
  const create = () => act(async () => {
    const r = await call<{ token: string }>('/api/links', 'POST', { scenarioIds: chosen, label })
    setMade(`${window.location.origin}/r#${r.token}`)
    setCopied(false)
    setLabel('')
  })
  const names = (ids: string[]) => {
    const found = ids.map((id) => scenarios.find((s) => s.id === id)?.name).filter(Boolean) as string[]
    return found.length ? list(found) : t('adviser.scenarios_gone')
  }
  const full = !!links && links.filter((l) => !l.expired).length >= max

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-300">{t('adviser.intro')}</p>

      {made && (
        <div role="status" className="rounded-2xl border border-emerald-300/30 bg-fg/[0.04] p-4">
          <p className="text-sm font-medium text-ink-100">{t('adviser.made')}</p>
          <div className="mt-2 flex gap-2">
            <TextInput readOnly value={made} aria-label={t('adviser.link')} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 text-sm" />
            <Button variant="primary" onClick={() => { void navigator.clipboard.writeText(made).then(() => setCopied(true)).catch(() => {}) }}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? t('adviser.copied') : t('adviser.copy')}
            </Button>
          </div>
          <p className="mt-2 text-sm text-ink-400">{t('adviser.once')}</p>
        </div>
      )}

      {links && links.length > 0 && (
        <ul className="divide-y divide-fg/[0.06] rounded-2xl border border-fg/[0.08] px-3">
          {links.map((l) => (
            <li key={l.id} className="py-3">
              <p className="text-sm font-medium text-ink-100">{l.label || t('adviser.untitled')}</p>
              <p className="text-sm text-ink-400">{names(l.scenarioIds)}</p>
              <p className={cx('text-sm', l.expired ? 'text-amber-300' : 'text-ink-400')}>
                {l.expired ? t('adviser.expired', { date: formatDate(l.expiresAt) }) : t('adviser.until', { date: formatDate(l.expiresAt) })}
                {' · '}{l.lastOpenedAt ? t('adviser.opened', { date: formatDate(l.lastOpenedAt) }) : t('adviser.never_opened')}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="subtle" size="sm" disabled={busy} onClick={() => act(() => call(`/api/links/${l.id}/renew`, 'POST'))}>{t('adviser.renew')}</Button>
                <Button variant={confirming === l.id ? 'danger' : 'ghost'} size="sm" disabled={busy}
                  onClick={() => (confirming === l.id ? act(async () => { await call(`/api/links/${l.id}`, 'DELETE'); setConfirming(null); setMade(null) }) : setConfirming(l.id))}>
                  {confirming === l.id ? t('adviser.revoke_confirm') : t('adviser.revoke')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {links && links.length === 0 && !made && <p className="text-sm text-ink-400">{t('adviser.none')}</p>}

      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}

      {full ? (
        <p className="text-sm text-ink-300">{t('errors.link.limit', { max })}</p>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void create() }} className="space-y-3 rounded-2xl border border-fg/[0.08] p-4">
          <fieldset>
            <legend className="text-sm font-medium text-ink-100">{t('adviser.choose')}</legend>
            <div className="mt-2 space-y-1.5">
              {scenarios.map((s) => (
                <label key={s.id} className="flex items-center gap-2.5 text-sm text-ink-200">
                  <input type="checkbox" className="size-4 accent-ember-500" checked={chosen.includes(s.id)}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} />
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} />{s.name}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm text-ink-200">
            {t('adviser.label')}
            <TextInput value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder={t('adviser.label_hint')} className="mt-1" />
          </label>
          <Button variant="primary" type="submit" disabled={busy || !chosen.length || !links}><Link2 className="size-4" />{t('adviser.create')}</Button>
        </form>
      )}
    </div>
  )
}
