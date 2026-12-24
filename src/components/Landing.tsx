import { useEffect, useRef, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Bot, Download, Globe, History, Lock, Receipt, Repeat, ShieldCheck, SlidersHorizontal, Smartphone, Table2, type LucideIcon } from 'lucide-react'
import overview from '../assets/landing/overview.webp'
import mobileOverview from '../assets/landing/mobile-overview.webp'
import mobileTrack from '../assets/landing/mobile-track.webp'
import mobileCompare from '../assets/landing/mobile-compare.webp'
import { displayName, logout, useStore } from '../state/store.ts'
import { landingFrame } from '../state/landing.ts'
import { Logo } from './Logo.tsx'
import { cx } from './ui.tsx'
import { Frame, LandingShowcase } from './LandingShowcase.tsx'
import { language, t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { pct } from '../lib/format.ts'

/**
 * The landing page: the top bar (<ui-topbar>), the hero, the card beside it, the sections in the order of the top bar's
 * links, the footer. Signed out, the card is the sign-in card; signed in (never entered, or at /about) it is the "Enter
 * Ignite" button; AuthScreen passes it in. Content only: nothing here comes from a user except the name in the top bar's
 * menu.
 */
export function Landing({ card }: { card: ReactNode }) {
  const user = useStore((s) => s.user)
  const frame = landingFrame(user && { name: displayName(user), enteredAt: user.enteredAt })
  const bar = useRef<HTMLElement>(null)
  // The top bar's Sign out: Ignite signs out with a JSON POST, so it handles the event.
  useEffect(() => {
    const el = bar.current
    const signOut = (e: Event) => { e.preventDefault(); void logout() }
    el?.addEventListener('ui-sign-out', signOut)
    return () => el?.removeEventListener('ui-sign-out', signOut)
  }, [])
  const labels: Record<string, string> = { features: t('landing.nav.features'), how: t('landing.nav.how'), data: t('landing.nav.data') }
  // The logo leads to the landing in this language when signed out, and to the app's address when signed in.
  const home = user || language() === 'en' ? '/' : `/${language()}/`
  return (
    <div className="relative overflow-x-clip">
      <header className="sticky top-0 z-40 border-b border-fg/[0.06] bg-ink-950/70 backdrop-blur-xl">
        <ui-topbar ref={bar} {...frame.topbar}>
          <a data-tpb="brand" href={home}><Logo /></a>
          <nav data-tpb="sections" aria-label={t('landing.nav.label')}>
            {frame.sections.map((id) => <a key={id} href={`#${id}`}>{labels[id]}</a>)}
          </nav>
        </ui-topbar>
      </header>
      <main className="ui-landing">
        <section className="ui-landing-hero"><Hero /></section>
        <aside className="ui-landing-signin" id="signin">{card}</aside>
        <div className="ui-landing-sections">
          <section className="ui-landing-section" id="features">
            <LandingShowcase />
            <Details />
          </section>
          <section className="ui-landing-section" id="how" aria-label={t('landing.how.label')}><HowItWorks /></section>
          <section className="ui-landing-section" id="data" aria-label={t('landing.data.label')}><YourData /></section>
        </div>
      </main>
      {/* The landing has one address per language (`/`, `/de/`, ...): the picker goes to the chosen language's address. */}
      <ui-footer languages={FOOTER_LANGUAGES} language-path="" className="text-ink-100 [--ui-footer-width:1320px]" />
    </div>
  )
}

/** The languages the footer's picker offers: the ones in locales/. */
export const FOOTER_LANGUAGES = 'en es fr pt it de sv da hi pl'

const Eyebrow = ({ children }: { children: ReactNode }) => <p className="text-xs font-medium uppercase tracking-[0.18em] text-ember-300">{children}</p>

/** Fades a block in as it scrolls into view, once. */
function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const reduced = useReducedMotion()
  if (reduced) return <div className={className}>{children}</div>
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }} transition={{ duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  )
}

