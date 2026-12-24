import { useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ArrowRight, FileUp, Sparkles, Undo2, Wand2 } from 'lucide-react'
import { addExamplePlan, displayName, importPlan, openWizard, parsePlan, undo, useStore } from '../state/store.ts'
import { AccountControl } from './AccountMenu.tsx'
import { PlanSwitcher, SharedBar } from './Sharing.tsx'
import { AppBrand } from './AppBar.tsx'
import { Button, cx } from './ui.tsx'
import { FOOTER_LANGUAGES } from './Landing.tsx'
import { t } from '../i18n.ts'
import { rich } from '../lib/rich.tsx'
import { usePageTitle } from '../lib/title.ts'

/** Shown when the user has no scenarios: right after registering, or after deleting everything. */
export function Onboarding() {
  const user = useStore((s) => s.user)
  usePageTitle(t('onboarding.page_title'))
  const canUndo = useStore((s) => s.past.length > 0)
  const isNew = useStore((s) => s.past.length === 0)
  const file = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const onFile = async (f?: File) => {
    if (file.current) file.current.value = ''
    if (!f) return
    try {
      importPlan(parsePlan(await f.text()), 'replace')
    } catch (e) {
      setError(t('account.import.error', { file: f.name, error: (e as Error).message }))
    }
  }

  const options = [
    {
      id: 'wizard', icon: Wand2, title: t('onboarding.wizard.title'), badge: t('onboarding.wizard.badge'), primary: true,
      desc: t('onboarding.wizard.text'),
      cta: t('onboarding.wizard.cta'), onClick: openWizard,
    },
    {
      id: 'import', icon: FileUp, title: t('onboarding.import.title'), primary: false,
      desc: t('onboarding.import.text'),
      cta: t('onboarding.import.cta'), onClick: () => file.current?.click(),
    },
    {
      id: 'example', icon: Sparkles, title: t('onboarding.example.title'), primary: false,
      desc: t('onboarding.example.text'),
      cta: t('onboarding.example.cta'), onClick: addExamplePlan,
    },
  ]

  return (
    <div className="min-h-dvh px-4 pb-10 sm:px-6">
      <header className="mx-auto flex h-16 max-w-5xl items-center justify-between pt-safe">
        <AppBrand />
        <AccountControl />
      </header>
      <main className="mx-auto max-w-5xl pt-6 sm:pt-14">
        <PlanSwitcher className="mb-6 max-w-xs" />
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <p className="text-sm text-ember-300">{isNew ? t('onboarding.welcome', { name: displayName(user) }) : t('onboarding.fresh_start')}</p>
          <h1 className="mt-2 font-display text-4xl leading-[1.05] tracking-tight sm:text-6xl">
            {rich(t('onboarding.title'), { em: 'ember-text italic' })}
          </h1>
          <p className="mt-4 max-w-2xl text-ink-300">
            {isNew ? t('onboarding.intro_new') : t('onboarding.intro_empty')}
          </p>
          {canUndo && (
            <Button variant="subtle" className="mt-4" onClick={undo}><Undo2 className="size-4" />{t('onboarding.undo_delete')}</Button>
          )}
        </motion.div>

        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {options.map((o, i) => (
            <motion.button key={o.id} type="button" onClick={o.onClick}
              initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: 0.1 + i * 0.08 }}
              className={cx('glass group relative flex flex-col overflow-hidden rounded-3xl p-5 text-start transition hover:-translate-y-0.5 sm:p-6',
                o.primary && 'ring-1 ring-ember-500/50')}>
              {o.primary && <div className="pointer-events-none absolute -end-16 -top-16 size-48 rounded-full bg-ember-500/25 blur-3xl" />}
              <div className="relative flex items-center justify-between">
                <span className={cx('grid size-11 place-items-center rounded-2xl', o.primary ? 'ember-btn text-white' : 'bg-fg/[0.06] text-ink-200')}>
                  <o.icon className="size-5" />
                </span>
                {o.badge && <span className="rounded-full bg-ember-500/15 px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-ember-300">{o.badge}</span>}
              </div>
              <h2 className="relative mt-5 text-lg font-semibold">{o.title}</h2>
              <p className="relative mt-1.5 flex-1 text-sm text-ink-400">{o.desc}</p>
              <span className={cx('relative mt-5 inline-flex items-center gap-1.5 text-sm font-medium', o.primary ? 'text-ember-300' : 'text-ink-200')}>
                {o.cta}<ArrowRight className="size-4 transition group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5" />
              </span>
            </motion.button>
          ))}
        </div>
        {error && <p className="mt-4 rounded-xl bg-critical/10 border border-critical/30 px-3 py-2 text-sm text-red-300">{error}</p>}
        <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      </main>
      <ui-footer languages={FOOTER_LANGUAGES} className="text-ink-100 [--ui-footer-width:64rem]" />
    </div>
  )
}

/** Someone else's plan without a scenario yet (they emptied it): there is no setup to offer. */
export function SharedEmpty() {
  return (
    <div className="min-h-dvh px-4 pb-10 sm:px-6">
      <header className="mx-auto flex h-16 max-w-5xl items-center justify-between pt-safe">
        <AppBrand />
        <AccountControl />
      </header>
      <main className="mx-auto max-w-xl pt-6">
        <SharedBar />
        <PlanSwitcher className="mt-4" />
        <p className="mt-10 text-center text-sm text-ink-300">{t('share.empty_plan')}</p>
      </main>
    </div>
  )
}
