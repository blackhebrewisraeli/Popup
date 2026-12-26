import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { validatePrices } from '../../../src/lib/candleValidation.ts';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { finite, INTERVALS, liquidity, PARAMETERS, record, timestamp } from '../ws05/analysis.ts';

// B3 reads one stored B2 live snapshot and accepts it only whole: complete, intact, the one the
// caller expected, and consistent throughout. It imports nothing from ../b2, whose modules can
// capture; the parts of the B2 contract it relies on are restated here, and snapshot.test.ts
// checks them against B2's own exports. Checks run in the order written, and the first that fails
// is the reason reported.

export const INPUT_SCHEMA_VERSION = 'b2-binance-usdm-live-snapshot-v1';
export const PROVIDER = 'binance-usdm-futures';
export const DATA_ORIGINS = ['binance-usdm-public-rest', 'simulated'] as const;
export type DataOrigin = (typeof DATA_ORIGINS)[number];
export const CONTRACT = {
  symbol: 'BTCUSDT',
  pair: 'BTCUSDT',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  marginAsset: 'USDT',
  market: 'USD-M',
  contractType: 'PERPETUAL',
  assetClass: 'CRYPTO',
  status: 'TRADING',
} as const;
/** The longest a capture may span on the exchange clock (B2's DEADLINE_MS). */
export const MAX_CAPTURE_SPAN_MS = 10_000;
/** The most the capturing host's clock may differ from the exchange's. B3's own limit. */
export const MAX_CLOCK_SKEW_MS = 300_000;
/** A complete snapshot is under 64 KiB. */
export const MAX_INPUT_BYTES = 256 * 1024;
/** A complete snapshot nests four levels; the serializer recurses, so depth is bounded first. */
const MAX_DEPTH = 6;
export const REQUESTS = [
  ['/fapi/v1/time', null],
  ['/fapi/v1/exchangeInfo', null],
  ['/fapi/v1/klines', '15m'],
  ['/fapi/v1/klines', '1h'],
  ['/fapi/v1/klines', '4h'],
  ['/fapi/v1/klines', '1d'],
  ['/fapi/v1/ticker/bookTicker', null],
  ['/fapi/v1/ticker/24hr', null],
  ['/fapi/v1/time', null],
] as const;
/** B2 records a longer Retry-After as this many seconds. */
export const MAX_RETRY_AFTER_SECONDS = 999_999_999;
const UNRELIABLE_WEIGHT_PATH = '/fapi/v1/ticker/bookTicker';

const SNAPSHOT_KEYS = [
  'schemaVersion',
  'provider',
  'captureMode',
  'dataOrigin',
  'attestation',
  'provenance',
  'outcome',
  'contract',
  'acquisitionStartServerTime',
  'observationServerTime',
  'candles',
  'liquidity',
  'diagnostics',
  'diagnosticsOmitted',
  'requests',
  'access',
  'maxReliableUsedWeight1m',
  'snapshotSha256',
];
const PROVENANCE_FORMAT = {
  releaseCommit: /^[0-9a-f]{40}$/,
  manifestSha256: /^[0-9a-f]{64}$/,
  hostIdSha256: /^[0-9a-f]{64}$/,
  authorizationNonce: /^[0-9a-f]{32}$/,
  nodeVersion: /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  startedAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
};
type SnapshotProvenance = Record<keyof typeof PROVENANCE_FORMAT, string>;
const REQUEST_KEYS = [
  'sequence',
  'path',
  'interval',
  'status',
  'transportError',
  'durationMs',
  'bodyChars',
  'usedWeight1m',
  'usedWeightReliable',
  'retryAfterSeconds',
  'retryAfterUnparsed',
];
const CANDLE_KEYS = [
  'timestamp',
  'closeTime',
  'open',
  'high',
  'low',
  'close',
  'baseVolume',
  'quoteVolume',
];
const LIQUIDITY_KEYS = ['bid', 'ask', 'quoteVolume24h', 'quoteTime', 'tickerTime'];

