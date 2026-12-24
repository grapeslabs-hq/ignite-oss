import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import cashFlows from '../assets/landing/cash-flows.webp'
import holdings from '../assets/landing/holdings.webp'
import compare from '../assets/landing/compare.webp'
import track from '../assets/landing/track.webp'
import { cx } from './ui.tsx'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { BranchScene, FinderScene, GuardrailsScene, LeversScene, RiskScene, SCENE_H, SCENE_W, StressScene } from './LandingScenes.tsx'

const DURATION = 7000

/** The four steps most people take through the app. The tour is grouped by them. */
const PHASES = ['describe', 'test', 'decide', 'follow'] as const
type Phase = (typeof PHASES)[number]

interface Slide {
  id: string
  phase: Phase
  /** A real screenshot where there is a real screen to show, an animated scene for what a still cannot (a replay, a rule at work). */
  art: { kind: 'scene'; Scene: ComponentType } | { kind: 'shot'; src: string }
}

// The screenshots show a fictional plan (a 41-year-old with S$3.7M, a salary until the end of 2029); keep the numbers in the
// copy below consistent with them. They are 1800x1125 and are retaken whenever a screen changes noticeably.
// Each slide's texts are landing.slide.<id>.tab, .path (the fake address bar), .title, .text and, for a screenshot, .alt.
const SLIDES: Slide[] = [
  { id: 'plan', phase: 'describe', art: { kind: 'shot', src: cashFlows } },
  { id: 'holdings', phase: 'describe', art: { kind: 'shot', src: holdings } },
  { id: 'risk', phase: 'test', art: { kind: 'scene', Scene: RiskScene } },
  { id: 'rules', phase: 'test', art: { kind: 'scene', Scene: GuardrailsScene } },
  { id: 'stress', phase: 'test', art: { kind: 'scene', Scene: StressScene } },
  { id: 'finder', phase: 'decide', art: { kind: 'scene', Scene: FinderScene } },
  { id: 'levers', phase: 'decide', art: { kind: 'scene', Scene: LeversScene } },
  { id: 'scenarios', phase: 'follow', art: { kind: 'scene', Scene: BranchScene } },
  { id: 'compare', phase: 'follow', art: { kind: 'shot', src: compare } },
  { id: 'track', phase: 'follow', art: { kind: 'shot', src: track } },
]

const SHOTS = SLIDES.flatMap((s) => (s.art.kind === 'shot' ? [s.art.src] : []))

/** A browser window around a screenshot or a scene: dark in both schemes, like the app in the screenshots (scheme-dark). */
export function Frame({ path, children, className }: { path: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx('scheme-dark overflow-hidden rounded-2xl border border-fg/10 bg-ink-900 shadow-[0_30px_80px_-20px_rgb(9_8_15/0.55)] ring-1 ring-fg/[0.04]', className)}>
      <div className="flex items-center gap-3 border-b border-fg/[0.06] bg-ink-850 px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden><i className="size-2.5 rounded-full bg-fg/15" /><i className="size-2.5 rounded-full bg-fg/15" /><i className="size-2.5 rounded-full bg-fg/15" /></span>
        <span className="mx-auto flex h-6 w-full max-w-xs items-center justify-center rounded-md bg-shade/30 text-[11px] text-ink-400">ignite / {path}</span>
        <span className="w-10" aria-hidden />
      </div>
      {children}
    </div>
  )
}

