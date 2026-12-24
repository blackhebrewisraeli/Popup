# Track B / B2.3 deployment runbook for `popup-track-b`

Status: **installed, one live capture run.** On 2026-12-22 the owner ran steps 0 to 6 on the host with release `1c5fd219764d4ff9581994998b723332129f7575` and Node v24.24.0, and all passed. On 2026-12-23 the owner approved and ran one live capture (step 8), which passed; see "First run" under step 8. No authorization is issued now, and nothing is scheduled. Each section below is a separate owner step. Installing the files does not authorise a capture.

Host: the existing `popup-track-b` Azure VM, Ubuntu 24.04 LTS, x86_64, 2 vCPU, 1 GiB RAM, 32 GiB disk, reached over Tailscale SSH only. It is independent of Track A.

Every host step goes through one script, `deploy/track-b/release.sh`, run as root. It verifies before it changes anything, refuses rather than overwrites, and stops the capture before it changes what the capture runs. Only `reconcile` writes in `/var/lib/popup-track-b`, and it removes nothing there (step 9). Its offline tests are in `scripts/track_b/b2/deploy.test.ts`. They run it against a temporary root, with stand-ins for `systemctl`, `setpriv` and `gpg`. Where `gpg` is installed, as in the CI images, one more test checks Node signatures with the real `gpg` and keys made for the test alone.

What it installs:

