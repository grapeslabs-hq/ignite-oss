#!/usr/bin/env bash
# Installs the dependencies and builds the app into dist/ (the User guide, the type check and the front end).
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --ignore-scripts --no-audit --no-fund
npm run build
