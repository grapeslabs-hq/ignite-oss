import { CURRENCIES } from '../engine/currency.ts'
import type { Currency } from '../engine/types.ts'
import { useStore } from '../state/store.ts'
import { InfoTip, cx } from './ui.tsx'
import { t } from '../i18n.ts'
import { formatDate, num } from '../lib/format.ts'
import { currencyName } from '../lib/labels.ts'

const fmtRate = (v: number) =>
  num(v, { maximumFractionDigits: v >= 1000 ? 0 : v >= 10 ? 2 : 4, minimumFractionDigits: v >= 1000 ? 0 : 2 })

/**
 * Read-only reference of the exchange rates the app uses (fetched daily by the server), quoted against USD.
 * `only` limits the table to some currencies; `highlight` marks the ones the plan uses.
 */
export function FxReference({ only, highlight = [], className }: { only?: Currency[]; highlight?: Currency[]; className?: string }) {
  const fx = useStore((s) => s.fx)
  const list = (only ?? CURRENCIES.filter((c) => c !== 'USD')).filter((c) => c !== 'USD')
  if (!list.length) return null
  const when = fx.date
    ? formatDate(fx.date, { day: 'numeric', month: 'short', year: 'numeric' })
    : null
  return (
    <div className={cx('rounded-2xl border border-fg/[0.07] bg-shade/15 p-3', className)}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink-300">
          {t('fx.title')}
          <InfoTip text={t('fx.info')} />
        </span>
        <span className={cx('text-sm', when ? 'text-ink-500' : 'text-amber-300')}>
          {when ? `${when} · ${fx.source}` : t('fx.builtin')}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3 lg:grid-cols-5">
        {list.map((c) => (
          <div key={c} className={cx('flex items-baseline justify-between gap-2 rounded-lg px-2 py-1 text-sm', highlight.includes(c) && 'bg-ember-500/10 ring-1 ring-ember-500/30')}
            title={currencyName(c)}>
            <dt className="font-medium text-ink-300">{c}</dt>
            <dd className="tnum text-ink-100">{fmtRate(fx.perUsd[c])}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
