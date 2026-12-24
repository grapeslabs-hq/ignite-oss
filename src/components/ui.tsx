import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { CalendarDays, Info, Link2, RotateCcw, Sparkles, X } from 'lucide-react'
import type { Currency, Origin } from '../engine/types.ts'
import { CURRENCIES, symbolOf } from '../engine/currency.ts'
import { monthNames } from '../engine/simulate.ts'
import { editText, formatTyping, parseTyped, separatorsFor } from '../lib/numberFormat.ts'
import { language, t } from '../i18n.ts'
import { num } from '../lib/format.ts'
import { currencyName } from '../lib/labels.ts'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** True around a shared plan this person may only look at: the inputs below are disabled. */
export const ReadOnly = createContext(false)

export function Card({
  title, subtitle, action, children, className, pad = true, inline = false,
}: {
  title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean
  /** A small action (one icon) that stays beside the title on phones instead of wrapping under it. */
  inline?: boolean
}) {
  return (
    <section className={cx('glass rounded-3xl', pad && 'p-4 sm:p-5', className)}>
      {(title || action) && (
        <header className={cx('flex items-start justify-between gap-3', !inline && 'flex-wrap', pad ? 'mb-4' : 'px-4 pt-4 sm:px-5 sm:pt-5 mb-3')}>
          <div className="min-w-0">
            {title && <h2 className="text-lg font-semibold tracking-tight text-ink-100">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-ink-400">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

export function Button({
  children, onClick, variant = 'subtle', size = 'md', className, type = 'button', disabled, title,
}: {
  children: ReactNode; onClick?: () => void; variant?: 'primary' | 'subtle' | 'ghost' | 'danger'
  /** `sm` beside text or in a row. A height in className would lose to the one here. */
  size?: 'sm' | 'md'
  className?: string; type?: 'button' | 'submit'; disabled?: boolean; title?: string
}) {
  return (
    <button
      type={type} onClick={onClick} disabled={disabled} title={title}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl pointer-coarse:min-h-11 text-sm font-medium transition active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none',
        size === 'sm' ? 'h-9 px-3' : 'h-10 px-3.5',
        variant === 'primary' && 'ember-btn text-white',
        variant === 'subtle' && 'bg-fg/[0.06] hover:bg-fg/[0.1] text-ink-100 border border-fg/[0.06]',
        variant === 'ghost' && 'hover:bg-fg/[0.06] text-ink-300 hover:text-ink-100',
        variant === 'danger' && 'bg-critical/15 hover:bg-critical/25 text-red-300 border border-critical/30',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function IconButton({ children, onClick, title, className, active }: { children: ReactNode; onClick?: () => void; title: string; className?: string; active?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} title={title} aria-label={title}
      className={cx('grid place-items-center size-9 pointer-coarse:size-11 rounded-xl text-ink-300 hover:text-ink-100 hover:bg-fg/[0.07] transition active:scale-95',
        active && 'bg-fg/[0.08] text-ink-100', className)}
    >
      {children}
    </button>
  )
}

export function Segmented<T extends string>({
  value, options, onChange, size = 'md', className, view = false,
}: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' | 'md'; className?: string
  /** Only changes what is shown (tabs), so it works on a plan that may only be looked at. */
  view?: boolean
}) {
  const id = useId()
  const off = useContext(ReadOnly) && !view
  return (
    <div className={cx('relative inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl bg-shade/30 p-1 border border-fg/[0.06]', className)}>
      {options.map((o) => (
        <button
          key={o.value} type="button" onClick={() => onChange(o.value)} disabled={off}
          className={cx('relative z-10 flex-1 rounded-lg font-medium transition-colors whitespace-nowrap',
            size === 'sm' ? 'px-2.5 h-7 pointer-coarse:h-10 text-sm' : 'px-2.5 sm:px-3.5 h-8 pointer-coarse:h-11 text-sm',
            value === o.value ? 'text-ink-50' : 'text-ink-400 enabled:hover:text-ink-200 disabled:opacity-50')}
        >
          {value === o.value && (
            <motion.span layoutId={`seg-${id}`} className="absolute inset-0 -z-10 rounded-lg bg-fg/[0.11] shadow-sm" transition={{ type: 'spring', bounce: 0.2, duration: 0.4 }} />
          )}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  const off = useContext(ReadOnly)
  return (
    <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
      <button
        type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} disabled={off}
        className={cx('relative h-6 w-10 rounded-full transition-colors disabled:opacity-60 pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:-inset-y-3', checked ? 'bg-ember-500' : 'bg-ink-600')}
      >
        <motion.span layout transition={{ type: 'spring', stiffness: 600, damping: 35 }}
          className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow', checked ? 'end-0.5' : 'start-0.5')} />
      </button>
      {label && <span className="text-sm text-ink-200">{label}</span>}
    </label>
  )
}

export function OriginBadge({ origin, onReset }: { origin: Origin; onReset?: () => void }) {
  const off = useContext(ReadOnly)
  if (origin === 'own') return null
  if (origin === 'inherited')
    return (
      <span title={t('ui.origin.inherited_title')} className="inline-flex items-center gap-1 text-xs uppercase tracking-wider text-ink-400">
        <Link2 className="size-3" /> {t('ui.origin.inherited')}
      </span>
    )
  return (
    <button type="button" onClick={onReset} disabled={off} title={t('ui.origin.reset_title')}
      className="inline-flex items-center gap-1 rounded-full bg-ember-500/15 px-1.5 py-0.5 pointer-coarse:px-2.5 pointer-coarse:py-2 text-xs uppercase tracking-wider text-ember-300 hover:bg-ember-500/25">
      <RotateCcw className="size-3" /> {t('ui.origin.override')}
    </button>
  )
}

/** Small "i" icon with a one-sentence explanation, shown on hover, focus or tap. */
export function InfoTip({ text, className }: { text: ReactNode; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null)

  useLayoutEffect(() => {
    if (!open || !ref.current || !tip.current) return
    const r = ref.current.getBoundingClientRect()
    const tb = tip.current.getBoundingClientRect()
    const margin = 8
    const left = Math.min(Math.max(margin, r.left + r.width / 2 - tb.width / 2), window.innerWidth - tb.width - margin)
    const below = r.top - tb.height - 8 < margin
    setPos({ left, top: below ? r.bottom + 8 : r.top - tb.height - 8, below })
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    // Tap anywhere else to dismiss (mobile Safari doesn't focus buttons, so blur alone isn't enough).
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close)
      document.removeEventListener('pointerdown', outside)
    }
  }, [open])

  return (
    <>
      <button
        ref={ref} type="button" aria-label={t('ui.info_tip.label')}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true) }}
        className={cx('relative inline-grid size-4 shrink-0 place-items-center rounded-full text-ink-500 hover:text-ink-200 focus-visible:text-ink-200 transition pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5', className)}
      >
        <Info className="size-3.5" />
      </button>
      {open && createPortal(
        <div ref={tip} role="tooltip"
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
          className="pointer-events-none fixed z-[60] max-w-[min(18rem,calc(100vw-16px))] rounded-xl border border-fg/10 bg-ink-800/95 px-3 py-2 text-sm leading-relaxed text-ink-100 shadow-2xl backdrop-blur-md">
          {text}
        </div>,
        // Inside a <ui-dialog> (top layer) the tip goes into it, else it would sit under the dialog.
        ref.current?.closest('ui-dialog') ?? document.body,
      )}
    </>
  )
}

export function Field({ label, hint, info, origin, onReset, children, className }: {
  label: ReactNode; hint?: ReactNode; info?: ReactNode; origin?: Origin; onReset?: () => void; children: ReactNode; className?: string
}) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-ink-300">
          <span className="truncate">{label}</span>
          {info && <InfoTip text={info} />}
        </span>
        {origin && <OriginBadge origin={origin} onReset={onReset} />}
      </div>
      {children}
      {hint && <p className="mt-1 text-sm text-ink-400">{hint}</p>}
    </div>
  )
}

const inputBase =
  'w-full h-11 rounded-xl bg-shade/25 border border-fg/[0.08] px-3 text-base text-ink-100 placeholder:text-ink-500 transition focus:border-ember-500/70 focus:bg-shade/35 focus:ring-4 focus:ring-ember-500/10 tnum disabled:opacity-70 disabled:cursor-default'

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const off = useContext(ReadOnly)
  return <input {...props} disabled={off || props.disabled} className={cx(inputBase, props.className)} />
}

