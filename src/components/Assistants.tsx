// Connecting an AI assistant (MCP; Settings, AI assistants): the address to add to an assistant such as Claude or ChatGPT,
// what it can do (read the plan and run Ignite's own calculations; it changes nothing), and the assistants already
// connected, each with Disconnect.
import { useEffect, useState } from 'react'
import { Check, Copy, Unplug } from 'lucide-react'
import { Button, TextInput } from './ui.tsx'
import { formatDate } from '../lib/format.ts'
import { apiFetch, t } from '../i18n.ts'

interface Connection { id: string; name: string; scope: string; createdAt: number; lastUsedAt: number }

export function AssistantsSection() {
  const address = `${location.origin}/mcp`
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    apiFetch('/api/mcp/connections')
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!live) return
        if (res.ok) setConnections((body as { connections: Connection[] }).connections); else setError(t('assistants.load_failed'))
      })
      .catch(() => live && setError(t('sync.offline')))
    return () => { live = false }
  }, [])

  const disconnect = async (id: string) => {
    setBusy(true); setError(null)
    const res = await apiFetch(`/api/mcp/connections/${id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null)
    if (res && (res.ok || res.status === 404)) setConnections((list) => (list ?? []).filter((c) => c.id !== id)); else setError(res ? t('assistants.load_failed') : t('sync.offline'))
    setConfirming(null); setBusy(false)
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">{t('assistants.title')}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-400">{t('assistants.intro')}</p>
      </div>
      <div>
        <p className="text-sm font-medium text-ink-100">{t('assistants.address')}</p>
        <div className="mt-2 flex gap-2">
          <TextInput readOnly value={address} aria-label={t('assistants.address')} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 text-sm" />
          <Button variant="subtle" onClick={() => { void navigator.clipboard.writeText(address).then(() => setCopied(true)).catch(() => {}) }}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? t('adviser.copied') : t('adviser.copy')}
          </Button>
        </div>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-ink-300">
          <li>{t('assistants.step1')}</li>
          <li>{t('assistants.step2')}</li>
          <li>{t('assistants.step3')}</li>
        </ol>
      </div>
      <ul className="space-y-1 text-sm leading-relaxed text-ink-400">
        <li>{t('assistants.reads')}</li>
        <li>{t('assistants.sent')}</li>
        <li>{t('assistants.ends')}</li>
      </ul>
      <div>
        <p className="text-sm font-medium text-ink-100">{t('assistants.connected')}</p>
        {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
        {connections === null ? (error ? null : <p className="mt-2 text-sm text-ink-400">…</p>) : connections.length === 0 ? (
          <p className="mt-2 text-sm text-ink-400">{t('assistants.none')}</p>
        ) : (
          <ul className="mt-2 divide-y divide-fg/[0.06]">
            {connections.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm text-ink-100">{c.name}</p>
                  <p className="text-sm text-ink-400">{t('assistants.since', { date: formatDate(c.createdAt) })} · {t('assistants.last_used', { date: formatDate(c.lastUsedAt) })}</p>
                </div>
                <Button variant={confirming === c.id ? 'danger' : 'ghost'} size="sm" className="shrink-0" disabled={busy}
                  onClick={() => (confirming === c.id ? void disconnect(c.id) : setConfirming(c.id))}>
                  <Unplug className="size-3.5" />{confirming === c.id ? t('assistants.disconnect_confirm') : t('assistants.disconnect')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
