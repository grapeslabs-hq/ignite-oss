import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Bot, Database, Plug, Download, History, Loader2, Mail, RotateCcw, Trash2, Upload, Users } from 'lucide-react'
import type { Workspace } from '../engine/types.ts'
import { type SettingsTab as Tab, closeSettings, openSettings, deleteAllScenarios, exportPlan, parsePlan, resetAccount, useStore, openSharing } from '../state/store.ts'
import { Button, Field, Sheet, TextInput, cx } from './ui.tsx'
import { AdviserLinksButton } from './AdviserLinks.tsx'
import { CheckinSetting } from './CheckinSetting.tsx'
import { AssistantsSection } from './Assistants.tsx'
import { HistorySheet, ImportSheet } from './AccountMenu.tsx'
import { apiFetch, t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'


/**
 * Settings: your data, email, AI, assistants and the danger zone (delete scenarios, reset Ignite). Name, password and
 * deleting the account are on the account page (/account). A <ui-dialog id="settings" size="wide"> that is always there, so
 * the <ui-settings for="settings"> at the bottom of the left panel can open it; open while the store's `settings` is, and its
 * options render only then. The tabs are a side column on wide screens and a row on phones.
 */
export function SettingsDialog() {
  const open = useStore((s) => s.settings)
  return (
    <Sheet id="settings" size="wide" open={open} onClose={closeSettings} onOpen={() => openSettings()} title={t('settings.title')}>
      {open && <SettingsBody />}
    </Sheet>
  )
}

function SettingsBody() {
  const aiOn = useStore((s) => s.ai !== null)
  const first = useStore((s) => s.settingsTab)
  const checkinOn = useStore((s) => s.features.checkin)
  const mcpOn = useStore((s) => s.features.mcp)
  const [tab, setTab] = useState<Tab>((aiOn || first !== 'ai') && (mcpOn || first !== 'assistants') ? first : 'data')
  const tabs: { id: Tab; label: string; icon: ReactNode }[] = [
    { id: 'data', label: t('settings.tab.data'), icon: <Database className="size-4" /> },
    ...(checkinOn ? [{ id: 'email' as const, label: t('settings.tab.email'), icon: <Mail className="size-4" /> }] : []),
    ...(aiOn ? [{ id: 'ai' as const, label: t('settings.tab.ai'), icon: <Bot className="size-4" /> }] : []),
    ...(mcpOn ? [{ id: 'assistants' as const, label: t('settings.tab.assistants'), icon: <Plug className="size-4" /> }] : []),
    { id: 'danger', label: t('settings.tab.danger'), icon: <AlertTriangle className="size-4" /> },
  ]
  return (
    <div className="grid gap-5 sm:grid-cols-[11.5rem_minmax(0,1fr)] sm:gap-7">
      <nav role="tablist" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-col sm:overflow-visible sm:px-0 sm:pb-0">
        {tabs.map((tb) => (
          <button key={tb.id} type="button" role="tab" aria-selected={tab === tb.id} onClick={() => setTab(tb.id)}
            className={cx('flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm transition',
              tab === tb.id ? (tb.id === 'danger' ? 'bg-red-400/10 text-red-200' : 'bg-fg/[0.07] text-ink-50') : 'text-ink-300 hover:bg-fg/[0.04] hover:text-ink-100',
              tb.id === 'danger' && tab !== tb.id && 'text-red-300/80')}>
            {tb.icon}{tb.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 pb-2 sm:min-h-[24rem]">
        {tab === 'data' && <DataSection />}
        {tab === 'email' && checkinOn && <CheckinSetting />}
        {tab === 'ai' && <AiSection />}
        {tab === 'assistants' && mcpOn && <AssistantsSection />}
        {tab === 'danger' && <DangerSection />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- building blocks

function SectionTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-3">
      <h3 className="text-base font-semibold">{title}</h3>
      {children && <p className="mt-1 text-sm leading-relaxed text-ink-400">{children}</p>}
    </div>
  )
}

/** One setting: what it is on the left, its action on the right. */
function Row({ title, children, action, danger }: { title: ReactNode; children?: ReactNode; action: ReactNode; danger?: boolean }) {
  return (
    <div className={cx('flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6', danger ? '' : 'border-b border-fg/[0.06] last:border-b-0')}>
      <div className="min-w-0">
        <div className={cx('text-sm font-medium', danger ? 'text-red-200' : 'text-ink-100')}>{title}</div>
        {children && <p className="mt-0.5 text-sm leading-relaxed text-ink-400">{children}</p>}
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}

// ---------------------------------------------------------------- your data

function DataSection() {
  const [pending, setPending] = useState<{ ws: Workspace; name: string } | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  // On someone else's plan only exporting is offered: importing, its history and links are the owner's.
  const mine = useStore((s) => s.open === null)
  const linksOn = useStore((s) => s.features.adviserLinks) && mine
  const sharingOn = useStore((s) => s.features.sharing) && mine
  const onFile = async (f?: File) => {
    if (!f) return
    try { setPending({ ws: parsePlan(await f.text()), name: f.name }); setImportError(null) } catch (e) {
      setImportError((e as Error).message)
      setPending({ ws: null as unknown as Workspace, name: f.name })
    }
    if (file.current) file.current.value = ''
  }
  return (
    <>
      <SectionTitle title={t('settings.data.title')}>{t('settings.data.intro')}</SectionTitle>
      <Row title={t('settings.data.export')} action={<Button variant="subtle" onClick={() => exportPlan()}><Download className="size-4" />{t('settings.data.export_button')}</Button>}>
        {t('settings.data.export_hint')}
      </Row>
      {mine && (
        <>
          <Row title={t('settings.data.import')} action={<Button variant="subtle" onClick={() => file.current?.click()}><Upload className="size-4" />{t('settings.data.import_button')}</Button>}>
            {t('settings.data.import_hint')}
          </Row>
          <Row title={t('settings.data.history')} action={<Button variant="subtle" onClick={() => setHistoryOpen(true)}><History className="size-4" />{t('settings.data.history_button')}</Button>}>
            {t('settings.data.history_hint', { days: 30 })}
          </Row>
        </>
      )}
      {sharingOn && (
        <Row title={t('share.title')}
          action={<Button variant="subtle" onClick={openSharing}><Users className="size-4" />{t('share.manage')}</Button>}>
          {t('share.hint')}
        </Row>
      )}
      {linksOn && (
        <Row title={t('adviser.title')} action={<AdviserLinksButton label={t('adviser.manage')} />}>
          {t('adviser.hint')}
        </Row>
      )}
      <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      <ImportSheet pending={pending} error={importError} onClose={() => setPending(null)} />
      {historyOpen && <HistorySheet onClose={() => setHistoryOpen(false)} />}
    </>
  )
}

// ---------------------------------------------------------------- danger zone

function DangerSection() {
  const user = useStore((s) => s.user)
  const count = useStore((s) => s.ws.scenarios.length)
  // "Delete all scenarios" would empty someone else's plan; Reset stays, it is about one's own data.
  const mine = useStore((s) => s.open === null)
  const [dlg, setDlg] = useState<'scenarios' | 'reset' | null>(null)
  const email = user?.email ?? ''
  return (
    <>
      <SectionTitle title={t('settings.danger.title')}>{t('settings.danger.intro')}</SectionTitle>
      <div className="divide-y divide-red-400/15 rounded-2xl border border-red-400/20 bg-red-400/[0.03] px-4">
        {mine && (
          <Row danger title={t('settings.danger.delete_scenarios')} action={<Button variant="danger" disabled={!count} onClick={() => setDlg('scenarios')}><Trash2 className="size-4" />{t('settings.danger.delete_scenarios_button')}</Button>}>
            {t('settings.danger.delete_scenarios_hint')}
          </Row>
        )}
        <Row danger title={t('settings.danger.reset')} action={<Button variant="danger" onClick={() => setDlg('reset')}><RotateCcw className="size-4" />{t('settings.danger.reset_button')}</Button>}>
          {t('settings.danger.reset_hint')}
        </Row>
      </div>

      <Sheet open={dlg === 'scenarios'} onClose={() => setDlg(null)} title={t('settings.danger.delete_scenarios_title')}
        footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => { deleteAllScenarios(); setDlg(null); closeSettings() }}><Trash2 className="size-4" />{t('settings.danger.delete_scenarios_confirm', { count })}</Button></>}>
        <p className="text-sm text-ink-200">{t('settings.danger.delete_scenarios_text')}</p>
        <p className="mt-3 text-sm text-ink-400">{t('settings.danger.delete_scenarios_tip')}</p>
      </Sheet>

      {dlg === 'reset' && (
        <TypeToConfirm title={t('settings.danger.reset_title')} confirmLabel={t('settings.danger.reset_confirm')} email={email} run={resetAccount} onClose={() => setDlg(null)}>
          <p>{rich(t('settings.danger.reset_text'), { em: 'not-italic font-bold' })}</p>
          <p className="mt-2 text-ink-300">{t('settings.danger.reset_text_after')}</p>
        </TypeToConfirm>
      )}
    </>
  )
}

/** A destructive action behind typing the email address and the password. */
function TypeToConfirm({ title, children, confirmLabel, email, run, onClose }: {
  title: string; children: ReactNode; confirmLabel: string; email: string
  run: (confirm: string, password: string) => Promise<string | null>; onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = typed.trim().toLowerCase() === email.toLowerCase() && pw.length > 0
  const go = async () => {
    setBusy(true); setError(null)
    const err = await run(typed.trim(), pw)
    setBusy(false)
    if (err) setError(err)
    else onClose()
  }
  return (
    <Sheet open onClose={() => !busy && onClose()} title={title}
      footer={<><Button variant="ghost" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
        <Button variant="danger" onClick={go} disabled={!ready || busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}{confirmLabel}</Button></>}>
      <div className="text-sm text-ink-200">{children}</div>
      <div className="mt-4 space-y-3">
        <Field label={rich(t('settings.confirm.type_email'), { slots: { email: <b className="text-ink-100">{email}</b> } })}>
          <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder={email} aria-label={t('auth.email')} />
        </Field>
        <Field label={t('settings.confirm.password')}>
          <TextInput type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" aria-label={t('settings.confirm.password')} />
        </Field>
        {error && <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- AI (only while an AI service is set up)

/** The AI second opinion and ideas: what is left today, and where questions go. */
function AiSection() {
  const [left, setLeft] = useState<{ dayRequests: number | null } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    apiFetch('/api/ai/usage').then(async (r) => {
      const body = await r.json().catch(() => ({}))
      if (!live) return
      if (r.ok && body.remaining) setLeft(body.remaining); else setFailed(true)
    }).catch(() => live && setFailed(true))
    return () => { live = false }
  }, [])
  return (
    <div className="space-y-5">
      <SectionTitle title={t('settings.ai.title')}>{t('settings.ai.intro')}</SectionTitle>
      <div className="rounded-2xl border border-fg/[0.08] bg-fg/[0.03] p-4">
        {left ? (
          <p className="text-sm text-ink-200">{left.dayRequests === null ? t('settings.ai.no_limit') : t('settings.ai.left_today', { count: left.dayRequests })}</p>
        ) : <p className="text-sm text-ink-400">{failed ? t('settings.ai.usage_failed') : '…'}</p>}
        <p className="mt-2 text-sm text-ink-400">{t('settings.ai.resets')}</p>
      </div>
      <p className="text-sm leading-relaxed text-ink-400">{t('settings.ai.where')}</p>
    </div>
  )
}