/** Numeric input that formats with separators when not focused and commits on blur/enter. */
export function NumberInput({
  value, onChange, prefix, suffix, decimals = 0, scale = 1, min, className, inherited, grouping = true,
}: {
  value: number; onChange: (v: number) => void; prefix?: string; suffix?: string; decimals?: number
  /** Display multiplier, e.g. 100 for percentages. */
  scale?: number; min?: number; className?: string; inherited?: boolean; grouping?: boolean
}) {
  const shown = value * scale
  const fmt = (v: number) => num(v, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping })
  const off = useContext(ReadOnly)
  const [draft, setDraft] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const caret = useRef<number | null>(null)
  useEffect(() => setDraft(null), [value])
  // After a live reformat, put the caret back where the user was typing.
  useLayoutEffect(() => {
    if (caret.current !== null && ref.current && document.activeElement === ref.current) ref.current.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [draft])
  const commit = () => {
    if (draft === null) return
    const n = parseTyped(draft, separatorsFor(language()))
    if (!Number.isNaN(n)) onChange(Math.max(min ?? -Infinity, n) / scale)
    setDraft(null)
  }
  return (
    <div className={cx('relative', className)}>
      {prefix && <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-sm text-ink-400">{prefix}</span>}
      <input
        ref={ref}
        disabled={off}
        inputMode="decimal"
        value={draft ?? fmt(Math.round(shown * 10 ** decimals) / 10 ** decimals)}
        onFocus={(e) => {
          const text = editText(Math.round(shown * 10 ** decimals) / 10 ** decimals, decimals, grouping, separatorsFor(language()))
          const el = e.target
          // Swap to the editable text and select it right away, so whatever is typed next replaces it
          // (React keeps the selection because the re-rendered value is identical).
          el.value = text
          el.select()
          setDraft(text)
          // Some mobile browsers drop a selection made during focus; retry once if nothing was typed yet.
          requestAnimationFrame(() => { if (el.value === text && el.selectionStart === el.selectionEnd) el.select() })
        }}
        onChange={(e) => {
          // Format while typing, so long numbers stay readable (1,234,567), not only after leaving the box.
          const f = formatTyping(e.target.value, e.target.selectionStart ?? e.target.value.length, { decimals, grouping, negative: (min ?? 0) < 0, separators: separatorsFor(language()) })
          caret.current = f.caret
          setDraft(f.text)
        }}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className={cx(inputBase, prefix && 'ps-10', suffix && 'pe-10', inherited && 'text-ink-300')}
      />
      {suffix && <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-sm text-ink-400">{suffix}</span>}
    </div>
  )
}

export function Select<T extends string>({ value, onChange, options, className }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string
}) {
  const off = useContext(ReadOnly)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)} disabled={off}
      className={cx(inputBase, 'select-arrow pe-8', className)}>
      {options.map((o) => <option key={o.value} value={o.value} className="bg-ink-800">{o.label}</option>)}
    </select>
  )
}