| Path                                                                           | Owner, mode           | What                                                                                                                                                  |
| ------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/opt/popup-track-b/node-<version>-linux-x64/`, `/opt/popup-track-b/node` → it | root, 0755            | Node 24 LTS, from a tarball whose checksum is signed by the approved Node release key                                                                 |
| `/opt/popup-track-b/releases/<commit>/`, `/opt/popup-track-b/current` → it     | root, 0755/0644       | One immutable release per reviewed commit, never overwritten                                                                                          |
| `/etc/systemd/system/popup-track-b-capture.service`                            | root, 0644            | The one-shot capture, from the active release. It has no `[Install]` and no timer, and runs only when the owner starts it and an authorization exists |
| `/etc/systemd/system/popup-track-b-selfcheck.service`                          | root, 0644            | The same sandbox with no network, running `--check`. It can never send a request or read the authorization                                            |
| `/usr/local/sbin/popup-track-b-release`                                        | root, 0755            | `release.sh` from the active release                                                                                                                  |
| `/etc/popup-track-b/`                                                          | root, 0755            | Where the owner puts one authorization at a time                                                                                                      |
| `/var/lib/popup-track-b/`                                                      | `popup-track-b`, 0700 | Snapshots, the authorization ledger, the capture lock, `blocked.json`, `cooldown.json`. Never deleted automatically                                   |

None of the steps changes `sshd`, Tailscale, the host firewall (`ufw`/`nftables`), Azure network security groups or any other Azure networking. The capture unit's network limits are its own and apply to no other process.

The command's trust model (root trusted, the service account trusted to run only the released command, everyone else untrusted) is in `b2-live-capture.md`, under Threat model.

## 0. Prerequisites and owner decisions

Record these approved values with the release record. Every later step checks against them and refuses on any difference:

| Value                | From                                                                                                                                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release commit       | The commit that passed independent review                                                                                                                                                                                                            |
| Manifest SHA-256     | Step 2, `manifest sha256`                                                                                                                                                                                                                            |
| `release.sh` SHA-256 | Step 2, `release.sh sha256`                                                                                                                                                                                                                          |
| Node version         | The owner picks an exact Node 24 LTS release, `v24.x.y`. The runtime needs Node 22.18 or later and no npm package. Offline, its tests, the WS05 replay and the built CLI have run under Node 24.24.0, 25 and 26. Step 6 is its first run on the host |
| Node release key     | The 40-character fingerprint of the key that signs that release's `SHASUMS256.txt.asc`. Take it from the release keys list in the nodejs/node README, and confirm it against a second source, such as the release announcement                       |

Also confirm:

- [ ] The capture stays within the Binance public-data use already on record: public endpoints, within rate limits, non-commercial, no redistribution.
- [ ] Binance may refuse this VM's region or address with 403 or 451. The first capture then records `blocked.json` and stops. Changing the VM, its region or its network is out of scope here.
- [ ] Azure's default outbound internet access lets the VM reach `fapi.binance.com:443`. If it does not, the capture fails closed (`FETCH_FAILED`). Do not open it without a separate approval.
- [ ] On the host, these checks pass:

```bash
systemctl --version | head -1                 # systemd 255 or later
stat -fc %T /sys/fs/cgroup                    # cgroup2fs, needed by IPAddressDeny
readlink -f /etc/resolv.conf                  # /run/systemd/resolve/stub-resolv.conf
grep ^nameserver /etc/resolv.conf             # nameserver 127.0.0.53
command -v perl gpg xz sha256sum setpriv      # all five present (setpriv: util-linux)
free -m; df -h /opt /var/lib
```

DNS must go through the local `systemd-resolved` stub. The unit denies Azure's DNS and wire server address (`168.63.129.16`) and Tailscale's `100.64.0.0/10`, so a direct resolver there would make every capture fail closed.

## 1. Service account and folders (owner, once)

```bash
sudo useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin popup-track-b
sudo install -d -o root -g root -m 0755 /opt/popup-track-b /opt/popup-track-b/releases /etc/popup-track-b
```

`/var/lib/popup-track-b` is created by systemd (`StateDirectory`), owned by the service account, mode 0700.

## 2. Build the release (reviewer's machine, offline)

```bash
deploy/track-b/build-release.sh <reviewed commit> /tmp/popup-track-b-<commit>
```

It takes exactly the files in that commit's `deploy/track-b/release-files.txt`: the CLI and everything it imports, the two units and `release.sh`, with no tests and no `node_modules`. It adds `RELEASE_COMMIT` and a minimal `package.json`, writes `MANIFEST.sha256`, and packs `/tmp/popup-track-b-<commit>.tgz`. It prints the release commit, the manifest's SHA-256 and `release.sh`'s SHA-256. The same commit always gives the same two digests. A B2 test checks that the file list is the CLI's import closure plus those three deploy files, and that two builds agree.

## 3. Put the installer in place (owner, on the host)

Copy `/tmp/popup-track-b-<commit>.tgz` and `/tmp/popup-track-b-<commit>/deploy/track-b/release.sh` to the host's `/tmp` over the existing Tailscale SSH, then:

```bash
sudo install -o root -g root -m 0755 /tmp/release.sh /usr/local/sbin/popup-track-b-release
echo "<approved release.sh sha256>  /usr/local/sbin/popup-track-b-release" | sha256sum -c --strict -
```

`sha256sum -c` exits non-zero on any difference. Stop there if it does. From here on, the installer runs from that root-owned copy, never from `/tmp`. Activating a release later replaces it with the copy inside that verified release.

## 4. Install Node 24 (owner, on the host)

```bash
V=v24.x.y; KEY=<approved 40-character fingerprint>
cd "$(mktemp -d)"
curl -fsSLO https://nodejs.org/dist/$V/node-$V-linux-x64.tar.xz
curl -fsSLO https://nodejs.org/dist/$V/SHASUMS256.txt.asc
curl -fsSL -o $KEY.asc https://raw.githubusercontent.com/nodejs/release-keys/HEAD/keys/$KEY.asc
sudo popup-track-b-release node-install $V node-$V-linux-x64.tar.xz SHASUMS256.txt.asc $KEY.asc $KEY
sudo popup-track-b-release node-use $V
```

`node-install` refuses, installing nothing, unless all of these hold:

- the key file holds exactly one key, whose primary fingerprint is the approved one. It is imported into a temporary keyring, never root's;
- `gpg` reports a good, valid signature by that key, and nothing bad, expired, revoked or unknown;
- exactly one line of the signed text, and nothing outside the signature, gives the tarball's checksum, and the tarball matches it;
- the tarball holds only `node-$V-linux-x64/`, its symlinks stay inside it, and its `bin/node --version` prints `$V`.

`node-install` and `install` copy their inputs into a root-only temporary folder first, then check and unpack only those copies. The new folder is never written over. `node-use` checks it again, stops the capture, and switches `/opt/popup-track-b/node` atomically. These downloads are from nodejs.org and the Node.js release-keys repository, never Binance.

## 5. Install and activate the release (owner, on the host)

```bash
C=<commit>; M=<approved manifest sha256>
sudo popup-track-b-release install /tmp/popup-track-b-$C.tgz $C $M
sudo popup-track-b-release activate $C $M
systemd-analyze verify /etc/systemd/system/popup-track-b-capture.service /etc/systemd/system/popup-track-b-selfcheck.service
```

`install` checks the tarball's names, then unpacks it into a private staging folder beside the releases. It makes root the owner of everything and removes group and other write access. It then requires all of these, and otherwise deletes the staging folder:

- only plain files and folders;
- the manifest's SHA-256 is the approved value;
- the files on disk are exactly the manifest's, byte for byte;
- `RELEASE_COMMIT` is `$C`.

Only then does it rename the staging folder to `releases/$C`, never over an existing one, and verify it again. It does not activate.

`activate` checks everything before it changes anything installed:

- the installed release and the Node in use, verified again;
- `/etc/popup-track-b`, `/etc/systemd/system` and `/usr/local/sbin` are root's and writable by nobody else;
- `systemctl` exists, and the release holds both units and its installer;
- each installed unit and `/usr/local/sbin/popup-track-b-release` is absent or a plain file, not a link or a folder;
- `/opt/popup-track-b/current` is a symlink or absent.

It then copies the three files beside their targets, under hidden temporary names. A refusal up to here leaves the capture as it was and every installed file untouched. Only then does it stop the capture, rename the three copies into place, point `current` at the release atomically, and reload systemd.

Do not `systemctl enable` either unit (neither can be enabled) and do not add a timer (`b2-live-capture.md`, Scheduling). The CLI also re-checks the whole release against its manifest on every run.

### If activation stops partway

Once the capture is stopped, only three renames, the switch of `current` and `systemctl daemon-reload` remain. A partial activation therefore needs a crash or power loss at that point, or a failed reload. The units, the installer and `current` may then come from different releases. Keep the capture stopped and issue no authorization until they agree again:

1. `sudo popup-track-b-release verify $C $M` for the release you meant to activate.
2. Activate again with that verified release's own installer, not `/usr/local/sbin/popup-track-b-release`, which may belong to either release: `sudo bash /opt/popup-track-b/releases/$C/deploy/track-b/release.sh activate $C $M`. To go back instead, do the same with the previous release's commit and manifest.
3. Check that all three match that release, and that no staged copy is left:

```bash
for f in popup-track-b-capture.service popup-track-b-selfcheck.service; do
  sudo cmp /etc/systemd/system/$f /opt/popup-track-b/releases/$C/deploy/track-b/$f
