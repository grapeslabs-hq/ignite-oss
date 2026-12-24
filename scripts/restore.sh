#!/usr/bin/env bash
# Brings back an archive made by scripts/backup.sh, on a server where Ignite is deployed.
#
#   sudo ./scripts/restore.sh ignite-<date>.tar.gz --yes
#
# What is there now is moved aside (/var/lib/ignite.before-<date>), not deleted. The settings of this server stay; the
# backup's ignite.env is inside the archive for you to read.
set -euo pipefail
die() { echo "restore: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die 'run it as root (sudo)'
archive=${1:-}
[ -f "$archive" ] || die 'usage: restore.sh <archive> --yes'
[ "${2:-}" = --yes ] || die "this replaces every account and plan on this server with those in $archive. Add --yes to do it."
[ -f /etc/ignite/ignite.env ] || die 'run scripts/setup-server.sh and scripts/deploy.sh first'

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tar -xzf "$archive" -C "$tmp" --no-same-owner
if [ ! -f "$tmp/data/users.json" ] || [ ! -f "$tmp/ignite.env" ]; then die 'not an Ignite backup'; fi

stamp=$(date -u +%Y%m%d-%H%M%S)
# everything is put together beside the data folder first: a full disk stops here, with Ignite still running
new=/var/lib/ignite.new-$stamp
trap 'rm -rf "$tmp" "$new"' EXIT
install -d -m 700 "$new"
cp -R "$tmp/data/." "$new/"
chown -R ignite:ignite "$new"

systemctl stop ignite
mv /var/lib/ignite "/var/lib/ignite.before-$stamp"
mv "$new" /var/lib/ignite
systemctl start ignite
echo "Restored. The earlier data is in /var/lib/ignite.before-$stamp"
