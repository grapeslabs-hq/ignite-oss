import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { BarChart3, CalendarCheck, ChevronDown, Cloud, CloudOff, GitCompareArrows, LayoutDashboard, Loader2, Redo2, Settings as SettingsIcon, SlidersHorizontal, Table2, Undo2, Zap } from 'lucide-react'
import { SettingsDialog } from './components/Settings.tsx'
import { closeWizard, dismissNotice, openSettings, redo, setDisplay, undo, useStore, type SyncStatus } from './state/store.ts'
import { useActive } from './state/derived.ts'
import { AuthScreen } from './components/AuthScreen.tsx'
import { Onboarding, SharedEmpty } from './components/Onboarding.tsx'
const Wizard = lazy(() => import('./components/Wizard.tsx').then((m) => ({ default: m.Wizard })))
import { Logo } from './components/Logo.tsx'
import { AppBrand, useWideScreen } from './components/AppBar.tsx'
import { SidebarFoot } from './components/SidebarFoot.tsx'
import { ScenarioList } from './components/Scenarios.tsx'
import { AccountControl } from './components/AccountMenu.tsx'
import { ActivityLine, PlanSwitcher, SharedBar, SharingSheet } from './components/Sharing.tsx'
import { CurrencySelect, IconButton, Segmented, Sheet, cx } from './components/ui.tsx'
import { Overview } from './views/Overview.tsx'
import { t } from './i18n.ts'
import { usePageTitle } from './lib/title.ts'
import { FOOTER_LANGUAGES } from './components/Landing.tsx'
import { screenFor } from './state/landing.ts'
import { reportRoute } from './state/reportRoute.ts'
const Report = lazy(() => import('./views/Report.tsx').then((m) => ({ default: m.Report })))
// Overview is the landing view; the others load on first visit (smaller first download on phones).
const Plan = lazy(() => import('./views/Plan.tsx').then((m) => ({ default: m.Plan })))
const Projection = lazy(() => import('./views/Projection.tsx').then((m) => ({ default: m.Projection })))
const Compare = lazy(() => import('./views/Compare.tsx').then((m) => ({ default: m.Compare })))
const Stress = lazy(() => import('./views/Stress.tsx').then((m) => ({ default: m.Stress })))
const Track = lazy(() => import('./views/Track.tsx').then((m) => ({ default: m.Track })))

/** A short landscape phone: the tab bar's items go side by side (icon, then label) so the bar is one thin row. */
const WIDE_TAB = '[@media(max-height:500px)_and_(orientation:landscape)]:flex-row [@media(max-height:500px)_and_(orientation:landscape)]:justify-center [@media(max-height:500px)_and_(orientation:landscape)]:gap-2'

const VIEWS = [
  { id: 'overview', label: () => t('nav.overview'), icon: LayoutDashboard, el: Overview },
  { id: 'plan', label: () => t('nav.plan'), icon: SlidersHorizontal, el: Plan },
  { id: 'track', label: () => t('nav.track'), icon: CalendarCheck, el: Track },
  { id: 'stress', label: () => t('nav.stress'), icon: Zap, el: Stress },
  { id: 'projection', label: () => t('nav.projection'), icon: Table2, el: Projection },
  { id: 'compare', label: () => t('nav.compare'), icon: GitCompareArrows, el: Compare },
] as const
type ViewId = (typeof VIEWS)[number]['id']

