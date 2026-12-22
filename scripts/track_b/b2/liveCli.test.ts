import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Fetch } from './binanceRestTransport.ts';
import {
  AUTHORIZATION_PURPOSE,
  EXIT,
  type Host,
  PENDING,
  PRODUCTION,
  runLiveCli,
} from './liveCli.ts';
import { clock, simulated, T0 } from './simulatedBinance.ts';

// The CLI against a temporary stand-in for the host: release, state folder, authorization folder
// and machine id, all owned by the test's own account. Every response is simulated.
const MACHINE_ID = '0123456789abcdef0123456789abcdef';
const COMMIT = 'f'.repeat(40);
const ME = process.getuid!();
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const iso = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');
const roots: string[] = [];

type Layout = { root: string; state: string; host: Host; manifestSha256: string };

function layout(files: Record<string, string> = {}): Layout {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'b2-live-cli-')));
  roots.push(root);
  const release = join(root, 'release');
  const all = {
    RELEASE_COMMIT: `${COMMIT}\n`,
    'scripts/track_b/b2/liveCli.ts': '// stand-in for the released CLI\n',
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(release, path)), { recursive: true });
    writeFileSync(join(release, path), text);
  }
  const manifest = Object.keys(all)
    .sort()
    .map((path) => `${sha256(readFileSync(join(release, path)))}  ${path}\n`)
    .join('');
  writeFileSync(join(release, 'MANIFEST.sha256'), manifest);
  const state = join(root, 'state');
  mkdirSync(state);
  chmodSync(state, 0o700);
  const etc = join(root, 'etc');
  mkdirSync(etc);
  chmodSync(etc, 0o755);
  writeFileSync(join(root, 'machine-id'), `${MACHINE_ID}\n`);
  return {
    root,
    state,
    manifestSha256: sha256(manifest),
    host: {
      release,
      state,
      authorization: join(etc, 'authorization.json'),
      machineId: join(root, 'machine-id'),
      serviceUser: 'popup-track-b',
      issuerUid: ME,
      self: join(release, 'scripts/track_b/b2/liveCli.ts'),
      identity: { uid: ME, user: 'popup-track-b' },
    },
  };
}

/** Issues the one authorization at the canonical path, replacing any earlier one. */
function grant(where: Layout, overrides: Record<string, unknown> = {}, seed = 'first') {
  const path = where.host.authorization;
  rmSync(path, { force: true });
  const nonce = sha256(seed).slice(0, 32);
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      purpose: AUTHORIZATION_PURPOSE,
      nonce,
      releaseCommit: COMMIT,
      manifestSha256: where.manifestSha256,
      machineId: MACHINE_ID,
      notBefore: iso(T0 - 60_000),
      notAfter: iso(T0 + 3_600_000),
      ...overrides,
    }),
  );
  chmodSync(path, 0o644);
  return nonce;
}

type Options = {
  fetch?: Fetch;
  now?: number;
  clock?: () => number;
  argv?: string[];
  host?: Partial<Host>;
};

async function cli(where: Layout, options: Options = {}) {
  const lines: string[] = [];
  const code = await runLiveCli({
    argv: options.argv ?? ['--once'],
    host: { ...where.host, ...options.host },
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    now: options.clock ?? (() => options.now ?? T0),
    monotonicNow: clock(),
    nodeVersion: 'v24.0.0',
    stdout: (line) => lines.push(line),
  });
  return { code, out: JSON.parse(lines.at(-1)!) as Record<string, unknown> };
}

const refused = (reason: string) => ({ code: EXIT.refused, out: { result: 'refused', reason } });
const ledger = (where: Layout) =>
  existsSync(join(where.state, 'authorizations'))
    ? readdirSync(join(where.state, 'authorizations'))
    : [];
const pendingAt = (where: Layout) => join(where.state, PENDING);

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

