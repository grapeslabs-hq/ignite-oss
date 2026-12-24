import { useMemo } from 'react'
import { useStore } from './store.ts'
import { useActive } from './derived.ts'
import { compareActuals } from '../engine/tracking.ts'

/** Plan-vs-actual comparison for the active scenario (used by the Track view and the Overview strip). */
export function useTracking() {
  const r = useActive()
  const actuals = useStore((s) => s.ws.actuals)
  return useMemo(() => compareActuals(r, actuals ?? []), [r, actuals])
}