export function LandingShowcase() {
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState(1)
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const [visible, setVisible] = useState(false)
  const reduced = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const elapsed = useRef(0)
  const n = SLIDES.length
  const slide = SLIDES[index]
  const playing = !hover && !focused && visible && !reduced

  const go = (i: number) => { setDir(i >= index ? 1 : -1); setIndex((i + n) % n) }

  // Autoplay only while the section is on screen and not hovered or focused. Progress is written straight to a CSS variable.
  // The screenshots are fetched as soon as the section is near, so a slide never appears half drawn.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { SHOTS.forEach((src) => { new Image().src = src }); near.disconnect() } }, { rootMargin: '600px' })
    near.observe(el)
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 })
    io.observe(el)
    return () => { near.disconnect(); io.disconnect() }
  }, [])
  useEffect(() => { elapsed.current = 0; root.current?.style.setProperty('--p', '0') }, [index])
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const tick = (t: number) => {
      elapsed.current += t - last
      last = t
      const p = Math.min(1, elapsed.current / DURATION)
      root.current?.style.setProperty('--p', String(p))
      if (p >= 1) { setDir(1); setIndex((i) => (i + 1) % n) } else raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, index, n])

  // The arrow keys walk through every feature, across the steps: the focus follows to the feature now open.
  const tabs = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    moveFocus.current = true
    go(index + step)
  }
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [index])

  const phase = PHASES.indexOf(slide.phase)
  const arrow = 'grid size-10 place-items-center rounded-full border border-fg/10 text-ink-300 transition hover:border-fg/25 hover:text-ink-50'

  return (
    // Inside the landing page's #features section (Landing.tsx), in the column beside the sign-in card. One layout for
    // every width: the four steps, the open step's features, the stage as wide as the column, and what it shows. Sizes follow
    // the column (@container), not the screen: beside the card it is narrower than on a tablet.
    <div ref={root} role="group" aria-label={t('landing.showcase.label')}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setFocused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}
      className="@container relative pb-8">
      <div className="max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-ember-300">{t('landing.showcase.eyebrow')}</p>
        <h2 className="mt-3 font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl">
          {rich(t('landing.showcase.title'), { em: 'ember-text italic' })}
        </h2>
        <p className="mt-4 text-base text-ink-300">{t('landing.showcase.text')}</p>
      </div>

      {/* the four steps: each line fills up as its features are shown */}
      <div className="mt-8 grid grid-cols-4 gap-2 @xl:gap-4">
        {PHASES.map((name, i) => {
          const first = SLIDES.findIndex((s) => s.phase === name)
          const count = SLIDES.filter((s) => s.phase === name).length
          const active = i === phase
          return (
            <button key={name} type="button" aria-pressed={active} onClick={() => go(first)} className="group min-w-0 rounded-lg pb-1 text-start">
              <span className="block h-0.5 overflow-hidden rounded-full bg-fg/10">
                <span className="block h-full w-full origin-left bg-gradient-to-r from-amber-300 to-ember-500 rtl:origin-right"
                  style={{ transform: active ? `scaleX(calc((${index - first} + var(--p, 0)) / ${count}))` : `scaleX(${i < phase ? 1 : 0})` }} />
              </span>
              <span className="mt-3 flex items-baseline gap-2.5">
                <span className={cx('hidden font-display text-sm tnum @xl:inline', active ? 'text-ember-300' : 'text-ink-500')} aria-hidden>{String(i + 1).padStart(2, '0')}</span>
                <span className={cx('min-w-0 break-words text-xs font-medium transition-colors @sm:text-sm @xl:text-base', active ? 'text-ink-50' : 'text-ink-400 group-hover:text-ink-100')}>{t(`landing.phase.${name}`)}</span>
              </span>
            </button>
          )
        })}
      </div>

      {/* the open step's features; the other steps' lie hidden in the same cell, so its height never changes */}
      <div ref={tabs} className="mt-4 grid">
        {PHASES.map((name) => (
          <div key={name} role="tablist" aria-label={t(`landing.phase.${name}`)} onKeyDown={onKey}
            className={cx('col-start-1 row-start-1 flex flex-wrap content-start gap-2', name !== slide.phase && 'invisible')}>
            {SLIDES.map((s, i) => s.phase === name && (
              <button key={s.id} type="button" role="tab" aria-selected={i === index} aria-controls="landing-stage" tabIndex={i === index ? 0 : -1} onClick={() => go(i)}
                className={cx('flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm transition-colors', i === index ? 'border-ember-500/50 bg-ember-500/10 text-ember-200' : 'border-fg/10 text-ink-300 hover:border-fg/25 hover:text-ink-50')}>
                {t(`landing.slide.${s.id}.tab`)}
              </button>
            ))}
          </div>
        ))}
      </div>

      {/* the stage */}
      <div id="landing-stage" role="tabpanel" aria-label={t(`landing.slide.${slide.id}.tab`)} className="relative mt-5">
        <div className="pointer-events-none absolute -inset-x-10 -inset-y-10 -z-10 opacity-80 blur-3xl"
          style={{ background: 'radial-gradient(60% 55% at 60% 40%, rgb(231 102 36 / 0.22), transparent 70%), radial-gradient(40% 40% at 10% 90%, rgb(152 135 239 / 0.16), transparent 70%)' }} />
        <Frame path={t(`landing.slide.${slide.id}.path`)}>
          <div className="relative aspect-[8/5] w-full overflow-hidden bg-ink-950">
            <AnimatePresence initial={false} custom={dir} mode="popLayout">
              <motion.div key={slide.id} custom={dir} className="absolute inset-0"
                variants={{ in: (d: number) => ({ opacity: 0, x: 40 * d, scale: 1.015 }), on: { opacity: 1, x: 0, scale: 1 }, out: (d: number) => ({ opacity: 0, x: -40 * d }) }}
                initial="in" animate="on" exit="out" transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}>
                {slide.art.kind === 'scene'
                  ? <Scaled><slide.art.Scene /></Scaled>
                  : <img src={slide.art.src} alt={t(`landing.slide.${slide.id}.alt`)} width={1800} height={1125} decoding="async" draggable={false} className="size-full select-none object-cover object-left-top" />}
              </motion.div>
            </AnimatePresence>
          </div>
        </Frame>
        <div className="mt-6 flex items-start gap-6">
          {/* every feature's words lie in the same cell, all but one hidden, so the page below never moves as they change */}
          <div className="grid min-w-0 flex-1" aria-live={playing ? 'off' : 'polite'}>
            {SLIDES.map((s, i) => (
              <div key={s.id} className={cx('col-start-1 row-start-1 grid content-start gap-x-8 gap-y-2 transition-opacity duration-300 @xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]', i === index ? 'opacity-100' : 'invisible opacity-0')}>
                <h3 className="font-display text-2xl leading-tight tracking-tight">{rich(t(`landing.slide.${s.id}.title`), { em: 'ember-text' })}</h3>
                <p className="text-sm leading-relaxed text-ink-300 @xl:pt-1">{t(`landing.slide.${s.id}.text`)}</p>
              </div>
            ))}
          </div>
          <div className="hidden shrink-0 gap-2 sm:flex">
            <button type="button" aria-label={t('common.previous')} onClick={() => go(index - 1)} className={arrow}><ArrowLeft className="size-4 rtl:-scale-x-100" /></button>
            <button type="button" aria-label={t('common.next')} onClick={() => go(index + 1)} className={arrow}><ArrowRight className="size-4 rtl:-scale-x-100" /></button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Draws a fixed-size scene and scales it to fit the stage width. */
function Scaled({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setScale(el.clientWidth / SCENE_W)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={box} className="absolute inset-0 overflow-hidden">
      <div style={{ width: SCENE_W, height: SCENE_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>{children}</div>
    </div>
  )
}
