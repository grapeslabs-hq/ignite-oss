// Animated illustrations of Ignite's advanced features for the landing page. Each scene is drawn on a fixed 640x400 canvas
// (the showcase scales it to fit) and replays itself. Numbers that exist in the engine (the holdings estimate, the 85% robust
// target, the crash and episode names) come from the engine; the rest are illustrative and drawn from fixed seeds.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { animate, AnimatePresence, motion } from 'motion/react'
import { Check, Sparkles, X } from 'lucide-react'
import type { Assumptions, Holding } from '../engine/types.ts'
import { CLASSES } from '../engine/marketAssumptions.ts'
import { concentratedShare, estimateFromHoldings } from '../engine/composition.ts'
import { ROBUST } from '../engine/finder.ts'
import { EPISODES } from '../engine/history.ts'
import { SHOCKS as ENGINE_SHOCKS } from '../engine/stress.ts'
import { cx } from './ui.tsx'
import { t } from '../i18n.ts'
import { formatDate, formatMoney, num, pct } from '../lib/format.ts'

export const SCENE_W = 640
export const SCENE_H = 400

const ORANGE = '#e76624'
const AMBER = '#fbb315'
const VIOLET = '#9887ef'
const BLUE = '#338ced'
const GREEN = '#2fc58f'
const RED = '#f0716b'
const GRID = 'rgba(255,255,255,0.07)'

// ---------------------------------------------------------------- helpers

function rng(seed: number) {
  let a = seed
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())

