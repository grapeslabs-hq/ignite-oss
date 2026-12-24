import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Resolved } from '../engine/types.ts'
import type { Assessment, Lever } from '../engine/stress.ts'
import { buildLeversPayload, scoreAiOps, type AiSuggestions, type PayloadOptions } from '../engine/aiLevers.ts'
import { currentRates } from '../engine/currency.ts'
import { apiFetch, t } from '../i18n.ts'

interface Entry { key: string; rows: Lever[]; notes: string[]; dropped: number; createdAt: number }
/** Latest AI ideas per scenario, kept for the session and marked stale when the plan changes (they are never saved in the plan). */
const cache = new Map<string, Entry>()

/** Ask the server for ideas, then MEASURE each one here with the same simulation as the built-in levers. */
export async function fetchAiLevers(r: Resolved, builtIn: Lever[], base: Assessment, opts: PayloadOptions, signal: AbortSignal): Promise<Omit<Entry, 'key'>> {
  const { payload, aliases } = buildLeversPayload(r, builtIn, base.success, opts)
  const res = await apiFetch('/api/ai/levers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || t('ai.request_failed', { status: String(res.status) }))
  const s = body.suggestions as AiSuggestions
  const rows = scoreAiOps(r, s.operations, aliases, base)
  return { rows, notes: s.notes, dropped: s.dropped + (s.operations.length - rows.length), createdAt: s.createdAt }
}

export function useAiLevers(r: Resolved) {
  const key = useMemo(() => JSON.stringify([r.assumptions, r.flows, r.oneOffs, r.holdings, currentRates().date]), [r])
  const sid = r.scenario.id
  const [, rerender] = useState(0)
  const live = useRef(0)
  useEffect(() => () => { live.current++ }, [sid])
  const entry = cache.get(sid)
  const ask = useCallback(async (builtIn: Lever[], base: Assessment, opts: PayloadOptions, signal: AbortSignal) => {
    const token = ++live.current
    const out = await fetchAiLevers(r, builtIn, base, opts, signal)
    cache.set(sid, { key, ...out })
    if (token === live.current) rerender((n) => n + 1)
  }, [r, key, sid])
  const clear = useCallback(() => { cache.delete(sid); rerender((n) => n + 1) }, [sid])
  return { entry: entry ?? null, stale: !!entry && entry.key !== key, ask, clear }
}