export class SnapshotError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}
const need = (condition: boolean, reason: string) => {
  if (!condition) throw new SnapshotError(reason);
};
const exactly = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  record(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const shallow = (value: unknown, depth: number): boolean =>
  typeof value !== 'object' ||
  value === null ||
  (depth > 0 && Object.values(value).every((entry) => shallow(entry, depth - 1)));
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/**
 * The parsed JSON of one bounded regular file. A final symlink is not followed and a pipe or
 * device does not block. The digest checks
 * later cover the parsed content, not these bytes.
 */
export function readSnapshotFile(path: string): unknown {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw new SnapshotError('INPUT_UNREADABLE');
  }
  let bytes: Buffer;
  try {
    need(fstatSync(fd).isFile(), 'INPUT_NOT_REGULAR_FILE');
    // One byte more than allowed: reading it means the file is too large, whatever its stated size.
    const buffer = Buffer.alloc(MAX_INPUT_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
    }
    need(length <= MAX_INPUT_BYTES, 'INPUT_TOO_LARGE');
    bytes = buffer.subarray(0, length);
  } catch (error) {
    throw error instanceof SnapshotError ? error : new SnapshotError('INPUT_UNREADABLE');
  } finally {
    closeSync(fd);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new SnapshotError('MALFORMED_JSON');
  }
}

function checkRequests(requests: unknown, maxReliableUsedWeight1m: unknown) {
  need(Array.isArray(requests) && requests.length === REQUESTS.length, 'INVALID_REQUEST_SEQUENCE');
  const weights: number[] = [];
  for (const [index, request] of (requests as unknown[]).entries()) {
    const [path, interval] = REQUESTS[index]!;
    need(
      exactly(request, REQUEST_KEYS) &&
        request['sequence'] === index + 1 &&
        request['path'] === path &&
        request['interval'] === interval,
      'INVALID_REQUEST_SEQUENCE',
    );
    const sent = request as Record<string, unknown>;
    const weight = sent['usedWeight1m'];
    const retryAfter = sent['retryAfterSeconds'];
    const reliable = path !== UNRELIABLE_WEIGHT_PATH;
    need(sent['status'] === 200 && sent['transportError'] === null, 'REQUEST_NOT_SUCCESSFUL');
    need(
      count(sent['durationMs']) &&
        count(sent['bodyChars']) &&
        sent['bodyChars'] > 0 &&
        (weight === null || count(weight)) &&
        sent['usedWeightReliable'] === reliable &&
        // Binance may send Retry-After with a 200. B2 records it as a count of seconds or as
        // unparsed, never both, and the capture is still complete.
        (retryAfter === null
          ? typeof sent['retryAfterUnparsed'] === 'boolean'
          : count(retryAfter) &&
            retryAfter <= MAX_RETRY_AFTER_SECONDS &&
            sent['retryAfterUnparsed'] === false),
      'INCONSISTENT_REQUEST_RECORD',
    );
    if (reliable && weight !== null) weights.push(weight as number);
  }
  need(
    maxReliableUsedWeight1m === (weights.length ? Math.max(...weights) : null),
    'INCONSISTENT_REQUEST_RECORD',
  );
}

/** Exactly the closed candles before the observation's interval boundary, in order. */
function checkCandles(rows: unknown, interval: number, observationTime: number) {
  need(Array.isArray(rows) && rows.length === PARAMETERS.window, 'INVALID_CANDLE_COUNT');
  const first = (Math.floor(observationTime / interval) - PARAMETERS.window) * interval;
  for (const [index, row] of (rows as unknown[]).entries()) {
    need(exactly(row, CANDLE_KEYS) && Object.values(row).every(finite), 'MALFORMED_CANDLE');
    const candle = row as Record<(typeof CANDLE_KEYS)[number], number> &
      Parameters<typeof validatePrices>[0];
    const open = first + index * interval;
    need(
      candle['timestamp'] === open && candle['closeTime'] === open + interval - 1,
      'CANDLES_NOT_CONTIGUOUS',
    );
    need(validatePrices(candle, index).length === 0, 'INVALID_CANDLE_PRICE');
    need(candle['baseVolume']! >= 0 && candle['quoteVolume']! >= 0, 'INVALID_CANDLE_VOLUME');
  }
}