/** Month/year picker that works the same everywhere (Safari has no <input type=month>). */
/**
 * A month as two selects, month then year. With `allowEmpty`, "no month" is one button showing `emptyLabel` (two boxes
 * both reading "Plan start" looked like two different things); pressing it picks `pickDefault` (or next month) to edit,
 * and the × beside the selects goes back to empty.
 */
export function MonthInput({ value, onChange, allowEmpty, emptyLabel = '—', pickDefault }: {
  value?: string; onChange: (v: string | undefined) => void; allowEmpty?: boolean; emptyLabel?: string; pickDefault?: string
}) {
  const off = useContext(ReadOnly)
  const [y, m] = value ? value.split('-').map(Number) : [undefined, undefined]
  const now = new Date()
  const thisYear = now.getFullYear()
  const years = Array.from({ length: 80 }, (_, i) => thisYear - 5 + i)
  const set = (ny: number, nm: number) => onChange(`${ny}-${String(nm).padStart(2, '0')}`)
  if (allowEmpty && !value) {
    const next = now.getMonth() === 11 ? `${thisYear + 1}-01` : `${thisYear}-${String(now.getMonth() + 2).padStart(2, '0')}`
    return (
      <button type="button" onClick={() => onChange(pickDefault ?? next)} disabled={off} title={t('ui.month.pick')}
        className={cx(inputBase, 'flex items-center justify-between gap-2 text-start hover:border-fg/20')}>
        <span className="truncate text-ink-200">{emptyLabel}</span>
        <CalendarDays className="size-4 shrink-0 text-ink-400" />
      </button>
    )
  }
  return (
    <div className="flex gap-1.5">
      <select aria-label={t('ui.month.month')} title={t('ui.month.month')} disabled={off} value={m ?? ''} onChange={(e) => set(y ?? thisYear + 1, Number(e.target.value))}
        className={cx(inputBase, 'min-w-0 appearance-none px-1 sm:px-2 text-center flex-[1.1]')}>
        {monthNames().map((mm, i) => <option key={mm} value={i + 1} className="bg-ink-800">{mm}</option>)}
      </select>
      <select aria-label={t('ui.month.year')} title={t('ui.month.year')} disabled={off} value={y ?? ''} onChange={(e) => set(Number(e.target.value), m ?? 1)}
        className={cx(inputBase, 'min-w-0 appearance-none px-1 sm:px-2 text-center flex-[1.3]')}>
        {years.map((yy) => <option key={yy} value={yy} className="bg-ink-800">{yy}</option>)}
      </select>
      {allowEmpty && !off && (
        <button type="button" onClick={() => onChange(undefined)} title={t('ui.month.clear', { label: emptyLabel })} aria-label={t('ui.month.clear', { label: emptyLabel })}
          className="relative grid w-8 shrink-0 place-items-center rounded-xl text-ink-400 transition hover:bg-fg/10 hover:text-ink-100 max-sm:w-6 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:inset-y-0">
          <X className="size-4" />
        </button>
      )}
    </div>
  )
}

