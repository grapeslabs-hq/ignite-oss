import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FinderTarget, Resolved } from '../engine/types.ts'
import { DEFAULT_TARGET, findStopWorkDate, type FinderPoint, type FinderResult } from '../engine/finder.ts'
import { currentRates } from '../engine/currency.ts'
import { language, messages } from '../i18n.ts'

// A dedicated worker: a finder run takes seconds and must not hold up the Overview's own analysis.
let worker: Worker | null | undefined
let seq = 0
const waiting = new Map<number, { onPoint: (p: FinderPoint) => void; done: (r: FinderResult | null) => void }>()
function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('../engine/analysis.worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({ kind: 'language', lang: language(), messages: messages() }) // its texts in the page's language
    worker.onmessage = (e: MessageEvent<{ id: number; result?: FinderResult; progress?: FinderPoint; error?: string }>) => {
      const w = waiting.get(e.data.id)
      if (!w) return
      if (e.data.progress) return w.onPoint(e.data.progress)
      waiting.delete(e.data.id)
      w.done(e.data.error ? null : e.data.result ?? null)
    }
    worker.onerror = () => { worker = null; for (const w of waiting.values()) w.done(null); waiting.clear() }
  } catch { worker = null }
  return worker
}

interface Entry { key: string; capAge: number; target: FinderTarget; result: FinderResult }
const cache = new Map<string, Entry>() // per scenario: the latest answer

/**
 * "When can I stop working?" for a resolved scenario. Runs on demand (a few seconds), streams the curve as it is
 * computed, and keeps the last answer per scenario: after an edit it is shown as stale until recalculated.
 */
export function useFinder(r: Resolved, capAge: number) {
  const target = r.assumptions.finderTarget ?? DEFAULT_TARGET
  const key = useMemo(() => JSON.stringify([r.assumptions, r.flows, r.oneOffs, currentRates().date]), [r])
  const sid = r.scenario.id
  const [, rerender] = useState(0)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<FinderPoint[]>([])
  const live = useRef(0)

  const run = useCallback(() => {
    const token = ++live.current
    setRunning(true)
    setProgress([])
    const finish = (res: FinderResult | null) => {
      if (token !== live.current) return
      const result = res ?? findStopWorkDate(r, target, { capAge })
      cache.set(sid, { key, capAge, target, result })
      setRunning(false)
      rerender((n) => n + 1)
    }
    const w = getWorker()
    if (!w) { setTimeout(() => finish(null), 20); return }
    const id = ++seq
    waiting.set(id, { onPoint: (p) => token === live.current && setProgress((a) => [...a, p]), done: finish })
    w.postMessage({ kind: 'finder', id, r, target, capAge, fx: currentRates() })
  }, [r, target, capAge, key, sid])

  useEffect(() => () => { live.current++ }, [sid])
  const entry = cache.get(sid)
  const stale = !!entry && (entry.key !== key || entry.capAge !== capAge)
  return { run, running, progress, result: entry?.result ?? null, stale, target }
}
