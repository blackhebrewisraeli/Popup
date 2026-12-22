import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { analyzeSnapshot, INTERVALS } from '../ws05/analysis.ts';
import { captureBtcusdtSnapshot } from './binanceAdapter.ts';
import {
  captureBtcusdtLiveSnapshot,
  LIVE_SCHEMA_VERSION,
  type LiveProvenance,
  liveSnapshotIntact,
  MAX_DIAGNOSTICS,
} from './binanceLiveCapture.ts';
import { createBinancePublicRestTransport, type Fetch } from './binanceRestTransport.ts';
import { AUTHORIZATION_PURPOSE, EXIT, runLiveCli } from './liveCli.ts';

// Simulated responses only, served through an injected fetch: the WS05 synthetic epoch
// (2030-01-01T00:02:00Z) and round prices. Nothing here is market data.
const T0 = 1_893_456_120_000;
const STEP = {
  '15m': INTERVALS['15m'],
  '1h': INTERVALS['1h'],
  '4h': INTERVALS['4h'],
  '1d': INTERVALS['1D'],
};
type Interval = keyof typeof STEP;

const row = (open: number, step: number) => [
  open,
  '50000.0',
  '50010.0',
  '49990.0',
  '50005.0',
  '12.5',
  open + step - 1,
  '625000.0',
  100,
  '6.0',
  '300000.0',
  '0',
];
const series = (interval: Interval) => {
  const step = STEP[interval];
  const boundary = Math.floor(T0 / step) * step;
  return Array.from({ length: 21 }, (_, i) => row(boundary - (21 - i) * step, step));
};
const listing = {
  symbol: 'BTCUSDT',
  pair: 'BTCUSDT',
  contractType: 'PERPETUAL',
  status: 'TRADING',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  marginAsset: 'USDT',
};

type Served = { status?: number; body?: unknown; headers?: Record<string, string> };
type Route = 'time' | 'exchangeInfo' | Interval | 'bookTicker' | 'ticker24hr';

function routeOf(url: URL, timeCalls: number): Route | 'time:end' {
  if (url.pathname === '/fapi/v1/time') return timeCalls ? 'time:end' : 'time';
  if (url.pathname === '/fapi/v1/exchangeInfo') return 'exchangeInfo';
  if (url.pathname === '/fapi/v1/klines') return url.searchParams.get('interval') as Interval;
  return url.pathname.endsWith('bookTicker') ? 'bookTicker' : 'ticker24hr';
}

function body(route: Route | 'time:end'): unknown {
  switch (route) {
    case 'time':
      return { serverTime: T0 };
    case 'time:end':
      return { serverTime: T0 + 1_000 };
    case 'exchangeInfo':
      return { timezone: 'UTC', serverTime: T0, symbols: [listing] };
    case 'bookTicker':
      return {
        symbol: 'BTCUSDT',
        bidPrice: '50004.9',
        bidQty: '1.000',
        askPrice: '50005.0',
        askQty: '1.000',
        time: T0 + 500,
        lastUpdateId: 1,
      };
    case 'ticker24hr':
      return {
        symbol: 'BTCUSDT',
        lastPrice: '50005.0',
        quoteVolume: '2500000000.00',
        openTime: T0 - 86_400_000 + 1_000,
        closeTime: T0,
      };
    default:
      return series(route);
  }
}

/** A fetch serving the nine simulated responses; `override` replaces any one of them. */
function simulated(override: Partial<Record<Route | 'time:end', Served>> = {}) {
  let timeCalls = 0;
  let weight = 0;
  return vi.fn<Fetch>(async (url) => {
    const route = routeOf(new URL(url), timeCalls);
    if (route === 'time' || route === 'time:end') timeCalls += 1;
    weight += route === 'bookTicker' ? 40 : 1;
    const served = override[route] ?? {};
    return new Response(JSON.stringify(served.body ?? body(route)), {
      status: served.status ?? 200,
      headers: { 'x-mbx-used-weight-1m': String(weight), ...served.headers },
    });
  });
}

