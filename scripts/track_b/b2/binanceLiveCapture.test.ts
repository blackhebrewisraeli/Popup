import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { analyzeSnapshot } from '../ws05/analysis.ts';
import { captureBtcusdtSnapshot } from './binanceAdapter.ts';
import {
  captureBtcusdtLiveSnapshot,
  LIVE_SCHEMA_VERSION,
  type LiveProvenance,
  liveSnapshotIntact,
  MAX_DIAGNOSTICS,
} from './binanceLiveCapture.ts';
import { createBinancePublicRestTransport, type Fetch } from './binanceRestTransport.ts';
import { clock, type Route, type Served, simulated } from './simulatedBinance.ts';

const PROVENANCE: LiveProvenance = {
  releaseCommit: 'a'.repeat(40),
  manifestSha256: 'b'.repeat(64),
  hostIdSha256: 'c'.repeat(64),
  authorizationNonce: 'd'.repeat(32),
  nodeVersion: 'v24.0.0',
  startedAt: '2030-01-01T00:02:00.000Z',
};
const live = (fetch: Fetch, provenance: LiveProvenance = PROVENANCE) =>
  captureBtcusdtLiveSnapshot({ fetch, provenance, monotonicNow: clock() });

describe('B2.3 live capture entry point', () => {
  it('captures the nine requests through the REST transport, labelled simulated', async () => {
    const fetch = simulated();
    const snapshot = await live(fetch);
    expect(snapshot).toMatchObject({
      schemaVersion: LIVE_SCHEMA_VERSION,
      provider: 'binance-usdm-futures',
      captureMode: 'live',
      dataOrigin: 'simulated',
      attestation: 'none',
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

  it('proves integrity only: an edited snapshot re-digested passes, so the digest is no proof of origin', async () => {
    const { snapshotSha256: _, ...rest } = await live(simulated());
    const redigest = async (content: object) => ({
      ...content,
      snapshotSha256: await webSha256(stableSerialize(content)),
    });
    const relabelled = await redigest({ ...rest, dataOrigin: 'binance-usdm-public-rest' });
    expect(await liveSnapshotIntact(relabelled)).toBe(true);
    // A snapshot claiming any attestation is refused: none is implemented.
    expect(await liveSnapshotIntact(await redigest({ ...rest, attestation: 'binance' }))).toBe(
      false,
    );
  });

  it('labels its data simulated whenever a fetch is passed in, whatever the caller claims', async () => {
    const snapshot = await captureBtcusdtLiveSnapshot({
      fetch: simulated(),
      provenance: PROVENANCE,
      monotonicNow: clock(),
      dataOrigin: 'binance-usdm-public-rest',
    } as Parameters<typeof captureBtcusdtLiveSnapshot>[0]);
    expect(snapshot.dataOrigin).toBe('simulated');
  });

  it('labels its data binance-usdm-public-rest only with the platform fetch, which the guard stops', async () => {
    const snapshot = await captureBtcusdtLiveSnapshot({
      provenance: PROVENANCE,
      monotonicNow: clock(),
    });
    expect(snapshot).toMatchObject({ dataOrigin: 'binance-usdm-public-rest', outcome: 'failed' });
    expect(snapshot.requests).toHaveLength(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Route | 'time:end', Served, object]>([
    ['451 on the first request', 'time', { status: 451 }, { state: 'restricted', status: 451 }],
    ['403 on exchangeInfo', 'exchangeInfo', { status: 403 }, { state: 'restricted', status: 403 }],
    [
      '429 with Retry-After',
      '1h',
      { status: 429, headers: { 'retry-after': '120' } },
      { state: 'rate-limited', status: 429, retryAfterSeconds: 120, retryAfterUnparsed: false },
    ],
    [
      '429 without Retry-After',
      '1h',
      { status: 429 },
      { state: 'rate-limited', status: 429, retryAfterSeconds: null, retryAfterUnparsed: false },
    ],
    [
      '429 with a Retry-After of more than nine digits',
      '1h',
      { status: 429, headers: { 'retry-after': '123456789012' } },
      {
        state: 'rate-limited',
        status: 429,
        retryAfterSeconds: 999_999_999,
        retryAfterUnparsed: false,
      },
    ],
    [
      '418 with an HTTP-date Retry-After',
      'bookTicker',
      { status: 418, headers: { 'retry-after': 'Wed, 01 Jan 2030 01:00:00 GMT' } },
      { state: 'rate-limited', status: 418, retryAfterSeconds: null, retryAfterUnparsed: true },
    ],
    [
      '429 with a malformed Retry-After',
      '4h',
      { status: 429, headers: { 'retry-after': '-5' } },
      { state: 'rate-limited', status: 429, retryAfterSeconds: null, retryAfterUnparsed: true },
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

  it('refuses a fetch that is not a function and malformed provenance', async () => {
    const fetch = simulated();
    const call = (args: Record<string, unknown>) =>
      captureBtcusdtLiveSnapshot({
        fetch,
        provenance: PROVENANCE,
        ...args,
      } as Parameters<typeof captureBtcusdtLiveSnapshot>[0]);
    await expect(call({ fetch: { request: fetch } })).rejects.toThrow(TypeError);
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

  it('names the platform fetch once, in the live capture, and calls no fetch directly', () => {
    const source = (name: string) =>
      readFileSync(new URL(name, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(source('./binanceLiveCapture.ts').match(/globalThis/g)).toEqual(['globalThis']);
    expect(source('./binanceLiveCapture.ts')).toContain('fetch ?? globalThis.fetch');
    for (const name of ['./binanceLiveCapture.ts', './liveCli.ts'])
      expect(source(name)).not.toMatch(/\bfetch\s*\(|node:net|node:http/);
    expect(source('./liveCli.ts')).not.toMatch(/globalThis|createBinancePublicRestTransport/);
  });
});