function useHashView(): [ViewId, (v: ViewId) => void] {
  const read = () => (VIEWS.find((v) => `#/${v.id}` === location.hash.split('?')[0])?.id ?? 'overview') as ViewId
  const [view, setView] = useState<ViewId>(read)
  useEffect(() => {
    const on = () => setView(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return [view, (v) => { location.hash = `/${v}`; window.scrollTo({ top: 0 }) }]
}

/** The landing as plain HTML (index.html), served to signed-out visitors for crawlers and link previews. */
const staticLanding = () => document.getElementById('landing-static')

export default function App() {
  const status = useStore((s) => s.status)
  const user = useStore((s) => s.user)
  const deciding = status === 'loading' && !user
  // Keep the static landing on screen until we know who is there, then hand over to the app.
  useLayoutEffect(() => { if (!deciding) staticLanding()?.remove() }, [deciding])
  if (deciding) return staticLanding() ? null : <Splash />
  if (!user || status === 'auth') return <AuthScreen />
  // Signed in: the landing page until the person has entered Ignite once, and always at /about.
  if (screenFor(user, window.location.pathname) === 'landing') return <AuthScreen />
  return <Signed />
}

function Signed() {
  const empty = useStore((s) => s.ws.scenarios.length === 0)
  const wizard = useStore((s) => s.wizard)
  const status = useStore((s) => s.status)
  const reportOn = useStore((s) => s.features.report)
  // A shared plan with nothing in it: there is no setup to offer, it belongs to someone else.
  const shared = useStore((s) => s.open !== null)
  const report = useReportRoute()
  if (status === 'loading') return <Splash />
  return (
    <>
      {empty ? (shared ? <SharedEmpty /> : <Onboarding />) : reportOn && report ? <Suspense fallback={<Splash />}><Report scenario={report.scenario} /></Suspense> : <Shell />}
      {wizard && (
        <Suspense fallback={null}>
          <Wizard onClose={closeWizard} onDone={() => { closeWizard(); location.hash = '/overview' }} />
        </Suspense>
      )}
      <SettingsDialog />
      <SharingSheet />
      <Toast />
    </>
  )
}

/** #/report is a screen of its own (no panels: it is the printed page). */
function useReportRoute() {
  const [hash, setHash] = useState(() => location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return reportRoute(hash)
}

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <motion.div animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 1.6 }}><Logo compact /></motion.div>
    </div>
  )
}

