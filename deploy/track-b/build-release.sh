#!/usr/bin/env bash
# Builds the B2.3 release folder for one reviewed commit, on the reviewer's machine.
# Usage: deploy/track-b/build-release.sh <commit> <new output folder>
# Takes exactly the files in that commit's deploy/track-b/release-files.txt, adds RELEASE_COMMIT and
# a minimal package.json, and lists every file with its SHA-256 in MANIFEST.sha256. The same commit
# always gives the same manifest. Sends nothing anywhere.
set -euo pipefail
export LC_ALL=C

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

commit=$(git rev-parse --verify --quiet "${1:?usage: build-release.sh <commit> <output folder>}^{commit}") ||
  { echo "not a commit: $1" >&2; exit 64; }
out=${2:?usage: build-release.sh <commit> <output folder>}
[ ! -e "$out" ] || { echo "refusing: $out already exists" >&2; exit 1; }

files=$(git show "$commit:deploy/track-b/release-files.txt")
mkdir -p "$out"
# shellcheck disable=SC2086 # one path per line, none with spaces
git archive --format=tar "$commit" -- $files | tar -x -C "$out"
printf '%s\n' "$commit" >"$out/RELEASE_COMMIT"
printf '{"type":"module","private":true}\n' >"$out/package.json"
chmod -R u=rwX,go=rX "$out"

(
  cd "$out"
  find . -type f ! -path ./MANIFEST.sha256 | sed 's|^\./||' | sort | while IFS= read -r path; do
    printf '%s  %s\n' "$(sha256 "$path")" "$path"
  done >MANIFEST.sha256
)
chmod 0644 "$out/MANIFEST.sha256"
printf 'release %s\nmanifest sha256 %s\n' "$commit" "$(sha256 "$out/MANIFEST.sha256")"
