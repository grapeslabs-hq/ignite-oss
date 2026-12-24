import type { Assumptions } from '../engine/types.ts'
import type { ScenarioPatch } from '../engine/stress.ts'
import type { Scenario } from '../engine/types.ts'
import { t } from '../i18n.ts'
import { createScenario, patchScenario, removeItem, setAssumption, transaction, upsertItem } from './store.ts'

/** Save a patch as a fork holding exactly those changes (no new persistence code: the existing store calls). */
export function forkWithPatch(r: { scenario: { id: string; name: string } }, patch: ScenarioPatch | undefined, name: string, aiIdea?: Scenario['aiIdea']) {
  return transaction(() => forkSteps(r, patch, name, aiIdea))
}
function forkSteps(r: { scenario: { id: string; name: string } }, patch: ScenarioPatch | undefined, name: string, aiIdea?: Scenario['aiIdea']) {
  const id = createScenario('fork', r.scenario.id, name)
  if (aiIdea) patchScenario(id, { aiIdea, description: t('store.fork.ai_description', { label: aiIdea.label, reason: aiIdea.reason }).slice(0, 300) })
  if (patch?.assumptions) for (const [k, v] of Object.entries(patch.assumptions)) setAssumption(id, k as keyof Assumptions, v as never)
  for (const f of patch?.flows ?? []) upsertItem(id, 'flows', f)
  for (const o of patch?.oneOffs ?? []) upsertItem(id, 'oneOffs', o)
  for (const fid of patch?.removeFlows ?? []) removeItem(id, 'flows', fid)
  for (const oid of patch?.removeOneOffs ?? []) removeItem(id, 'oneOffs', oid)
  return id
}
