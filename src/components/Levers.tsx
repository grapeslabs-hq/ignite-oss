import { useState } from 'react'
import { Bot, ChevronDown, GitBranch, Lightbulb, Loader2 } from 'lucide-react'
import type { Resolved, Scenario } from '../engine/types.ts'
import type { Lever, ScenarioPatch } from '../engine/stress.ts'
import { useInsights } from '../state/stress.ts'
import { useAiLevers } from '../state/aiLevers.ts'
import { useStore } from '../state/store.ts'
import { AiLeversConsent } from './AiLevers.tsx'
import { forkWithPatch } from '../state/forks.ts'
import { formatDate, pct } from '../lib/format.ts'
import { t } from '../i18n.ts'
import { AiBadge, Button, Card, cx } from './ui.tsx'
import { TornadoChart } from './charts.tsx'
import { useViewOnly } from '../state/store.ts'

/** Open unless this browser closed it before: a convenience of the screen, so it stays out of the plan. */
const CLOSED_KEY = 'ignite-levers-closed'
const wasClosed = () => { try { return localStorage.getItem(CLOSED_KEY) === '1' } catch { return false } }
const rememberClosed = (closed: boolean) => {
  try { if (closed) localStorage.setItem(CLOSED_KEY, '1'); else localStorage.removeItem(CLOSED_KEY) } catch { /* private mode: lasts until the page closes */ }
}

