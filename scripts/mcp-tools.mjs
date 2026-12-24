// Writes api/mcp-tools.json, the tool list the AI assistant connection offers: the module's own tools/list for a connection, from the real tool definitions of server/mcp.js, with
// no server and no data. `node scripts/mcp-tools.mjs` writes it; `--check` fails when the file is out of date (the test
// server/mcp.test.js also compares it with what the running server answers).
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as net from '../server/lib/net.js'
import * as problem from '../server/lib/problem.js'
import { createRateLimiter } from '../server/lib/session.js'
import { createIgniteMcp } from '../server/mcp.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const FILE = fileURLToPath(new URL('../api/mcp-tools.json', import.meta.url))
const none = () => null
const { mcp } = createIgniteMcp({
  publicUrl: () => 'https://ignite.example.test', dataDir: mkdtempSync(join(tmpdir(), 'ignite-mcp-tools-')), enabled: () => false,
  identify: none, signIn: none, accountActive: () => true, workspaceOf: none, rates: none, withSwr: () => false, goalsOn: () => false,
  net, clientIp: () => '', problem, createRateLimiter, log: { info: none, warn: none, error: none },
})
const text = `${JSON.stringify({ tools: mcp.toolList('read write') }, null, 2)}\n`

if (process.argv.includes('--check')) {
  if (readFileSync(FILE, 'utf8') !== text) { console.error('api/mcp-tools.json is out of date: run node scripts/mcp-tools.mjs'); process.exit(1) }
} else {
  writeFileSync(FILE, text)
  console.log(`wrote ${FILE}`)
}