function Hero() {
  return (
    <>
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
        <Eyebrow>{t('landing.hero.eyebrow')}</Eyebrow>
        <h1 className="mt-4 font-display text-[2.5rem] leading-[1.04] tracking-tight min-[430px]:text-[3.1rem] min-[430px]:leading-[1.02] sm:text-6xl xl:text-7xl">
          {rich(t('landing.hero.title'), { em: 'ember-text italic' })}
        </h1>
        <p className="mt-6 max-w-xl text-lg text-ink-300">{t('landing.hero.text')}</p>
        <a href="#features" className="mt-6 inline-flex items-center gap-2 text-sm text-ember-300 transition hover:text-ember-200">
          {t('landing.hero.see_inside')} <span aria-hidden>↓</span>
        </a>
      </motion.div>
      <HeroStage />
    </>
  )
}

/** The real Overview in a browser window, fading out at the bottom, with three of its numbers pulled out (an invented plan). */
function HeroStage() {
  return (
    <div className="relative mt-10">
      <div className="pointer-events-none absolute -inset-x-10 -inset-y-8 -z-10 opacity-80 blur-3xl"
        style={{ background: 'radial-gradient(60% 55% at 65% 35%, rgb(231 102 36 / 0.24), transparent 70%), radial-gradient(40% 40% at 8% 80%, rgb(152 135 239 / 0.16), transparent 70%)' }} />
      <motion.div initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="[mask-image:linear-gradient(to_bottom,#000_70%,transparent)]">
        <Frame path={t('landing.slide.risk.path')}>
          <div className="aspect-[8/5] w-full overflow-hidden bg-ink-950">
            <img src={overview} alt={t('landing.hero.image_alt')}
              width={1800} height={1125} fetchPriority="high" decoding="async" draggable={false} className="size-full select-none object-cover object-left-top" />
          </div>
        </Frame>
      </motion.div>
      <HeroStat className="top-[57.5%] xl:start-4" delay={1.0} label={t('landing.stat.success')} value={pct(0.8, 0)} tone="text-emerald-300" float={5.5} />
      <HeroStat className="top-[12%] xl:end-4" delay={1.4} label={t('landing.stat.levers')} value={t('landing.stat.levers_value', { cut: pct(0.1, 0), success: pct(0.87, 0) })} tone="text-ink-50" float={6.5} />
      <HeroStat className="top-[57.5%] xl:start-[33.5%]" delay={1.8} label={t('landing.stat.checkin')} value={t('landing.stat.ahead', { pct: pct(0.018) })} tone="text-amber-200" float={7.5} />
    </div>
  )
}

function HeroStat({ className, label, value, tone, delay, float }: { className: string; label: string; value: string; tone: string; delay: number; float: number }) {
  const reduced = useReducedMotion()
  return (
    <motion.div className={cx('absolute hidden xl:block', className)} initial={{ opacity: 0, y: 14, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay, duration: 0.7, ease: 'easeOut' }}>
      <motion.div animate={reduced ? undefined : { y: [0, -7, 0] }} transition={{ duration: float, repeat: Infinity, ease: 'easeInOut' }}
        className="rounded-2xl border border-fg/10 bg-ink-900 px-4 py-3 shadow-[var(--lift)]">
        <div className="text-[10px] uppercase tracking-[0.14em] text-ink-400">{label}</div>
        <div className={cx('mt-1 font-display text-xl leading-none lg:text-2xl', tone)}>{value}</div>
      </motion.div>
    </motion.div>
  )
}

const FEATURES: { icon: LucideIcon; id: string }[] = [
  { icon: Repeat, id: 'rhythm' },
  { icon: Receipt, id: 'taxes' },
  { icon: Globe, id: 'currencies' },
  { icon: SlidersHorizontal, id: 'whatif' },
  { icon: History, id: 'undo' },
  { icon: Table2, id: 'maths' },
  { icon: Smartphone, id: 'offline' },
  { icon: Bot, id: 'ai' },
]

function Details() {
  return (
    <div aria-label={t('landing.details.label')} role="group" className="mt-16">
      <Reveal className="max-w-2xl">
        <Eyebrow>{t('landing.details.eyebrow')}</Eyebrow>
        <h2 className="mt-3 font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl">{rich(t('landing.details.title'), { em: 'ember-text italic' })}</h2>
      </Reveal>
      <div className="mt-10 grid gap-3 sm:grid-cols-2">
        {FEATURES.map((f, i) => (
          <Reveal key={f.id} delay={(i % 4) * 0.06}>
            <article className="glass h-full rounded-2xl p-5">
              <span className="grid size-9 place-items-center rounded-xl bg-ember-500/10 text-ember-300"><f.icon className="size-[18px]" aria-hidden /></span>
              <h3 className="mt-4 flex items-center gap-2 text-[15px] font-medium text-ink-50">{t(`landing.feature.${f.id}.title`)}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-300">{t(`landing.feature.${f.id}.text`)}</p>
            </article>
          </Reveal>
        ))}
      </div>
    </div>
  )
}

