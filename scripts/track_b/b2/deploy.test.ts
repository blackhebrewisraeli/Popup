import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTHORIZATION_PURPOSE, EXIT, type Host, runLiveCli } from './liveCli.ts';
import { clock, simulated } from './simulatedBinance.ts';

// deploy/track-b/release.sh against a temporary root, as the test's own account, with stand-ins for
// systemctl, setpriv and gpg on PATH (and the real gpg where installed, for one test). Nothing here
// touches the real /opt, /etc or systemd.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SCRIPT = join(repo, 'deploy/track-b/release.sh');
const ME = process.getuid!();
const FPR = 'A'.repeat(40);
const VERSION = 'v24.1.0';
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const roots: string[] = [];

const SYSTEMCTL = `#!/bin/sh
echo "$*" >>"$SHIM/systemctl.log"
case $1 in
  show) cat "$SHIM/state" 2>/dev/null || echo inactive ;;
  stop) [ -e "$SHIM/stuck" ] && echo deactivating >"$SHIM/state" || echo inactive >"$SHIM/state" ;;
esac
`;
// A stand-in for setpriv: it logs how it was asked to drop privileges, then runs the command.
const SETPRIV = `#!/bin/sh
args="$*"
echo "\${args%% -- *}" >>"$SHIM/setpriv.log"
while [ "$1" != -- ]; do shift; done
shift
exec "$@"
`;
// A stand-in for gpg: the key file lists one fingerprint per key, and FAKE_SIG picks the outcome.
const GPG = `#!/bin/bash
set -e
case "$*" in
  *--import*) [ "$(cat "\${@: -1}")" != bad ] && cp "\${@: -1}" "$GNUPGHOME/key" ;;
  *--fingerprint*) while read -r f; do echo "pub:u:255:22:X:1::::::scESC:"; echo "fpr:::::::::$f:"; echo "sub:u:255:18:Y:1:::::e:"; echo "fpr:::::::::$(printf %40s | tr ' ' F):"; done <"$GNUPGHOME/key" ;;
  *--decrypt*)
    out=$5; asc=$7; signer=\${FAKE_SIGNER:-$(head -1 "$GNUPGHOME/key")}
    awk 'b && /^-----BEGIN PGP SIGNATURE/ { exit } b { print } /^$/ && h { b = 1 } /^Hash:/ { h = 1 }' "$asc" >"$out"
    case \${FAKE_SIG:-good} in
      good) echo "[GNUPG:] GOODSIG KEY node"; echo "[GNUPG:] VALIDSIG SUB 2026-01-01 0 0 4 0 22 10 01 $signer" ;;
      expired) echo "[GNUPG:] EXPKEYSIG KEY node"; echo "[GNUPG:] VALIDSIG SUB 2026-01-01 0 0 4 0 22 10 01 $signer" ;;
      bad) echo "[GNUPG:] BADSIG KEY node"; exit 1 ;;
    esac ;;
  *) exit 2 ;;
esac
`;

type Host2 = { root: string; prefix: string; shim: string; state: string };

function setup(): Host2 {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'b2-deploy-')));
  roots.push(root);
  const prefix = join(root, 'host');
  for (const dir of [
    'opt/popup-track-b/releases',
    'etc/popup-track-b',
    'etc/systemd/system',
    'var/lib/popup-track-b/snapshots',
    'var/lib/popup-track-b/authorizations',
  ])
    mkdirSync(join(prefix, dir), { recursive: true });
  for (const dir of ['', 'opt', 'opt/popup-track-b', 'opt/popup-track-b/releases', 'etc'])
    chmodSync(join(prefix, dir), 0o755);
  for (const dir of ['etc/popup-track-b', 'etc/systemd/system'])
    chmodSync(join(prefix, dir), 0o755);
  writeFileSync(join(prefix, 'etc/machine-id'), '0123456789abcdef0123456789abcdef\n');
  const state = join(prefix, 'var/lib/popup-track-b');
  for (const dir of ['', 'snapshots', 'authorizations']) chmodSync(join(state, dir), 0o700);
  writeFileSync(join(state, 'snapshots/earlier.json'), '{"earlier":true}\n', { mode: 0o440 });
  writeFileSync(join(state, 'authorizations/earlier.used'), '{"nonce":"earlier"}\n', {
    mode: 0o440,
  });
  const shim = join(root, 'shim');
  mkdirSync(shim);
  writeFileSync(join(shim, 'systemctl'), SYSTEMCTL, { mode: 0o755 });
  writeFileSync(join(shim, 'gpg'), GPG, { mode: 0o755 });
  writeFileSync(join(shim, 'setpriv'), SETPRIV, { mode: 0o755 });
  return { root, prefix, shim, state };
}