const PROVENANCE: LiveProvenance = {
  releaseCommit: 'a'.repeat(40),
  manifestSha256: 'b'.repeat(64),
  hostIdSha256: 'c'.repeat(64),
  authorizationNonce: 'd'.repeat(32),
  nodeVersion: 'v24.0.0',
  startedAt: '2030-01-01T00:02:00.000Z',
};
const clock = () => {
  let t = 0;
  return () => (t += 1);
};
const live = (fetch: Fetch, provenance: LiveProvenance = PROVENANCE) =>
  captureBtcusdtLiveSnapshot({
    transport: createBinancePublicRestTransport({ fetch }),
    dataOrigin: 'simulated',
    provenance,
    monotonicNow: clock(),
  });

describe('B2.3 live capture entry point', () => {
  it('captures the nine requests through the REST transport, labelled simulated', async () => {
    const fetch = simulated();
    const snapshot = await live(fetch);
    expect(snapshot).toMatchObject({
      schemaVersion: LIVE_SCHEMA_VERSION,
      provider: 'binance-usdm-futures',
      captureMode: 'live',
      dataOrigin: 'simulated',
      outcome: 'complete',
      provenance: PROVENANCE,
      access: { state: 'open' },
      diagnostics: [],
      diagnosticsOmitted: 0,
    });
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(snapshot.requests.map((r) => [r.sequence, r.path, r.interval, r.status])).toEqual([
      [1, '/fapi/v1/time', null, 200],
      [2, '/fapi/v1/exchangeInfo', null, 200],
      [3, '/fapi/v1/klines', '15m', 200],
      [4, '/fapi/v1/klines', '1h', 200],
      [5, '/fapi/v1/klines', '4h', 200],
      [6, '/fapi/v1/klines', '1d', 200],
      [7, '/fapi/v1/ticker/bookTicker', null, 200],
      [8, '/fapi/v1/ticker/24hr', null, 200],
      [9, '/fapi/v1/time', null, 200],
    ]);
    for (const record of snapshot.requests) {
      expect(record.transportError).toBeNull();
      expect(record.durationMs).toBeGreaterThan(0);
      expect(record.bodyChars).toBeGreaterThan(0);
    }
  });

  it('records the bookTicker used weight as unreliable and leaves it out of the maximum', async () => {
    const snapshot = await live(simulated());
    const book = snapshot.requests[6]!;
    expect(book).toMatchObject({ usedWeight1m: 46, usedWeightReliable: false });
    expect(snapshot.requests.filter((r) => !r.usedWeightReliable)).toHaveLength(1);
    expect(snapshot.maxReliableUsedWeight1m).toBe(48);
  });

  it('digests its canonical serialization and detects any change', async () => {
    const snapshot = await live(simulated());
    const { snapshotSha256, ...rest } = snapshot;
    expect(snapshotSha256).toBe(await webSha256(stableSerialize(rest)));
    const stored: unknown = JSON.parse(JSON.stringify(snapshot));
    expect(await liveSnapshotIntact(stored)).toBe(true);
    expect(await liveSnapshotIntact({ ...snapshot, dataOrigin: 'binance-usdm-public-rest' })).toBe(
      false,
    );
    expect(
      await liveSnapshotIntact({ ...snapshot, schemaVersion: 'b2-binance-usdm-snapshot-v1' }),
    ).toBe(false);
    expect(await liveSnapshotIntact(null)).toBe(false);
  });

  it.each<[string, Route | 'time:end', Served, object]>([
    ['451 on the first request', 'time', { status: 451 }, { state: 'restricted', status: 451 }],
    ['403 on exchangeInfo', 'exchangeInfo', { status: 403 }, { state: 'restricted', status: 403 }],
    [
      '429 with Retry-After',
      '1h',
      { status: 429, headers: { 'retry-after': '120' } },
      { state: 'rate-limited', status: 429, retryAfterSeconds: 120 },
    ],
    [
      '418 with an HTTP-date Retry-After',
      'bookTicker',
      { status: 418, headers: { 'retry-after': 'Wed, 01 Jan 2030 01:00:00 GMT' } },
      { state: 'rate-limited', status: 418, retryAfterSeconds: null },
    ],
  ])('fails closed on %s, with no further request', async (_, route, served, access) => {
    const fetch = simulated({ [route]: served });
    const snapshot = await live(fetch);
    expect(snapshot.outcome).toBe('failed');
    expect(snapshot.access).toEqual(access);
    expect(fetch).toHaveBeenCalledTimes(snapshot.requests.length);
    expect(snapshot.requests.at(-1)!.status).toBe(served.status);
  });

  it('records a transport failure and never retries it', async () => {
    const fetch = vi.fn<Fetch>(() => Promise.reject(new TypeError('network down')));
    const snapshot = await live(fetch);
    expect(snapshot.outcome).toBe('failed');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(snapshot.requests).toEqual([
      expect.objectContaining({ sequence: 1, status: null, transportError: 'FETCH_FAILED' }),
    ]);
  });

  it('keeps at most MAX_DIAGNOSTICS diagnostics and counts the rest', async () => {
    const broken = Array.from({ length: 21 }, () => ['x']);
    const fetch = simulated({
      '15m': { body: broken },
      '1h': { body: broken },
      '4h': { body: broken },
      '1d': { body: broken },
    });
    const snapshot = await live(fetch);
    expect(snapshot.diagnostics.length + snapshot.diagnosticsOmitted).toBeGreaterThan(
      MAX_DIAGNOSTICS,
    );
    expect(snapshot.diagnostics).toHaveLength(MAX_DIAGNOSTICS);
  });

  it('refuses any transport but the REST one, a missing origin and malformed provenance', async () => {
    const fetch = simulated();
    const transport = createBinancePublicRestTransport({ fetch });
    const call = (args: Record<string, unknown>) =>
      captureBtcusdtLiveSnapshot({
        transport,
        dataOrigin: 'simulated',
        provenance: PROVENANCE,
        ...args,
      } as Parameters<typeof captureBtcusdtLiveSnapshot>[0]);
    await expect(call({ transport: { kind: 'mock', request: fetch } })).rejects.toThrow(TypeError);
    await expect(call({ dataOrigin: 'live' })).rejects.toThrow(TypeError);
    await expect(call({ provenance: { ...PROVENANCE, releaseCommit: 'main' } })).rejects.toThrow(
      TypeError,
    );
    await expect(call({ provenance: { ...PROVENANCE, extra: 1 } })).rejects.toThrow(TypeError);
    const { nodeVersion: _, ...partial } = PROVENANCE;
    await expect(call({ provenance: partial })).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('leaves the B2.1 mock entry point refusing the REST transport', async () => {
    const fetch = simulated();
    const transport = createBinancePublicRestTransport({ fetch });
    // @ts-expect-error The mock entry point takes only a mock transport.
    const snapshot = await captureBtcusdtSnapshot({ transport });
    expect(snapshot.captureMode).toBe('mock');
    expect(snapshot.diagnostics).toEqual([
      { code: 'LIVE_TRANSPORT_FORBIDDEN', component: 'transport' },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is rejected by the synthetic-only WS05 engine', async () => {
    const snapshot = await live(simulated());
    const codes = analyzeSnapshot(snapshot, null).diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['INVALID_SCHEMA', 'INVALID_SOURCE']));
  });

  it('names the platform fetch only in the CLI', () => {
    const source = (name: string) =>
      readFileSync(new URL(name, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(source('./binanceLiveCapture.ts')).not.toMatch(
      /\bfetch\s*\(|globalThis|node:net|node:http/,
    );
    expect(source('./liveCli.ts').match(/globalThis\.fetch/g)).toHaveLength(1);
  });
});

// The CLI, run against temporary release, state and authorization folders.
const MACHINE_ID = '0123456789abcdef0123456789abcdef';
const COMMIT = 'f'.repeat(40);
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const iso = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');
const roots: string[] = [];

function layout(files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'b2-live-cli-'));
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
  writeFileSync(join(root, 'machine-id'), `${MACHINE_ID}\n`);
  return { root, release, state, manifestSha256: sha256(manifest) };
}

function grant(
  where: ReturnType<typeof layout>,
  overrides: Record<string, unknown> = {},
  name = 'authorization.json',
) {
  const path = join(where.root, name);
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      purpose: AUTHORIZATION_PURPOSE,
      nonce: sha256(name).slice(0, 32),
      releaseCommit: COMMIT,
      manifestSha256: where.manifestSha256,
      machineId: MACHINE_ID,
      notBefore: iso(T0 - 60_000),
      notAfter: iso(T0 + 3_600_000),
      ...overrides,
    }),
  );
  chmodSync(path, 0o644);
  return path;
}