// The open dialogs, innermost last: only that one answers Tab and Escape (a sheet opened from a sheet closes alone).
const dialogs: HTMLElement[] = []
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0)

/**
 * The keyboard behaviour of the set-up wizard's full-screen page (dialogs are <ui-dialog>, see Sheet, which does this
 * itself): while `open`, focus moves into
 * `ref` (its first field, else its first control), Tab and Shift+Tab stay inside, Escape calls `onEscape`, and on closing
 * focus returns to what had it before.
 */
export function useDialog(ref: React.RefObject<HTMLElement | null>, open: boolean, onEscape: () => void) {
  const escape = useRef(onEscape)
  escape.current = onEscape
  useEffect(() => {
    if (!open) return
    const before = document.activeElement as HTMLElement | null
    let el: HTMLElement | null = null
    const enter = () => {
      el = ref.current
      if (!el) return false
      dialogs.push(el)
      if (!el.contains(document.activeElement)) {
        const all = focusables(el)
        ;(all.find((x) => x.matches('input, select, textarea')) ?? all[0])?.focus()
      }
      return true
    }
    const frame = enter() ? 0 : requestAnimationFrame(enter)
    const onKey = (e: KeyboardEvent) => {
      if (!el || dialogs[dialogs.length - 1] !== el) return
      if (document.documentElement.classList.contains('ui-dialog-open')) return // a <ui-dialog> (Sheet) is above it
      if (e.key === 'Escape') { e.preventDefault(); escape.current(); return }
      if (e.key !== 'Tab') return
      const all = focusables(el)
      if (!all.length) { e.preventDefault(); return }
      const first = all[0], last = all[all.length - 1]
      if (!el.contains(document.activeElement)) { e.preventDefault(); first.focus() }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
      const i = el ? dialogs.lastIndexOf(el) : -1
      if (i >= 0) dialogs.splice(i, 1)
      if (before?.isConnected) before.focus()
    }
  }, [open, ref])
}

/**
 * Every dialog of Ignite is the shared <ui-dialog> (public/ui/dialog.js;
 * plugins/gl/reference/ux.md, "Account and Settings"): a native modal dialog in the top layer, so one opened from another
 * (Settings, then a confirmation) stacks above it. It draws the frame (heading, Close, Escape, backdrop click, focus in
 * and back, scroll lock, full screen on phones); the children are Ignite's own and stay React's. `footer` becomes its
 * sticky footer. `open` is the element's property (React 19 assigns it); `onClose` runs once it has closed, and when the
 * owner keeps it open (a busy confirmation) it opens again.
 */
