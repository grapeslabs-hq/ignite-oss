// The worker thread of computePlanTool (server/mcp.js): one tool's calculation, off the request thread.
import { parentPort, workerData } from 'node:worker_threads'
import { PlanToolError, runPlanTool } from './mcp-plan.js'

try {
  parentPort.postMessage({ ok: runPlanTool(workerData) })
} catch (e) {
  parentPort.postMessage(e instanceof PlanToolError ? { refused: e.message } : { failed: e?.name || 'Error' })
}
