import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as adapter from '../b2/binanceAdapter.ts';
import * as live from '../b2/binanceLiveCapture.ts';
import { INTERVALS } from '../ws05/analysis.ts';
import { capture, OBSERVED, reseal, VARIED } from './simulatedSnapshot.ts';
import {
  CONTRACT,
  DATA_ORIGINS,
  INPUT_SCHEMA_VERSION,
  MAX_CAPTURE_SPAN_MS,
  MAX_CLOCK_SKEW_MS,
  MAX_INPUT_BYTES,
  MAX_RETRY_AFTER_SECONDS,
  PROVIDER,
  readSnapshotFile,
  REQUESTS,
  SnapshotError,
  verifySnapshot,
} from './snapshot.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
let base: live.LiveSnapshot;
beforeAll(async () => {
  base = await capture();
});

const reasonOf = async (run: () => unknown) => {
  try {
    await run();
  } catch (error) {
    if (error instanceof SnapshotError) return error.reason;
    throw error;
  }
  return 'accepted';
};
/** Edits a valid snapshot, recomputes its digest and expects that digest: only content can fail. */
const edited = async (edit: (snapshot: Loose) => void) => {
  const copy: Loose = structuredClone(base);
  edit(copy);
  const sealed = await reseal(copy);
  return reasonOf(() => verifySnapshot(sealed, sealed.snapshotSha256));
};

describe('B3 snapshot contract', () => {
  it('restates exactly what B2 writes', () => {
    expect(INPUT_SCHEMA_VERSION).toBe(live.LIVE_SCHEMA_VERSION);
    expect(DATA_ORIGINS).toEqual(live.DATA_ORIGINS);
    expect(PROVIDER).toBe(adapter.PROVIDER);
    expect(CONTRACT).toEqual(adapter.CONTRACT);
    expect(MAX_CAPTURE_SPAN_MS).toBe(adapter.DEADLINE_MS);
    expect(base.requests.map(({ path, interval }) => [path, interval])).toEqual(REQUESTS);
    expect(JSON.stringify(base).length).toBeLessThan(64 * 1024);
  });

  it('accepts complete simulated captures and keeps their content', async () => {
    for (const snapshot of [base, await capture(VARIED)]) {
      const verified = await verifySnapshot(
        JSON.parse(JSON.stringify(snapshot)),
        snapshot.snapshotSha256,
      );
      expect(verified).toEqual({
        snapshotSha256: snapshot.snapshotSha256,
        dataOrigin: 'simulated',
        provenance: snapshot.provenance,
        acquisitionStartServerTime: snapshot.acquisitionStartServerTime,
        observationServerTime: OBSERVED,
        candles: snapshot.candles,
        liquidity: snapshot.liquidity,
      });
    }
  });
});

describe('B3 integrity', () => {
  it('refuses edited content, whatever digest it then carries', async () => {
    const copy: Loose = structuredClone(base);
    copy.candles['15m'][3].close += 1;
    expect(await reasonOf(() => verifySnapshot(copy, base.snapshotSha256))).toBe(
      'SNAPSHOT_DIGEST_MISMATCH',
    );
    // With its digest recomputed it is intact, but not the snapshot the caller expected.
    const sealed = await reseal(copy);
    expect(await reasonOf(() => verifySnapshot(sealed, base.snapshotSha256))).toBe(
      'EXPECTED_DIGEST_MISMATCH',
    );
  });

  it('refuses a simulated snapshot relabelled as real', async () => {
    const relabelled = { ...base, dataOrigin: 'binance-usdm-public-rest' };
    expect(await reasonOf(() => verifySnapshot(relabelled, base.snapshotSha256))).toBe(
      'SNAPSHOT_DIGEST_MISMATCH',
    );
    const sealed = await reseal(relabelled);
    expect(await reasonOf(() => verifySnapshot(sealed, base.snapshotSha256))).toBe(
      'EXPECTED_DIGEST_MISMATCH',
    );
  });

  it.each([[null], [[]], ['text'], [{}], [{ schemaVersion: 'ws05-snapshot-v1' }]])(
    'refuses another schema: %j',
    async (value) => {
      expect(await reasonOf(() => verifySnapshot(value, '0'.repeat(64)))).toBe(
        'UNSUPPORTED_SCHEMA',
      );
    },
  );

  it('refuses the B2 mock schema and hostile nesting', async () => {
    expect(await edited((s) => (s.schemaVersion = adapter.B2_SCHEMA_VERSION))).toBe(
      'UNSUPPORTED_SCHEMA',
    );
    const nested = `{"schemaVersion":"${INPUT_SCHEMA_VERSION}","x":${'['.repeat(50_000)}${']'.repeat(50_000)}}`;
    expect(await reasonOf(() => verifySnapshot(JSON.parse(nested), '0'.repeat(64)))).toBe(
      'MALFORMED_STRUCTURE',
    );
  });
});