export function Sheet({ open, onClose, onOpen, title, children, footer, id, size }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode
  /** The element id, for a <ui-settings for="..."> that opens it. */
  id?: string
  /** "wide" (760px instead of 560px on wide screens): Settings only. */
  size?: 'wide'
  /** It was opened from outside React (by <ui-settings>). */
  onOpen?: () => void
}) {
  const box = useRef<HTMLElement>(null)
  const latest = useRef({ open, onClose, onOpen })
  latest.current = { open, onClose, onOpen }
  useEffect(() => {
    const el = box.current as (HTMLElement & { isOpen?: boolean }) | null
    if (!el) return
    let timer = 0
    const closed = (e: Event) => {
      if (e.target !== el) return // a dialog opened from this one closed
      latest.current.onClose()
      timer = window.setTimeout(() => { if (latest.current.open && el.isConnected && !el.isOpen) el.setAttribute('open', '') })
    }
    const opened = (e: Event) => { if (e.target === el && !latest.current.open) latest.current.onOpen?.() }
    el.addEventListener('ui-dialog-close', closed)
    el.addEventListener('ui-dialog-open', opened)
    return () => {
      clearTimeout(timer)
      el.removeEventListener('ui-dialog-close', closed)
      el.removeEventListener('ui-dialog-open', opened)
    }
  }, [])
  return (
    <ui-dialog ref={box} id={id} size={size} heading={title} open={open}>
      {children}
      {footer && <div data-ui-dialog-footer="">{footer}</div>}
    </ui-dialog>
  )
}

export function Stat({ label, value, sub, tone, icon }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warning' | 'critical'; icon?: ReactNode }) {
  return (
    <div className="glass rounded-2xl p-3.5 sm:p-4 min-w-0">
      <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-ink-400">
        {icon}{label}
      </div>
      <div className={cx('mt-1.5 font-display text-2xl sm:text-[28px] leading-none tnum tracking-tight truncate',
        tone === 'good' && 'text-emerald-300', tone === 'warning' && 'text-amber-300', tone === 'critical' && 'text-red-300')}>
        {value}
      </div>
      {sub && <div className="mt-1.5 text-sm text-ink-400 truncate">{sub}</div>}
    </div>
  )
}

/** Compact currency dropdown (ISO code), used next to every amount. */
export function CurrencySelect({ value, onChange, className, title = t('ui.currency.title'), short }: {
  value: Currency; onChange: (c: Currency) => void; className?: string; title?: string
  /** Codes only, for narrow places where "SGD · Singapore dollar" would be cut to "SGD ·". */
  short?: boolean
}) {
  const off = useContext(ReadOnly)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Currency)} title={title} aria-label={title} disabled={off}
      className={cx('h-11 shrink-0 select-arrow rounded-xl border border-fg/[0.08] bg-shade/25 ps-2.5 pe-7 text-sm font-medium text-ink-100 transition focus:border-ember-500/70 focus:ring-4 focus:ring-ember-500/10', className)}>
      {CURRENCIES.map((c) => <option key={c} value={c} className="bg-ink-800">{short ? c : `${c} · ${currencyName(c)}`}</option>)}
    </select>
  )
}

/** Amount + currency in one control. */
export function MoneyInput({ value, currency, onChange, onCurrency, className, inherited, min = 0 }: {
  value: number; currency: Currency; onChange: (v: number) => void; onCurrency: (c: Currency) => void
  className?: string; inherited?: boolean; min?: number
}) {
  return (
    <div className={cx('flex min-w-0 gap-1.5', className)}>
      <NumberInput value={value} onChange={onChange} prefix={symbolOf(currency).trim()} min={min} inherited={inherited} className="min-w-0 flex-1" />
      <CurrencySelect value={currency} onChange={onCurrency} short className="w-[4.6rem]" />
    </div>
  )
}

/** Marks content that an AI model contributed to. The numbers next to it are still Ignite's own measurement. */
export function AiBadge({ label = t('ui.ai_badge.label'), title, className }: { label?: string; title?: string; className?: string }) {
  return (
    <span title={title ?? t('ui.ai_badge.title')}
      className={cx('inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-1.5 py-0.5 align-middle text-xs font-medium leading-none text-sky-300', className)}>
      <Sparkles className="size-2.5" />{label}
    </span>
  )
}
