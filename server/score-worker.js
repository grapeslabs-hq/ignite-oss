// The worker thread of computeScore (score.js).
import { parentPort, workerData } from 'node:worker_threads'
import { scorePlan } from './score.js'

parentPort.postMessage(scorePlan(workerData))