/** The snapshot's verified content, or a SnapshotError with the first reason to refuse it. */
export async function verifySnapshot(input: unknown, expectedSha256: string) {
  need(record(input) && input['schemaVersion'] === INPUT_SCHEMA_VERSION, 'UNSUPPORTED_SCHEMA');
  need(shallow(input, MAX_DEPTH), 'MALFORMED_STRUCTURE');
  const { snapshotSha256, ...content } = input as Record<string, unknown>;
  need(snapshotSha256 === (await webSha256(stableSerialize(content))), 'SNAPSHOT_DIGEST_MISMATCH');
  need(snapshotSha256 === expectedSha256, 'EXPECTED_DIGEST_MISMATCH');
  need(exactly(input, SNAPSHOT_KEYS), 'MALFORMED_STRUCTURE');

  need(content['provider'] === PROVIDER, 'UNSUPPORTED_PROVIDER');
  need(content['captureMode'] === 'live', 'UNSUPPORTED_CAPTURE_MODE');
  need(content['attestation'] === 'none', 'UNSUPPORTED_ATTESTATION');
  const dataOrigin = DATA_ORIGINS.find((origin) => origin === content['dataOrigin']);
  if (!dataOrigin) throw new SnapshotError('INVALID_DATA_ORIGIN');
  const { provenance } = content;
  need(
    exactly(provenance, Object.keys(PROVENANCE_FORMAT)) &&
      Object.entries(PROVENANCE_FORMAT).every(([key, format]) => {
        const value = provenance[key];
        return typeof value === 'string' && format.test(value);
      }),
    'INVALID_PROVENANCE',
  );
  const source = provenance as SnapshotProvenance;
  const startedAt = Date.parse(source.startedAt);
  // Date.parse may roll an impossible date over, so it must also print back the same.
  need(
    Number.isFinite(startedAt) && new Date(startedAt).toISOString() === source.startedAt,
    'INVALID_PROVENANCE',
  );

  const { access, diagnostics } = content;
  need(exactly(access, ['state']) && access['state'] === 'open', 'ACCESS_NOT_OPEN');
  need(content['outcome'] === 'complete', 'CAPTURE_NOT_COMPLETE');
  need(
    Array.isArray(diagnostics) && diagnostics.length === 0 && content['diagnosticsOmitted'] === 0,
    'CAPTURE_DIAGNOSTICS_PRESENT',
  );
  checkRequests(content['requests'], content['maxReliableUsedWeight1m']);
  const { contract } = content;
  need(
    exactly(contract, Object.keys(CONTRACT)) &&
      Object.entries(CONTRACT).every(([key, value]) => contract[key] === value),
    'UNSUPPORTED_CONTRACT',
  );

  const { acquisitionStartServerTime: start, observationServerTime: observation } = content;
  if (!timestamp(start) || !timestamp(observation))
    throw new SnapshotError('INCONSISTENT_TIMESTAMPS');
  need(
    observation >= start &&
      observation - start <= MAX_CAPTURE_SPAN_MS &&
      Math.abs(start - startedAt) <= MAX_CLOCK_SKEW_MS &&
      Object.values(INTERVALS).every(
        (interval) => Math.floor(start / interval) === Math.floor(observation / interval),
      ),
    'INCONSISTENT_TIMESTAMPS',
  );

  const { candles, liquidity: market } = content;
  need(exactly(candles, Object.keys(INTERVALS)), 'INVALID_TIMEFRAMES');
  const frames = candles as Record<string, unknown>;
  for (const [timeframe, interval] of Object.entries(INTERVALS))
    checkCandles(frames[timeframe], interval, observation);
  need(exactly(market, LIQUIDITY_KEYS), 'INVALID_LIQUIDITY');
  // WS05's own book, volume and freshness rules, as of the observation time.
  const book = liquidity(market, observation);
  need(book.status === 'valid', book.diagnostics[0]?.code ?? 'INVALID_LIQUIDITY');

  return {
    snapshotSha256: expectedSha256,
    dataOrigin,
    provenance: source,
    acquisitionStartServerTime: start,
    observationServerTime: observation,
    candles: frames,
    liquidity: market,
  };
}

export type VerifiedSnapshot = Awaited<ReturnType<typeof verifySnapshot>>;