/** Counts up to `to`; `format` writes the number (default: plain, in the language in use). */
function Count({ to, decimals = 0, format, delay = 0, duration = 1.2 }: { to: number; decimals?: number; format?: (v: number) => string; delay?: number; duration?: number }) {
  const [v, setV] = useState(0)
  useEffect(() => {
    const c = animate(0, to, { duration, delay, ease: 'easeOut', onUpdate: setV })
    return () => c.stop()
  }, [to, duration, delay])
  return <>{format ? format(v) : num(v, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</>
}

/** Counts 0..n-1 forever at a fixed pace, with `hold` extra ticks on the last step. */
function useTimeline(n: number, ms: number, hold = 0) {
  const [t, setT] = useState(0)
  useEffect(() => {
    const id = setTimeout(() => setT((x) => (x + 1) % (n + hold)), ms)
    return () => clearTimeout(id)
  }, [t, n, ms, hold])
  return Math.min(t, n - 1)
}

const Label = ({ children, className }: { children: ReactNode; className?: string }) =>
  <div className={cx('text-[11px] font-medium uppercase tracking-[0.14em] text-ink-400', className)}>{children}</div>

const Tile = ({ children, className }: { children: ReactNode; className?: string }) =>
  <div className={cx('rounded-xl border border-fg/[0.08] bg-fg/[0.035]', className)}>{children}</div>

// ---------------------------------------------------------------- 1. risk: hundreds of simulated futures

const SIM_N = 400
const SIM_Y = 30
const simData = (() => {
  const r = rng(11)
  const paths: number[][] = []
  for (let i = 0; i < SIM_N; i++) {
    let v = 100
    const p = [v]
    for (let y = 1; y <= SIM_Y; y++) {
      v = v > 0 ? Math.max(0, v * (1 + 0.058 + 0.125 * gauss(r)) - 4.6) : 0
      p.push(v)
    }
    paths.push(p)
  }
  const ok = paths.filter((p) => p[SIM_Y] > 0).length
  const q = (y: number, f: number) => paths.map((p) => p[y]).sort((a, b) => a - b)[Math.floor(f * (SIM_N - 1))]
  const band = (f: number) => Array.from({ length: SIM_Y + 1 }, (_, y) => q(y, f))
  return { paths, pct: Math.round((100 * ok) / SIM_N), p10: band(0.1), p50: band(0.5), p90: band(0.9) }
})()

export function RiskScene() {
  const X0 = 24, W = 380, Y0 = 330, H = 270, MAX = 320
  const x = (y: number) => X0 + (y / SIM_Y) * W
  const y = (v: number) => Y0 - (Math.min(v, MAX) / MAX) * H
  const line = (a: number[]) => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const shown = useMemo(() => simData.paths.filter((_, i) => i % 9 === 0).slice(0, 44), [])
  const band = `${line(simData.p90)} ${simData.p10.map((_, i) => `L${x(SIM_Y - i).toFixed(1)} ${y(simData.p10[SIM_Y - i]).toFixed(1)}`).join(' ')} Z`
  const C = 2 * Math.PI * 46
  const [model, setModel] = useState(0)
  useEffect(() => { const id = setInterval(() => setModel((m) => 1 - m), 2600); return () => clearInterval(id) }, [])
  return (
    <div className="relative size-full">
      <Label className="absolute left-6 top-5">{t('scene.risk.title', { runs: SIM_N })}</Label>
      <svg viewBox={`0 0 ${SCENE_W} ${SCENE_H}`} className="absolute inset-0 size-full">
        {[0, 1, 2, 3].map((i) => <line key={i} x1={X0} x2={X0 + W} y1={Y0 - (i * H) / 3} y2={Y0 - (i * H) / 3} stroke={GRID} />)}
        <line x1={X0} x2={X0 + W} y1={Y0} y2={Y0} stroke="rgba(255,255,255,0.18)" />
        <motion.path d={band} fill={VIOLET} initial={{ opacity: 0 }} animate={{ opacity: 0.14 }} transition={{ delay: 1.8, duration: 0.8 }} />
        {shown.map((p, i) => {
          const failed = p[SIM_Y] <= 0
          return (
            <motion.path key={i} d={line(p)} fill="none" stroke={failed ? RED : VIOLET} strokeWidth={1.1} strokeOpacity={failed ? 0.55 : 0.38}
              initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.3, delay: i * 0.025, ease: 'easeOut' }} />
          )
        })}
        <motion.path d={line(simData.p50)} fill="none" stroke={ORANGE} strokeWidth={3} strokeLinecap="round"
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.4, delay: 1.4, ease: 'easeOut' }} />
        {[0, 10, 20, 30].map((a) => <text key={a} x={x(a)} y={Y0 + 18} fill="#7a7399" fontSize="11" textAnchor="middle">{t('scene.risk.axis_years', { years: a })}</text>)}
        <text x={X0 + W - 4} y={y(simData.p50[SIM_Y]) - 8} fill={ORANGE} fontSize="11" textAnchor="end">{t('scene.risk.median_marker')}</text>
      </svg>

      <div className="absolute right-6 top-5 flex w-[184px] flex-col items-center">
        <div className="relative size-[124px]">
          <svg viewBox="0 0 110 110" className="size-full -rotate-90">
            <circle cx="55" cy="55" r="46" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
            <motion.circle cx="55" cy="55" r="46" fill="none" stroke={AMBER} strokeWidth="8" strokeLinecap="round" strokeDasharray={C}
              initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - simData.pct / 100) }} transition={{ duration: 1.6, delay: 1.9, ease: 'easeOut' }} />
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div><div className="font-display text-[34px] leading-none tnum"><Count to={simData.pct} delay={1.9} duration={1.6} /><span className="text-lg text-amber-300">%</span></div>
              <div className="mt-1 text-[9px] uppercase tracking-[0.16em] text-ink-400">{t('scene.risk.success')}</div></div>
          </div>
        </div>
        <p className="mt-3 text-center text-[12px] leading-snug text-ink-300">{t('scene.risk.caption', { runs: SIM_N })}</p>
        <div className="mt-4 grid w-full grid-cols-2 rounded-full border border-fg/10 bg-shade/20 p-0.5 text-[11px]">
          {[t('scene.risk.model_random'), t('scene.risk.model_history')].map((l, i) => (
            <span key={l} className={cx('rounded-full py-1 text-center transition-colors duration-500', model === i ? 'bg-fg/10 text-ink-50' : 'text-ink-400')}>{l}</span>
          ))}
        </div>
        <p className="mt-2 text-center text-[10px] text-ink-500">{t('scene.risk.model_hint')}</p>
      </div>

      <div className="absolute bottom-4 left-6 flex gap-4 text-[11px] text-ink-300">
        <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 rounded" style={{ background: ORANGE }} />{t('scene.risk.legend_median')}</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-4 rounded-sm" style={{ background: VIOLET, opacity: 0.4 }} />{t('scene.risk.legend_range')}</span>
        <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 rounded" style={{ background: RED }} />{t('scene.risk.legend_runs_out')}</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- 2. spending rules: guardrails

const GR_N = 20
const DEV = [0, 0, -0.02, -0.05, -0.09, -0.14, -0.2, -0.24, -0.22, -0.17, -0.12, -0.07, -0.03, -0.01, 0.01, 0.02, 0.02, 0.03, 0.03, 0.04]
const CUT = (() => { let on = false; return DEV.map((d) => { if (!on && d < -0.15) on = true; else if (on && d > -0.05) on = false; return on }) })()

