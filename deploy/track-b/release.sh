#!/usr/bin/env bash
# Track B / B2.3 host installer, run as root by the owner. Every step verifies before it changes
# anything and refuses rather than overwrites. Only reconcile writes in /var/lib/popup-track-b, and
# it removes nothing there: it adds a block and a ledger record, and moves the lock into the ledger,
# all as that folder's owner.
#
#   release.sh node-install <v24.x.y> <node tarball> <SHASUMS256.txt.asc> <key file> <approved fingerprint>
#   release.sh node-use     <v24.x.y>
#   release.sh install      <tarball> <commit> <approved manifest sha256>
#   release.sh activate     <commit> <approved manifest sha256>      (also the rollback)
#   release.sh verify       <commit> <approved manifest sha256>      (read-only)
#   release.sh authorize    <minutes 1-1440>
#   release.sh reconcile    <nonce of the unresolved capture>
#
# node-use and activate stop the capture unit first. A capture that was running keeps its lock and
# must be reconciled (runbook) before the next one. TRACK_B_PREFIX and TRACK_B_OWNER exist only so
# offline tests can run this against a temporary root as their own account.
set -euo pipefail
export LC_ALL=C
umask 022

PREFIX=${TRACK_B_PREFIX:-}
OWNER=${TRACK_B_OWNER:-0}
ROOT=$PREFIX/opt/popup-track-b
RELEASES=$ROOT/releases
UNITS=$PREFIX/etc/systemd/system
AUTHORIZATIONS=$PREFIX/etc/popup-track-b
CAPTURE=popup-track-b-capture.service
SELFCHECK=popup-track-b-selfcheck.service
STATE=$PREFIX/var/lib/popup-track-b
SBIN=$PREFIX/usr/local/sbin
TEMP=()
trap 'rm -rf ${TEMP[@]+"${TEMP[@]}"}' EXIT

