#!/usr/bin/env bash
# Saves the accounts, plans and settings in one archive, while Ignite runs.
#
#   sudo ./scripts/backup.sh [folder]      (default /var/backups/ignite)
#
# Sessions, assistant connections and the setup code are left out: after a restore everyone signs in again.
# The archive holds everybody's plans, your mail password and your AI key: keep it private, and copy it off the server.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'backup: run it as root (sudo)' >&2; exit 1; }
out=$(mkdir -p "${1:-/var/backups/ignite}" && cd "${1:-/var/backups/ignite}" && pwd)
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp /etc/ignite/ignite.env "$tmp/ignite.env"
archive=$out/ignite-$(date -u +%Y%m%d-%H%M%S).tar.gz
# Every file is replaced whole (written beside, then renamed), so each one in the archive is complete.
# 1 means a file came or went while tar read the folder, which a running server does; the name appears when it is whole.
code=0
tar -czf "$archive.part" \
  --exclude='*.tmp' --exclude=ignite/sessions.json --exclude=ignite/mcp-grants.json --exclude=ignite/setup-code \
  -C "$tmp" ignite.env -C /var/lib --transform='s,^ignite\(/\|$\),data\1,' ignite || code=$?
if [ "$code" -gt 1 ]; then
  rm -f "$archive.part"
  echo 'backup: could not write the archive' >&2
  exit 1
fi
mv "$archive.part" "$archive"
echo "$archive"