describe('B3 content checks, on intact and expected snapshots', () => {
  const cases: [string, string, (snapshot: Loose) => void][] = [
    ['an extra field', 'MALFORMED_STRUCTURE', (s) => (s.note = 1)],
    ['a missing field', 'MALFORMED_STRUCTURE', (s) => delete s.requests],
    ['another provider', 'UNSUPPORTED_PROVIDER', (s) => (s.provider = 'other')],
    ['another capture mode', 'UNSUPPORTED_CAPTURE_MODE', (s) => (s.captureMode = 'mock')],
    ['a claimed attestation', 'UNSUPPORTED_ATTESTATION', (s) => (s.attestation = 'signed')],
    ['an unknown origin', 'INVALID_DATA_ORIGIN', (s) => (s.dataOrigin = 'synthetic')],

    ['no provenance', 'INVALID_PROVENANCE', (s) => (s.provenance = null)],
    ['partial provenance', 'INVALID_PROVENANCE', (s) => delete s.provenance.hostIdSha256],
    ['extra provenance', 'INVALID_PROVENANCE', (s) => (s.provenance.host = 'x')],
    ['a short commit', 'INVALID_PROVENANCE', (s) => (s.provenance.releaseCommit = 'abc')],
    [
      'a listed nonce',
      'INVALID_PROVENANCE',
      (s) => (s.provenance.authorizationNonce = ['d'.repeat(32)]),
    ],
    [
      'an impossible date',
      'INVALID_PROVENANCE',
      (s) => (s.provenance.startedAt = '2030-02-30T00:00:00.000Z'),
    ],
    [
      'an impossible hour',
      'INVALID_PROVENANCE',
      (s) => (s.provenance.startedAt = '2030-01-01T99:00:00.000Z'),
    ],

    ['a partial outcome', 'CAPTURE_NOT_COMPLETE', (s) => (s.outcome = 'partial')],
    ['a failed outcome', 'CAPTURE_NOT_COMPLETE', (s) => (s.outcome = 'failed')],
    [
      'restricted access',
      'ACCESS_NOT_OPEN',
      (s) => (s.access = { state: 'restricted', status: 451 }),
    ],
    ['access without a status', 'ACCESS_NOT_OPEN', (s) => (s.access.state = 'restricted')],
    ['access with a status', 'ACCESS_NOT_OPEN', (s) => (s.access.status = 429)],
    [
      'a diagnostic',
      'CAPTURE_DIAGNOSTICS_PRESENT',
      (s) => s.diagnostics.push({ code: 'STALE_QUOTE', component: 'bookTicker' }),
    ],
    ['omitted diagnostics', 'CAPTURE_DIAGNOSTICS_PRESENT', (s) => (s.diagnosticsOmitted = 1)],

    ['eight requests', 'INVALID_REQUEST_SEQUENCE', (s) => s.requests.pop()],
    ['ten requests', 'INVALID_REQUEST_SEQUENCE', (s) => s.requests.push(s.requests[0])],
    ['a wrong sequence', 'INVALID_REQUEST_SEQUENCE', (s) => (s.requests[4].sequence = 4)],
    ['a wrong path', 'INVALID_REQUEST_SEQUENCE', (s) => (s.requests[0].path = '/fapi/v1/ping')],
    ['swapped intervals', 'INVALID_REQUEST_SEQUENCE', (s) => (s.requests[2].interval = '1h')],
    ['an extra request field', 'INVALID_REQUEST_SEQUENCE', (s) => (s.requests[2].url = 'x')],
    ['a failed request', 'REQUEST_NOT_SUCCESSFUL', (s) => (s.requests[8].status = 429)],
    ['a transport error', 'REQUEST_NOT_SUCCESSFUL', (s) => (s.requests[8].transportError = 'X')],
    ['an empty body', 'INCONSISTENT_REQUEST_RECORD', (s) => (s.requests[1].bodyChars = 0)],
    ['no duration', 'INCONSISTENT_REQUEST_RECORD', (s) => (s.requests[1].durationMs = null)],
    ['a bad weight', 'INCONSISTENT_REQUEST_RECORD', (s) => (s.requests[1].usedWeight1m = -1)],
    [
      'a trusted bookTicker weight',
      'INCONSISTENT_REQUEST_RECORD',
      (s) => (s.requests[6].usedWeightReliable = true),
    ],
    [
      'a negative retry-after',
      'INCONSISTENT_REQUEST_RECORD',
      (s) => (s.requests[1].retryAfterSeconds = -1),
    ],
    [
      'a text retry-after',
      'INCONSISTENT_REQUEST_RECORD',
      (s) => (s.requests[1].retryAfterSeconds = '5'),
    ],
    [
      'a retry-after above the B2 cap',
      'INCONSISTENT_REQUEST_RECORD',
      (s) => (s.requests[1].retryAfterSeconds = MAX_RETRY_AFTER_SECONDS + 1),
    ],
    [
      'a retry-after both counted and unparsed',
      'INCONSISTENT_REQUEST_RECORD',
      (s) => Object.assign(s.requests[1], { retryAfterSeconds: 5, retryAfterUnparsed: true }),
    ],
    [
      'an unparsed flag that is not a boolean',
      'INCONSISTENT_REQUEST_RECORD',
      (s) => (s.requests[1].retryAfterUnparsed = null),
    ],
    ['a wrong maximum', 'INCONSISTENT_REQUEST_RECORD', (s) => (s.maxReliableUsedWeight1m = 1)],

    ['no contract', 'UNSUPPORTED_CONTRACT', (s) => (s.contract = null)],
    ['another symbol', 'UNSUPPORTED_CONTRACT', (s) => (s.contract.symbol = 'ETHUSDT')],
    ['an extra contract field', 'UNSUPPORTED_CONTRACT', (s) => (s.contract.tick = '0.1')],
    ['a dated contract', 'UNSUPPORTED_CONTRACT', (s) => (s.contract.contractType = 'NEXT_QUARTER')],

    ['no start time', 'INCONSISTENT_TIMESTAMPS', (s) => (s.acquisitionStartServerTime = null)],
    ['no observation time', 'INCONSISTENT_TIMESTAMPS', (s) => (s.observationServerTime = null)],
    ['a regressed clock', 'INCONSISTENT_TIMESTAMPS', (s) => (s.observationServerTime -= 1_001)],
    [
      'too long a span',
      'INCONSISTENT_TIMESTAMPS',
      (s) => (s.acquisitionStartServerTime = OBSERVED - MAX_CAPTURE_SPAN_MS - 1),
    ],
    [
      'a boundary crossed during the capture',
      'INCONSISTENT_TIMESTAMPS',
      (s) => {
        const boundary = Math.floor(OBSERVED / INTERVALS['15m']) * INTERVALS['15m'];
        s.observationServerTime = boundary;
        s.acquisitionStartServerTime = boundary - 1;
      },
    ],
    [
      'a host clock far from the exchange',
      'INCONSISTENT_TIMESTAMPS',
      (s) =>
        (s.provenance.startedAt = new Date(
          s.acquisitionStartServerTime - MAX_CLOCK_SKEW_MS - 1,
        ).toISOString()),
    ],

    ['no candles', 'INVALID_TIMEFRAMES', (s) => (s.candles = null)],
    ['a missing timeframe', 'INVALID_TIMEFRAMES', (s) => delete s.candles['1D']],
    ['an extra timeframe', 'INVALID_TIMEFRAMES', (s) => (s.candles['1d'] = s.candles['1D'])],
    ['a null timeframe', 'INVALID_CANDLE_COUNT', (s) => (s.candles['4h'] = null)],
    ['a missing first candle', 'INVALID_CANDLE_COUNT', (s) => s.candles['1h'].shift()],
    [
      'an appended open candle',
      'INVALID_CANDLE_COUNT',
      (s) => {
        const last = s.candles['15m'][20];
        const step = INTERVALS['15m'];
        s.candles['15m'].push({
          ...last,
          timestamp: last.timestamp + step,
          closeTime: last.closeTime + step,
        });
      },
    ],
    [
      'a window ending in the open candle',
      'CANDLES_NOT_CONTIGUOUS',
      (s) => shift(s.candles['15m'], INTERVALS['15m']),
    ],
    ['a stale window', 'CANDLES_NOT_CONTIGUOUS', (s) => shift(s.candles['1D'], -INTERVALS['1D'])],
    [
      'a duplicated candle',
      'CANDLES_NOT_CONTIGUOUS',
      (s) => (s.candles['15m'][5] = { ...s.candles['15m'][4] }),
    ],
    ['candles out of order', 'CANDLES_NOT_CONTIGUOUS', (s) => s.candles['4h'].reverse()],
    ['a wrong open time', 'CANDLES_NOT_CONTIGUOUS', (s) => s.candles['1h'][20].timestamp++],
    ['a wrong close time', 'CANDLES_NOT_CONTIGUOUS', (s) => s.candles['1h'][20].closeTime++],
    ['a text price', 'MALFORMED_CANDLE', (s) => (s.candles['1h'][0].open = '50000')],
    ['a null volume', 'MALFORMED_CANDLE', (s) => (s.candles['1h'][0].baseVolume = null)],
    ['an extra candle field', 'MALFORMED_CANDLE', (s) => (s.candles['1h'][0].trades = 1)],
    ['a zero price', 'INVALID_CANDLE_PRICE', (s) => (s.candles['1h'][9].low = 0)],
    ['a high below the close', 'INVALID_CANDLE_PRICE', (s) => (s.candles['1D'][20].high = 50_001)],
    [
      'a negative base volume',
      'INVALID_CANDLE_VOLUME',
      (s) => (s.candles['1D'][20].baseVolume = -1),
    ],
    [
      'a negative quote volume',
      'INVALID_CANDLE_VOLUME',
      (s) => (s.candles['1D'][20].quoteVolume = -1),
    ],

    ['no liquidity', 'INVALID_LIQUIDITY', (s) => (s.liquidity = null)],
    ['an extra liquidity field', 'INVALID_LIQUIDITY', (s) => (s.liquidity.bidQty = '1')],
    ['a numeric bid', 'INVALID_BOOK_PRICE', (s) => (s.liquidity.bid = 50_004.9)],
    ['a zero bid', 'INVALID_BOOK_PRICE', (s) => (s.liquidity.bid = '0')],
    ['a crossed book', 'CROSSED_BOOK', (s) => (s.liquidity.bid = '50005.1')],
    ['a bad volume', 'INVALID_TICKER_VOLUME', (s) => (s.liquidity.quoteVolume24h = '-1')],
    ['a stale quote', 'STALE_QUOTE', (s) => (s.liquidity.quoteTime = OBSERVED - 15_001)],
    ['a stale ticker', 'STALE_TICKER', (s) => (s.liquidity.tickerTime = OBSERVED - 60_001)],
    ['a future quote', 'FUTURE_QUOTE', (s) => (s.liquidity.quoteTime = OBSERVED + 1)],
    ['a future ticker', 'FUTURE_TICKER', (s) => (s.liquidity.tickerTime = OBSERVED + 1)],
  ];
  const shift = (rows: Loose[], by: number) =>
    rows.forEach((row) => {
      row.timestamp += by;
      row.closeTime += by;
    });

  it.each(cases)('refuses %s: %s', async (_, reason, edit) => {
    expect(await edited(edit)).toBe(reason);
  });

  it('accepts every limit exactly', async () => {
    expect(
      await edited((s) => {
        s.acquisitionStartServerTime = OBSERVED - MAX_CAPTURE_SPAN_MS;
        s.provenance.startedAt = new Date(
          s.acquisitionStartServerTime + MAX_CLOCK_SKEW_MS,
        ).toISOString();
        s.liquidity.quoteTime = OBSERVED - 15_000;
        s.liquidity.tickerTime = OBSERVED - 60_000;
      }),
    ).toBe('accepted');
  });

  it('leaves the bookTicker weight out of the maximum, however large', async () => {
    expect(await edited((s) => (s.requests[6].usedWeight1m = 5_000))).toBe('accepted');
  });

  it.each([
    ['0', 0, false],
    ['5', 5, false],
    ['99999999999', MAX_RETRY_AFTER_SECONDS, false],
    ['Tue, 01 Jan 2030 00:05:00 GMT', null, true],
  ])(
    'accepts a complete capture whose 200 carries Retry-After: %s',
    async (value, seconds, raw) => {
      const snapshot = await capture({ '1h': { headers: { 'retry-after': value } } });
      expect(snapshot).toMatchObject({ outcome: 'complete', access: { state: 'open' } });
      expect(snapshot.requests[3]).toMatchObject({
        status: 200,
        retryAfterSeconds: seconds,
        retryAfterUnparsed: raw,
      });
      expect(await reasonOf(() => verifySnapshot(snapshot, snapshot.snapshotSha256))).toBe(
        'accepted',
      );
    },
  );

  it('refuses the incomplete captures B2 itself writes', async () => {
    const refused = async (override: Parameters<typeof capture>[0]) => {
      const snapshot = await capture(override);
      return [
        snapshot.outcome,
        await reasonOf(() => verifySnapshot(snapshot, snapshot.snapshotSha256)),
      ];
    };
    expect(await refused({ '4h': { body: [] } })).toEqual(['partial', 'CAPTURE_NOT_COMPLETE']);
    expect(await refused({ '1h': { status: 500 } })).toEqual(['failed', 'CAPTURE_NOT_COMPLETE']);
    expect(await refused({ '1h': { status: 451 } })).toEqual(['failed', 'ACCESS_NOT_OPEN']);
    expect(await refused({ '1h': { status: 429 } })).toEqual(['failed', 'ACCESS_NOT_OPEN']);
  });
});

