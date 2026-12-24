#!/usr/bin/env bash
# Installs the dependencies, checks the translations and the types, builds, and runs every test.
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --ignore-scripts --no-audit --no-fund
node scripts/check-locales.mjs .
node scripts/mcp-tools.mjs --check
npm run build
node --test 'server/**/*.test.js' 'src/**/*.test.ts' 'test/**/*.test.js'