function HowItWorks() {
  const steps = [
    { title: t('landing.how.signin.title'), text: `${t('landing.how.signin.local')} ${t('landing.how.private')}` },
    { title: t('landing.how.describe.title'), text: t('landing.how.describe.text') },
    { title: t('landing.how.score.title'), text: t('landing.how.score.text') },
    { title: t('landing.how.branch.title'), text: t('landing.how.branch.text') },
  ]
  return (
    <div className="grid items-center gap-14 2xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] 2xl:gap-12">
      <Reveal>
        <Eyebrow>{t('landing.how.eyebrow')}</Eyebrow>
        <h2 className="mt-3 font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl">{rich(t('landing.how.title'), { em: 'ember-text italic' })}</h2>
        <ol className="mt-8 space-y-6">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-full border border-ember-500/40 bg-ember-500/10 font-display text-base text-ember-300" aria-hidden>{i + 1}</span>
              <div>
                <h3 className="text-base font-medium text-ink-50">{s.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-ink-300">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </Reveal>
      <Reveal delay={0.1}><Phones /></Reveal>
    </div>
  )
}

function Phones() {
  const phones = [
    { src: mobileTrack, alt: t('landing.phones.track_alt'), cls: 'rtl:rotate-3 ltr:-rotate-3 translate-y-6' },
    { src: mobileOverview, alt: t('landing.phones.overview_alt'), cls: 'z-10 scale-110' },
    { src: mobileCompare, alt: t('landing.phones.compare_alt'), cls: 'rtl:-rotate-3 ltr:rotate-3 translate-y-6' },
  ]
  return (
    <figure>
      <div className="relative mx-auto flex w-full max-w-md items-start justify-center gap-[3%] pb-10 pt-4">
        <div className="pointer-events-none absolute inset-0 -z-10 blur-3xl" style={{ background: 'radial-gradient(60% 60% at 50% 40%, rgb(231 102 36 / 0.2), transparent 70%)' }} />
        {phones.map((p) => (
          <div key={p.alt} className={cx('relative w-[32%] shrink-0 overflow-hidden rounded-[1.4rem] border-[3px] border-fg/15 bg-ink-950 shadow-2xl', p.cls)}>
            <img src={p.src} alt={p.alt} width={585} height={1266} loading="lazy" decoding="async" draggable={false} className="block w-full select-none" />
          </div>
        ))}
      </div>
      <figcaption className="text-center text-sm text-ink-400">{t('landing.phones.caption')}</figcaption>
    </figure>
  )
}

const PROMISES: { icon: LucideIcon; id: string }[] = [
  { icon: Lock, id: 'private' },
  { icon: ShieldCheck, id: 'kept' },
  { icon: Download, id: 'take' },
]

function YourData() {
  return (
    <>
      <Reveal className="max-w-2xl">
        <Eyebrow>{t('landing.data.eyebrow')}</Eyebrow>
        <h2 className="mt-3 font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl">{rich(t('landing.data.title'), { em: 'ember-text italic' })}</h2>
      </Reveal>
      <div className="mt-10 grid gap-3 md:grid-cols-3">
        {PROMISES.map((p, i) => (
          <Reveal key={p.id} delay={i * 0.08}>
            <article className="glass h-full rounded-2xl p-6">
              <span className="grid size-9 place-items-center rounded-xl bg-fg/[0.06] text-ink-200"><p.icon className="size-[18px]" aria-hidden /></span>
              <h3 className="mt-4 text-base font-medium text-ink-50">{t(`landing.data.${p.id}.title`)}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-300">{t(`landing.data.${p.id}.text`)}</p>
            </article>
          </Reveal>
        ))}
      </div>
    </>
  )
}