fail() { echo "release.sh: refused: $*" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# A real folder reached through no symlink, owned by OWNER and writable by nobody else, under
# folders owned by root or OWNER that nobody else can write (a root-owned sticky one aside).
trusted() {
  perl -e '
    my ($p, $owner) = @ARGV;
    exit 1 if $p ne "/" && ($p !~ m{^/} || $p =~ m{//|/\.{1,2}(/|$)|/$});
    for (my $first = 1; ; $first = 0) {
      my @s = lstat $p or exit 1;
      exit 1 unless -d _;
      my ($uid, $mode) = ($s[4], $s[2] & 07777);
      if ($first) { exit 1 unless $uid == $owner && !($mode & 022) }
      else {
        exit 1 unless $uid == 0 || $uid == $owner;
        exit 1 if $mode & 022 and !($uid == 0 && $mode & 01000);
      }
      last if $p eq "/";
      $p =~ s{/[^/]+$}{}; $p = "/" if $p eq "";
    }' "$1" "$OWNER"
}

# Only files and folders with plain names, all owned by OWNER, none writable by others, no set-id.
owned_tree() {
  [ -z "$(find "$1" \( ! -type f ! -type d \) -o -name '*[!A-Za-z0-9._-]*' \
    -o ! -user "$OWNER" -o -perm -020 -o -perm -002 -o -perm -4000 -o -perm -2000 | head -1)" ]
}

manifest_of() {
  (cd "$1" && find . -type f ! -path ./MANIFEST.sha256 | sed 's|^\./||' | sort |
    while IFS= read -r path; do printf '%s  %s\n' "$(sha256 "$path")" "$path"; done)
}

verify_release() { # folder commit approved
  trusted "$1" || fail "$1 is not a trusted folder"
  owned_tree "$1" || fail "$1 holds something other than plain files and folders owned by $OWNER, or a file others can write"
  [ -f "$1/MANIFEST.sha256" ] || fail "no MANIFEST.sha256 in $1"
  [ "$(sha256 "$1/MANIFEST.sha256")" = "$3" ] || fail "the manifest digest is not the approved one"
  manifest_of "$1" | cmp -s - "$1/MANIFEST.sha256" || fail "the files in $1 do not match its manifest"
  printf '%s\n' "$2" | cmp -s - "$1/RELEASE_COMMIT" || fail "RELEASE_COMMIT is not $2"
}

as_owner() { [ "$(id -u)" = "$OWNER" ] || fail "run as root"; }
commit_arg() { [[ $1 =~ ^[0-9a-f]{40}$ ]] || fail "not a full commit id: $1"; }
digest_arg() { [[ $1 =~ ^[0-9a-f]{64}$ ]] || fail "not a SHA-256: $1"; }
version_arg() { [[ $1 =~ ^v24\.[0-9]+\.[0-9]+$ ]] || fail "not a Node 24 version: $1"; }
absent() { [ ! -e "$1" ] && [ ! -L "$1" ] || fail "$1 already exists"; }

# Atomically points the symlink $1 at $2, never replacing anything but a symlink.
point() {
  [ ! -e "$1" ] || [ -L "$1" ] || fail "$1 is not a symlink"
  rm -f "$1.new"
  ln -s "$2" "$1.new"
  perl -e 'rename $ARGV[0], $ARGV[1] or die "rename: $!\n"' "$1.new" "$1"
}

# Stops the capture before anything it runs changes, and makes sure it stayed stopped.
stop_capture() {
  [ -e "$UNITS/$CAPTURE" ] || return 0
  local before after
  before=$(systemctl show -p ActiveState --value "$CAPTURE")
  systemctl stop "$CAPTURE" "$SELFCHECK"
  after=$(systemctl show -p ActiveState --value "$CAPTURE")
  [[ $after == inactive || $after == failed ]] || fail "the capture is still $after; nothing was changed"
  [[ $before == inactive || $before == failed ]] ||
    echo "release.sh: a capture was $before and has been stopped. It keeps its lock: reconcile it before the next capture." >&2
}

node_ready() { # folder version
  local dir=$1
  trusted "$dir" || fail "$dir is not a trusted folder"
  # Symlinks are left out of the mode test: Linux shows every symlink as 0777 and never uses that
  # mode. Their owner is still checked, and node-install keeps their targets inside the tree.
  [ -z "$(find "$dir" ! -user "$OWNER" -o ! -type l \( -perm -020 -o -perm -002 -o -perm -4000 -o -perm -2000 \) | head -1)" ] ||
    fail "$dir has a file not owned by $OWNER, writable by others or set-id"
  [ "$("$dir/bin/node" --version)" = "$2" ] || fail "$dir/bin/node is not $2"
}

node_install() { # version tarball asc key fingerprint
  local version=$1 tarball=$2 asc=$3 key=$4 fpr=$5 name work status sum staging
  version_arg "$version"
  [[ $fpr =~ ^[0-9A-F]{40}$ ]] || fail "not a 40-character upper-case key fingerprint: $fpr"
  name=node-$version-linux-x64
  [ "$(basename "$tarball")" = "$name.tar.xz" ] || fail "expected $name.tar.xz"
  trusted "$ROOT" || fail "$ROOT is not a trusted folder"
  absent "$ROOT/$name"

  work=$(mktemp -d)
  TEMP+=("$work")
  # Verify and unpack only private copies, so that nobody can swap a file between check and use.
  cp -- "$tarball" "$work/$name.tar.xz"
  cp -- "$asc" "$work/SHASUMS256.txt.asc"
  cp -- "$key" "$work/key.asc"
  tarball=$work/$name.tar.xz asc=$work/SHASUMS256.txt.asc key=$work/key.asc
  export GNUPGHOME=$work/gnupg
  mkdir -m 0700 "$GNUPGHOME"
  gpg --batch --quiet --import "$key" 2>/dev/null || fail "the key file does not import"
  # Exactly one primary key, and it is the approved one.
  [ "$(gpg --batch --with-colons --fingerprint | awk -F: '$1 == "pub" { n++ } END { print n + 0 }')" = 1 ] ||
    fail "the key file must hold exactly one key"
  [ "$(gpg --batch --with-colons --fingerprint | awk -F: 'p && $1 == "fpr" { print $10; exit } { p = $1 == "pub" }')" = "$fpr" ] ||
    fail "the key is not the approved one"
  # Only the signed text is used: anything outside the signature in the .asc file is ignored.
  status=$(gpg --batch --status-fd 1 --output "$work/SHASUMS256.txt" --decrypt "$asc" 2>/dev/null) ||
    fail "the checksum file's signature does not verify"
  ! grep -Eq '^\[GNUPG:\] (BADSIG|ERRSIG|EXPSIG|EXPKEYSIG|REVKEYSIG|NO_PUBKEY) ' <<<"$status" ||
    fail "the checksum file's signature is bad, expired or revoked"
  grep -q '^\[GNUPG:\] GOODSIG ' <<<"$status" || fail "no good signature on the checksum file"
  [ "$(awk '$1 == "[GNUPG:]" && $2 == "VALIDSIG" { print $NF }' <<<"$status")" = "$fpr" ] ||
    fail "the checksum file is not signed by the approved key"
  sum=$(awk -v file="$name.tar.xz" '$2 == file && length($1) == 64 { n++; s = $1 } END { if (n == 1) print s }' "$work/SHASUMS256.txt")
  [[ $sum =~ ^[0-9a-f]{64}$ ]] || fail "not exactly one checksum for $name.tar.xz in the signed text"
  [ "$(sha256 "$tarball")" = "$sum" ] || fail "$name.tar.xz does not match its signed checksum"

  staging=$(mktemp -d "$ROOT/.incoming.XXXXXX")
  TEMP+=("$staging")
  tar -xJf "$tarball" -C "$staging" --no-same-owner --no-same-permissions
  [ "$(ls -A "$staging")" = "$name" ] || fail "the tarball does not hold only $name/"
  chown -R "$OWNER" "$staging"
  chmod -R go-w,u-s,g-s "$staging"
  # Its few symlinks (npm, npx, corepack) must stay inside it.
  local link real top
  top=$(cd "$staging/$name" && pwd -P)
  while IFS= read -r link; do
    real=$(realpath "$link" 2>/dev/null) || fail "dangling symlink $link"
    [[ $real == "$top"/* ]] || fail "$link points outside the Node folder"
  done < <(find "$staging/$name" -type l)
  node_ready "$staging/$name" "$version"
  perl -e 'rename $ARGV[0], $ARGV[1] or die "rename: $!\n"' "$staging/$name" "$ROOT/$name"
  echo "installed Node $version, not in use; run: release.sh node-use $version"
}

node_use() { # version
  version_arg "$1"
  node_ready "$ROOT/node-$1-linux-x64" "$1"
  stop_capture
  point "$ROOT/node" "node-$1-linux-x64"
  echo "Node $1 in use"
}

install_release() { # tarball commit approved
  local tarball=$1 commit=$2 approved=$3 target staging names copy
  commit_arg "$commit"
  digest_arg "$approved"
  trusted "$RELEASES" || fail "$RELEASES is not a trusted folder"
  target=$RELEASES/$commit
  absent "$target"
  # Check and unpack one private copy, so that nobody can swap the file between check and use.
  copy=$(mktemp -d)
  TEMP+=("$copy")
  cp -- "$tarball" "$copy/release.tgz"
  tarball=$copy/release.tgz
  names=$(tar -tzf "$tarball") || fail "cannot read $tarball"
  ! grep -Evq '^(\./)?([A-Za-z0-9._-]+/)*[A-Za-z0-9._-]*$' <<<"$names" || fail "the tarball has an unexpected name"
  ! grep -Eq '(^|/)\.\.(/|$)' <<<"$names" || fail "the tarball has a .. path"
  staging=$(mktemp -d "$RELEASES/.incoming.XXXXXX")
  TEMP+=("$staging")
  tar -xzf "$tarball" -C "$staging" --no-same-owner --no-same-permissions
  chown -R "$OWNER" "$staging"
  chmod -R u=rwX,go=rX "$staging"
  verify_release "$staging" "$commit" "$approved"
  absent "$target"
  perl -e 'rename $ARGV[0], $ARGV[1] or die "rename: $!\n"' "$staging" "$target"
  verify_release "$target" "$commit" "$approved"
  echo "installed release $commit, not active; run: release.sh activate $commit $approved"
}

activate() { # commit approved
  local commit=$1 approved=$2 release node
  commit_arg "$commit"
  digest_arg "$approved"
  release=$RELEASES/$commit
  verify_release "$release" "$commit" "$approved"
  node=$(readlink "$ROOT/node") || fail "no Node in use; run release.sh node-use first"
  [[ $node =~ ^node-(v24\.[0-9]+\.[0-9]+)-linux-x64$ ]] || fail "$ROOT/node points at $node"
  node_ready "$ROOT/$node" "${BASH_REMATCH[1]}"
  trusted "$AUTHORIZATIONS" || fail "$AUTHORIZATIONS is not a trusted folder"
  trusted "$UNITS" || fail "$UNITS is not a trusted folder"
  [ -e "$SBIN" ] || [ -L "$SBIN" ] || install -d -m 0755 "$SBIN"
  trusted "$SBIN" || fail "$SBIN is not a trusted folder"
  command -v systemctl >/dev/null || fail "no systemctl"
  [ ! -e "$ROOT/current" ] || [ -L "$ROOT/current" ] || fail "$ROOT/current is not a symlink"
  [ ! -e "$ROOT/current.new" ] || [ -L "$ROOT/current.new" ] || fail "$ROOT/current.new is in the way"
  # Every file is copied beside its target before anything installed changes, then renamed into
  # place once the capture is stopped: a failure before the renames changes nothing.
  local source target mode copy pair staged previous
  staged=()
  for pair in "$CAPTURE:$UNITS/$CAPTURE:0644" "$SELFCHECK:$UNITS/$SELFCHECK:0644" \
    "release.sh:$SBIN/popup-track-b-release:0755"; do
    IFS=: read -r source target mode <<<"$pair"
    [ -f "$release/deploy/track-b/$source" ] || fail "the release has no deploy/track-b/$source"
    [ ! -L "$target" ] && { [ ! -e "$target" ] || [ -f "$target" ]; } || fail "$target is not a plain file"
    copy=$(mktemp "$(dirname "$target")/.$(basename "$target").XXXXXX")
    TEMP+=("$copy")
    install -m "$mode" "$release/deploy/track-b/$source" "$copy"
    staged+=("$copy:$target")
  done
  stop_capture
  for pair in "${staged[@]}"; do
    perl -e 'rename $ARGV[0], $ARGV[1] or die "rename: $!\n"' "${pair%%:*}" "${pair#*:}"
  done
  previous=$(readlink "$ROOT/current" || echo none)
  point "$ROOT/current" "releases/$commit"
  systemctl daemon-reload
  echo "release $commit active (was $previous)"
}

authorize() { # minutes
  local minutes=$1 release target commit manifest machine nonce now temporary
  [[ $minutes =~ ^[0-9]{1,4}$ ]] && ((10#$minutes >= 1 && 10#$minutes <= 1440)) || fail "minutes must be 1 to 1440"
  trusted "$AUTHORIZATIONS" || fail "$AUTHORIZATIONS is not a trusted folder"
  target=$AUTHORIZATIONS/authorization.json
  absent "$target"
  release=$ROOT/$(readlink "$ROOT/current") || fail "no active release"
  commit=$(cat "$release/RELEASE_COMMIT")
  commit_arg "$commit"
  verify_release "$release" "$commit" "$(sha256 "$release/MANIFEST.sha256")"
  manifest=$(sha256 "$release/MANIFEST.sha256")
  machine=$(tr -d '\n' <"$PREFIX/etc/machine-id")
  nonce=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
  [[ $machine =~ ^[0-9a-f]{32}$ && $nonce =~ ^[0-9a-f]{32}$ ]] || fail "unexpected machine id or nonce"
  now=$(date -u +%s)
  utc() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ; }
  temporary=$(mktemp "$target.XXXXXX")
  TEMP+=("$temporary")
  printf '{"version":1,"purpose":"b2.3-one-shot-capture","nonce":"%s","releaseCommit":"%s","manifestSha256":"%s","machineId":"%s","notBefore":"%s","notAfter":"%s"}\n' \
    "$nonce" "$commit" "$manifest" "$machine" "$(utc "$now")" "$(utc $((now + 10#$minutes * 60)))" >"$temporary"
  chmod 0644 "$temporary"
  ln "$temporary" "$target" 2>/dev/null || fail "$target appeared meanwhile"
  rm -f "$temporary"
  echo "authorization $nonce for release $commit, valid $minutes minutes"
}

# Resolves a capture lock left by a capture that did not finish, only at the owner's word: the
# nonce they read in the lock. What the provider answered that capture is unknown, so this lifts
# no restriction: it keeps any block and cooldown and records a block the owner alone removes.
# Everything in the state folder runs as that folder's owner (setpriv), never with root's rights,
# so that a link planted there gains nothing.
reconcile() { # nonce
  local nonce=$1 active ids uid gid now
  [[ $nonce =~ ^[0-9a-f]{32}$ ]] || fail "not an authorization nonce: $nonce"
  # A running capture holds its lock rightly.
  active=$(systemctl show -p ActiveState --value "$CAPTURE")
  [[ $active == inactive || $active == failed ]] || fail "the capture is $active; reconcile only a stopped capture"
  ids=$(perl -e '@s = lstat $ARGV[0] or exit 1; -d _ && !($s[2] & 077) && $s[4] != 0 or exit 1; print "$s[4] $s[5]"' "$STATE") ||
    fail "$STATE is not the service account's private folder"
  read -r uid gid <<<"$ids"
  trusted "$AUTHORIZATIONS" || fail "$AUTHORIZATIONS is not a trusted folder"
  as_state() { setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs -- "$@"; }
  # shellcheck disable=SC2016
  as_state sh -c '[ -f "$1" ] && [ ! -L "$1" ]' sh "$STATE/capture-pending.json" || fail "no unresolved capture in $STATE"
  as_state grep -q "\"nonce\":\"$nonce\"" "$STATE/capture-pending.json" ||
    fail "the unresolved capture is not $nonce; read $STATE/capture-pending.json"
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  # 1. No authorization stays issued (root's own folder).
  rm -f "$AUTHORIZATIONS/authorization.json"
  # 2. An existing block or cooldown stays as it is; without a block, one is recorded.
  # 3. The authorization is recorded as spent; nothing in the ledger is removed or replaced.
  # 4. Last, the lock moves into the ledger, where it stays as the record of the run.
  # shellcheck disable=SC2016
  as_state sh -c '
    set -eu
    state=$1 nonce=$2 ledger=$1/authorizations
    new() { # path content: a new file, mode 0440, never replacing one
      t=$(mktemp "$1.XXXXXX")
      printf "%s\n" "$2" >"$t" && chmod 0440 "$t" && ln "$t" "$1" || { rm -f "$t"; exit 1; }
      rm -f "$t"
    }
    if [ -e "$ledger/$nonce.reconciled" ] || [ -L "$ledger/$nonce.reconciled" ]; then
      echo "release.sh: refused: $ledger/$nonce.reconciled already exists" >&2; exit 1
    fi
    [ -d "$ledger" ] || mkdir -m 0700 "$ledger"
    [ -e "$state/blocked.json" ] || [ -L "$state/blocked.json" ] || new "$state/blocked.json" "$3"
    [ -e "$ledger/$nonce.used" ] || [ -L "$ledger/$nonce.used" ] || new "$ledger/$nonce.used" "$4"
    perl -e "rename \$ARGV[0], \$ARGV[1] or die qq(rename: \$!\n)" "$state/capture-pending.json" "$ledger/$nonce.reconciled"
    sync
  ' sh "$STATE" "$nonce" \
    "{\"since\":\"$now\",\"status\":null,\"reason\":\"unresolved-capture\",\"nonce\":\"$nonce\"}" \
    "{\"nonce\":\"$nonce\",\"reconciled\":\"$now\"}" || fail "reconcile did not complete; read $STATE"
  echo "reconciled $nonce: no authorization issued, block kept or recorded, lock kept as authorizations/$nonce.reconciled."
  echo "Remove $STATE/blocked.json yourself only once the journal shows that run got no 403, 418, 429 or 451."
}

as_owner
case ${1:-} in
  node-install) [ $# -eq 6 ] || fail "usage: node-install <version> <tarball> <asc> <key> <fingerprint>"; node_install "${@:2}" ;;
  node-use) [ $# -eq 2 ] || fail "usage: node-use <version>"; node_use "$2" ;;
  install) [ $# -eq 4 ] || fail "usage: install <tarball> <commit> <approved sha256>"; install_release "${@:2}" ;;
  activate) [ $# -eq 3 ] || fail "usage: activate <commit> <approved sha256>"; activate "$2" "$3" ;;
  verify)
    [ $# -eq 3 ] || fail "usage: verify <commit> <approved sha256>"
    commit_arg "$2"; digest_arg "$3"; verify_release "$RELEASES/$2" "$2" "$3"; echo "release $2 verified" ;;
  authorize) [ $# -eq 2 ] || fail "usage: authorize <minutes>"; authorize "$2" ;;
  reconcile) [ $# -eq 2 ] || fail "usage: reconcile <nonce>"; reconcile "$2" ;;
  *) fail "usage: release.sh node-install|node-use|install|activate|verify|authorize|reconcile ..." ;;
esac
