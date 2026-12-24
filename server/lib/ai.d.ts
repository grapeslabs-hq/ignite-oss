// Types of ai.js: the connection to an OpenAI-style chat completions API.
export declare const KINDS: Readonly<Record<'limitReached' | 'busy' | 'tooLarge' | 'invalidRequest' | 'badOutput' | 'refused' | 'unavailable' | 'conflict', string>>
export interface Remaining { dayRequests: number | null; dayTokens: null; monthRequests: null; monthTokens: null }
export interface Failure { ok: false; status: number; kind: string; scope?: string; resetsAt?: string; problem: { kind: string } }
export interface Completion { ok: true; status: number; id: string; output: unknown; usage: { inputTokens: number; outputTokens: number }; remaining: Remaining; replayed: boolean }
export interface Usage { ok: true; status: number; userID: string; remaining: Remaining; resetsAt: { day: string; month: string } }
export interface CompleteInput {
  userID: string
  messages: { role: 'system' | 'user'; content: string }[]
  output?: { type: 'text' } | { type: 'json_schema'; name?: string; schema: object }
  maxOutputTokens?: number
  language?: string
  purpose?: string
}
export interface Llm {
  enabled: boolean
  complete(input: CompleteInput): Promise<Completion | Failure>
  usage(userID: string): Promise<Usage | Failure>
  deleteUser(userID: string): Promise<{ ok: true; status: number }>
}
export declare function createLlm(options?: {
  url?: string; key?: string; model?: string; perPerson?: number | string; total?: number | string; stateFile?: string
  fetchImpl?: typeof fetch; log?: { warn(message: string): void }; timeoutMs?: number; now?: () => number
}): Llm
export declare function fits(value: unknown, schema: unknown): boolean
