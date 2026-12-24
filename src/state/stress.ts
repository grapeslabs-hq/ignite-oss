import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Resolved } from '../engine/types.ts'
import { levers, sensitivity, type Assessment, type Lever, type TornadoRow } from '../engine/stress.ts'
import { currentRates } from '../engine/currency.ts'
import { language, messages } from '../i18n.ts'

export interface Insights { base: Assessment; levers: Lever[]; tornado: { base: number; rows: TornadoRow[] } }

// Own worker, like the finder: a run takes a second or two and must not hold up the Overview's analysis.
let worker: Worker | null | undefined
let seq = 0
const waiting = new Map<number, (r: Insights | null) => void>()
function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('../engine/analysis.worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({ kind: 'language', lang: language(), messages: messages() }) // its texts in the page's language
    worker.onmessage = (e: MessageEvent<{ id: number; result?: Insights; error?: string }>) => {
      const cb = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      cb?.(e.data.error ? null : e.data.result ?? null)
    }
    worker.onerror = () => { worker = null; for (const cb of waiting.values()) cb(null); waiting.clear() }
  } catch { worker = null }
  return worker
}

const cache = new Map<string, { key: string; result: Insights }>()

/** Levers and sensitivity for a resolved scenario: on demand or by itself (`auto`), cached per scenario, marked stale after edits. */
export function useInsights(r: Resolved, auto = false) {
  const key = useMemo(() => JSON.stringify([r.assumptions, r.flows, r.oneOffs, currentRates().date]), [r])
  const sid = r.scenario.id
  const [, rerender] = useState(0)
  const [running, setRunning] = useState(false)
  const live = useRef(0)
  const run = useCallback(() => {
    const token = ++live.current
    setRunning(true)
    const finish = (res: Insights | null) => {
      if (token !== live.current) return // left the scenario, or a newer run started
      const result = res ?? { ...levers(r), tornado: sensitivity(r) }
      cache.set(sid, { key, result })
      setRunning(false)
      rerender((n) => n + 1)
    }
    const w = getWorker()
    if (!w) { setTimeout(() => finish(null), 20); return }
    const id = ++seq
    waiting.set(id, finish)
    w.postMessage({ kind: 'insights', id, r, fx: currentRates() })
  }, [r, key, sid])
  // Leaving the scenario drops its run, so the next one must not keep showing "testing".
  useEffect(() => () => { live.current++; setRunning(false) }, [sid])
  const entry = cache.get(sid)
  const fresh = entry?.key === key
  // `auto`: measure without being asked, and again (after a pause) when the plan changes. A fresh result is never run twice.
  useEffect(() => {
    if (!auto || fresh) return
    const timer = setTimeout(run, 300)
    return () => clearTimeout(timer)
  }, [auto, fresh, run])
  return { run, running, result: entry?.result ?? null, stale: !!entry && !fresh }
}