function Shell() {
  const [view, setView] = useHashView()
  const [picker, setPicker] = useState(false)
  const r = useActive()
  const wide = useWideScreen()
  const Current = VIEWS.find((v) => v.id === view)!.el
  usePageTitle(VIEWS.find((v) => v.id === view)!.label())

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="lg:grid lg:grid-cols-[272px_1fr] min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex sticky top-0 h-dvh flex-col border-e border-fg/[0.05] bg-ink-950/40 backdrop-blur-xl">
        {/* The brand cell is the left end of the top bar, level with it. On narrower screens the panel is gone and the brand
            is at the start of the top bar instead: one brand on screen at a time. */}
        <div className="box-content flex h-14 shrink-0 items-center pt-safe border-b border-fg/[0.05] px-5">{wide && <AppBrand />}</div>
        <nav className="mt-4 px-3 space-y-0.5">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" onClick={() => setView(v.id)}
              className={cx('relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                view === v.id ? 'text-ink-50' : 'text-ink-400 hover:text-ink-100 hover:bg-fg/[0.03]')}>
              {view === v.id && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-xl bg-gradient-to-r rtl:bg-gradient-to-l from-ember-500/20 to-transparent border-s-2 border-ember-500" />}
              <v.icon className={cx('relative size-[18px]', view === v.id && 'text-ember-400')} />
              <span className="relative">{v.label()}</span>
            </button>
          ))}
        </nav>
        <PlanSwitcher className="mt-5 px-3" />
        <div className="mt-6 flex-1 overflow-y-auto px-3 scrollbar-thin">
          <ScenarioList />
        </div>
        {/* The foot of the left panel: About, Settings, the User guide and the theme (components/SidebarFoot.tsx); Settings
            opens the <ui-dialog id="settings"> (components/Settings.tsx). */}
        <div className="flex flex-col gap-1.5 border-t border-fg/[0.05] px-3 py-3">
          <SyncBadge />
          <SidebarFoot />
        </div>
      </aside>

      <div className="min-w-0">
        {/* Top bar */}
        <header className="sticky [@media(max-height:500px)_and_(orientation:landscape)]:static top-0 z-30 pt-safe border-b border-fg/[0.05] bg-ink-950/70 backdrop-blur-xl">
          <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-1 px-2 sm:gap-2 sm:px-6">
            {!wide && <div className="shrink-0"><AppBrand compact /></div>}
            <button type="button" onClick={() => setPicker(true)}
              className="lg:hidden flex min-w-12 items-center justify-center gap-1.5 rounded-xl bg-fg/[0.05] border border-fg/[0.06] px-2 h-9 pointer-coarse:h-11 sm:gap-2 sm:px-3">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.scenario.color }} />
              <span className="truncate text-sm font-medium">{r.scenario.name}</span>
              <ChevronDown className="size-4 shrink-0 text-ink-400" />
            </button>
            <div className="hidden lg:flex min-w-0 items-center gap-2.5">
              <span className="size-3 rounded-full" style={{ background: r.scenario.color, boxShadow: `0 0 14px ${r.scenario.color}` }} />
              <h1 className="truncate text-base font-semibold">{r.scenario.name}</h1>
              {r.chain.length > 1 && <span className="truncate text-sm text-ink-400">↳ {r.chain.slice(0, -1).map((c) => c.name).join(' › ')}</span>}
            </div>
            <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-2">
              <MobileOffline />
              <UndoRedo />
              <CurrencyToggle />
              <AccountControl />
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1400px] px-3 pt-4 pb-28 sm:px-6 sm:pt-6 lg:pb-10">
          <SharedBar />
          <ActivityLine />
          {/* Phones keep five tabs: Stress lives next to Overview as a switch. */}
          {(view === 'overview' || view === 'stress') && (
            <div className="mb-4 lg:hidden">
              <Segmented className="w-full" value={view} onChange={(v) => setView(v)}
                options={[{ value: 'overview', label: t('nav.overview') }, { value: 'stress', label: t('nav.stress_tests') }]} />
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div key={view} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
              <Suspense fallback={<div className="grid h-64 place-items-center text-ink-500"><Loader2 className="size-5 animate-spin" /></div>}>
                <Current />
              </Suspense>
            </motion.div>
          </AnimatePresence>
          {/* The footer is inside main so the phone tab bar never covers it. */}
          {/* Phones have no left panel: its foot (About, Settings, User guide, theme) is the end of the page. */}
          <div className="mt-8 border-t border-fg/[0.05] pt-3 lg:hidden"><SidebarFoot /></div>
          <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 [--ui-footer-width:none] [--ui-footer-padding:24px_0_8px]" />
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-fg/[0.06] bg-ink-950/85 backdrop-blur-xl pb-safe">
        <div className="mx-auto flex max-w-lg px-1 pt-1.5">
          {VIEWS.filter((v) => v.id !== 'stress').map((v) => (
            <button key={v.id} type="button" onClick={() => setView(v.id)}
              className={cx('relative flex min-w-0 flex-auto flex-col items-center gap-0.5 rounded-xl py-1.5 text-xs tracking-tight font-medium transition', WIDE_TAB,
                (view === v.id || (v.id === 'overview' && view === 'stress')) ? 'text-ink-50' : 'text-ink-400')}>
              {(view === v.id || (v.id === 'overview' && view === 'stress')) && <motion.span layoutId="tab-active" className="absolute top-0 h-0.5 w-8 rounded-full bg-ember-500 shadow-[0_0_12px_#e76624]" />}
              <v.icon className={cx('size-5', view === v.id && 'text-ember-400')} />
              <span className="max-w-full truncate px-0.5">{v.label()}</span>
            </button>
          ))}
          {/* Phones have no left panel: Settings is the last item of the main navigation, a tab like the others that opens
              the same <ui-dialog id="settings">. */}
          <button type="button" aria-haspopup="dialog" aria-controls="settings" onClick={() => openSettings()}
            className={cx('relative flex min-w-0 flex-auto flex-col items-center gap-0.5 rounded-xl py-1.5 text-xs tracking-tight font-medium text-ink-400 transition', WIDE_TAB)}>
            <SettingsIcon className="size-5" />
            <span className="max-w-full truncate px-0.5">{t('settings.title')}</span>
          </button>
        </div>
      </nav>

      <Sheet open={picker} onClose={() => setPicker(false)} title={t('nav.scenarios')}>
        <PlanSwitcher className="mb-4" onPick={() => setPicker(false)} />
        <ScenarioList onPick={() => setPicker(false)} />
        <div className="mt-4 flex justify-end"><SyncBadge /></div>
      </Sheet>
    </div>
  )
}

