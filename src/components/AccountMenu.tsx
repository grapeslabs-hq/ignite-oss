import { useEffect, useRef, useState } from 'react'
import { Loader2, RotateCcw } from 'lucide-react'
import type { Workspace } from '../engine/types.ts'
import { displayName, importPlan, listVersions, logout, notify, restoreVersion, useStore, type Version } from '../state/store.ts'
import { Button, Segmented, Sheet } from './ui.tsx'
import { t } from '../i18n.ts'
import { formatDate } from '../lib/format.ts'

/**
 * The account control at the top right (<ui-account-menu>, public/ui/account-menu.js): your name, Account (/account) and
 * Sign out. Settings is at the bottom of the left panel. Sign out is a JSON POST (store.ts logout), so the element's
 * ui-sign-out event is cancelled and handled here.
 */
export function AccountControl() {
  const user = useStore((s) => s.user)
  const menu = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = menu.current
    const signOut = (e: Event) => { e.preventDefault(); void logout() }
    el?.addEventListener('ui-sign-out', signOut)
    return () => el?.removeEventListener('ui-sign-out', signOut)
  }, [])
  return <ui-account-menu ref={menu} account-href="/account" account-name={user ? displayName(user) : undefined} signout-href="/api/auth/logout" signout-method="post" />
}

export function ImportSheet({ pending, error, onClose }: { pending: { ws: Workspace; name: string } | null; error: string | null; onClose: () => void }) {
  const [mode, setMode] = useState<'replace' | 'merge'>('merge')
  const current = useStore((s) => s.ws.scenarios.length)
  return (
    <Sheet open={!!pending} onClose={onClose} title={t('account.import.title')}
      footer={!error && pending?.ws ? (
        <><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => { importPlan(pending.ws, mode); onClose() }}>{t('account.import.import')}</Button></>
      ) : <Button onClick={onClose}>{t('common.close')}</Button>}>
      {error || !pending?.ws ? (
        <p className="rounded-xl bg-critical/10 border border-critical/30 px-3 py-2 text-sm text-red-300">{t('account.import.error', { file: pending?.name ?? '', error: error ?? '' })}</p>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-fg/[0.07] p-3.5">
            <p className="text-sm text-ink-400">{pending.name}</p>
            <ul className="mt-2 space-y-1">
              {pending.ws.scenarios.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <span className="size-2 rounded-full" style={{ background: s.color }} />{s.name}
                  {s.parentId && <span className="text-xs text-ink-500">{t('account.import.fork')}</span>}
                </li>
              ))}
            </ul>
          </div>
          <Segmented className="w-full" value={mode} onChange={setMode}
            options={[{ value: 'merge', label: t('account.import.merge') }, { value: 'replace', label: t('account.import.replace') }]} />
          <p className="text-sm text-ink-400">
            {mode === 'merge'
              ? t('account.import.merge_hint', { count: pending.ws.scenarios.length, current })
              : t('account.import.replace_hint', { count: current })}
          </p>
        </div>
      )}
    </Sheet>
  )
}

const fmtWhen = (v: Version) =>
  formatDate(v.savedAt, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function HistorySheet({ onClose }: { onClose: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { listVersions().then(setVersions).catch((e) => setError(e.message)) }, [])
  const restore = async (v: Version) => {
    setBusy(true)
    try {
      await restoreVersion(v.name)
      notify(t('account.history.restored', { when: fmtWhen(v) }))
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open onClose={onClose} title={t('account.history.title')}>
      <p className="text-sm text-ink-300">
        {t('account.history.intro', { kept: 30 })}
      </p>
      {error && <p className="mt-3 rounded-xl bg-critical/10 border border-critical/30 px-3 py-2 text-sm text-red-300">{error}</p>}
      {!versions && !error && <p className="mt-6 flex items-center gap-2 text-sm text-ink-400"><Loader2 className="size-4 animate-spin" />{t('sync.loading')}</p>}
      {versions?.length === 0 && <p className="mt-6 text-sm text-ink-400">{t('account.history.empty')}</p>}
      <ul className="mt-4 space-y-2">
        {versions?.map((v) => (
          <li key={v.name} className="rounded-2xl border border-fg/[0.07] p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">{fmtWhen(v)}</div>
                <div className="mt-0.5 text-sm text-ink-400">
                  {v.kind === 'before-restore' ? t('account.history.before_restore') : t('account.history.daily')} · {t('account.history.scenarios', { count: v.scenarios })}
                  {v.checkIns > 0 && ` · ${t('account.history.check_ins', { count: v.checkIns })}`}
                </div>
                {v.names.length > 0 && <div className="mt-1 truncate text-sm text-ink-300">{v.names.join(' · ')}{v.scenarios > v.names.length ? ' …' : ''}</div>}
              </div>
              {confirm === v.name ? (
                <div className="flex shrink-0 gap-1.5">
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>{t('common.cancel')}</Button>
                  <Button variant="primary" size="sm" disabled={busy} onClick={() => restore(v)}>
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}{t('account.history.restore')}
                  </Button>
                </div>
              ) : (
                <Button variant="subtle" size="sm" className="shrink-0" onClick={() => setConfirm(v.name)}>{t('account.history.restore_ask')}</Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