/** "What would help most": measured changes ranked by gain, each one click from a what-if or a saved fork. */
export function LeversCard({ r, fragile, trying, onTry }: {
  r: Resolved; fragile: boolean; trying?: string; onTry: (patch: ScenarioPatch, label: string, ai?: Scenario['aiIdea']) => void
}) {
  const [open, setOpen] = useState(() => !wasClosed())
  const toggle = () => { setOpen(!open); rememberClosed(open) }
  const ins = useInsights(r, open)
  const res = ins.result
  const ai = useStore((s) => s.ai)
  const aiL = useAiLevers(r)
  const [consent, setConsent] = useState(false)
  const aiRows = aiL.entry?.rows ?? []
  // Built-in and AI ideas sort together by measured gain: a weak idea sinks, a strong one rises on merit.
  const all = res ? [...res.levers, ...aiRows].sort((x, y) => y.delta - x.delta).slice(0, 10) : []
  const viewOnly = useViewOnly()
  const rows = all
  const aiIdea = (l: Lever) => (l.ai && aiL.entry ? { label: l.label, reason: l.detail, createdAt: aiL.entry.createdAt } : undefined)
  const fork = (l: Lever) => forkWithPatch(r, l.patch, `${r.scenario.name} · ${l.label}`, aiIdea(l))
  return (
    <Card inline title={<span className="flex items-center gap-2"><Lightbulb className="size-4 text-ember-400" />{t('levers.title')}</span>}
      subtitle={fragile ? t('levers.subtitle_fragile', { line: pct(0.85, 0) }) : t('levers.subtitle_robust')}
      action={<button type="button" onClick={toggle} aria-expanded={open} className="text-ink-400 hover:text-ink-100 pointer-coarse:p-3 pointer-coarse:-m-3" aria-label={open ? t('levers.collapse') : t('levers.expand')}>
        <ChevronDown className={cx('size-5 transition', open && 'rotate-180')} /></button>}>
      {open && (
        <>
          {/* The first run holds the place of its result, so the page below moves less; a later one keeps the old rows, dimmed. */}
          {(!res || ins.stale) && <p role="status" className={cx('flex items-center gap-2 text-sm text-ink-300', res ? 'mb-3' : 'min-h-40 justify-center')}><Loader2 className="size-4 animate-spin" />{t('levers.testing')}</p>}
          {res && (
            <div className={cx('transition-opacity', ins.stale && 'opacity-60')}>
              <div className="overflow-x-auto">
                <table className="w-full text-base max-sm:block sm:min-w-[34rem]">
                  {/* Phones: each change is a block (what, then its effect and the buttons), so "Try it" is never off the screen. */}
                  <thead className="max-sm:hidden">
                    <tr className="text-sm text-ink-400 [&>th]:text-start">
                      <th className="py-1.5 pe-3 font-medium">{t('levers.col.change')}</th><th className="px-3 font-medium">{t('levers.col.success')}</th><th className="px-3 font-medium">{t('levers.col.lasts')}</th><th />
                    </tr>
                  </thead>
                  <tbody className="max-sm:block divide-y divide-fg/[0.05]">
                    {rows.length === 0 && <tr><td colSpan={4} className="py-4 text-ink-400">{t('levers.none')}</td></tr>}
                    {rows.map((l) => (
                      <tr key={l.id} className={cx('max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:justify-between max-sm:py-3', l.little && 'text-ink-500')}>
                        <td className="py-2.5 pe-3 max-sm:w-full max-sm:p-0">
                          <div className={cx(!l.little && 'text-ink-100')}>{l.label}{l.ai && <AiBadge label={t('levers.ai_idea')} className="ms-2" title={t('levers.ai_idea_title')} />}</div>
                          <div className="text-sm text-ink-400">{l.little ? t('levers.little', { detail: l.detail }) : l.detail}</div>
                        </td>
                        <td className="px-3 tnum whitespace-nowrap max-sm:px-0"><span className="me-1.5 text-sm text-ink-400 sm:hidden">{t('levers.col.success')}</span>{pct(res.base.success, 0)} → <b className={cx(!l.little && l.delta > 0 && 'text-emerald-300')}>{pct(l.success, 0)}</b></td>
                        <td className="px-3 whitespace-nowrap max-sm:hidden">{l.lasts}</td>
                        <td className="whitespace-nowrap py-2 text-end">
                          <Button variant={trying === l.label ? 'primary' : 'subtle'} size="sm" onClick={() => onTry(l.patch, l.label, aiIdea(l))}>{t('levers.try')}</Button>
                          {!viewOnly && <Button variant="ghost" size="sm" className="ms-1" title={t('levers.save_title')} onClick={() => fork(l)}><GitBranch className="size-3.5" /><span className="hidden sm:inline">{t('common.save')}</span></Button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {aiL.entry && (
                <div className={cx('mt-3 text-sm text-ink-400', aiL.stale && 'opacity-70')}>
                  {t('levers.ai_from', { date: formatDate(aiL.entry.createdAt, { day: 'numeric', month: 'short' }) })}
                  {aiL.entry.dropped > 0 && ` ${t('levers.ai_dropped', { count: aiL.entry.dropped })}`}
                  {aiL.stale && ` ${t('levers.ai_stale')}`}
                </div>
              )}
              {!!aiL.entry?.notes.length && (
                <div className="mt-3 rounded-xl bg-fg/[0.04] p-3">
                  <p className="flex items-center gap-2 text-sm font-medium text-ink-200">{t('levers.notes_title')} <AiBadge title={t('levers.notes_badge_title')} /></p>
                  <ul className="mt-1.5 list-disc space-y-1 ps-4 text-sm text-ink-300">{aiL.entry.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                  <p className="mt-1.5 text-sm text-ink-400">{t('levers.notes_hint')}</p>
                </div>
              )}
              {ai && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button variant="subtle" size="sm" onClick={() => setConsent(true)}><Bot className="size-3.5" />{aiL.entry ? t('levers.ask_ai_again') : t('levers.ask_ai')}</Button>
                  <span className="text-sm text-ink-400">{t('levers.ai_hint')}</span>
                </div>
              )}
              <div className="mt-5 border-t border-fg/[0.06] pt-4">
                <h4 className="mb-2 text-base font-semibold">{t('levers.depends_on')}</h4>
                <TornadoChart base={res.tornado.base} rows={res.tornado.rows} />
              </div>
            </div>
          )}
        </>
      )}
      {consent && res && <AiLeversConsent r={r} builtIn={res.levers} base={res.base} onClose={() => setConsent(false)} ask={(opts, signal) => aiL.ask(res.levers, res.base, opts, signal)} />}
    </Card>
  )
}
