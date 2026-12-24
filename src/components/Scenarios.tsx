import { useMemo, useRef, useState } from 'react'
import { useViewOnly } from '../state/store.ts'
import { motion } from 'motion/react'
import { Check, Copy, FileUp, GitBranch, Pencil, Plus, Trash2, Unlink, Wand2 } from 'lucide-react'
import type { Scenario, Workspace } from '../engine/types.ts'
import { overrideCount } from '../engine/resolve.ts'
import { SCENARIO_COLORS } from '../engine/seed.ts'
import {
  createScenario, deleteScenario, detachScenario, importPlan, importScenario, notify, openWizard, parsePlan, patchScenario, setActive, useStore,
} from '../state/store.ts'
import { AiBadge, Button, Field, IconButton, Sheet, TextInput, cx } from './ui.tsx'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'

function tree(scenarios: Scenario[]) {
  const ids = new Set(scenarios.map((s) => s.id))
  const out: { s: Scenario; depth: number }[] = []
  const walk = (parent: string | null, depth: number) => {
    scenarios
      .filter((s) => (parent === null ? !s.parentId || !ids.has(s.parentId) : s.parentId === parent))
      .sort((a, b) => a.createdAt - b.createdAt)
      .forEach((s) => {
        out.push({ s, depth })
        walk(s.id, depth + 1)
      })
  }
  walk(null, 0)
  return out
}

