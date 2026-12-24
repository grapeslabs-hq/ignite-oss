/// <reference lib="webworker" />
// Runs the expensive parts of the analysis off the main thread so typing and sliders stay smooth.
import { heavyAnalysis } from './analysis.ts'
import { monteCarlo } from './montecarlo.ts'
import { findStopWorkDate } from './finder.ts'
import { levers, sensitivity } from './stress.ts'
import { setRates, type FxTable } from './currency.ts'
import type { FinderTarget, Resolved } from './types.ts'
import { setLanguage, type Messages } from '../i18n.ts'

type Msg =
  | { kind: 'language'; lang: string; messages: Messages }
  | { kind?: 'analysis'; id: number; r: Resolved; spendFactor: number; runs: number; fx: FxTable }
  | { kind: 'insights'; id: number; r: Resolved; fx: FxTable }
  | { kind: 'finder'; id: number; r: Resolved; target: FinderTarget; capAge: number; fx: FxTable }
  | { kind: 'bands'; id: number; r: Resolved; runs: number; fx: FxTable }

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data
  if (m.kind === 'language') return setLanguage(m.lang, m.messages)
  try {
    setRates(m.fx) // the worker has its own copy of the engine, so it needs today's rates too
    if (m.kind === 'insights') {
      self.postMessage({ id: m.id, result: { ...levers(m.r), tornado: sensitivity(m.r) } })
    } else if (m.kind === 'bands') {
      const mc = monteCarlo(m.r, { runs: m.runs })
      self.postMessage({ id: m.id, result: { bands: mc.bands, success: mc.success } })
    } else if (m.kind === 'finder') {
      const result = findStopWorkDate(m.r, m.target, { capAge: m.capAge, onPoint: (point) => self.postMessage({ id: m.id, progress: point }) })
      self.postMessage({ id: m.id, result })
    } else {
      self.postMessage({ id: m.id, result: heavyAnalysis(m.r, m.spendFactor, m.runs) })
    }
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err) })
  }
}