describe('B2.3 CLI: modes', () => {
  it('is disabled without arguments and sends nothing', async () => {
    const where = layout();
    const fetch = simulated();
    expect(await cli(where, { fetch, argv: [] })).toEqual(refused('DISABLED'));
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [['--once', '--state', '/tmp/elsewhere']],
    [['--once', '--release', '/tmp/elsewhere']],
    [['--once', '--authorization', '/tmp/elsewhere']],
    [['--state', '/tmp/elsewhere']],
    [['--once', '--check']],
    [['--once', '--once']],
    [['--verify']],
    [['--live']],
  ])('rejects %j as usage: no location can be given on the command line', async (argv) => {
    const where = layout();
    grant(where);
    const fetch = simulated();
    expect((await cli(where, { fetch, argv })).code).toBe(EXIT.usage);
    expect(fetch).not.toHaveBeenCalled();
    expect(ledger(where)).toEqual([]);
  });

  it('uses the fixed production locations and account unless code substitutes a host', async () => {
    expect(PRODUCTION).toEqual({
      release: '/opt/popup-track-b/current',
      state: '/var/lib/popup-track-b',
      authorization: '/etc/popup-track-b/authorization.json',
      machineId: '/etc/machine-id',
      serviceUser: 'popup-track-b',
      issuerUid: 0,
    });
    expect(Object.isFrozen(PRODUCTION)).toBe(true);
    // This machine's account is not the service account, so the production run stops first.
    const lines: string[] = [];
    const fetch = simulated();
    const code = await runLiveCli({ argv: ['--once'], fetch, stdout: (l) => lines.push(l) });
    expect([code, JSON.parse(lines[0]!)]).toEqual([
      EXIT.refused,
      { result: 'refused', reason: 'ACCOUNT_REFUSED' },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('--check reports ready without reading the authorization or writing anything', async () => {
    const where = layout();
    expect(await cli(where, { argv: ['--check'] })).toEqual({
      code: EXIT.complete,
      out: { result: 'ready' },
    });
    expect(readdirSync(where.state)).toEqual([]);
  });
});

describe('B2.3 CLI: one capture', () => {
  it('captures once, records it read-only, releases the lock and spends the authorization', async () => {
    const where = layout();
    grant(where);
    const fetch = simulated();
    const { code, out } = await cli(where, { fetch });
    expect(code).toBe(EXIT.complete);
    expect(out).toMatchObject({
      result: 'snapshot-written',
      outcome: 'complete',
      dataOrigin: 'simulated',
      requests: 9,
      access: 'open',
    });
    expect(out).not.toHaveProperty('reconcile');
    expect(out['snapshot']).toMatch(/^simulated-20300101T000200000Z-[0-9a-f]{32}\.json$/);
    const file = join(where.state, 'snapshots', out['snapshot'] as string);
    expect(statSync(file).mode & 0o777).toBe(0o440);
    for (const folder of ['snapshots', 'authorizations'])
      expect(statSync(join(where.state, folder)).mode & 0o777).toBe(0o700);
    expect(existsSync(pendingAt(where))).toBe(false);
    expect(ledger(where)).toHaveLength(1);

    expect(await cli(where, { fetch })).toEqual(refused('AUTHORIZATION_USED'));
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(existsSync(pendingAt(where))).toBe(false);

    expect(await cli(where, { argv: ['--verify', file] })).toEqual({
      code: EXIT.complete,
      out: { result: 'integrity-ok', attestation: 'none' },
    });
  });

  it('takes the lock and spends the authorization durably before the first request', async () => {
    const where = layout();
    const nonce = grant(where);
    const seen: unknown[] = [];
    const inner = simulated();
    const fetch = vi.fn<Fetch>((url, init) => {
      if (seen.length === 0)
        seen.push(
          JSON.parse(readFileSync(pendingAt(where), 'utf8')),
          readdirSync(join(where.state, 'authorizations')),
        );
      return inner(url, init);
    });
    expect((await cli(where, { fetch })).code).toBe(EXIT.complete);
    expect(seen).toEqual([
      expect.objectContaining({ nonce, releaseCommit: COMMIT }),
      [`${nonce}.used`],
    ]);
  });

  it('consumes the authorization even when the capture fails, and never retries', async () => {
    const where = layout();
    grant(where);
    const failing = vi.fn<Fetch>(() => Promise.reject(new TypeError('down')));
    expect((await cli(where, { fetch: failing })).code).toBe(EXIT.incomplete);
    expect(failing).toHaveBeenCalledTimes(1);
    expect(existsSync(pendingAt(where))).toBe(false);
    expect(await cli(where, { fetch: simulated() })).toEqual(refused('AUTHORIZATION_USED'));
  });

  it('uses the platform fetch only when none is injected, which the offline guard stops', async () => {
    const where = layout();
    grant(where);
    const { code, out } = await cli(where);
    expect(code).toBe(EXIT.incomplete);
    expect(out).toMatchObject({
      dataOrigin: 'binance-usdm-public-rest',
      outcome: 'failed',
      requests: 1,
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('B2.3 CLI: replay, concurrency and interruption', () => {
  it('reproduces the reviewed replay: a block holds, and no other state folder can be named', async () => {
    const where = layout();
    grant(where);
    const fetch = simulated({ time: { status: 451 } });
    expect((await cli(where, { fetch })).out).toMatchObject({ access: 'restricted' });
    expect(existsSync(join(where.state, 'blocked.json'))).toBe(true);
    expect(await cli(where, { fetch })).toEqual(refused('BLOCKED'));
    const elsewhere = join(where.root, 'fresh-state');
    mkdirSync(elsewhere, { mode: 0o700 });
    expect((await cli(where, { fetch, argv: ['--once', '--state', elsewhere] })).code).toBe(
      EXIT.usage,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('lets only one of two simultaneous runs capture', async () => {
    const where = layout();
    grant(where);
    const fetch = simulated();
    const runs = await Promise.all([cli(where, { fetch }), cli(where, { fetch })]);
    expect(runs.map((r) => r.code).sort()).toEqual([EXIT.complete, EXIT.refused]);
    expect(runs.find((r) => r.code === EXIT.refused)!.out['reason']).toBe('CAPTURE_UNRESOLVED');
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  it('refuses every other run while a capture is in progress', async () => {
    const where = layout();
    grant(where);
    let respond!: (response: Response) => void;
    const first = vi.fn<Fetch>(() => new Promise((resolve) => (respond = resolve)));
    const running = cli(where, { fetch: first });
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    grant(where, {}, 'second');
    const other = simulated();
    expect(await cli(where, { fetch: other })).toEqual(refused('CAPTURE_UNRESOLVED'));
    expect(await cli(where, { argv: ['--check'] })).toEqual(refused('CAPTURE_UNRESOLVED'));
    respond(new Response('', { status: 451 }));
    expect((await running).out).toMatchObject({ access: 'restricted' });
    expect(other).not.toHaveBeenCalled();
    expect(await cli(where, { fetch: other })).toEqual(refused('BLOCKED'));
  });

  it('after an interrupted run, refuses until the operator reconciles it', async () => {
    const where = layout();
    grant(where);
    // What a run killed mid-capture leaves behind.
    writeFileSync(pendingAt(where), '{"nonce":"0"}\n', { mode: 0o440 });
    const fetch = simulated();
    expect(await cli(where, { fetch })).toEqual(refused('CAPTURE_UNRESOLVED'));
    expect(await cli(where, { argv: ['--check'] })).toEqual(refused('CAPTURE_UNRESOLVED'));
    expect(fetch).not.toHaveBeenCalled();
    expect(ledger(where)).toEqual([]);
    rmSync(pendingAt(where));
    expect((await cli(where, { fetch })).code).toBe(EXIT.complete);
  });

  it.each([
    [451, 'blocked.json'],
    [429, 'cooldown.json'],
  ])(
    'on %i keeps the lock when the snapshot cannot be written, after recording %s',
    async (status, recorded) => {
      const where = layout();
      grant(where);
      mkdirSync(join(where.state, 'snapshots'), { mode: 0o500 });
      chmodSync(join(where.state, 'snapshots'), 0o500);
      const fetch = simulated({ time: { status } });
      await expect(cli(where, { fetch })).rejects.toThrow();
      expect(existsSync(join(where.state, recorded))).toBe(true);
      expect(existsSync(pendingAt(where))).toBe(true);
      expect(ledger(where)).toHaveLength(1);
      grant(where, {}, 'next');
      expect(await cli(where, { fetch, now: T0 + 86_400_000 * 7 })).toEqual(
        refused('CAPTURE_UNRESOLVED'),
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the lock and sends nothing when the authorization cannot be recorded', async () => {
    const where = layout();
    grant(where);
    mkdirSync(join(where.state, 'authorizations'));
    chmodSync(join(where.state, 'authorizations'), 0o500);
    const fetch = simulated();
    expect(await cli(where, { fetch })).toEqual(refused('STATE_UNWRITABLE'));
    expect(existsSync(pendingAt(where))).toBe(true);
    expect(await cli(where, { fetch })).toEqual(refused('CAPTURE_UNRESOLVED'));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing when the lock itself cannot be taken', async () => {
    const where = layout();
    grant(where);
    chmodSync(where.state, 0o500);
    const fetch = simulated();
    expect(await cli(where, { fetch })).toEqual(refused('STATE_UNWRITABLE'));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('B2.3 CLI: checks again under the lock', () => {
  /**
   * A clock that runs `change` once, at its third reading: the one the CLI takes just before the
   * capture lock, after preflight has checked the block and cooldown and the authorization was read.
   */
  const changingClock = (change: () => void) => {
    let readings = 0;
    return () => {
      if (++readings === 3) change();
      return T0;
    };
  };

  it.each<[string, (where: Layout) => void, string]>([
    [
      'a block recorded by another capture',
      (w) => writeFileSync(join(w.state, 'blocked.json'), '{"status":451}\n', { mode: 0o600 }),
      'BLOCKED',
    ],
    [
      'a cooldown recorded by another capture',
      (w) =>
        writeFileSync(join(w.state, 'cooldown.json'), `{"until":"${iso(T0 + 3_600_000)}"}\n`, {
          mode: 0o600,
        }),
      'COOLDOWN',
    ],
    ['the authorization revoked', (w) => rmSync(w.host.authorization), 'AUTHORIZATION_MISSING'],
    [
      'the authorization replaced',
      (w) => void grant(w, {}, 'replacement'),
      'AUTHORIZATION_CHANGED',
    ],
  ])(
    'refuses when %s appears between the checks and the lock, spending and sending nothing',
    async (_, change, reason) => {
      const where = layout();
      grant(where);
      const fetch = simulated();
      const clock = changingClock(() => change(where));
      expect(await cli(where, { fetch, clock })).toEqual(refused(reason));
      expect(fetch).not.toHaveBeenCalled();
      expect(ledger(where)).toEqual([]);
      expect(existsSync(pendingAt(where))).toBe(false);
      if (reason === 'BLOCKED') expect(await cli(where, { fetch })).toEqual(refused('BLOCKED'));
    },
  );

  it('refuses an authorization that expires while the lock is taken', async () => {
    const where = layout();
    grant(where);
    const fetch = simulated();
    // The clock moves past the authorization's window once the lock exists.
    const clock = () => (existsSync(pendingAt(where)) ? T0 + 7_200_000 : T0);
    expect(await cli(where, { fetch, clock })).toEqual(refused('AUTHORIZATION_NOT_CURRENT'));
    expect(fetch).not.toHaveBeenCalled();
    expect(ledger(where)).toEqual([]);
    expect(existsSync(pendingAt(where))).toBe(false);
  });
});

describe('B2.3 CLI: account and state trust', () => {
  it.each<[string, Host['identity']]>([
    ['root', { uid: 0, user: 'popup-track-b' }],
    ['an unknown account', { uid: -1, user: 'popup-track-b' }],
    ['another account', { uid: ME, user: 'someone-else' }],
  ])('refuses to run as %s, before anything else', async (_, identity) => {
    const where = layout();
    grant(where);
    const fetch = simulated();
    expect(await cli(where, { fetch, host: { identity } })).toEqual(refused('ACCOUNT_REFUSED'));
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each<[string, (where: Layout) => Partial<Host> | void, string]>([
    ['a state folder others can read', (w) => chmodSync(w.state, 0o750), 'STATE_UNTRUSTED'],
    [
      'a state folder reached through a symlink',
      (w) => {
        symlinkSync(w.state, join(w.root, 'state-link'));
        return { state: join(w.root, 'state-link') };
      },
      'STATE_UNTRUSTED',
    ],
    [
      'a state folder owned by another account',
      () => ({ identity: { uid: ME + 1, user: 'popup-track-b' } }),
      'STATE_UNTRUSTED',
    ],
    ['a folder above it others can write', (w) => chmodSync(w.root, 0o770), 'STATE_UNTRUSTED'],
    [
      'a symlinked ledger',
      (w) => {
        mkdirSync(join(w.root, 'other-ledger'), { mode: 0o700 });
        symlinkSync(join(w.root, 'other-ledger'), join(w.state, 'authorizations'));
      },
      'STATE_UNTRUSTED',
    ],
    [
      'a ledger others can read',
      (w) => {
        mkdirSync(join(w.state, 'authorizations'));
        chmodSync(join(w.state, 'authorizations'), 0o755);
      },
      'STATE_UNTRUSTED',
    ],
    [
      'snapshots that are not a folder',
      (w) => writeFileSync(join(w.state, 'snapshots'), '', { mode: 0o600 }),
      'STATE_UNTRUSTED',
    ],
    [
      'a state folder reached through a symlinked folder above it',
      (w) => {
        const link = `${w.root}-link`;
        symlinkSync(w.root, link);
        roots.push(link);
        return { state: join(link, 'state') };
      },
      'STATE_UNTRUSTED',
    ],
    [
      'a symlinked block record',
      (w) => symlinkSync('/dev/null', join(w.state, 'blocked.json')),
      'STATE_UNREADABLE',
    ],
    [
      'an unreadable cooldown',
      (w) => writeFileSync(join(w.state, 'cooldown.json'), 'not json'),
      'STATE_UNREADABLE',
    ],
  ])('refuses %s, sending nothing', async (_, damage, reason) => {
    const where = layout();
    grant(where);
    const host = damage(where) ?? {};
    const fetch = simulated();
    expect(await cli(where, { fetch, host })).toEqual(refused(reason));
    expect(await cli(where, { argv: ['--check'], host })).toEqual(refused(reason));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('B2.3 CLI: state trust beside root-owned folders', () => {
  it('refuses a state folder in /tmp that the running account does not own', async () => {
    const where = layout();
    grant(where);
    const state = realpathSync(mkdtempSync(join(realpathSync('/tmp'), 'b2-state-')));
    roots.push(state);
    const fetch = simulated();
    const other = { uid: ME + 1, user: 'popup-track-b' };
    expect(await cli(where, { fetch, host: { state, identity: other } })).toEqual(
      refused('STATE_UNTRUSTED'),
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a spent authorization without touching the state', async () => {
    const where = layout();
    grant(where);
    expect((await cli(where, { fetch: simulated() })).code).toBe(EXIT.complete);
    chmodSync(where.state, 0o500);
    expect(await cli(where, { fetch: simulated() })).toEqual(refused('AUTHORIZATION_USED'));
  });
});

describe('B2.3 CLI: release binding', () => {
  it.each<[string, (where: Layout) => void]>([
    ['an unlisted file', (w) => writeFileSync(join(w.host.release, 'extra.ts'), '')],
    [
      'a changed file',
      (w) => writeFileSync(join(w.host.release, 'scripts/track_b/b2/liveCli.ts'), '// changed\n'),
    ],
    ['a missing manifest', (w) => rmSync(join(w.host.release, 'MANIFEST.sha256'))],
    [
      'a duplicated manifest entry',
      (w) => {
        const manifest = join(w.host.release, 'MANIFEST.sha256');
        const lines = readFileSync(manifest, 'utf8');
        writeFileSync(manifest, lines + lines.split('\n')[0] + '\n');
      },
    ],
    [
      'a manifest that names a path outside the release',
      (w) => {
        writeFileSync(join(w.root, 'outside.ts'), '// outside\n');
        const manifest = join(w.host.release, 'MANIFEST.sha256');
        const listed = `${sha256('// outside\n')}  ../outside.ts\n${readFileSync(manifest, 'utf8')}`;
        writeFileSync(manifest, listed);
      },
    ],
  ])('refuses a release with %s', async (_, damage) => {
    const where = layout();
    grant(where);
    damage(where);
    const fetch = simulated();
    expect(await cli(where, { fetch })).toEqual(refused('RELEASE_UNVERIFIED'));
    expect(fetch).not.toHaveBeenCalled();
    expect(readdirSync(where.state)).toEqual([]);
  });

  it('refuses to run from a copy outside the verified release', async () => {
    const where = layout();
    grant(where);
    const self = join(where.root, 'liveCli.ts');
    writeFileSync(self, '// stand-in for the released CLI\n');
    const fetch = simulated();
    expect(await cli(where, { fetch, host: { self } })).toEqual(refused('RELEASE_UNVERIFIED'));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('B2.3 CLI: authorization', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['another release', { releaseCommit: 'e'.repeat(40) }, 'AUTHORIZATION_WRONG_RELEASE'],
    ['another manifest', { manifestSha256: '0'.repeat(64) }, 'AUTHORIZATION_WRONG_RELEASE'],
    ['another host', { machineId: 'f'.repeat(32) }, 'AUTHORIZATION_WRONG_HOST'],
    ['a window not yet open', { notBefore: iso(T0 + 1_000) }, 'AUTHORIZATION_NOT_CURRENT'],
    ['an expired window', { notAfter: iso(T0) }, 'AUTHORIZATION_NOT_CURRENT'],
    ['a window over 24 hours', { notAfter: iso(T0 + 86_400_000) }, 'AUTHORIZATION_INVALID'],
    ['another purpose', { purpose: 'orders' }, 'AUTHORIZATION_INVALID'],
    ['a short nonce', { nonce: 'abc' }, 'AUTHORIZATION_INVALID'],
    ['an extra field', { apiKey: 'x' }, 'AUTHORIZATION_INVALID'],
    ['a local-time date', { notBefore: '2030-01-01T00:00:00+02:00' }, 'AUTHORIZATION_INVALID'],
  ])('refuses an authorization for %s', async (_, overrides, reason) => {
    const where = layout();
    grant(where, overrides);
    const fetch = simulated();
    expect(await cli(where, { fetch })).toEqual(refused(reason));
    expect(fetch).not.toHaveBeenCalled();
    expect(readdirSync(where.state)).toEqual([]);
  });

  it.each<[string, (where: Layout) => Partial<Host> | void, string]>([
    ['another issuer', () => ({ issuerUid: ME + 2 }), 'AUTHORIZATION_NOT_OWNER_CONTROLLED'],
    [
      'a folder others can write',
      (w) => chmodSync(dirname(w.host.authorization), 0o775),
      'AUTHORIZATION_NOT_OWNER_CONTROLLED',
    ],
    [
      'a file others can write',
      (w) => chmodSync(w.host.authorization, 0o666),
      'AUTHORIZATION_NOT_OWNER_CONTROLLED',
    ],
    [
      'a symlinked file',
      (w) => {
        const real = join(w.root, 'real-authorization.json');
        writeFileSync(real, readFileSync(w.host.authorization));
        rmSync(w.host.authorization);
        symlinkSync(real, w.host.authorization);
      },
      'AUTHORIZATION_UNREADABLE',
    ],
    ['no file', (w) => rmSync(w.host.authorization), 'AUTHORIZATION_MISSING'],
  ])('refuses an authorization from %s', async (_, damage, reason) => {
    const where = layout();
    grant(where);
    const host = damage(where) ?? {};
    const fetch = simulated();
    expect(await cli(where, { fetch, host })).toEqual(refused(reason));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('B2.3 CLI: cooldown', () => {
  it.each<[number, string | null, number, number | string]>([
    [429, '7200', 7_200, 7_200],
    [429, '5', 3_600, 5],
    [429, null, 3_600, 'absent'],
    [429, 'Wed, 01 Jan 2030 01:00:00 GMT', 86_400, 'unparsed'],
    [418, '60', 86_400, 60],
    [418, '345600', 345_600, 345_600],
    [418, null, 259_200, 'absent'],
    [418, 'soon', 259_200, 'unparsed'],
    [429, '123456789012', 999_999_999, 999_999_999],
  ])('on %i with Retry-After %s cools down for %i s', async (status, header, seconds, recorded) => {
    const where = layout();
    grant(where);
    const headers: Record<string, string> = header === null ? {} : { 'retry-after': header };
    const fetch = simulated({ '4h': { status, headers } });
    expect((await cli(where, { fetch })).out['access']).toBe('rate-limited');
    const cooldown = JSON.parse(readFileSync(join(where.state, 'cooldown.json'), 'utf8')) as {
      until: string;
      retryAfter: unknown;
    };
    expect(cooldown).toMatchObject({
      until: iso(T0 + seconds * 1000),
      status,
      retryAfter: recorded,
    });
    const later = simulated();
    grant(where, {}, 'second');
    expect(await cli(where, { fetch: later, now: T0 + 1_000 })).toEqual(refused('COOLDOWN'));
    expect(later).not.toHaveBeenCalled();
    const after = T0 + seconds * 1000;
    grant(where, { notBefore: iso(after - 60_000), notAfter: iso(after + 60_000) }, 'third');
    expect((await cli(where, { fetch: later, now: after })).code).toBe(EXIT.complete);
  });
});