export function ScenarioList({ onPick }: { onPick?: () => void }) {
  const scenarios = useStore((s) => s.ws.scenarios)
  const activeId = useStore((s) => s.ws.activeId)
  const viewOnly = useViewOnly()
  const rows = useMemo(() => tree(scenarios), [scenarios])
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)

  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-ink-400">{t('nav.scenarios')}</span>
        {!viewOnly && <IconButton title={t('scenarios.new')} onClick={() => setCreating(true)} className="size-7"><Plus className="size-4" /></IconButton>}
      </div>
      <ul className="space-y-0.5">
        {rows.map(({ s, depth }) => {
          const active = s.id === activeId
          const n = s.parentId ? overrideCount(s) : null
          return (
            <li key={s.id} className="relative" style={{ paddingInlineStart: depth * 14 }}>
              {depth > 0 && <span className="absolute top-0 h-[18px] border-s border-b border-fg/10 rounded-es-md w-2.5" style={{ insetInlineStart: depth * 14 - 9 }} />}
              <div
                role="button" tabIndex={0}
                onClick={() => { setActive(s.id); onPick?.() }}
                onKeyDown={(e) => e.key === 'Enter' && (setActive(s.id), onPick?.())}
                className={cx('group relative flex items-start gap-2.5 rounded-xl px-2.5 py-2 cursor-pointer transition',
                  active ? 'text-ink-50' : 'text-ink-300 hover:bg-fg/[0.04] hover:text-ink-100')}
              >
                {active && <motion.span layoutId="scenario-active" className="absolute inset-0 rounded-xl bg-fg/[0.08] border border-fg/[0.08]" transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }} />}
                <span className="relative mt-[5px] size-2.5 shrink-0 rounded-full ring-2 ring-ink-900" style={{ background: s.color, boxShadow: active ? `0 0 12px ${s.color}` : undefined }} />
                {/* The whole name, on as many lines as it takes: two what-ifs often differ only at the end. */}
                <span className="relative min-w-0 flex-1">
                  <span className="block text-sm leading-snug wrap-anywhere">{s.name}</span>
                  {(s.aiIdea || n !== null) && (
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-400">
                      {n !== null && <span title={t('scenarios.changes_vs_parent', { count: n })} className="tnum">{t('scenarios.changes', { count: n })}</span>}
                      {s.aiIdea && <AiBadge label={t('scenarios.ai_idea.short')} title={t('scenarios.ai_idea.title', { label: s.aiIdea.label })} />}
                    </span>
                  )}
                </span>
                {!viewOnly && <button type="button" title={t('scenarios.edit')} onClick={(e) => { e.stopPropagation(); setEditing(s.id) }}
                  className="relative -my-0.5 grid size-6 pointer-coarse:size-10 pointer-coarse:-my-2 place-items-center rounded-md text-ink-400 hover:bg-fg/10 hover:text-ink-100 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 transition">
                  <Pencil className="size-3.5" />
                </button>}
              </div>
            </li>
          )
        })}
      </ul>
      <NewScenarioSheet open={creating} onClose={() => setCreating(false)} onDone={onPick} />
      {editing && <EditScenarioSheet id={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

export function NewScenarioSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: () => void }) {
  const scenarios = useStore((s) => s.ws.scenarios)
  const activeId = useStore((s) => s.ws.activeId)
  const active = scenarios.find((s) => s.id === activeId)
  const [mode, setMode] = useState<'fork' | 'duplicate' | 'blank' | 'file' | 'wizard'>('fork')
  const [name, setName] = useState('')
  const [file, setFile] = useState<{ ws: Workspace; fileName: string } | null>(null)
  const [pick, setPick] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const modes = [
    { v: 'fork' as const, icon: GitBranch, title: t('scenarios.mode.fork.title'), desc: t('scenarios.mode.fork.desc', { name: active?.name ?? '' }) },
    { v: 'duplicate' as const, icon: Copy, title: t('scenarios.mode.duplicate.title'), desc: t('scenarios.mode.duplicate.desc') },
    { v: 'blank' as const, icon: Plus, title: t('scenarios.mode.blank.title'), desc: t('scenarios.mode.blank.desc') },
    { v: 'file' as const, icon: FileUp, title: t('scenarios.mode.file.title'), desc: t('scenarios.mode.file.desc') },
    { v: 'wizard' as const, icon: Wand2, title: t('scenarios.mode.wizard.title'), desc: t('scenarios.mode.wizard.desc') },
  ]

  const reset = () => { setName(''); setFile(null); setPick(''); setError(null); setMode('fork') }
  const close = () => { reset(); onClose() }

  const onFile = async (f?: File) => {
    if (input.current) input.current.value = ''
    if (!f) return
    try {
      const ws = parsePlan(await f.text())
      setFile({ ws, fileName: f.name })
      setPick(ws.scenarios[0].id)
      setName('')
      setError(null)
    } catch (e) {
      setFile(null)
      setError(t('scenarios.file_error', { file: f.name, error: (e as Error).message }))
    }
  }

  const picked = file?.ws.scenarios.find((s) => s.id === pick)
  const canCreate = mode !== 'file' || (!!file && !!pick)

  const submit = () => {
    if (!canCreate) return
    if (mode === 'wizard') return
    if (mode === 'file') {
      if (!file) return
      if (pick === '*') importPlan(file.ws, 'merge')
      else importScenario(file.ws, pick, name.trim() || picked?.name || t('scenarios.default.imported'))
    } else {
      const fallback = mode === 'fork' ? t('scenarios.default.fork', { name: active?.name ?? '' })
        : mode === 'duplicate' ? t('scenarios.default.copy', { name: active?.name ?? '' }) : t('scenarios.default.blank')
      createScenario(mode, activeId, name.trim() || fallback)
    }
    reset()
    onClose()
    onDone?.()
  }

  return (
    <Sheet open={open} onClose={close} title={t('scenarios.new')}
      footer={<><Button variant="ghost" onClick={close}>{t('common.cancel')}</Button><Button variant="primary" onClick={submit} disabled={!canCreate}>{mode === 'file' ? t('scenarios.import') : t('scenarios.create')}</Button></>}>
      <div className="space-y-2">
        {modes.map((m) => (
          <button key={m.v} type="button"
            onClick={() => {
              if (m.v === 'wizard') { close(); onDone?.(); openWizard(); return }
              setMode(m.v); if (m.v === 'file' && !file) input.current?.click()
            }}
            className={cx('w-full flex gap-3 rounded-2xl border p-3.5 text-start transition',
              mode === m.v ? 'border-ember-500/60 bg-ember-500/[0.08]' : 'border-fg/[0.07] hover:bg-fg/[0.03]')}>
            <m.icon className={cx('mt-0.5 size-5 shrink-0', mode === m.v ? 'text-ember-400' : 'text-ink-400')} />
            <span>
              <span className="block text-sm font-medium">{m.title}{m.v === 'fork' && <span className="ms-2 text-xs uppercase tracking-wider text-ember-300">{t('scenarios.recommended')}</span>}</span>
              <span className="mt-0.5 block text-sm text-ink-400">{m.desc}</span>
            </span>
          </button>
        ))}
      </div>
      <input ref={input} type="file" accept=".json,application/json" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />

      {mode === 'file' && (
        <div className="mt-4 space-y-3">
          {error && <p className="rounded-xl bg-critical/10 border border-critical/30 px-3 py-2 text-sm text-red-300">{error}</p>}
          {!file ? (
            <Button className="w-full" onClick={() => input.current?.click()}><FileUp className="size-4" />{t('scenarios.choose_file')}</Button>
          ) : (
            <div className="rounded-2xl border border-fg/[0.07] p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="truncate text-sm text-ink-400">{file.fileName}</span>
                <button type="button" className="text-sm text-ember-300 hover:underline" onClick={() => input.current?.click()}>{t('scenarios.change_file')}</button>
              </div>
              <ul className="space-y-1">
                {file.ws.scenarios.map((s) => (
                  <li key={s.id}>
                    <label className={cx('flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition', pick === s.id ? 'bg-fg/[0.07]' : 'hover:bg-fg/[0.03]')}>
                      <input type="radio" name="pick" className="accent-[#e76624]" checked={pick === s.id} onChange={() => setPick(s.id)} />
                      <span className="size-2 rounded-full" style={{ background: s.color }} />
                      <span className="min-w-0 flex-1 truncate">{s.name}</span>
                      {s.parentId && <span className="text-xs text-ink-500">{t('scenarios.fork_standalone')}</span>}
                    </label>
                  </li>
                ))}
                {file.ws.scenarios.length > 1 && (
                  <li>
                    <label className={cx('flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition', pick === '*' ? 'bg-fg/[0.07]' : 'hover:bg-fg/[0.03]')}>
                      <input type="radio" name="pick" className="accent-[#e76624]" checked={pick === '*'} onChange={() => setPick('*')} />
                      <span className="flex-1">{t('scenarios.import_all', { count: file.ws.scenarios.length })} <span className="text-ink-500">{t('scenarios.import_all_note')}</span></span>
                    </label>
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}

      {(mode !== 'file' || (file && pick !== '*')) && (
        <Field label={t('scenarios.field.name')} className="mt-4" info={t('scenarios.field.name_info')}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)}
            placeholder={mode === 'file' ? picked?.name ?? t('scenarios.default.imported') : t('scenarios.field.name_placeholder')}
            onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </Field>
      )}
    </Sheet>
  )
}

function EditScenarioSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const scenarios = useStore((s) => s.ws.scenarios)
  const s = scenarios.find((x) => x.id === id)
  const [confirmDelete, setConfirmDelete] = useState(false)
  if (!s) return null
  const parent = scenarios.find((p) => p.id === s.parentId)
  const children = scenarios.filter((c) => c.parentId === s.id)
  return (
    <Sheet open onClose={onClose} title={t('scenarios.settings')}
      footer={<Button variant="primary" onClick={onClose}><Check className="size-4" />{t('common.done')}</Button>}>
      <div className="space-y-4">
        <Field label={t('scenarios.field.name')} info={t('scenarios.field.name_info')}>
          <TextInput defaultValue={s.name} onBlur={(e) => e.target.value.trim() && patchScenario(id, { name: e.target.value.trim() })} />
        </Field>
        <Field label={t('scenarios.field.notes')} info={t('scenarios.field.notes_info')}>
          <textarea defaultValue={s.description} rows={2} onBlur={(e) => patchScenario(id, { description: e.target.value })}
            className="w-full rounded-xl bg-shade/25 border border-fg/[0.08] px-3 py-2.5 text-sm focus:border-ember-500/70" />
        </Field>
        <Field label={t('scenarios.field.color')} info={t('scenarios.field.color_info')}>
          <div className="flex flex-wrap gap-2">
            {SCENARIO_COLORS.map((c) => (
              <button key={c} type="button" onClick={() => patchScenario(id, { color: c })} title={c}
                className={cx('size-8 rounded-full transition', s.color === c ? 'ring-2 ring-ink-50 ring-offset-2 ring-offset-ink-850 scale-110' : 'hover:scale-105')}
                style={{ background: c }} />
            ))}
          </div>
        </Field>
        {parent && (
          <div className="rounded-2xl border border-fg/[0.07] p-3.5">
            {s.aiIdea && <p className="mb-2 text-sm text-ink-300"><AiBadge label={t('scenarios.ai_idea.label')} /> {t('scenarios.ai_idea.saved', { label: s.aiIdea.label })} {s.aiIdea.reason}</p>}
          <p className="text-sm">{rich(t('scenarios.inherits', { count: overrideCount(s) }), { slots: { parent: <b>{parent.name}</b> } })}</p>
            <p className="mt-1 text-sm text-ink-400">{t('scenarios.detach.info')}</p>
            <Button className="mt-3" onClick={() => { detachScenario(id); notify(t('scenarios.detach.done'), { undo: true }) }}><Unlink className="size-4" />{t('scenarios.detach.button')}</Button>
          </div>
        )}
        <div className="rounded-2xl border border-critical/25 bg-critical/[0.04] p-3.5">
          {!confirmDelete ? (
            <Button variant="danger" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" />{t('scenarios.delete.button')}</Button>
          ) : (
            <div>
              <p className="text-sm text-red-200">
                {t('scenarios.delete.confirm', { name: s.name })}{children.length > 0 && ` ${t('scenarios.delete.children', { count: children.length })}`}
              </p>
              <div className="mt-3 flex gap-2">
                <Button variant="danger" onClick={() => { const name = s.name; deleteScenario(id); onClose(); notify(t('scenarios.delete.done', { name }), { undo: true }) }}>{t('scenarios.delete.yes')}</Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  )
}
