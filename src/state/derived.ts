import { DEFAULT_GUARDRAILS } from '../engine/simulate.ts'
import { applyPatch, type ScenarioPatch } from '../engine/stress.ts'
import { useMemo } from 'react'
import { useStore } from './store.ts'
import { resolveScenario } from '../engine/resolve.ts'
import type { Assumptions, Resolved, Scenario } from '../engine/types.ts'

export function useActive() {
  const scenarios = useStore((s) => s.ws.scenarios)
  const activeId = useStore((s) => s.ws.activeId)
  // New exchange rates change every converted number, so they produce a fresh resolved scenario.
  const fx = useStore((s) => s.fx)
  return useMemo(() => resolveScenario(scenarios, activeId), [scenarios, activeId, fx])
}

export interface WhatIf {
  returnDelta: number
  inflationDelta: number
  spendFactor: number
  /** Apply default spending guardrails (when the scenario has no rule of its own). */
  cutBack?: boolean
  /** An arbitrary unsaved change (from the Levers panel), applied before the sliders. */
  patch?: ScenarioPatch
  patchLabel?: string
  /** Set when the patch came from an AI-suggested idea (so the banner and a saved fork are marked). */
  patchAi?: Scenario['aiIdea']
}
export const NO_WHATIF: WhatIf = { returnDelta: 0, inflationDelta: 0, spendFactor: 1 }

export function applyWhatIf(r: Resolved, whatIf: WhatIf): Resolved {
  const w = whatIf
  r = applyPatch(r, w.patch)
  const rule = w.cutBack && (r.assumptions.spendingRule?.kind ?? 'fixed') === 'fixed' ? DEFAULT_GUARDRAILS : r.assumptions.spendingRule
  if (w.returnDelta === 0 && w.inflationDelta === 0 && rule === r.assumptions.spendingRule) return r
  const assumptions: Assumptions = {
    ...r.assumptions,
    spendingRule: rule,
    returnRate: r.assumptions.returnRate + w.returnDelta,
    inflation: r.assumptions.inflation + w.inflationDelta,
  }
  return { ...r, assumptions }
}