function CurrencyToggle() {
  const cur = useStore((s) => s.ws.displayCurrency)
  return <CurrencySelect value={cur} onChange={(displayCurrency) => setDisplay({ displayCurrency })} title={t('shell.show_amounts_in')} short className="!h-9 pointer-coarse:!h-11 w-[4.6rem]" />
}

function UndoRedo() {
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  return (
    <div className="flex">
      {/* Undo stays on phones too (only when there is something to undo); redo is a desktop extra. */}
      <IconButton title={t('shell.undo')} onClick={undo} className={cx(!canUndo && 'max-sm:hidden opacity-30 pointer-events-none')}><Undo2 className="size-4" /></IconButton>
      <IconButton title={t('shell.redo')} onClick={redo} className={cx('max-sm:hidden', !canRedo && 'opacity-30 pointer-events-none')}><Redo2 className="size-4" /></IconButton>
    </div>
  )
}

const syncHelp = (status: SyncStatus) =>
  status === 'offline' || status === 'failed' || status === 'rejected' ? t(`sync.help.${status}`) : undefined

// Only a state that needs attention shows: saving, loading, offline and the errors. "Saved" is the normal state and says nothing.
function SyncBadge() {
  const status = useStore((s) => s.status)
  if (status === 'saved') return null
  const map = {
    saving: { icon: Loader2, text: t('sync.saving'), cls: 'text-ink-300' },
    loading: { icon: Loader2, text: t('sync.loading'), cls: 'text-ink-300' },
    offline: { icon: CloudOff, text: t('sync.offline'), cls: 'text-amber-300' },
    failed: { icon: CloudOff, text: t('sync.failed'), cls: 'text-amber-300' },
    rejected: { icon: CloudOff, text: t('sync.rejected'), cls: 'text-red-300' },
    conflict: { icon: BarChart3, text: t('sync.conflict'), cls: 'text-sky-300' },
    auth: { icon: CloudOff, text: t('sync.auth'), cls: 'text-red-300' },
  }[status]
  return (
    <span title={syncHelp(status)} className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm', map.cls)}>
      <map.icon className={cx('size-3.5', (status === 'saving' || status === 'loading') && 'animate-spin')} />{map.text}
    </span>
  )
}

function Toast() {
  const notice = useStore((s) => s.notice)
  return (
    <AnimatePresence>
      {notice && (
        <motion.div role="status" aria-live="polite"
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }}
          className="print:hidden fixed inset-x-3 bottom-24 z-[70] mx-auto flex max-w-md items-start gap-3 rounded-2xl border border-fg/10 bg-ink-800/95 px-4 py-3 text-sm text-ink-100 shadow-2xl backdrop-blur-xl lg:bottom-6">
          <Cloud className="mt-0.5 size-4 shrink-0 text-sky-300" />
          <span className="flex-1">{notice.text}</span>
          {notice.undo && <button type="button" onClick={() => { undo(); dismissNotice() }} className="-my-0.5 shrink-0 rounded-lg bg-fg/10 px-2.5 py-0.5 font-medium text-ink-50 hover:bg-fg/15">{t('common.undo')}</button>}
          <button type="button" onClick={dismissNotice} className="text-ink-400 hover:text-ink-100" aria-label={t('common.dismiss')}>✕</button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** On phones the sync badge lives in a sheet, so surface "offline" right in the top bar. */
function MobileOffline() {
  const status = useStore((s) => s.status)
  if (status !== 'offline' && status !== 'failed' && status !== 'rejected') return null
  return (
    <span title={syncHelp(status)}
      aria-label={status === 'offline' ? t('sync.offline_short') : t('sync.not_saved')} className="lg:hidden inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 p-1.5 text-sm font-medium text-amber-300 sm:px-2 sm:py-1">
      <CloudOff className="size-3.5" /><span className="hidden sm:inline">{status === 'offline' ? t('sync.offline_short') : t('sync.not_saved')}</span>
    </span>
  )
}
