# Track B / B2.3 deployment runbook for `popup-track-b`

Status: **prepared only.** Nothing in this runbook has been run on the server. The server has not been accessed, nothing is deployed, and no live capture is authorised. Each section below is a separate owner step. Installing the files does not authorise a capture.

Host: the existing `popup-track-b` Azure VM, Ubuntu 24.04 LTS, x86_64, 2 vCPU, 1 GiB RAM, 32 GiB disk, reached over Tailscale SSH only. It is independent of Track A.

What it installs:

| Path                                                                           | Owner, mode           | What                                                                                                                         |
| ------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/opt/popup-track-b/node-<version>-linux-x64/`, `/opt/popup-track-b/node` → it | root, 0755            | Pinned Node 24 LTS, verified offline                                                                                         |
| `/opt/popup-track-b/releases/<commit>/`, `/opt/popup-track-b/current` → it     | root, read-only       | One immutable release per reviewed commit                                                                                    |
| `/etc/systemd/system/popup-track-b-capture.service`                            | root, 0644            | The one-shot capture. It has no `[Install]` and no timer, and runs only when the owner starts it and an authorization exists |
| `/etc/systemd/system/popup-track-b-selfcheck.service`                          | root, 0644            | The same command and sandbox with no network, which can never send                                                           |
| `/etc/popup-track-b/`                                                          | root, 0755            | Where the owner puts one authorization at a time                                                                             |
| `/usr/local/sbin/popup-track-b-authorize`                                      | root, 0755            | `deploy/track-b/issue-authorization.sh`                                                                                      |
| `/var/lib/popup-track-b/`                                                      | `popup-track-b`, 0700 | Snapshots, used-authorization markers, `blocked.json`, `cooldown.json`. Never deleted automatically                          |

None of the steps changes `sshd`, Tailscale, the host firewall (`ufw`/`nftables`), Azure network security groups or any other Azure networking. The capture unit's network limits are its own (`IPAddressDeny`, `RestrictAddressFamilies`) and apply to no other process.

## 0. Prerequisites and owner decisions

- [ ] The release commit has passed independent review. Its manifest SHA-256 is recorded from step 2.
- [ ] Node: the owner picks the exact Node 24 LTS version (`v24.x.y`). The runtime needs at least Node 22.18 (`.ts` type stripping by default) and uses no npm package. It has been loaded under Node 25 and 26 only, not yet under 24. Step 4 is its first run under 24.
- [ ] The capture stays within the Binance public-data use already on record: public endpoints, within rate limits, non-commercial, no redistribution.
- [ ] Binance may refuse this VM's region or address with 403 or 451. The first capture then records `blocked.json` and stops. Changing the VM, its region or its network is out of scope here.
- [ ] Azure's default outbound internet access lets the VM reach `fapi.binance.com:443`. If it does not, the capture fails closed (`FETCH_FAILED`). Do not open it without a separate approval.
- [ ] On the host, these checks pass:

```bash
systemctl --version | head -1                 # systemd 255 or later
stat -fc %T /sys/fs/cgroup                    # cgroup2fs, needed by IPAddressDeny
readlink -f /etc/resolv.conf                  # /run/systemd/resolve/stub-resolv.conf
grep ^nameserver /etc/resolv.conf             # nameserver 127.0.0.53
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

It takes exactly the files in that commit's `deploy/track-b/release-files.txt`: the CLI and everything it imports, no tests and no `node_modules`. It adds `RELEASE_COMMIT` and a minimal `package.json`, and writes `MANIFEST.sha256`. It prints the manifest's SHA-256, which the owner records, and the same commit always gives the same value. A B2 test checks that the file list is exactly the CLI's import closure.

## 3. Install Node 24 (owner, on the host)

```bash
NODE_VERSION=v24.x.y   # the owner's pinned version
cd /tmp
curl -fsSLO https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz
curl -fsSLO https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt.asc
gpg --verify SHASUMS256.txt.asc   # against the Node.js release keys, imported beforehand from github.com/nodejs/release-keys
grep " node-$NODE_VERSION-linux-x64.tar.xz\$" SHASUMS256.txt.asc | sha256sum -c -
sudo tar -xJf node-$NODE_VERSION-linux-x64.tar.xz -C /opt/popup-track-b --no-same-owner
sudo ln -sfn node-$NODE_VERSION-linux-x64 /opt/popup-track-b/node
/opt/popup-track-b/node/bin/node --version
```

Record the version and the tarball's SHA-256 with the release record. These downloads are from nodejs.org, never Binance.

## 4. Install the release and the units (owner, on the host)

Copy the release folder, as a tarball made with `tar -C /tmp/popup-track-b-<commit> -czf popup-track-b-<commit>.tgz .`, and `deploy/track-b/` to the host over the existing Tailscale SSH, then:

```bash
C=<commit>
sudo install -d -o root -g root -m 0755 /opt/popup-track-b/releases/$C
sudo tar -xzf /tmp/popup-track-b-$C.tgz -C /opt/popup-track-b/releases/$C --no-same-owner
sudo chmod -R u=rwX,go=rX /opt/popup-track-b/releases/$C
cd /opt/popup-track-b/releases/$C
sha256sum -c --strict --quiet MANIFEST.sha256
diff <(find . -type f ! -name MANIFEST.sha256 | sed 's|^\./||' | LC_ALL=C sort) <(cut -c67- MANIFEST.sha256)
sha256sum MANIFEST.sha256          # must equal the value recorded in step 2
sudo ln -s releases/$C /opt/popup-track-b/current.new && sudo mv -T /opt/popup-track-b/current.new /opt/popup-track-b/current

sudo install -o root -g root -m 0644 popup-track-b-capture.service popup-track-b-selfcheck.service /etc/systemd/system/
sudo install -o root -g root -m 0755 issue-authorization.sh /usr/local/sbin/popup-track-b-authorize
sudo systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/popup-track-b-capture.service /etc/systemd/system/popup-track-b-selfcheck.service
```

Do not `systemctl enable` either unit (neither can be enabled) and do not add a timer. The CLI also re-checks the whole release against its manifest on every run.

## 5. Offline acceptance on the host (owner)

```bash
sudo systemctl start popup-track-b-selfcheck.service
journalctl -u popup-track-b-selfcheck.service -o cat -n 4
systemd-analyze security popup-track-b-capture.service
ls -la /var/lib/popup-track-b
```

Pass means:

- the result line is exactly `{"result":"refused","reason":"AUTHORIZATION_UNREADABLE"}`. That proves Node 24 loaded the release, the release matched its manifest, the host id was read, and the run stopped at the authorization;
- systemd's `Consumed … memory peak` line is recorded. It is the first measured memory figure;
- `/var/lib/popup-track-b` holds no snapshot and no used authorization.

`RELEASE_UNVERIFIED`, `HOST_UNREADABLE`, `ACCOUNT_REFUSED` or any crash means stop and fix before going further. The self-check has no network (`PrivateNetwork=yes`), and `/dev/null` can never be an authorization, so it cannot send a request or consume anything.

## 6. One live capture (future: needs its own written owner approval)

Not authorised by this change. When it is:

```bash
test ! -e /var/lib/popup-track-b/blocked.json && echo no block
cat /var/lib/popup-track-b/cooldown.json 2>/dev/null   # its "until" must have passed
sudo popup-track-b-authorize /opt/popup-track-b/current 30
sudo systemctl start popup-track-b-capture.service     # returns when the one capture ends, at most 60 s
journalctl -u popup-track-b-capture.service -o cat -n 4
sudo rm /etc/popup-track-b/authorization.json          # spent either way
sudo -u popup-track-b /opt/popup-track-b/node/bin/node --disable-warning=ExperimentalWarning \
  /opt/popup-track-b/current/scripts/track_b/b2/liveCli.ts --verify /var/lib/popup-track-b/snapshots/<file>
```

It makes at most nine requests to the five allowlisted public `fapi` endpoints. It never retries, and no second capture runs without a new authorization. Stop and report, issuing no further authorization, when:

- the result's `access` is `restricted`, which leaves `blocked.json`. The owner decides whether it is ever removed;
- `access` is `rate-limited`, which leaves `cooldown.json`. Never start a capture before its `until`;
- the result is a refusal, `snapshot-unverified`, or a crash.

## Limits, all provisional until measured

| Limit      | Value                                                           | Basis, and how to measure                                                                                                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wall time  | `TimeoutStartSec=60`                                            | The capture's own deadline is 10 s, plus Node start and the manifest check. The self-check and each capture log their duration.                                                                                                                                                                                |
| Memory     | `--max-old-space-size=192`, `MemoryHigh=256M`, `MemoryMax=320M` | Not measured. The largest response is `exchangeInfo`, capped at 8 MiB. Record the `memory peak` from steps 5 and 6.                                                                                                                                                                                            |
| Tasks, CPU | `TasksMax=32`, `CPUQuota=100%`                                  | Not measured.                                                                                                                                                                                                                                                                                                  |
| Disk       | No automatic deletion                                           | In the offline rehearsal, a simulated complete snapshot was 15,064 bytes and a used-authorization marker 228 bytes, each taking at least one filesystem block. At one capture per approval, growth is negligible against 32 GiB. Re-measure from the first real snapshot with `du -sh /var/lib/popup-track-b`. |

`MemoryDenyWriteExecute` is not set because V8 needs it off. The system-call filter returns `EPERM` rather than killing the process, so a call it refuses fails visibly in the journal.

## Rollback

- **Release:** `sudo ln -s releases/<previous commit> /opt/popup-track-b/current.new && sudo mv -T /opt/popup-track-b/current.new /opt/popup-track-b/current`. An unused authorization for the newer release no longer matches (`AUTHORIZATION_WRONG_RELEASE`): remove it, and issue a new one only with a new approval. Release folders are kept.
- **Node:** point `/opt/popup-track-b/node` back to the previous version's folder, then repeat step 5.
- **Remove the capture entirely:** `sudo rm /etc/systemd/system/popup-track-b-capture.service /etc/systemd/system/popup-track-b-selfcheck.service /etc/popup-track-b/authorization.json /usr/local/sbin/popup-track-b-authorize && sudo systemctl daemon-reload`. Snapshots in `/var/lib/popup-track-b`, releases, Node and the account stay until the owner decides otherwise.
- There is no firewall, Azure, Tailscale or SSH change to undo, because none was made.