function run(where: Host2, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${where.shim}:${process.env['PATH']}`,
      HOME: where.root,
      TMPDIR: where.root,
      SHIM: where.shim,
      TRACK_B_PREFIX: where.prefix,
      TRACK_B_OWNER: String(ME),
      ...env,
    },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const refusedWith = (text: string) => ({ code: 1, err: expect.stringContaining(text) });
const log = (where: Host2) =>
  existsSync(join(where.shim, 'systemctl.log'))
    ? readFileSync(join(where.shim, 'systemctl.log'), 'utf8').trim().split('\n')
    : [];

/** A digest of every file under the state folder, to show nothing there changes. */
function stateDigest(where: Host2) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return lstatSync(path).isDirectory()
        ? [`${relative(where.state, path)}/`, ...walk(path)]
        : [`${relative(where.state, path)} ${sha256(readFileSync(path))}`];
    });
  return walk(where.state).sort().join('\n');
}

/**
 * The release build-release.sh would make, as a tarball. `vary` changes its files before the
 * manifest is written; `edit` changes them after, before packing.
 */
function release(
  where: Host2,
  commit: string,
  edit?: (dir: string) => void,
  vary?: (dir: string) => void,
) {
  const dir = join(
    where.root,
    `build-${commit.slice(0, 8)}-${Math.random().toString(36).slice(2)}`,
  );
  for (const path of readFileSync(join(repo, 'deploy/track-b/release-files.txt'), 'utf8')
    .split('\n')
    .filter(Boolean)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(repo, path), join(dir, path));
  }
  writeFileSync(join(dir, 'RELEASE_COMMIT'), `${commit}\n`);
  writeFileSync(join(dir, 'package.json'), '{"type":"module","private":true}\n');
  vary?.(dir);
  const files = (sub: string): string[] =>
    readdirSync(join(dir, sub)).flatMap((name) => {
      const path = sub ? `${sub}/${name}` : name;
      return statSync(join(dir, path)).isDirectory() ? files(path) : [path];
    });
  const manifest = files('')
    .sort()
    .map((path) => `${sha256(readFileSync(join(dir, path)))}  ${path}\n`)
    .join('');
  writeFileSync(join(dir, 'MANIFEST.sha256'), manifest);
  edit?.(dir);
  const tgz = `${dir}.tgz`;
  const packed = spawnSync('tar', ['-C', dir, '-czf', tgz, '.'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  expect(packed.status).toBe(0);
  return { tgz, digest: sha256(manifest) };
}

/** A stand-in Node tarball whose bin/node prints `prints`, with its signed checksum file. */
function nodeTarball(where: Host2, options: { prints?: string; escape?: boolean } = {}) {
  const name = `node-${VERSION}-linux-x64`;
  const build = join(where.root, `node-build-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(build, name, 'bin'), { recursive: true });
  mkdirSync(join(build, name, 'lib'));
  writeFileSync(join(build, name, 'bin/node'), `#!/bin/sh\necho ${options.prints ?? VERSION}\n`, {
    mode: 0o755,
  });
  writeFileSync(join(build, name, 'lib/npx.js'), '//\n');
  symlinkSync('../lib/npx.js', join(build, name, 'bin/npx'));
  if (options.escape) symlinkSync('/etc/hosts', join(build, name, 'bin/evil'));
  const dir = join(where.root, `node-dist-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir);
  const tarball = join(dir, `${name}.tar.xz`);
  expect(spawnSync('tar', ['-C', build, '-cJf', tarball, name]).status).toBe(0);
  const signed = (sum: string, trailer = '') =>
    `-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA256\n\n${sum}  ${name}.tar.xz\n${'0'.repeat(64)}  node-${VERSION}-darwin-arm64.tar.gz\n-----BEGIN PGP SIGNATURE-----\n\nFAKE\n-----END PGP SIGNATURE-----\n${trailer}`;
  const asc = join(dir, 'SHASUMS256.txt.asc');
  writeFileSync(asc, signed(sha256(readFileSync(tarball))));
  const key = join(dir, 'key.asc');
  writeFileSync(key, `${FPR}\n`);
  return { tarball, asc, key, signed };
}

function withNode(where: Host2) {
  const node = nodeTarball(where);
  expect(run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR]).code).toBe(0);
  expect(run(where, ['node-use', VERSION]).code).toBe(0);
}

const current = (where: Host2) => readlinkSync(join(where.prefix, 'opt/popup-track-b/current'));
const releases = (where: Host2) => readdirSync(join(where.prefix, 'opt/popup-track-b/releases'));
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

/** Gives every folder back its owner write bit so the test folder can be removed. */
function unlock(path: string) {
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) return;
  chmodSync(path, 0o700);
  for (const name of readdirSync(path)) unlock(join(path, name));
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    unlock(root);
    rmSync(root, { recursive: true, force: true });
  }
});

/** The active release's CLI, run as it would be on the host, against simulated responses. */
async function installedCli(where: Host2, argv: string[]) {
  const release = join(where.prefix, 'opt/popup-track-b/current');
  const host: Host = {
    release,
    state: where.state,
    authorization: join(where.prefix, 'etc/popup-track-b/authorization.json'),
    machineId: join(where.prefix, 'etc/machine-id'),
    serviceUser: 'popup-track-b',
    issuerUid: ME,
    self: join(release, 'scripts/track_b/b2/liveCli.ts'),
    identity: { uid: ME, user: 'popup-track-b' },
  };
  const lines: string[] = [];
  const code = await runLiveCli({
    argv,
    host,
    fetch: simulated(),
    monotonicNow: clock(),
    nodeVersion: VERSION,
    stdout: (line) => lines.push(line),
  });
  return [code, JSON.parse(lines.at(-1)!) as unknown];
}

describe('release.sh: install and activate', { timeout: 30_000 }, () => {
  it('installs a verified release, then activates it with the units and itself from the release', () => {
    const where = setup();
    const before = stateDigest(where);
    withNode(where);
    const { tgz, digest } = release(where, A);
    expect(run(where, ['install', tgz, A, digest])).toMatchObject({ code: 0 });
    expect(existsSync(join(where.prefix, 'opt/popup-track-b/current'))).toBe(false);
    expect(releases(where)).toEqual([A]);
    expect(run(where, ['activate', A, digest])).toMatchObject({ code: 0 });
    expect(current(where)).toBe(`releases/${A}`);
    for (const unit of ['popup-track-b-capture.service', 'popup-track-b-selfcheck.service'])
      expect(readFileSync(join(where.prefix, 'etc/systemd/system', unit))).toEqual(
        readFileSync(join(repo, 'deploy/track-b', unit)),
      );
    const installed = join(where.prefix, 'usr/local/sbin/popup-track-b-release');
    expect(readFileSync(installed)).toEqual(readFileSync(SCRIPT));
    expect(statSync(installed).mode & 0o777).toBe(0o755);
    expect(log(where)).toEqual(['daemon-reload']);
    expect(run(where, ['verify', A, digest])).toMatchObject({ code: 0 });
    expect(stateDigest(where)).toBe(before);
  });

  it('refuses a release whose manifest is not the approved one, leaving nothing behind', () => {
    const where = setup();
    const { tgz } = release(where, A);
    expect(run(where, ['install', tgz, A, 'c'.repeat(64)])).toMatchObject(
      refusedWith('not the approved one'),
    );
    expect(releases(where)).toEqual([]);
  });

  it.each<[string, (dir: string) => void, string]>([
    ['an unlisted file', (d) => writeFileSync(join(d, 'extra.ts'), '//\n'), 'do not match'],
    [
      'a changed file',
      (d) => writeFileSync(join(d, 'scripts/track_b/b2/liveCli.ts'), '// changed\n'),
      'do not match',
    ],
    [
      'a symlink',
      (d) => symlinkSync('/etc/hosts', join(d, 'hosts')),
      'other than plain files and folders',
    ],
    ['an odd file name', (d) => writeFileSync(join(d, 'a b'), ''), 'unexpected name'],
    ['a hidden file', (d) => writeFileSync(join(d, '.hidden'), ''), 'do not match'],
  ])('refuses a tarball with %s', (_, edit, reason) => {
    const where = setup();
    const { tgz, digest } = release(where, A, edit);
    expect(run(where, ['install', tgz, A, digest])).toMatchObject(refusedWith(reason));
    expect(releases(where)).toEqual([]);
  });

  it('refuses a release built for another commit', () => {
    const where = setup();
    const { tgz, digest } = release(where, A);
    expect(run(where, ['install', tgz, B, digest])).toMatchObject(
      refusedWith('RELEASE_COMMIT is not'),
    );
    expect(releases(where)).toEqual([]);
  });

  it('never overwrites an installed release', () => {
    const where = setup();
    const first = release(where, A);
    expect(run(where, ['install', first.tgz, A, first.digest]).code).toBe(0);
    const marker = sha256(
      readFileSync(join(where.prefix, 'opt/popup-track-b/releases', A, 'MANIFEST.sha256')),
    );
    const second = release(where, A, (d) => writeFileSync(join(d, 'package.json'), '{}\n'));
    expect(run(where, ['install', second.tgz, A, second.digest])).toMatchObject(
      refusedWith('already exists'),
    );
    expect(
      sha256(readFileSync(join(where.prefix, 'opt/popup-track-b/releases', A, 'MANIFEST.sha256'))),
    ).toBe(marker);
  });

  it.each<[string, (where: Host2) => void, string]>([
    [
      'a file changed after install',
      (w) => {
        const file = join(w.prefix, 'opt/popup-track-b/releases', A, 'package.json');
        chmodSync(file, 0o644);
        writeFileSync(file, '{}\n');
      },
      'do not match',
    ],
    [
      'a file others can write',
      (w) => chmodSync(join(w.prefix, 'opt/popup-track-b/releases', A, 'package.json'), 0o664),
      'others can write',
    ],
    [
      'a releases folder others can write',
      (w) => chmodSync(join(w.prefix, 'opt/popup-track-b/releases'), 0o777),
      'not a trusted folder',
    ],
    ['no Node in use', (w) => rmSync(join(w.prefix, 'opt/popup-track-b/node')), 'no Node in use'],
    [
      'an authorization folder others can write',
      (w) => chmodSync(join(w.prefix, 'etc/popup-track-b'), 0o775),
      'not a trusted folder',
    ],
  ])('refuses to activate with %s, changing nothing', (_, damage, reason) => {
    const where = setup();
    withNode(where);
    const { tgz, digest } = release(where, A);
    expect(run(where, ['install', tgz, A, digest]).code).toBe(0);
    damage(where);
    expect(run(where, ['activate', A, digest])).toMatchObject(refusedWith(reason));
    expect(existsSync(join(where.prefix, 'opt/popup-track-b/current'))).toBe(false);
    expect(readdirSync(join(where.prefix, 'etc/systemd/system'))).toEqual([]);
    expect(log(where)).toEqual([]);
  });

  it('refuses to run as any account but the owner', () => {
    const where = setup();
    const { tgz, digest } = release(where, A);
    expect(
      run(where, ['install', tgz, A, digest], { TRACK_B_OWNER: String(ME + 1) }),
    ).toMatchObject(refusedWith('run as root'));
  });

  it('rolls back by stopping a running capture first, keeping every release and the state', () => {
    const where = setup();
    withNode(where);
    const a = release(where, A);
    const b = release(where, B);
    for (const [commit, r] of [
      [A, a],
      [B, b],
    ] as const)
      expect(run(where, ['install', r.tgz, commit, r.digest]).code).toBe(0);
    expect(run(where, ['activate', B, b.digest]).code).toBe(0);
    const before = stateDigest(where);
    writeFileSync(join(where.shim, 'state'), 'active\n');
    const back = run(where, ['activate', A, a.digest]);
    expect(back).toMatchObject({ code: 0, err: expect.stringContaining('reconcile') });
    expect(current(where)).toBe(`releases/${A}`);
    expect(releases(where).sort()).toEqual([A, B]);
    expect(log(where)).toEqual([
      'daemon-reload',
      'show -p ActiveState --value popup-track-b-capture.service',
      'stop popup-track-b-capture.service popup-track-b-selfcheck.service',
      'show -p ActiveState --value popup-track-b-capture.service',
      'daemon-reload',
    ]);
    expect(stateDigest(where)).toBe(before);
  });

  it('changes nothing when the capture does not stop', () => {
    const where = setup();
    withNode(where);
    const a = release(where, A);
    const b = release(where, B);
    expect(run(where, ['install', a.tgz, A, a.digest]).code).toBe(0);
    expect(run(where, ['install', b.tgz, B, b.digest]).code).toBe(0);
    expect(run(where, ['activate', B, b.digest]).code).toBe(0);
    writeFileSync(join(where.shim, 'state'), 'active\n');
    writeFileSync(join(where.shim, 'stuck'), '');
    expect(run(where, ['activate', A, a.digest])).toMatchObject(refusedWith('still deactivating'));
    expect(current(where)).toBe(`releases/${B}`);
    expect(log(where).at(-1)).toBe('show -p ActiveState --value popup-track-b-capture.service');
  });
});

describe('release.sh: activate checks everything first', { timeout: 30_000 }, () => {
  const UNIT = 'popup-track-b-capture.service';
  /** Release A active; release B installed, with its own capture unit and installer. */
  function twoReleases(vary?: (dir: string) => void) {
    const where = setup();
    withNode(where);
    const a = release(where, A);
    const b = release(where, B, undefined, (dir) => {
      for (const file of [UNIT, 'release.sh'])
        appendFileSync(join(dir, 'deploy/track-b', file), '# release b\n');
      vary?.(dir);
    });
    expect(run(where, ['install', a.tgz, A, a.digest]).code).toBe(0);
    expect(run(where, ['install', b.tgz, B, b.digest]).code).toBe(0);
    expect(run(where, ['activate', A, a.digest]).code).toBe(0);
    return { where, b };
  }
  /** Everything activate may change: the units, the installer and the release links. */
  function installed(where: Host2) {
    return ['etc/systemd/system', 'usr/local/sbin', 'opt/popup-track-b']
      .flatMap((sub) =>
        readdirSync(join(where.prefix, sub))
          .sort()
          .map((name) => {
            const path = join(where.prefix, sub, name);
            const s = lstatSync(path);
            if (s.isSymbolicLink()) return `${sub}/${name} -> ${readlinkSync(path)}`;
            if (s.isDirectory()) return `${sub}/${name}/ ${(s.mode & 0o777).toString(8)}`;
            return `${sub}/${name} ${sha256(readFileSync(path))}`;
          }),
      )
      .join('\n');
  }

  it('replaces the units and installer once the capture is stopped, leaving no staged copy', () => {
    const { where, b } = twoReleases();
    expect(run(where, ['activate', B, b.digest]).code).toBe(0);
    const release = join(where.prefix, 'opt/popup-track-b/releases', B, 'deploy/track-b');
    expect(readdirSync(join(where.prefix, 'etc/systemd/system')).sort()).toEqual([
      UNIT,
      'popup-track-b-selfcheck.service',
    ]);
    expect(readFileSync(join(where.prefix, 'etc/systemd/system', UNIT))).toEqual(
      readFileSync(join(release, UNIT)),
    );
    expect(readdirSync(join(where.prefix, 'usr/local/sbin'))).toEqual(['popup-track-b-release']);
    expect(readFileSync(join(where.prefix, 'usr/local/sbin/popup-track-b-release'))).toEqual(
      readFileSync(join(release, 'release.sh')),
    );
    expect(current(where)).toBe(`releases/${B}`);
  });

  it.each<[string, (where: Host2) => void, string, ((dir: string) => void)?]>([
    [
      'a release without one of its units',
      () => {},
      'has no deploy/track-b/popup-track-b-selfcheck.service',
      (dir) => rmSync(join(dir, 'deploy/track-b/popup-track-b-selfcheck.service')),
    ],
    [
      'an installed unit that is a symlink',
      (w) => {
        const unit = join(w.prefix, 'etc/systemd/system', UNIT);
        rmSync(unit);
        symlinkSync(join(w.prefix, 'opt/popup-track-b/current/deploy/track-b', UNIT), unit);
      },
      'is not a plain file',
    ],
    [
      'a folder where the installer goes',
      (w) => {
        rmSync(join(w.prefix, 'usr/local/sbin/popup-track-b-release'));
        mkdirSync(join(w.prefix, 'usr/local/sbin/popup-track-b-release'));
      },
      'is not a plain file',
    ],
    [
      'an installer folder others can write',
      (w) => chmodSync(join(w.prefix, 'usr/local/sbin'), 0o777),
      'not a trusted folder',
    ],
    [
      'a folder for current',
      (w) => {
        rmSync(join(w.prefix, 'opt/popup-track-b/current'));
        mkdirSync(join(w.prefix, 'opt/popup-track-b/current'));
      },
      'is not a symlink',
    ],
    [
      'a folder in the way of the new link',
      (w) => mkdirSync(join(w.prefix, 'opt/popup-track-b/current.new')),
      'is in the way',
    ],
  ])(
    'refuses %s before stopping the capture or changing anything installed',
    (_, damage, reason, vary) => {
      const { where, b } = twoReleases(vary);
      damage(where);
      const before = installed(where);
      expect(run(where, ['activate', B, b.digest])).toMatchObject(refusedWith(reason));
      expect(installed(where)).toBe(before);
      expect(log(where)).toEqual(['daemon-reload']);
    },
  );
});

describe('release.sh: Node', { timeout: 30_000 }, () => {
  it('installs Node only from a tarball matching the approved key’s signed checksum', () => {
    const where = setup();
    const node = nodeTarball(where);
    expect(
      run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR]),
    ).toMatchObject({ code: 0 });
    expect(existsSync(join(where.prefix, 'opt/popup-track-b/node'))).toBe(false);
    expect(
      run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR]),
    ).toMatchObject(refusedWith('already exists'));
    expect(run(where, ['node-use', VERSION])).toMatchObject({ code: 0 });
    expect(readlinkSync(join(where.prefix, 'opt/popup-track-b/node'))).toBe(
      `node-${VERSION}-linux-x64`,
    );
  });

  it.each<[string, (n: ReturnType<typeof nodeTarball>) => Record<string, string>, string]>([
    [
      'another key than the approved one',
      (n) => (writeFileSync(n.key, `${'B'.repeat(40)}\n`), {}),
      'not the approved one',
    ],
    [
      'a key file with two keys',
      (n) => (writeFileSync(n.key, `${FPR}\n${'B'.repeat(40)}\n`), {}),
      'exactly one key',
    ],
    ['a bad signature', () => ({ FAKE_SIG: 'bad' }), 'does not verify'],
    ['an expired key', () => ({ FAKE_SIG: 'expired' }), 'bad, expired or revoked'],
    [
      'a signature by another key',
      () => ({ FAKE_SIGNER: 'C'.repeat(40) }),
      'not signed by the approved key',
    ],
    [
      'a tarball that does not match',
      (n) => (writeFileSync(n.asc, n.signed('1'.repeat(64))), {}),
      'does not match its signed checksum',
    ],
    [
      'a checksum only outside the signed text',
      (n) => (
        writeFileSync(
          n.asc,
          n.signed(
            '1'.repeat(64),
            `${sha256(readFileSync(n.tarball))}  node-${VERSION}-linux-x64.tar.xz\n`,
          ),
        ),
        {}
      ),
      'does not match its signed checksum',
    ],
  ])('refuses %s', (_, damage, reason) => {
    const where = setup();
    const node = nodeTarball(where);
    const env = damage(node);
    expect(
      run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR], env),
    ).toMatchObject(refusedWith(reason));
    expect(readdirSync(join(where.prefix, 'opt/popup-track-b')).sort()).toEqual(['releases']);
  });

  it('accepts the tree’s own symlinks but refuses a file others can write', () => {
    const where = setup();
    const node = nodeTarball(where);
    expect(
      run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR]),
    ).toMatchObject({ code: 0 });
    const tree = join(where.prefix, `opt/popup-track-b/node-${VERSION}-linux-x64`);
    expect(lstatSync(join(tree, 'bin/npx')).isSymbolicLink()).toBe(true);
    chmodSync(join(tree, 'lib/npx.js'), 0o646);
    expect(run(where, ['node-use', VERSION])).toMatchObject(refusedWith('writable by others'));
    expect(existsSync(join(where.prefix, 'opt/popup-track-b/node'))).toBe(false);
  });

  it('refuses a Node tree with a symlink leading out of it', () => {
    const where = setup();
    const node = nodeTarball(where, { escape: true });
    expect(
      run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR]),
    ).toMatchObject(refusedWith('points outside'));
    expect(readdirSync(join(where.prefix, 'opt/popup-track-b')).sort()).toEqual(['releases']);
  });

  it('refuses a binary that is not the version asked for, and any version but 24', () => {
    const where = setup();
    const node = nodeTarball(where, { prints: 'v22.0.0' });
    expect(
      run(where, ['node-install', VERSION, node.tarball, node.asc, node.key, FPR]),
    ).toMatchObject(refusedWith(`is not ${VERSION}`));
    expect(run(where, ['node-use', 'v22.0.0'])).toMatchObject(refusedWith('not a Node 24 version'));
  });
});

describe('release.sh: checks and unpacks only private copies', { timeout: 30_000 }, () => {
  /** A tar that, before its first run, replaces the file at SWAP_TO with SWAP_FROM. */
  function swapOnTar(where: Host2) {
    const real = spawnSync('sh', ['-c', 'command -v tar'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(
      join(where.shim, 'tar'),
      `#!/bin/sh
if [ -n "$SWAP_TO" ] && [ ! -e "$SHIM/swapped" ]; then cp "$SWAP_FROM" "$SWAP_TO"; : >"$SHIM/swapped"; fi
exec ${real} "$@"
`,
      { mode: 0o755 },
    );
  }

  it('installs the Node it checked when the original tarball is swapped after the check', () => {
    const where = setup();
    const good = nodeTarball(where);
    const swapped = nodeTarball(where, { prints: 'v24.9.9' });
    swapOnTar(where);
    expect(
      run(where, ['node-install', VERSION, good.tarball, good.asc, good.key, FPR], {
        SWAP_FROM: swapped.tarball,
        SWAP_TO: good.tarball,
      }),
    ).toMatchObject({ code: 0 });
    // The original was swapped between the checksum check and the unpacking; the copy was not.
    expect(readFileSync(good.tarball)).toEqual(readFileSync(swapped.tarball));
    const node = join(where.prefix, `opt/popup-track-b/node-${VERSION}-linux-x64/bin/node`);
    expect(spawnSync(node, { encoding: 'utf8' }).stdout).toBe(`${VERSION}\n`);
  });

  it('installs the release it checked when the original tarball is swapped after the copy', () => {
    const where = setup();
    const checked = release(where, A);
    const swapped = release(where, A, undefined, (dir) =>
      appendFileSync(join(dir, 'deploy/track-b/release.sh'), '# swapped\n'),
    );
    swapOnTar(where);
    expect(
      run(where, ['install', checked.tgz, A, checked.digest], {
        SWAP_FROM: swapped.tgz,
        SWAP_TO: checked.tgz,
      }),
    ).toMatchObject({ code: 0 });
    expect(readFileSync(checked.tgz)).toEqual(readFileSync(swapped.tgz));
    expect(run(where, ['verify', A, checked.digest])).toMatchObject({ code: 0 });
  });
});

// Real gpg, where the host has it (the CI images do; this Mac does not): a signing key made for the
// test alone, in its own keyring, signs SHASUMS256.txt as a Node release key would.
const REAL_GPG = spawnSync('sh', ['-c', 'command -v gpg'], { encoding: 'utf8' }).stdout.trim();
describe.skipIf(!REAL_GPG)(
  'release.sh: Node with real gpg and a disposable key',
  { timeout: 60_000 },
  () => {
    function disposableKey(where: Host2, name: string) {
      const home = mkdtempSync(join(where.root, 'k'));
      chmodSync(home, 0o700);
      const gpg = (...args: string[]) => {
        const r = spawnSync(
          REAL_GPG,
          [
            '--batch',
            '--homedir',
            home,
            '--pinentry-mode',
            'loopback',
            '--passphrase',
            '',
            ...args,
          ],
          { encoding: 'utf8' },
        );
        expect(r.status, r.stderr).toBe(0);
        return r.stdout;
      };
      gpg('--quick-generate-key', `${name} <${name}@example.invalid>`, 'ed25519', 'sign', '1d');
      const fpr = gpg('--with-colons', '--fingerprint')
        .split('\n')
        .find((line) => line.startsWith('fpr:'))!
        .split(':')[9]!;
      const key = join(where.root, `${name}.asc`);
      writeFileSync(key, gpg('--armor', '--export', fpr));
      const sign = (text: string, out: string) => {
        writeFileSync(join(home, 'text'), text);
        gpg('--local-user', fpr, '--output', out, '--clearsign', join(home, 'text'));
      };
      const stop = () => spawnSync('gpgconf', ['--homedir', home, '--kill', 'all']);
      return { fpr, key, sign, stop };
    }

    it('installs Node only from a checksum the approved key signed', () => {
      const where = setup();
      rmSync(join(where.shim, 'gpg'));
      const signer = disposableKey(where, 'release');
      const other = disposableKey(where, 'other');
      try {
        const node = nodeTarball(where);
        const text = `${sha256(readFileSync(node.tarball))}  node-${VERSION}-linux-x64.tar.xz\n`;
        const install = (asc: string, key: string, fpr: string) =>
          run(where, ['node-install', VERSION, node.tarball, asc, key, fpr]);
        const signed = join(where.root, 'SHASUMS256.txt.asc');
        signer.sign(text, signed);

        const forged = join(where.root, 'forged.asc');
        other.sign(text, forged);
        expect(install(forged, signer.key, signer.fpr)).toMatchObject(
          refusedWith('does not verify'),
        );
        const altered = join(where.root, 'altered.asc');
        const sum = text.slice(0, 64);
        const flipped = sum.slice(0, 63) + (sum.endsWith('0') ? '1' : '0');
        writeFileSync(altered, readFileSync(signed, 'utf8').replace(sum, flipped));
        expect(install(altered, signer.key, signer.fpr)).toMatchObject(
          refusedWith('does not verify'),
        );
        expect(install(signed, signer.key, other.fpr)).toMatchObject(
          refusedWith('not the approved one'),
        );
        const both = join(where.root, 'both.asc');
        writeFileSync(both, readFileSync(signer.key, 'utf8') + readFileSync(other.key, 'utf8'));
        expect(install(signed, both, signer.fpr)).toMatchObject(refusedWith('exactly one key'));
        expect(readdirSync(join(where.prefix, 'opt/popup-track-b')).sort()).toEqual(['releases']);

        expect(install(signed, signer.key, signer.fpr)).toMatchObject({ code: 0 });
        const installed = join(
          where.prefix,
          `opt/popup-track-b/node-${VERSION}-linux-x64/bin/node`,
        );
        expect(spawnSync(installed, { encoding: 'utf8' }).stdout).toBe(`${VERSION}\n`);
      } finally {
        signer.stop();
        other.stop();
      }
    });
  },
);

describe('release.sh: authorize', { timeout: 30_000 }, () => {
  function active(where: Host2) {
    withNode(where);
    const { tgz, digest } = release(where, A);
    expect(run(where, ['install', tgz, A, digest]).code).toBe(0);
    expect(run(where, ['activate', A, digest]).code).toBe(0);
    return digest;
  }

  it('issues one authorization the CLI accepts, for the active release only', async () => {
    const where = setup();
    const digest = active(where);
    const issued = run(where, ['authorize', '30']);
    expect(issued.code).toBe(0);
    const file = join(where.prefix, 'etc/popup-track-b/authorization.json');
    expect(statSync(file).mode & 0o777).toBe(0o644);
    const authorization = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
    expect(authorization).toMatchObject({
      version: 1,
      purpose: AUTHORIZATION_PURPOSE,
      releaseCommit: A,
      manifestSha256: digest,
      machineId: '0123456789abcdef0123456789abcdef',
    });
    expect(Date.parse(authorization['notAfter']!) - Date.parse(authorization['notBefore']!)).toBe(
      30 * 60_000,
    );
    expect(run(where, ['authorize', '30'])).toMatchObject(refusedWith('already exists'));

    // The installed release, run as the CLI would on the host, accepts it once.
    const cli = (argv: string[]) => installedCli(where, argv);
    expect(await cli(['--check'])).toEqual([EXIT.complete, { result: 'ready' }]);
    expect((await cli(['--once']))[0]).toBe(EXIT.complete);
    expect(await cli(['--once'])).toEqual([
      EXIT.refused,
      { result: 'refused', reason: 'AUTHORIZATION_USED' },
    ]);
  });

  it.each([['0'], ['1441'], ['ten']])('refuses %s minutes', (minutes) => {
    const where = setup();
    active(where);
    expect(run(where, ['authorize', minutes])).toMatchObject(refusedWith('1 to 1440'));
  });

  it('refuses without an active release or with a tampered one', () => {
    const where = setup();
    expect(run(where, ['authorize', '30'])).toMatchObject({ code: 1 });
    active(where);
    const file = join(where.prefix, 'opt/popup-track-b/releases', A, 'package.json');
    chmodSync(file, 0o644);
    writeFileSync(file, '{}\n');
    expect(run(where, ['authorize', '30'])).toMatchObject(refusedWith('do not match'));
    expect(existsSync(join(where.prefix, 'etc/popup-track-b/authorization.json'))).toBe(false);
  });
});

describe('release.sh: reconcile', { timeout: 30_000 }, () => {
  const NONCE = '0123456789abcdef'.repeat(2);
  const lock = (where: Host2) => join(where.state, 'capture-pending.json');
  const authorization = (where: Host2) =>
    join(where.prefix, 'etc/popup-track-b/authorization.json');
  /** What an interrupted capture leaves: its lock, and perhaps its still-issued authorization. */
  function interrupted(where: Host2) {
    const text = `{"nonce":"${NONCE}","since":"2030-01-01T00:02:00.000Z","releaseCommit":"${A}"}\n`;
    writeFileSync(lock(where), text, { mode: 0o440 });
    writeFileSync(authorization(where), '{"nonce":"issued"}\n', { mode: 0o644 });
    return text;
  }
  const ledger = (where: Host2) => join(where.state, 'authorizations');

  it('revokes the authorization, records a block, keeps the history and moves the lock into it', () => {
    const where = setup();
    const text = interrupted(where);
    const cooldown = join(where.state, 'cooldown.json');
    writeFileSync(cooldown, '{"until":"2030-01-02T00:00:00Z"}\n', { mode: 0o600 });
    const done = run(where, ['reconcile', NONCE]);
    expect(done).toMatchObject({ code: 0, out: expect.stringContaining('Remove') });
    expect(existsSync(authorization(where))).toBe(false);
    expect(existsSync(lock(where))).toBe(false);
    expect(readFileSync(join(ledger(where), `${NONCE}.reconciled`), 'utf8')).toBe(text);
    expect(readFileSync(join(ledger(where), 'earlier.used'), 'utf8')).toBe('{"nonce":"earlier"}\n');
    expect(JSON.parse(readFileSync(join(ledger(where), `${NONCE}.used`), 'utf8'))).toMatchObject({
      nonce: NONCE,
    });
    const blocked = join(where.state, 'blocked.json');
    expect(JSON.parse(readFileSync(blocked, 'utf8'))).toMatchObject({
      reason: 'unresolved-capture',
      nonce: NONCE,
    });
    expect([statSync(blocked).uid, statSync(blocked).mode & 0o777]).toEqual([ME, 0o440]);
    expect(readFileSync(cooldown, 'utf8')).toBe('{"until":"2030-01-02T00:00:00Z"}\n');
    expect(readFileSync(join(where.state, 'snapshots/earlier.json'), 'utf8')).toBe(
      '{"earlier":true}\n',
    );
    expect(log(where)).toEqual(['show -p ActiveState --value popup-track-b-capture.service']);
    // Every step in the state folder ran as that folder's owner, never as root.
    const drop = `--reuid=${ME} --regid=${statSync(where.state).gid} --clear-groups --no-new-privs`;
    expect(readFileSync(join(where.shim, 'setpriv.log'), 'utf8')).toBe(`${drop}\n`.repeat(3));
  });

  it('keeps an existing block and an existing ledger record as they are', () => {
    const where = setup();
    interrupted(where);
    writeFileSync(join(where.state, 'blocked.json'), '{"status":451}\n', { mode: 0o440 });
    writeFileSync(join(ledger(where), `${NONCE}.used`), '{"spent":true}\n', { mode: 0o440 });
    expect(run(where, ['reconcile', NONCE]).code).toBe(0);
    expect(readFileSync(join(where.state, 'blocked.json'), 'utf8')).toBe('{"status":451}\n');
    expect(readFileSync(join(ledger(where), `${NONCE}.used`), 'utf8')).toBe('{"spent":true}\n');
    expect(existsSync(lock(where))).toBe(false);
  });

  it.each<[string, (where: Host2) => Record<string, string> | void, string[], string]>([
    [
      'while the capture is still running',
      (w) => void writeFileSync(join(w.shim, 'state'), 'active\n'),
      [NONCE],
      'the capture is active',
    ],
    ['for another capture than the one locked', () => {}, ['f'.repeat(32)], 'is not ffff'],
    ['without a nonce', () => {}, ['latest'], 'not an authorization nonce'],
    [
      'with no unresolved capture',
      (w) => rmSync(join(w.state, 'capture-pending.json')),
      [NONCE],
      'no unresolved capture',
    ],
    ['a state folder others can read', (w) => chmodSync(w.state, 0o750), [NONCE], 'private folder'],
  ])('refuses %s, changing nothing', (_, damage, args, reason) => {
    const where = setup();
    interrupted(where);
    damage(where);
    const before = stateDigest(where);
    expect(run(where, ['reconcile', ...args])).toMatchObject(refusedWith(reason));
    expect(stateDigest(where)).toBe(before);
    expect(existsSync(authorization(where))).toBe(true);
  });

  it('turns a capture that could not record itself into a block only the owner lifts', async () => {
    const where = setup();
    withNode(where);
    const { tgz, digest } = release(where, A);
    expect(run(where, ['install', tgz, A, digest]).code).toBe(0);
    expect(run(where, ['activate', A, digest]).code).toBe(0);
    expect(run(where, ['authorize', '30']).code).toBe(0);
    // The snapshot cannot be written, so the capture ends without recording itself.
    chmodSync(join(where.state, 'snapshots'), 0o500);
    await expect(installedCli(where, ['--once'])).rejects.toThrow();
    chmodSync(join(where.state, 'snapshots'), 0o700);
    expect(await installedCli(where, ['--check'])).toEqual([
      EXIT.refused,
      { result: 'refused', reason: 'CAPTURE_UNRESOLVED' },
    ]);
    const { nonce } = JSON.parse(readFileSync(lock(where), 'utf8')) as { nonce: string };
    expect(run(where, ['reconcile', nonce]).code).toBe(0);
    expect(await installedCli(where, ['--check'])).toEqual([
      EXIT.refused,
      { result: 'refused', reason: 'BLOCKED' },
    ]);
    // Only the owner's own removal of the block makes the host ready again; a new capture then
    // needs a new authorization, the old one being spent.
    rmSync(join(where.state, 'blocked.json'));
    expect(await installedCli(where, ['--check'])).toEqual([EXIT.complete, { result: 'ready' }]);
    expect(await installedCli(where, ['--once'])).toEqual([
      EXIT.refused,
      { result: 'refused', reason: 'AUTHORIZATION_MISSING' },
    ]);
  });
});

describe('build-release.sh', { timeout: 60_000 }, () => {
  // Needs the git history, which the isolated CI checkout does not have.
  it.skipIf(!existsSync(join(repo, '.git')))(
    'builds the same release twice from one commit, which release.sh installs',
    () => {
      const where = setup();
      const commit = spawnSync('git', ['rev-parse', 'HEAD'], {
        cwd: repo,
        encoding: 'utf8',
      }).stdout.trim();
      const build = (out: string) => {
        const result = spawnSync(
          'bash',
          [join(repo, 'deploy/track-b/build-release.sh'), commit, out],
          {
            cwd: repo,
            encoding: 'utf8',
          },
        );
        expect(result.status).toBe(0);
        return Object.fromEntries(
          result.stdout
            .trim()
            .split('\n')
            .map((line) => [
              line.slice(0, line.lastIndexOf(' ')),
              line.slice(line.lastIndexOf(' ') + 1),
            ]),
        );
      };
      const first = build(join(where.root, 'one'));
      expect(build(join(where.root, 'two'))).toEqual(first);
      expect(first['release']).toBe(commit);
      expect(first['manifest sha256']).toMatch(/^[0-9a-f]{64}$/);
      expect(
        spawnSync('bash', [
          join(repo, 'deploy/track-b/build-release.sh'),
          commit,
          join(where.root, 'one'),
        ]).status,
      ).toBe(1);
      expect(
        run(where, ['install', join(where.root, 'one.tgz'), commit, first['manifest sha256']!]),
      ).toMatchObject({ code: 0 });
    },
  );
});