export function GuardrailsScene() {
  const step = useTimeline(GR_N, 420, 7)
  const X0 = 40, W = 560
  const x = (i: number) => X0 + (i / (GR_N - 1)) * W
  const plan = (i: number) => 100 * Math.pow(1.04, i)
  const yC = (v: number) => 170 - ((v - 60) / 170) * 130
  const actual = DEV.map((d, i) => plan(i) * (1 + d))
  const upto = actual.slice(0, step + 1).map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yC(v).toFixed(1)}`).join(' ')
  const planLine = Array.from({ length: GR_N }, (_, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yC(plan(i)).toFixed(1)}`).join(' ')
  const trigger = Array.from({ length: GR_N }, (_, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yC(plan(i) * 0.85).toFixed(1)}`).join(' ')
  const active = CUT[step]
  const bw = 20
  return (
    <div className="relative size-full">
      <Label className="absolute left-6 top-5">{t('scene.guardrails.title')}</Label>
      <AnimatePresence>
        {active && (
          <motion.div key="on" initial={{ opacity: 0, y: -6, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }}
            className="absolute right-6 top-4 rounded-full border border-ember-500/40 bg-ember-500/15 px-3 py-1 text-[12px] font-medium text-amber-200">
            {t('scene.guardrails.active', { cut: pct(0.25, 0) })}
          </motion.div>
        )}
        {!active && step > 0 && (
          <motion.div key="off" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute right-6 top-4 rounded-full border border-fg/10 bg-fg/[0.04] px-3 py-1 text-[12px] text-ink-300">
            {DEV[step] > -0.05 && step > 6 ? t('scene.guardrails.restored') : t('scene.guardrails.on_plan')}
          </motion.div>
        )}
      </AnimatePresence>
      <svg viewBox={`0 0 ${SCENE_W} ${SCENE_H}`} className="absolute inset-0 size-full">
        <g transform="translate(0 34)">
          <path d={`${planLine} ${Array.from({ length: GR_N }, (_, k) => { const i = GR_N - 1 - k; return `L${x(i).toFixed(1)} ${yC(plan(i) * 0.85).toFixed(1)}` }).join(' ')} Z`} fill={RED} opacity={0.06} />
          <path d={trigger} fill="none" stroke={RED} strokeOpacity={0.5} strokeDasharray="3 4" />
          <text x={X0 + W} y={yC(plan(GR_N - 1) * 0.85) + 14} fill={RED} fontSize="10" textAnchor="end" opacity={0.8}>{t('scene.guardrails.trigger', { behind: pct(0.15, 0) })}</text>
          <path d={planLine} fill="none" stroke="#a49dc0" strokeOpacity={0.6} strokeDasharray="5 5" strokeWidth={1.5} />
          <path d={upto} fill="none" stroke={active ? AMBER : ORANGE} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'stroke 0.3s' }} />
          <circle cx={x(step)} cy={yC(actual[step])} r={5.5} fill={active ? AMBER : ORANGE} stroke="#0f0d17" strokeWidth={2} />
        </g>
        <text x={X0} y={236} fill="#7a7399" fontSize="11" letterSpacing="1.4" style={{ textTransform: 'uppercase' }}>{t('scene.guardrails.spending_axis')}</text>
        {Array.from({ length: GR_N }, (_, i) => {
          const base = bw
          const show = i <= step
          const flex = 40 * (CUT[i] ? 0.75 : 1)
          const ess = 60
          const k = 0.8
          return (
            <g key={i} transform={`translate(${x(i) - base / 2} 0)`} opacity={show ? 1 : 0.1}>
              <motion.rect width={base} rx={2} fill="#7d8bb0" opacity={0.75} y={380 - ess * k} height={ess * k}
                initial={false} animate={{ scaleY: show ? 1 : 0.2 }} style={{ transformOrigin: '50% 100%', transformBox: 'fill-box' }} />
              <motion.rect width={base} rx={2} fill={CUT[i] ? AMBER : ORANGE} y={380 - ess * k - flex * k - 1} height={flex * k}
                initial={false} animate={{ scaleY: show ? 1 : 0.2 }} style={{ transformOrigin: '50% 100%', transformBox: 'fill-box' }} />
            </g>
          )
        })}
        <g fontSize="10" fill="#a49dc0">
          <rect x={X0} y={246} width="9" height="9" rx="2" fill="#7d8bb0" /><text x={X0 + 14} y={254}>{t('scene.guardrails.essential')}</text>
          <rect x={X0 + 74} y={246} width="9" height="9" rx="2" fill={ORANGE} /><text x={X0 + 88} y={254}>{t('scene.guardrails.flexible')}</text>
        </g>
      </svg>
    </div>
  )
}

// ---------------------------------------------------------------- 3. retirement date finder

const FIND_YEARS = Array.from({ length: 12 }, (_, i) => 2027 + i)
const FIND_SUCCESS = [31, 38, 46, 54, 62, 70, 78, 86, 91, 94, 96, 97]
const FIND_HIT = FIND_SUCCESS.findIndex((s) => s >= ROBUST * 100)

export function FinderScene() {
  const step = useTimeline(FIND_YEARS.length + 2, 430, 6)
  const done = step >= FIND_HIT
  const cur = Math.min(step, FIND_YEARS.length - 1)
  const shown = done ? FIND_HIT : cur
  const BX = 36, BW = 568, BH = 190, BY = 346
  const bw = BW / FIND_YEARS.length
  return (
    <div className="relative size-full">
      <Label className="absolute left-6 top-5">{t('scene.finder.title')}</Label>
      <div className="absolute left-6 top-9 flex items-end gap-4">
        <div className="font-display text-[64px] leading-none tnum text-ink-50">{FIND_YEARS[shown]}</div>
        <div className="pb-2">
          <div className={cx('font-display text-[28px] leading-none tnum', FIND_SUCCESS[shown] >= ROBUST * 100 ? 'text-emerald-300' : FIND_SUCCESS[shown] >= 60 ? 'text-amber-300' : 'text-red-300')}>{pct(FIND_SUCCESS[shown] / 100, 0)}</div>
          <div className="mt-1 text-[11px] text-ink-400">{t('scene.finder.chance')}</div>
        </div>
      </div>
      <AnimatePresence>
        {done && (
          <motion.div key="hit" initial={{ opacity: 0, y: 10, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 22 }}
            className="absolute right-6 top-6 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-right shadow-[0_0_40px_-8px_rgba(47,197,143,0.5)]">
            <div className="text-[10px] uppercase tracking-[0.16em] text-emerald-300">{t('scene.finder.earliest')}</div>
            <div className="mt-0.5 font-display text-[26px] leading-none text-ink-50">{formatDate(new Date(FIND_YEARS[FIND_HIT], 0, 1), { month: 'long', year: 'numeric' })}</div>
            <div className="mt-1 text-[11px] text-ink-300">{t('scene.finder.clears', { pct: pct(ROBUST, 0) })}</div>
          </motion.div>
        )}
      </AnimatePresence>
      <svg viewBox={`0 0 ${SCENE_W} ${SCENE_H}`} className="absolute inset-0 size-full">
        <line x1={BX} x2={BX + BW} y1={BY - ROBUST * BH} y2={BY - ROBUST * BH} stroke={GREEN} strokeDasharray="4 5" strokeOpacity={0.7} />
        <text x={BX} y={BY - ROBUST * BH - 6} fill={GREEN} fontSize="10">{t('scene.finder.target', { pct: pct(ROBUST, 0) })}</text>
        <line x1={BX} x2={BX + BW} y1={BY} y2={BY} stroke="rgba(255,255,255,0.18)" />
        {FIND_YEARS.map((yr, i) => {
          const h = (FIND_SUCCESS[i] / 100) * BH
          const grown = i <= (done ? FIND_YEARS.length : cur)
          const ok = FIND_SUCCESS[i] >= ROBUST * 100
          const hit = i === FIND_HIT && done
          return (
            <g key={yr}>
              <motion.rect x={BX + i * bw + 6} width={bw - 12} rx={5} y={BY - h} height={h}
                fill={hit ? GREEN : ok ? GREEN : i === cur && !done ? AMBER : ORANGE}
                initial={false} animate={{ scaleY: grown ? 1 : 0.02, opacity: grown ? (hit || !done ? 1 : 0.55) : 0.25 }}
                transition={{ duration: 0.35 }} style={{ transformOrigin: '50% 100%', transformBox: 'fill-box' }} />
              <text x={BX + i * bw + bw / 2} y={BY + 18} fill={hit ? '#6ee7b7' : '#7a7399'} fontSize="11" textAnchor="middle">{yr}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// ---------------------------------------------------------------- 4. stress tests: replay history

// Names are getters (read when shown, in the language in use); `out` is the age the money runs out.
const REPLAYS: { readonly name: string; year: number; path: number[]; lasts: boolean; out?: number }[] = [
  { get name() { return EPISODES[1929] }, year: 1929, lasts: false, out: 73, path: [100, 95, 88, 70, 52, 40, 30, 38, 42, 36, 28, 22, 16, 10, 6, 2, 0] },
  { get name() { return EPISODES[1966] }, year: 1966, lasts: false, out: 81, path: [100, 98, 90, 84, 78, 70, 66, 60, 56, 50, 44, 40, 34, 28, 22, 14, 8, 3, 0] },
  { get name() { return t('scene.stress.dot_com') }, year: 2000, lasts: true, path: [100, 92, 82, 74, 70, 72, 80, 90, 98, 108, 114, 120, 128, 138, 150, 160, 172, 185, 196, 210, 220, 232, 244, 256, 268, 280, 292, 304, 316, 328] },
  { get name() { return EPISODES[2008] }, year: 2008, lasts: true, path: [100, 88, 80, 86, 95, 104, 112, 122, 132, 144, 158, 172, 190, 208, 226, 246, 266, 290, 312, 336, 350, 366, 380, 396, 410, 424, 438, 452, 466, 480] },
]
/** The shock chips: the engine's shock names, the crash with its size. */
const shockChips = () => [t('scene.stress.crash', { fall: pct(0.35, 0) }), ...ENGINE_SHOCKS.filter((s) => s.kind !== 'crash').map((s) => s.title)]

export function StressScene() {
  const [lit, setLit] = useState(0)
  const chips = shockChips()
  useEffect(() => { const id = setInterval(() => setLit((l) => (l + 1) % chips.length), 1800); return () => clearInterval(id) }, [chips.length])
  const RW = 330, RH = 46
  return (
    <div className="relative size-full px-6 pt-5">
      <Label>{t('scene.stress.title')}</Label>
      <div className="mt-3 flex flex-wrap gap-2">
        {chips.map((s, i) => (
          <span key={s} className={cx('rounded-full border px-3 py-1 text-[11px] transition-colors duration-500', lit === i ? 'border-violet-300/50 bg-violet-400/15 text-violet-100' : 'border-fg/10 text-ink-400')}>{s}</span>
        ))}
      </div>
      <ul className="mt-3 space-y-2">
        {REPLAYS.map((r, ri) => {
          const max = Math.max(...r.path, 100)
          const n = r.path.length
          const pts = r.path.map((v, i) => `${i ? 'L' : 'M'}${((i / 29) * RW).toFixed(1)} ${(RH - 4 - (v / max) * (RH - 10)).toFixed(1)}`).join(' ')
          const endX = ((n - 1) / 29) * RW
          return (
            <motion.li key={r.year} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + ri * 0.18, duration: 0.5 }}
              className="grid grid-cols-[150px_1fr_126px] items-center gap-4 rounded-xl border border-fg/[0.07] bg-fg/[0.03] px-4 py-1.5">
              <div><div className="text-[13px] font-medium text-ink-100">{r.name}</div><div className="text-[11px] text-ink-400">{t('scene.stress.retire_into', { year: String(r.year) })}</div></div>
              <svg viewBox={`0 0 ${RW} ${RH}`} className="h-[46px] w-full overflow-visible" preserveAspectRatio="none">
                <line x1="0" x2={RW} y1={RH - 4} y2={RH - 4} stroke="rgba(255,255,255,0.12)" />
                <motion.path d={pts} fill="none" stroke={r.lasts ? GREEN : RED} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
                  initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.5 + ri * 0.35, duration: 1.8, ease: 'easeInOut' }} />
                {!r.lasts && <motion.circle cx={endX} cy={RH - 4} r={4} fill={RED} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 2.3 + ri * 0.35 }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />}
              </svg>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 2.2 + ri * 0.35 }}
                className={cx('flex items-center justify-end gap-1.5 text-[12px] font-medium', r.lasts ? 'text-emerald-300' : 'text-red-300')}>
                {r.lasts ? <><Check className="size-3.5" />{t('scene.stress.lasts_to', { age: 95 })}</> : <><X className="size-3.5" />{t('scene.stress.runs_out', { age: r.out ?? 0 })}</>}
              </motion.div>
            </motion.li>
          )
        })}
      </ul>
      <p className="absolute bottom-1 right-6 text-[9.5px] text-ink-500">{t('scene.stress.footnote')}</p>
    </div>
  )
}

// ---------------------------------------------------------------- 5. levers, with an AI idea that Ignite measures

interface Lev { id: string; readonly label: string; to: number; ai?: boolean }
const BASE = 62
// Labels are getters: read when shown, in the language in use.
const LEVERS: Lev[] = [
  { id: 'rule', get label() { return t('scene.levers.rule') }, to: 79 },
  { id: 'work', get label() { return t('lever.work_longer.label', { count: 2 }) }, to: 76 },
  { id: 'spend', get label() { return t('lever.spend_less.label', { pct: pct(0.1, 0) }) }, to: 73 },
  { id: 'home', get label() { return t('scene.levers.home', { pct: pct(0.2, 0) }) }, to: 70 },
  { id: 'car', get label() { return t('scene.levers.car') }, to: 66 },
]
const AI_LEVER: Lev = { id: 'ai', get label() { return t('scene.levers.ai') }, to: 74, ai: true }

export function LeversScene() {
  const step = useTimeline(5, 1500, 2)
  // 0: built-in rows, 1: AI asked, 2: AI row added (unmeasured), 3: measured, 4: sorted into place
  const rows = step >= 2 ? (step >= 4 ? [...LEVERS, AI_LEVER].sort((a, b) => b.to - a.to) : [...LEVERS, AI_LEVER]) : LEVERS
  return (
    <div className="relative size-full px-6 pt-5">
      <div className="flex items-center justify-between">
        <Label>{t('scene.levers.title')}</Label>
        <div className="flex items-center gap-2 text-[11px] text-ink-300"><span className="text-ink-400">{t('scene.levers.your_plan')}</span><span className="font-display text-base text-amber-300 tnum">{pct(BASE / 100, 0)}</span></div>
      </div>
      <ul className="mt-3 space-y-1.5">
        {rows.map((l, i) => {
          const measured = !l.ai || step >= 3
          return (
            <motion.li key={l.id} layout transition={{ type: 'spring', stiffness: 220, damping: 26 }}
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
              className={cx('grid grid-cols-[236px_1fr_88px] items-center gap-3 rounded-xl border px-3.5 py-2', l.ai ? 'border-violet-300/35 bg-violet-400/[0.09]' : 'border-fg/[0.07] bg-fg/[0.03]')}>
              <div className="flex items-center gap-2 truncate text-[12.5px] text-ink-100">
                <span className="w-4 text-[11px] text-ink-500 tnum">{i + 1}</span>
                <span className="truncate">{l.label}</span>
                {l.ai && <span className="flex shrink-0 items-center gap-1 rounded-full bg-violet-400/20 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-violet-200"><Sparkles className="size-2.5" />{t('scene.levers.ai_idea')}</span>}
              </div>
              <div className="relative h-2 overflow-hidden rounded-full bg-fg/[0.07]">
                <motion.div className="absolute inset-y-0 start-0 rounded-full" style={{ background: l.ai ? VIOLET : `linear-gradient(90deg, ${AMBER}, ${ORANGE})` }}
                  initial={{ width: `${BASE}%` }} animate={{ width: measured ? `${l.to}%` : `${BASE}%` }} transition={{ duration: 0.9, delay: l.ai ? 0.1 : 0.15 + i * 0.12, ease: 'easeOut' }} />
              </div>
              <div className="text-end text-[12px] tnum">
                {measured ? <><span className="font-medium text-emerald-300">{num(l.to - BASE, { signDisplay: 'always' })}</span><span className="text-ink-400"> → {pct(l.to / 100, 0)}</span></> : <span className="text-ink-500">{t('scene.levers.measuring')}</span>}
              </div>
            </motion.li>
          )
        })}
      </ul>
      <div className="absolute inset-x-6 bottom-4 flex items-center justify-between text-[11px]">
        <span className="text-ink-400">{t('scene.levers.footnote', { runs: SIM_N })}</span>
        <AnimatePresence mode="wait">
          <motion.span key={step >= 3 ? 'm' : step >= 1 ? 'a' : 'b'} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
            className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1', step >= 1 ? 'bg-violet-400/15 text-violet-100' : 'bg-fg/[0.05] text-ink-300')}>
            {step >= 3 ? <><Check className="size-3" />{t('scene.levers.ai_measured')}</> : step >= 1 ? <><Sparkles className="size-3" />{t('scene.levers.asking')}</> : t('scene.levers.ranked')}
          </motion.span>
        </AnimatePresence>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- 6. holdings -> return and risk

// Names are getters: read when shown, in the language in use.
const HOLDINGS: Holding[] = [
  { id: 'h1', get name() { return t('scene.holdings.global_fund') }, assetClass: 'globalEquity', amount: 900000, currency: 'SGD' },
  { id: 'h2', get name() { return CLASSES.govBonds.label }, assetClass: 'govBonds', amount: 300000, currency: 'SGD' },
  { id: 'h3', get name() { return CLASSES.cash.label }, assetClass: 'cash', amount: 150000, currency: 'SGD' },
  { id: 'h4', get name() { return t('scene.holdings.employer_shares') }, assetClass: 'singleStock', amount: 400000, currency: 'SGD' },
  { id: 'h5', name: 'Bitcoin', assetClass: 'crypto', amount: 60000, currency: 'SGD' },
]
const EST_A = { baseCurrency: 'SGD', inflation: 0.025, fxRates: {} } as Pick<Assumptions, 'baseCurrency' | 'inflation' | 'fxRates' | 'usdPerSgd'>
const est = estimateFromHoldings(HOLDINGS, EST_A)
const fmtK = (n: number) => formatMoney(n, 'SGD', { compact: true })

export function HoldingsScene() {
  const total = HOLDINGS.reduce((s, h) => s + h.amount, 0)
  const conc = Math.round(concentratedShare(est) * 100)
  const r = est ? est.returnRate * 100 : 5
  const v = est ? est.volatility * 100 : 12
  return (
    <div className="relative size-full px-6 pt-5">
      <Label>{t('scene.holdings.title')}</Label>
      <div className="mt-3 grid grid-cols-[1fr_232px] gap-5">
        <div>
          <ul className="space-y-1.5">
            {HOLDINGS.map((h, i) => (
              <motion.li key={h.id} initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.16, duration: 0.45 }}
                className="flex items-center gap-2.5 rounded-xl border border-fg/[0.07] bg-fg/[0.03] px-3 py-2">
                <i className="size-2.5 shrink-0 rounded-full" style={{ background: CLASSES[h.assetClass].color }} />
                <div className="min-w-0 flex-1"><div className="truncate text-[12.5px] text-ink-100">{h.name}</div><div className="text-[10px] text-ink-400">{CLASSES[h.assetClass].label}</div></div>
                <div className="text-[12.5px] tnum text-ink-200">{fmtK(h.amount)}</div>
              </motion.li>
            ))}
          </ul>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-fg/[0.06]">
            {HOLDINGS.map((h, i) => (
              <motion.div key={h.id} style={{ background: CLASSES[h.assetClass].color }} initial={{ width: 0 }} animate={{ width: `${(h.amount / total) * 100}%` }} transition={{ delay: 1 + i * 0.12, duration: 0.7, ease: 'easeOut' }} />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2.5">
          <Tile className="px-4 py-3">
            <div className="grid grid-cols-2 gap-3">
              <div><div className="text-[10px] uppercase tracking-[0.14em] text-ink-400">{t('scene.holdings.return')}</div><div className="mt-1 font-display text-[30px] leading-none tnum text-ink-50"><Count to={r} format={(x) => pct(x / 100, 1)} delay={1.4} /></div></div>
              <div><div className="text-[10px] uppercase tracking-[0.14em] text-ink-400">{t('scene.holdings.volatility')}</div><div className="mt-1 font-display text-[30px] leading-none tnum text-ink-50"><Count to={v} format={(x) => pct(x / 100, 1)} delay={1.4} /></div></div>
            </div>
            <div className="mt-2 text-[10px] text-ink-400">{t('scene.holdings.worked_out')}</div>
          </Tile>
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2.3 }}
            className="rounded-xl border border-amber-300/30 bg-amber-300/[0.08] px-3 py-2 text-[11.5px] leading-snug text-amber-100">
            {t('scene.holdings.concentration', { pct: pct(conc / 100, 0) })}
          </motion.div>
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 3.1 }}
            className="rounded-xl border border-violet-300/35 bg-violet-400/[0.09] px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-violet-200"><Sparkles className="size-3" />{t('scene.holdings.ai_title')}</div>
            <div className="mt-1.5 text-[11.5px] tnum text-ink-100">{t('scene.holdings.ai_range', { return_low: pct((r - 0.6) / 100, 1), return_high: pct((r + 0.9) / 100, 1), vol_low: pct((v - 1) / 100, 0), vol_high: pct((v + 2) / 100, 0) })}</div>
            <div className="mt-0.5 text-[10px] text-ink-400">{t('scene.holdings.ai_note')}</div>
          </motion.div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- 7. scenarios: branch and compare

const BR = {
  base: [100, 99, 97, 98, 100, 104, 112, 124, 140, 158, 178],
  work: [100, 101, 102, 106, 112, 120, 132, 148, 168, 192, 220],
  weak: [100, 98, 94, 92, 90, 90, 92, 94, 90, 80, 62],
}

export function BranchScene() {
  const CX = 300, CW = 320, CH = 150, CY = 36
  const max = 230
  const path = (a: number[]) => a.map((v, i) => `${i ? 'L' : 'M'}${(CX + (i / (a.length - 1)) * CW).toFixed(1)} ${(CY + CH - (v / max) * CH).toFixed(1)}`).join(' ')
  const pill = (top: number, left: number, color: string, label: string, sub: string | null, delay: number, delta?: boolean) => (
    <motion.div initial={{ opacity: 0, scale: 0.92, x: -8 }} animate={{ opacity: 1, scale: 1, x: 0 }} transition={{ delay, type: 'spring', stiffness: 260, damping: 22 }}
      className="absolute flex items-center gap-2 rounded-xl border border-fg/10 bg-fg/[0.05] px-3 py-1.5" style={{ top, left, width: 232 - (left - 20) }}>
      <i className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
      <div className="min-w-0 flex-1"><div className="truncate text-[12.5px] text-ink-100">{label}</div>{sub && <div className="truncate text-[10px] text-ink-400">{sub}</div>}</div>
      {delta && <span className="rounded bg-fg/10 px-1.5 text-[10px] text-ink-300">{t('scene.branch.changes', { count: 1 })}</span>}
    </motion.div>
  )
  const stats = [
    { c: ORANGE, name: t('scene.branch.base'), ok: 62, spend: 27 },
    { c: BLUE, name: t('scene.branch.plus_years', { count: 2 }), ok: 76, spend: 29 },
    { c: AMBER, name: t('scene.branch.weak_markets'), ok: 36, spend: 24 },
  ]
  return (
    <div className="relative size-full">
      <Label className="absolute left-6 top-5">{t('scene.branch.title')}</Label>
      <svg viewBox={`0 0 ${SCENE_W} ${SCENE_H}`} className="absolute inset-0 size-full">
        {['M38 82 V130 H52', 'M38 82 V196 H52'].map((d, i) => (
          <motion.path key={d} d={d} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth={1.5} strokeLinecap="round"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.7 + i * 0.25, duration: 0.5 }} />
        ))}
        {[0, 1, 2, 3].map((i) => <line key={i} x1={CX} x2={CX + CW} y1={CY + (i * CH) / 3} y2={CY + (i * CH) / 3} stroke={GRID} />)}
        <motion.path d={path(BR.weak)} fill="none" stroke={AMBER} strokeWidth={2.4} strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 1.9, duration: 1.4, ease: 'easeInOut' }} />
        <motion.path d={path(BR.work)} fill="none" stroke={BLUE} strokeWidth={2.4} strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 1.6, duration: 1.4, ease: 'easeInOut' }} />
        <motion.path d={path(BR.base)} fill="none" stroke={ORANGE} strokeWidth={3} strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 1.3, duration: 1.4, ease: 'easeInOut' }} />
      </svg>
      {pill(48, 20, ORANGE, t('scene.branch.family', { age: 43 }), null, 0.1)}
      {pill(102, 52, BLUE, t('lever.work_longer.label', { count: 2 }), t('scene.branch.stores_salary', { count: 2 }), 0.5, true)}
      {pill(168, 52, AMBER, t('scene.branch.weak_named', { rate: pct(0.04, 0) }), t('scene.branch.stores_return', { rate: pct(0.04, 1) }), 0.75, true)}
      {pill(236, 20, GREEN, t('scene.branch.bob'), null, 1.0)}
      <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4 }} className="absolute left-6 top-[300px] w-[230px] text-[11px] leading-snug text-ink-400">
        {t('scene.branch.fork_note')}
      </motion.p>
      <div className="absolute grid grid-cols-3 gap-2" style={{ left: CX, top: 222, width: CW }}>
        {stats.map((s, i) => (
          <motion.div key={s.c} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2.4 + i * 0.15 }} className="rounded-xl border border-fg/[0.08] bg-fg/[0.035] px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[10.5px] text-ink-300"><i className="size-2 rounded-full" style={{ background: s.c }} />{s.name}</div>
            <div className={cx('mt-1.5 font-display text-[26px] leading-none tnum', s.ok >= 70 ? 'text-emerald-300' : s.ok >= 50 ? 'text-amber-300' : 'text-red-300')}><Count to={s.ok} format={(x) => pct(x / 100, 0)} delay={2.5 + i * 0.15} duration={1} /></div>
            <div className="mt-1 text-[10px] text-ink-400">{t('scene.branch.sustainable', { amount: formatMoney(s.spend * 1000, 'SGD', { compact: true }) })}</div>
          </motion.div>
        ))}
      </div>
    </div>
  )
}