done
sudo cmp /usr/local/sbin/popup-track-b-release /opt/popup-track-b/releases/$C/deploy/track-b/release.sh
readlink /opt/popup-track-b/current                                    # releases/$C
sudo ls -a /etc/systemd/system /usr/local/sbin | grep '^\.popup-track-b' # copies a crash left: remove them
```

4. Repeat step 6 before any authorization.

## 6. Offline acceptance on the host (owner)

```bash
sudo bash <<'EOF'
U=popup-track-b-selfcheck.service
F=/sys/fs/cgroup/system.slice/$U/memory.peak
systemctl start "$U" & S=$!
p=
while kill -0 "$S" 2>/dev/null; do p=$(cat "$F" 2>/dev/null || echo "$p"); sleep 0.02; done
wait "$S"; echo "start exit $?"
echo "memory.peak: ${p:-not read} bytes"
journalctl -u "$U" -o cat -n 4 --no-pager
EOF
systemd-analyze security popup-track-b-capture.service
```

The first command starts the unit and, while `systemctl start` waits for it, keeps reading the unit's cgroup `memory.peak`, the kernel's high-water mark, which counts what `MemoryHigh` and `MemoryMax` limit.

Pass means:

- `start exit 0`, and the result line is exactly `{"result":"ready"}`. That shows several things. Node 24 loaded the release, and the release matched its manifest. The run was the service account, the host id was readable, and the state folder is trusted. No capture is unresolved and no block or cooldown is recorded;
- a `memory.peak` byte count, recorded under Limits. Do not wait for systemd's own `Consumed … memory peak` line: systemd 255 logs it only at debug level unless the run used over 1 s of CPU, over 1 MiB of disk I/O, or counted IP traffic, which these units do not count. The short self-check does none of these, so the line is not logged.

Any other result exits 2, so `systemctl start` fails. Its reason (`ACCOUNT_REFUSED`, `RELEASE_UNVERIFIED`, `HOST_UNREADABLE`, `STATE_UNTRUSTED`, …) or any crash means stop and fix before going further. The self-check has no network (`PrivateNetwork=yes`), never reads the authorization, and writes nothing.

## 7. Inspecting the state

Use the self-check of step 6. It reads the state folder as the capture does: anything it cannot read refuses with `STATE_UNREADABLE`, and it reports `CAPTURE_UNRESOLVED`, `BLOCKED` or `COOLDOWN` by name. Run any direct look as root (`sudo ls -la /var/lib/popup-track-b`, `sudo cat …`). As another account, a missing file and a file you may not read look the same: `test ! -e /var/lib/popup-track-b/blocked.json` without `sudo` would report "no block" for a block it cannot see.

## 8. One live capture (each needs its own written owner approval)

Run it only with the owner's written approval for that one capture:

```bash
sudo systemctl start popup-track-b-selfcheck.service && echo ready    # must print ready
sudo popup-track-b-release authorize 30
sudo bash <<'EOF'                                      # returns when the one capture ends, at most 60 s
U=popup-track-b-capture.service
F=/sys/fs/cgroup/system.slice/$U/memory.peak
systemctl start "$U" & S=$!
p=
while kill -0 "$S" 2>/dev/null; do p=$(cat "$F" 2>/dev/null || echo "$p"); sleep 0.02; done
wait "$S"; echo "start exit $?"
echo "memory.peak: ${p:-not read} bytes"
journalctl -u "$U" -o cat -n 4 --no-pager
EOF
sudo rm /etc/popup-track-b/authorization.json          # spent either way
sudo -u popup-track-b /opt/popup-track-b/node/bin/node --disable-warning=ExperimentalWarning \
  /opt/popup-track-b/current/scripts/track_b/b2/liveCli.ts --verify /var/lib/popup-track-b/snapshots/<file>
