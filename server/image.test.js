// scripts/deploy.sh installs a release from a list of files and folders. Every file that server code can reach by a
// relative import (the engine among them) must be among what it copies, or the new release does not start.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Files reachable from `entry` through relative imports (type-only imports are removed before running). */
function reachable(entry, seen = new Set()) {
  if (seen.has(entry)) return seen
  seen.add(entry)
  if (entry.endsWith('.json')) return seen
  const code = readFileSync(entry, 'utf8')
  // Static imports and re-exports, side-effect imports, import() and new URL(..., import.meta.url) of a module.
  const patterns = [/^(?:import|export)\b(?!\s+type\b)[^'"]*?\bfrom\s*['"](\.[^'"]+)['"]/gm, /^import\s*['"](\.[^'"]+)['"]/gm, /\bimport\(\s*['"](\.[^'"]+)['"]/g, /new URL\(\s*['"](\.[^'"]+\.(?:js|ts))['"]\s*,\s*import\.meta\.url/g]
  for (const pattern of patterns) for (const m of code.matchAll(pattern)) reachable(resolve(dirname(entry), m[1]), seen)
  return seen
}

test('everything the server imports is part of a release', () => {
  const list = /tar -C "\$here" -cf - ([\s\S]*?)\| tar/.exec(readFileSync(join(root, 'scripts', 'deploy.sh'), 'utf8'))[1]
  const copied = list.replaceAll('\\', ' ').split(/\s+/).filter(Boolean)
  const entries = readdirSync(join(root, 'server')).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => join(root, 'server', f))
  const files = new Set()
  for (const e of entries) reachable(e, files)
  const missing = [...files].map((f) => relative(root, f)).filter((f) => !copied.some((c) => f === c || f.startsWith(`${c}/`)))
  assert.deepEqual(missing, [])
})
