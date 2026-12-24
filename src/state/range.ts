import { useEffect, useMemo, useState } from 'react'
import type { Range, Resolved } from '../engine/types.ts'
import { monteCarlo, type Band } from '../engine/montecarlo.ts'
import { currentRates } from '../engine/currency.ts'
import { rangeOf } from '../engine/goals.ts'
import { fromCheckIn, trackingView } from '../engine/tracking.ts'
import { language, messages } from '../i18n.ts'

// The simulated range around the plan: 400 runs of the plan as Track compares
// it (growth monthly). A dedicated worker, so it holds up neither the Overview's analysis nor typing.
const RUNS = 400
export interface Bands { bands: Band[]; success: number }

let worker: Worker | null | undefined
let seq = 0
const waiting = new Map<number, (b: Bands | null) => void>()
function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('../engine/analysis.worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({ kind: 'language', lang: language(), messages: messages() })
    worker.onmessage = (e: MessageEvent<{ id: number; result?: Bands; error?: string }>) => {
      const cb = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      cb?.(e.data.error ? null : e.data.result ?? null)
    }
    worker.onerror = () => { worker = null; for (const cb of waiting.values()) cb(null); waiting.clear() }
  } catch { worker = null }
  return worker
}

const cache = new Map<string, Bands>()
const keyOf = (r: Resolved) => JSON.stringify([r.assumptions, r.flows, r.oneOffs, currentRates().date])

/** The bands of a resolved plan, null until they are in. `on` false: nothing is computed. */
function useBands(r: Resolved | null, on: boolean): Bands | null {
  const key = useMemo(() => (r ? keyOf(r) : ''), [r])
  const [, rerender] = useState(0)
  useEffect(() => {
    if (!on || !r || cache.has(key)) return
    let cancelled = false
    const done = (b: Bands | null) => {
      if (cancelled) return
      if (cache.size > 40) cache.clear()
      cache.set(key, b ?? (() => { const mc = monteCarlo(r, { runs: RUNS }); return { bands: mc.bands, success: mc.success } })())
      rerender((n) => n + 1)
    }
    // Debounced: while someone types, only the last state is worth computing.
    const timer = setTimeout(() => {
      const w = getWorker()
      if (!w) return done(null)
      const id = ++seq
      waiting.set(id, done)
      w.postMessage({ kind: 'bands', id, r, runs: RUNS, fx: currentRates() })
    }, 150)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [on, r, key])
  return on && r ? cache.get(key) ?? null : null
}

export interface TrackRange {
  /** The range from the plan's start, and the plan's odds. */
  plan: { range: Range; success: number } | null
  /** The range from the latest check-in on, for the odds of a goal with a month. */
  fromLatest: Range | null
}

/** What Track needs to place check-ins and goals among simulated markets. `latest` is the newest check-in in base currency. */
export function useTrackRange(r: Resolved, latest: { date: string; value: number } | null, on: boolean, wantLatest: boolean): TrackRange {
  const view = useMemo(() => trackingView(r), [r])
  const restarted = useMemo(() => (latest && wantLatest ? fromCheckIn(view, latest.date, latest.value) : null), [view, latest?.date, latest?.value, wantLatest])
  const main = useBands(view, on)
  const from = useBands(restarted, on && wantLatest)
  return useMemo(() => ({
    plan: main ? { range: rangeOf(main.bands, view.assumptions.startAssets), success: main.success } : null,
    fromLatest: from && restarted ? rangeOf(from.bands, restarted.assumptions.startAssets) : null,
  }), [main, from, view, restarted])
}
