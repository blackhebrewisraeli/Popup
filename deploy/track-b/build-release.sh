#!/usr/bin/env bash
# Builds the B2.3 release for one reviewed commit, on the reviewer's machine. Sends nothing anywhere.
# Usage: deploy/track-b/build-release.sh <commit> <new output folder>
# Takes exactly the files in that commit's deploy/track-b/release-files.txt, adds RELEASE_COMMIT and
# a minimal package.json, and lists every file with its SHA-256 in MANIFEST.sha256: the same commit
# always gives the same manifest. Also writes <output folder>.tgz for the host. It prints the two
# values the owner approves: the manifest's SHA-256 and that of release.sh, the installer the owner
# runs from outside the release the first time.
set -euo pipefail
export LC_ALL=C

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

commit=$(git rev-parse --verify --quiet "${1:?usage: build-release.sh <commit> <output folder>}^{commit}") ||
  { echo "not a commit: $1" >&2; exit 64; }
out=${2:?usage: build-release.sh <commit> <output folder>}
[ ! -e "$out" ] && [ ! -e "$out.tgz" ] || { echo "refusing: $out or $out.tgz already exists" >&2; exit 1; }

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
# No macOS metadata files: release.sh refuses a release holding any file its manifest does not list.
COPYFILE_DISABLE=1 tar -C "$out" -czf "$out.tgz" .
printf 'release %s\nmanifest sha256 %s\nrelease.sh sha256 %s\n' \
  "$commit" "$(sha256 "$out/MANIFEST.sha256")" "$(sha256 "$out/deploy/track-b/release.sh")"