```

`authorize` verifies the active release first. It writes `/etc/popup-track-b/authorization.json` bound to that release's commit and manifest, this host's machine id and a 1 to 1440 minute window, and never replaces one already there. Without an authorization, `systemctl start` succeeds without running anything (`ConditionPathExists`), so always read the result line. `--verify` checks only that the file matches its own digest. It is not proof that the data came from Binance (`b2-live-capture.md`, Provenance).

The capture makes at most nine requests to the five allowlisted public `fapi` endpoints. It never retries, and no second capture runs without a new authorization. Stop and report, issuing no further authorization, when:

- the result's `access` is `restricted`, which leaves `blocked.json`. The owner decides whether it is ever removed;
- `access` is `rate-limited`, which leaves `cooldown.json`. The self-check refuses with `COOLDOWN` until its `until`;
- the result is a refusal, `snapshot-unverified`, a crash, a timeout, or no result line at all. The last three leave the capture lock: see step 9.

### First run, 2026-12-23

Approved in writing by the owner for one capture, and run by the owner on the host, which is in Azure `austriaeast`.

- **Result:** `snapshot-written`, `outcome` `complete`, `dataOrigin` `binance-usdm-public-rest`, `access` `open`. `dataOrigin` names the code path that ran (the platform fetch). With `attestation` `none`, it does not prove where the answers came from (`b2-live-capture.md`, Provenance). Nine requests to `https://fapi.binance.com`, all HTTP 200, none retried. The responses' `X-MBX-USED-WEIGHT-1M` header peaked at 8, against Binance's documented limit of 2,400 per minute.
- **Snapshot:** `binance-usdm-public-rest-20261223T002831539Z-3cdc9e84b84e15dcd00611dd17843b0f.json`, `snapshotSha256` `b3b45e2eacaed4b69a115e1157868accd71d9a06050e460d164135ee13291552`. `--verify` reported `integrity-ok` on the host, and again offline with the release's CLI under Node 24.24.0. The snapshot holds the responses the capture received. It is kept on the host and the owner's machine and not committed here, in line with the no-redistribution condition in step 0.
- **Contents of the returned data, checked offline:**
  - The provenance matches the release commit, manifest, Node version and authorization nonce, and there are no diagnostics.
  - The contract is BTCUSDT, USDⓈ-M perpetual, `TRADING`.
  - Each interval (15m, 1h, 4h, 1D) has 21 closed candles: contiguous, none still in progress, and every open, close, high and low consistent.
  - Aggregating the returned 15m candles into 1h, and 1h into 4h, reproduces the returned 1h and 4h candles' open, close, high, low and volume exactly. That shows the series are internally consistent. Like the digest, it is not proof of origin.
  - The book's spread is one tick.