describe('B3 input file', () => {
  const folder = mkdtempSync(join(tmpdir(), 'b3-input-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const file = (name: string, content: string | Uint8Array) => {
    const path = join(folder, name);
    writeFileSync(path, content);
    return path;
  };
  const read = (path: string) => reasonOf(() => readSnapshotFile(path));

  it('reads one regular file, up to the size limit exactly', () => {
    expect(readSnapshotFile(file('ok.json', '{"a":1}'))).toEqual({ a: 1 });
    expect(readSnapshotFile(file('full.json', '1'.padEnd(MAX_INPUT_BYTES)))).toBe(1);
  });

  it('refuses anything else', async () => {
    const target = file('target.json', '{}');
    symlinkSync(target, join(folder, 'link.json'));
    const fifo = join(folder, 'fifo');
    expect(spawnSync('mkfifo', [fifo]).status).toBe(0);
    expect(await read(join(folder, 'missing.json'))).toBe('INPUT_UNREADABLE');
    expect(await read(join(folder, 'link.json'))).toBe('INPUT_UNREADABLE');
    expect(await read(`${target}\0`)).toBe('INPUT_UNREADABLE');
    expect(await read(folder)).toBe('INPUT_NOT_REGULAR_FILE');
    expect(await read(fifo)).toBe('INPUT_NOT_REGULAR_FILE');
    expect(await read(file('large.json', '1'.padEnd(MAX_INPUT_BYTES + 1)))).toBe('INPUT_TOO_LARGE');
    expect(await read(file('empty.json', ''))).toBe('MALFORMED_JSON');
    expect(await read(file('cut.json', '{"a":'))).toBe('MALFORMED_JSON');
    expect(await read(file('bytes.json', Uint8Array.of(0x22, 0xff, 0x22)))).toBe('MALFORMED_JSON');
  });
});