function cli(
  where: ReturnType<typeof layout>,
  authorization: string,
  options: {
    fetch?: Fetch;
    now?: number;
    uid?: number;
    issuer?: number;
    argv?: string[];
    self?: string;
  } = {},
) {
  const lines: string[] = [];
  const run = runLiveCli({
    argv: options.argv ?? [
      '--once',
      '--release',
      where.release,
      '--state',
      where.state,
      '--authorization',
      authorization,
    ],
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    now: () => options.now ?? T0,
    monotonicNow: clock(),
    machineIdPath: join(where.root, 'machine-id'),
    processUid: options.uid ?? process.getuid!() + 1,
    issuerUid: options.issuer ?? process.getuid!(),
    nodeVersion: 'v24.0.0',
    selfPath: options.self ?? join(where.release, 'scripts/track_b/b2/liveCli.ts'),
    stdout: (line) => lines.push(line),
  });
  return run.then((code) => ({ code, out: JSON.parse(lines.at(-1)!) as Record<string, unknown> }));
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

describe('B2.3 one-shot CLI', () => {
  it('is disabled without --once and sends nothing', async () => {
    const where = layout();
    const fetch = simulated();
    expect(await cli(where, grant(where), { fetch, argv: [] })).toEqual({
      code: EXIT.refused,
      out: { result: 'refused', reason: 'DISABLED' },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [['--once']],
    [['--once', '--release', 'r', '--state', 's']],
    [['--once', '--once']],
    [['--live']],
    [['--verify', 'x', '--once']],
    [['--release']],
  ])('rejects %j as usage', async (argv) => {
    const where = layout();
    const fetch = simulated();
    expect((await cli(where, grant(where), { fetch, argv })).code).toBe(EXIT.usage);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('captures once, writes a read-only snapshot that verifies, and consumes the authorization', async () => {
    const where = layout();
    const authorization = grant(where);
    const fetch = simulated();
    const { code, out } = await cli(where, authorization, { fetch });
    expect(code).toBe(EXIT.complete);
    expect(out).toMatchObject({
      result: 'snapshot-written',
      outcome: 'complete',
      dataOrigin: 'simulated',
      requests: 9,
      access: 'open',
    });
    expect(out['snapshot']).toMatch(/^simulated-20300101T000200000Z-[0-9a-f]{32}\.json$/);
    const file = join(where.state, 'snapshots', out['snapshot'] as string);
    expect(statSync(file).mode & 0o777).toBe(0o440);
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(stored['provenance']).toMatchObject({
      releaseCommit: COMMIT,
      manifestSha256: where.manifestSha256,
      hostIdSha256: sha256(`popup-track-b:${MACHINE_ID}`),
      startedAt: '2030-01-01T00:02:00.000Z',
    });
    expect(readdirSync(join(where.state, 'snapshots'))).toEqual([out['snapshot']]);
    expect(readdirSync(join(where.state, 'authorizations'))).toHaveLength(1);

    const again = await cli(where, authorization, { fetch });
    expect(again).toEqual({
      code: EXIT.refused,
      out: { result: 'refused', reason: 'AUTHORIZATION_USED' },
    });
    expect(fetch).toHaveBeenCalledTimes(9);

    const verify = await cli(where, authorization, { argv: ['--verify', file] });
    expect(verify).toEqual({ code: EXIT.complete, out: { result: 'verified' } });
    chmodSync(file, 0o640);
    writeFileSync(file, JSON.stringify({ ...stored, outcome: 'failed' }));
    expect((await cli(where, authorization, { argv: ['--verify', file] })).out).toEqual({
      result: 'mismatch',
    });
  });

  it('lets only one of two simultaneous runs use an authorization', async () => {
    const where = layout();
    const authorization = grant(where);
    const fetch = simulated();
    const runs = await Promise.all([
      cli(where, authorization, { fetch }),
      cli(where, authorization, { fetch }),
    ]);
    expect(runs.map((r) => r.code).sort()).toEqual([EXIT.complete, EXIT.refused]);
    expect(runs.find((r) => r.code === EXIT.refused)!.out['reason']).toBe('AUTHORIZATION_USED');
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  it('consumes the authorization even when the capture fails', async () => {
    const where = layout();
    const authorization = grant(where);
    const failing = vi.fn<Fetch>(() => Promise.reject(new TypeError('down')));
    expect((await cli(where, authorization, { fetch: failing })).code).toBe(EXIT.incomplete);
    expect((await cli(where, authorization, { fetch: simulated() })).out['reason']).toBe(
      'AUTHORIZATION_USED',
    );
  });

  it.each<[string, (where: ReturnType<typeof layout>) => void]>([
    ['an unlisted file', (w) => writeFileSync(join(w.release, 'extra.ts'), '')],
    [
      'a changed file',
      (w) => writeFileSync(join(w.release, 'scripts/track_b/b2/liveCli.ts'), '// changed\n'),
    ],
    ['a missing manifest', (w) => rmSync(join(w.release, 'MANIFEST.sha256'))],
    [
      'a duplicated manifest entry',
      (w) => {
        const manifest = join(w.release, 'MANIFEST.sha256');
        const lines = readFileSync(manifest, 'utf8');
        writeFileSync(manifest, lines + lines.split('\n')[0] + '\n');
      },
    ],
    [
      'a manifest that names a path outside the release',
      (w) => {
        writeFileSync(join(w.root, 'outside.ts'), '// outside\n');
        const manifest = join(w.release, 'MANIFEST.sha256');
        const listed = `${sha256('// outside\n')}  ../outside.ts\n${readFileSync(manifest, 'utf8')}`;
        writeFileSync(manifest, listed);
      },
    ],
  ])('refuses a release with %s', async (_, damage) => {
    const where = layout();
    const authorization = grant(where);
    damage(where);
    const fetch = simulated();
    expect((await cli(where, authorization, { fetch })).out).toEqual({
      result: 'refused',
      reason: 'RELEASE_UNVERIFIED',
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(existsSync(join(where.state, 'authorizations'))).toBe(false);
  });

  it.each<[string, Record<string, unknown>, string, number?]>([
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
    const fetch = simulated();
    expect((await cli(where, grant(where, overrides), { fetch })).out).toEqual({
      result: 'refused',
      reason,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses an authorization the service account owns or anyone can write', async () => {
    const where = layout();
    const authorization = grant(where);
    const fetch = simulated();
    const own = await cli(where, authorization, { fetch, uid: process.getuid!() });
    expect(own.out['reason']).toBe('AUTHORIZATION_NOT_OWNER_CONTROLLED');
    chmodSync(authorization, 0o666);
    expect((await cli(where, authorization, { fetch })).out['reason']).toBe(
      'AUTHORIZATION_NOT_OWNER_CONTROLLED',
    );
    expect((await cli(where, join(where.root, 'missing.json'), { fetch })).out['reason']).toBe(
      'AUTHORIZATION_MISSING',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('records a block on 451 and refuses every later run without a request', async () => {
    const where = layout();
    const blocked = await cli(where, grant(where), { fetch: simulated({ time: { status: 451 } }) });
    expect(blocked).toMatchObject({ code: EXIT.incomplete, out: { access: 'restricted' } });
    expect(JSON.parse(readFileSync(join(where.state, 'blocked.json'), 'utf8'))).toMatchObject({
      status: 451,
    });
    const fetch = simulated();
    expect((await cli(where, grant(where, {}, 'next.json'), { fetch })).out).toEqual({
      result: 'refused',
      reason: 'BLOCKED',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [429, '7200', 7_200],
    [429, '5', 3_600],
    [418, '60', 86_400],
  ])('on %i with Retry-After %s cools down for %i s', async (status, retryAfter, seconds) => {
    const where = layout();
    const fetch = simulated({ '4h': { status, headers: { 'retry-after': retryAfter } } });
    expect((await cli(where, grant(where), { fetch })).out['access']).toBe('rate-limited');
    const until = JSON.parse(readFileSync(join(where.state, 'cooldown.json'), 'utf8')) as {
      until: string;
    };
    expect(until.until).toBe(iso(T0 + seconds * 1000));
    const later = simulated();
    const inside = await cli(where, grant(where, {}, 'b.json'), { fetch: later, now: T0 + 1_000 });
    expect(inside.out['reason']).toBe('COOLDOWN');
    expect(later).not.toHaveBeenCalled();
    const after = T0 + seconds * 1000;
    const window = { notBefore: iso(after - 60_000), notAfter: iso(after + 60_000) };
    expect(
      (await cli(where, grant(where, window, 'c.json'), { fetch: later, now: after })).code,
    ).toBe(EXIT.complete);
  });

  it('refuses unreadable state rather than guessing', async () => {
    const where = layout();
    writeFileSync(join(where.state, 'cooldown.json'), 'not json');
    const fetch = simulated();
    expect((await cli(where, grant(where), { fetch })).out['reason']).toBe('STATE_UNREADABLE');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the platform fetch only when none is injected, which the offline guard stops', async () => {
    const where = layout();
    const { code, out } = await cli(where, grant(where));
    expect(code).toBe(EXIT.incomplete);
    expect(out).toMatchObject({
      dataOrigin: 'binance-usdm-public-rest',
      outcome: 'failed',
      requests: 1,
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('B2.3 one-shot CLI, release binding', () => {
  it('refuses to run from a copy outside the verified release', async () => {
    const where = layout();
    const self = join(where.root, 'liveCli.ts');
    writeFileSync(self, '// stand-in for the released CLI\n');
    const fetch = simulated();
    expect((await cli(where, grant(where), { fetch, self })).out).toEqual({
      result: 'refused',
      reason: 'RELEASE_UNVERIFIED',
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('B2.3 one-shot CLI, review findings', () => {
  it('refuses to run as root or as an unknown account, before anything else', async () => {
    const where = layout();
    const fetch = simulated();
    for (const uid of [0, -1]) {
      expect((await cli(where, grant(where), { fetch, uid })).out).toEqual({
        result: 'refused',
        reason: 'ACCOUNT_REFUSED',
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('accepts an authorization only from the pinned issuer, in a folder only it can change', async () => {
    const where = layout();
    const authorization = grant(where);
    const fetch = simulated();
    const me = process.getuid!();
    expect((await cli(where, authorization, { fetch, issuer: me + 2 })).out['reason']).toBe(
      'AUTHORIZATION_NOT_OWNER_CONTROLLED',
    );
    chmodSync(where.root, 0o770);
    expect((await cli(where, authorization, { fetch })).out['reason']).toBe(
      'AUTHORIZATION_NOT_OWNER_CONTROLLED',
    );
    chmodSync(where.root, 0o700);
    expect(fetch).not.toHaveBeenCalled();
    expect((await cli(where, authorization, { fetch })).code).toBe(EXIT.complete);
  });

  it('records a block even when the snapshot cannot then be written', async () => {
    const where = layout();
    writeFileSync(join(where.state, 'snapshots'), 'not a folder');
    const fetch = simulated({ time: { status: 451 } });
    await expect(cli(where, grant(where), { fetch })).rejects.toThrow();
    expect(JSON.parse(readFileSync(join(where.state, 'blocked.json'), 'utf8'))).toMatchObject({
      status: 451,
    });
  });

  it('records a cooldown even when the snapshot cannot then be written', async () => {
    const where = layout();
    writeFileSync(join(where.state, 'snapshots'), 'not a folder');
    const fetch = simulated({ time: { status: 429 } });
    await expect(cli(where, grant(where), { fetch })).rejects.toThrow();
    expect(existsSync(join(where.state, 'cooldown.json'))).toBe(true);
  });
});

describe('B2.3 one-shot CLI, offline self-check', () => {
  it('refuses /dev/null as an authorization, after checking release and host, writing nothing', async () => {
    const where = layout();
    const fetch = simulated();
    expect((await cli(where, '/dev/null', { fetch })).out).toEqual({
      result: 'refused',
      reason: 'AUTHORIZATION_UNREADABLE',
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(readdirSync(where.state)).toEqual([]);
  });
});