- **Afterwards:** the authorization file was removed and `authorizations/<nonce>.used` recorded. There was no lock, block or cooldown, and the self-check printed `ready`.

Measured wall time, memory and disk are under Limits.

## 9. Reconciling an unresolved capture (owner)

The self-check reports `CAPTURE_UNRESOLVED` while `/var/lib/popup-track-b/capture-pending.json` exists. That happens during a capture, and after one that was killed, timed out, ran out of memory or could not record its result. Nothing runs until the owner reconciles it, explicitly and only with `release.sh reconcile`; never remove the lock by hand.

1. Make sure the capture is stopped, and read what the run left:

```bash
systemctl show -p ActiveState --value popup-track-b-capture.service   # must be inactive or failed
sudo systemctl stop popup-track-b-capture.service                     # only if it is not
sudo cat /var/lib/popup-track-b/capture-pending.json                  # the nonce, start time and release
journalctl -u popup-track-b-capture.service -o cat --since "<start time>"
sudo ls -la /var/lib/popup-track-b/snapshots | grep <nonce>
```

2. Reconcile, naming the nonce read in the lock:

```bash
sudo popup-track-b-release reconcile <nonce>
```

It refuses, changing nothing, while the capture is anything but inactive or failed, when no lock exists, or when the lock is for another nonce. Otherwise, in this order, it:

- removes `/etc/popup-track-b/authorization.json` if one is still issued, so that no authorization outlives the run;
- keeps `blocked.json` and `cooldown.json` exactly as they are, and, when no block exists, records one (`"reason":"unresolved-capture"`) that no expiry lifts, because what the provider answered that run is unknown;
- records `authorizations/<nonce>.used` if the run had not, and removes or replaces nothing in `authorizations/`;
- moves the lock to `authorizations/<nonce>.reconciled`, where it stays as the record of the run.

Everything in `/var/lib/popup-track-b` is done as that folder's owner, through `setpriv`, never with root's rights, so a link planted there by a compromised service account gains nothing. Only the authorization removal in `/etc/popup-track-b` runs as root.

3. The host then refuses every capture with `BLOCKED`. Remove the block yourself, `sudo rm /var/lib/popup-track-b/blocked.json`, only once the journal shows that run received no 403, 418, 429 or 451. If it did, or the journal does not show, keep the block and record the reason in the operations log. A cooldown the run wrote stays until it expires. A next capture needs a new authorization; the old one stays spent.

## 10. Rollback

- **Release:** `sudo popup-track-b-release activate <previous commit> <its approved manifest sha256>`. It verifies that release again and stops the capture. It reinstalls that release's units and installer, and switches `current` back. A capture it stopped keeps its lock (step 9). An unused authorization for the newer release no longer matches (`AUTHORIZATION_WRONG_RELEASE`): remove it, and issue a new one only with a new approval. Every release folder, snapshot and authorization marker is kept.
- **Node:** `sudo popup-track-b-release node-use <previous version>`, then repeat step 6.
- **Remove the capture entirely:** `sudo systemctl stop popup-track-b-capture.service`. Then `sudo rm /etc/systemd/system/popup-track-b-capture.service /etc/systemd/system/popup-track-b-selfcheck.service /etc/popup-track-b/authorization.json /usr/local/sbin/popup-track-b-release`, then `sudo systemctl daemon-reload`. Snapshots in `/var/lib/popup-track-b`, releases, Node and the account stay until the owner decides otherwise.
- There is no firewall, Azure, Tailscale or SSH change to undo, because none was made.

## Limits, all provisional until measured

| Limit      | Value                                                           | Basis, and how to measure                                                                                                                                                                                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wall time  | `TimeoutStartSec=60`                                            | The capture's own deadline is 10 s, plus Node start and the manifest check. First capture (2026-12-23): 3.3 s from systemd's start line to its finish line (`journalctl -o short-precise`). Each request took about 250 ms from `austriaeast`, the first 448 ms.                                                                                                                 |
| Memory     | `--max-old-space-size=192`, `MemoryHigh=256M`, `MemoryMax=320M` | `memory.peak` on the host: self-check (2026-12-22, no network, no response parsed) 38,932,480 bytes (37.1 MiB); first capture (2026-12-23) 67,833,856 bytes (64.7 MiB), 25% of `MemoryHigh`. The capture's largest response, `exchangeInfo`, was 1,222,824 characters (about 1.17 MiB) against its 8 MiB cap. One sample each: keep the limits until more captures are measured. |
| Tasks, CPU | `TasksMax=32`, `CPUQuota=100%`                                  | Not measured.                                                                                                                                                                                                                                                                                                                                                                    |
| Disk       | No automatic deletion                                           | In the offline rehearsal, a simulated complete snapshot was 15,064 bytes and a used-authorization marker 228 bytes, each taking at least one filesystem block. At one capture per approval, growth is negligible against 32 GiB. First real capture (2026-12-23): snapshot 17,009 bytes, marker 223 bytes, and `du -sh /var/lib/popup-track-b` 36K.                              |

