#!/usr/bin/env bash
# Owner only, as root on the host: issues one single-use B2.3 capture authorization for the
# installed release. It is bound to that release's commit and manifest and to this host, and valid
# for the given minutes from now (1 to 1440). It refuses to replace an authorization already there.
# Usage: issue-authorization.sh <release folder> <minutes> [authorization file]
set -euo pipefail
export LC_ALL=C

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
utc() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ; }

release=${1:?usage: issue-authorization.sh <release folder> <minutes> [authorization file]}
minutes=${2:?usage: issue-authorization.sh <release folder> <minutes> [authorization file]}
target=${3:-/etc/popup-track-b/authorization.json}
machine_id_file=${MACHINE_ID_FILE:-/etc/machine-id}

[[ $minutes =~ ^[0-9]{1,4}$ ]] && ((10#$minutes >= 1 && 10#$minutes <= 1440)) ||
  { echo "minutes must be 1 to 1440" >&2; exit 64; }
[ ! -e "$target" ] || { echo "refusing: $target exists; remove the previous authorization first" >&2; exit 1; }

commit=$(tr -d '\n' <"$release/RELEASE_COMMIT")
manifest=$(sha256 "$release/MANIFEST.sha256")
machine=$(tr -d '\n' <"$machine_id_file")
nonce=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
[[ $commit =~ ^[0-9a-f]{40}$ && $machine =~ ^[0-9a-f]{32}$ && $nonce =~ ^[0-9a-f]{32}$ ]] ||
  { echo "refusing: unexpected release commit, machine id or nonce" >&2; exit 1; }

now=$(date -u +%s)
temporary=$(mktemp "$target.XXXXXX")
trap 'rm -f "$temporary"' EXIT
printf '{"version":1,"purpose":"b2.3-one-shot-capture","nonce":"%s","releaseCommit":"%s","manifestSha256":"%s","machineId":"%s","notBefore":"%s","notAfter":"%s"}\n' \
  "$nonce" "$commit" "$manifest" "$machine" "$(utc "$now")" "$(utc $((now + 10#$minutes * 60)))" >"$temporary"
chmod 0644 "$temporary"
mv -n "$temporary" "$target"
[ ! -e "$temporary" ] || { echo "refusing: $target appeared meanwhile" >&2; exit 1; }
trap - EXIT
printf 'authorization %s for release %s, valid %s minutes\n' "$nonce" "$commit" "$minutes"
