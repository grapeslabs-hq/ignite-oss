import { useEffect, useMemo, useState } from 'react'
import type { Resolved } from '../engine/types.ts'
import { heavyAnalysis, quickAnalysis, type HeavyAnalysis } from '../engine/analysis.ts'
import { currentRates } from '../engine/currency.ts'
import { language, messages } from '../i18n.ts'

// ---------------------------------------------------------------- worker plumbing

let worker: Worker | null | undefined
let seq = 0
const waiting = new Map<number, (h: HeavyAnalysis | null) => void>()

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('../engine/analysis.worker.ts', import.meta.url), { type: 'module' })
    // The worker's texts (lever names, for one) in the page's language.
    worker.postMessage({ kind: 'language', lang: language(), messages: messages() })
    worker.onmessage = (e: MessageEvent<{ id: number; result?: HeavyAnalysis; error?: string }>) => {
      const cb = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      cb?.(e.data.error ? null : e.data.result ?? null)
    }
    worker.onerror = () => {
      // Fall back to the main thread if the worker can't run (old browser, blocked script…).
      worker = null
      for (const cb of waiting.values()) cb(null)
      waiting.clear()
    }
  } catch {
    worker = null
  }
  return worker
}

// ---------------------------------------------------------------- cache

interface Entry { key: string; heavy: HeavyAnalysis }
/** Latest heavy result per scenario (and run count), so the UI always has real numbers for *this* scenario. */
const cache = new Map<string, Entry>()
const latestRequested = new Map<string, string>()

/**
 * Full analysis for a resolved scenario. The deterministic projection is computed synchronously (cheap);
 * Monte Carlo and the sustainable-spend solver come from a Web Worker. While a newer heavy result is on its way,
 * the previous one for the same scenario is shown and `pending` is true.
 */
export function useAnalysis(r: Resolved, spendFactor = 1, runs = 400) {
  const quick = useMemo(() => quickAnalysis(r, spendFactor), [r, spendFactor])
  const key = useMemo(() => JSON.stringify([r.assumptions, r.flows, r.oneOffs, spendFactor, runs, currentRates().date]), [r, spendFactor, runs])
  const cacheKey = `${r.scenario.id}|${runs}`
  const [, rerender] = useState(0)

  let entry = cache.get(cacheKey)
  if (!entry) {
    // First time we see this scenario: compute directly so we never show another scenario's numbers.
    entry = { key, heavy: heavyAnalysis(r, spendFactor, runs) }
    cache.set(cacheKey, entry)
  }
  const pending = entry.key !== key

  useEffect(() => {
    if (!pending) return
    latestRequested.set(cacheKey, key)
    let cancelled = false
    // Debounce: while someone is typing or dragging a slider, only the last state is worth computing.
    const timer = setTimeout(() => {
      const done = (h: HeavyAnalysis | null) => {
        if (cancelled || latestRequested.get(cacheKey) !== key) return
        cache.set(cacheKey, { key, heavy: h ?? heavyAnalysis(r, spendFactor, runs) })
        rerender((n) => n + 1)
      }
      const w = getWorker()
      if (!w) return done(null)
      const id = ++seq
      waiting.set(id, done)
      w.postMessage({ id, r, spendFactor, runs, fx: currentRates() })
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [pending, key, cacheKey, r, spendFactor, runs])

  return { ...quick, ...entry.heavy, pending }
}