## What the capture unit's systemd directives do, and do not, enforce

Reviewed against the unit file. On the host on 2026-12-22, `systemd-analyze security popup-track-b-capture.service` (step 6) rated the unit 1.5, "OK". The items it still counts are:

- the network ones, which the capture needs (`PrivateNetwork`, `IPAddressDeny`, `RestrictAddressFamilies`);
- `MemoryDenyWriteExecute`, which V8 rules out (below);
- the `@privileged` and `@resources` system-call groups, parts of which `@system-service` allows;
- `RootDirectory`/`RootImage`, `ProcSubset`, `PrivateUsers` and `DeviceAllow`.

None of these items scores more than 0.5.

| Directives                                                                                                                                                                                        | Effect                                                                                                                                                                         | Boundary                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User=`/`Group=popup-track-b`, `NoNewPrivileges`, empty `CapabilityBoundingSet` and `AmbientCapabilities`                                                                                         | Runs as the non-root service account, with no capabilities and no way to gain any through set-id files                                                                         | Matches the CLI's own account check. Root can still start anything else under any account                                                                                                                                                                                                                      |
| `ProtectSystem=strict`, `StateDirectory=popup-track-b`, `StateDirectoryMode=0700`, `UMask=0077`                                                                                                   | The whole filesystem is read-only to the process, except its private state folder. The release, Node, `/etc` and the units are unwritable even if their permissions were wrong | Within the state folder the service may write anything: the ledger, lock, block and cooldown protect against mistakes and replay, not against code running as the service account (threat model)                                                                                                               |
| `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `ProtectProc=invisible`, `ProtectKernelTunables`/`Modules`/`Logs`, `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`                       | No home folders, a private `/tmp`, no device nodes, no view of other processes, no kernel, cgroup, clock or hostname changes                                                   | Standard isolation; none of it limits where the process connects                                                                                                                                                                                                                                               |
| `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK`                                                                                                                                     | Only IP, local sockets (name resolution through `systemd-resolved`) and netlink (interface lookup)                                                                             | Raw and packet sockets are refused                                                                                                                                                                                                                                                                             |
| `IPAddressDeny=` link-local, multicast, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `168.63.129.16`, `fc00::/7`                                                             | A deny list, enforced by the kernel for this unit's cgroup only: no Azure metadata or wire server, no private, Tailscale, link-local or multicast address                      | **Not an allow list.** Any public address, and loopback (needed for the DNS stub at `127.0.0.53`), stays reachable. Restricting connections to `fapi.binance.com` and the five endpoints is done in-process by the transport, not by systemd. Whether IPv4-mapped IPv6 forms are matched has not been verified |
| `SystemCallFilter=@system-service`, `SystemCallErrorNumber=EPERM`, `SystemCallArchitectures=native`, `LockPersonality`, `RestrictNamespaces`, `RestrictRealtime`, `RestrictSUIDSGID`, `RemoveIPC` | A system-call allow list for ordinary services. A refused call fails with `EPERM`, visibly in the journal, rather than killing the process                                     | `MemoryDenyWriteExecute` is not set, because V8 compiles code at run time                                                                                                                                                                                                                                      |
| `TimeoutStartSec=60`, `MemoryMax=320M`, `TasksMax=32`, `CPUQuota=100%`, `Restart=no`                                                                                                              | Bounds one run. A timeout or out-of-memory kill ends it at once                                                                                                                | A killed run leaves `capture-pending.json`, so nothing runs again until step 9. `Restart=no`, with no `[Install]` and no timer, means systemd never starts it on its own                                                                                                                                       |
| `ConditionPathExists=/etc/popup-track-b/authorization.json`                                                                                                                                       | Skips the run when no authorization exists                                                                                                                                     | A convenience only: the CLI makes every authorization check itself, and a skipped start still reports success                                                                                                                                                                                                  |
