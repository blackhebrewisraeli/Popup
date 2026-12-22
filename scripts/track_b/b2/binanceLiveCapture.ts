import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { type MockRequest, PROVIDER, runCapture } from './binanceAdapter.ts';
import {
  createBinancePublicRestTransport,
  type Fetch,
  RestTransportError,
  type RestTransportErrorCode,
  TRANSPORT_KIND,
} from './binanceRestTransport.ts';

// B2.3 live-capable capture: the B2.1 sequence, unchanged (nine requests, boundary checks, 10 s
// deadline, no retries), driven through the B2.2 public REST transport. Its snapshot has its own
// schema and states where its data came from, which the caller cannot choose: `simulated` whenever
// a fetch is passed in, and `binance-usdm-public-rest` only when the platform fetch is used, named
// here and nowhere else. Its digest shows only that it is unchanged since it was written
// (`attestation: 'none'`): nothing signs it. The B2.1 mock entry point and the synthetic-only WS05
// engine are untouched: WS05 rejects this schema.

export const LIVE_SCHEMA_VERSION = 'b2-binance-usdm-live-snapshot-v1';
export const DATA_ORIGINS = Object.freeze(['binance-usdm-public-rest', 'simulated'] as const);
export type DataOrigin = (typeof DATA_ORIGINS)[number];
/** Diagnostics kept in a live snapshot; the rest are counted. Fatal ones sort first. */
export const MAX_DIAGNOSTICS = 64;
// Binance's used-weight header on this endpoint does not track the documented weight: recorded,
// never trusted.
const UNRELIABLE_WEIGHT_PATH = '/fapi/v1/ticker/bookTicker';

export type LiveProvenance = {
  releaseCommit: string;
  manifestSha256: string;
  hostIdSha256: string;
  authorizationNonce: string;
  nodeVersion: string;
  startedAt: string;
};
const PROVENANCE_FORMAT: Record<keyof LiveProvenance, RegExp> = {
  releaseCommit: /^[0-9a-f]{40}$/,
  manifestSha256: /^[0-9a-f]{64}$/,
  hostIdSha256: /^[0-9a-f]{64}$/,
  authorizationNonce: /^[0-9a-f]{32}$/,
  nodeVersion: /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  startedAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
};

export type RequestRecord = {
  sequence: number;
  path: string;
  interval: string | null;
  status: number | null;
  transportError: RestTransportErrorCode | 'UNEXPECTED' | null;
  durationMs: number | null;
  bodyChars: number | null;
  usedWeight1m: number | null;
  usedWeightReliable: boolean;
  retryAfterSeconds: number | null;
  retryAfterUnparsed: boolean;
};

export type Access =
  | { state: 'open' }
  | { state: 'restricted'; status: number }
  | {
      state: 'rate-limited';
      status: number;
      retryAfterSeconds: number | null;
      retryAfterUnparsed: boolean;
    };

/** 403 and 451 mean Binance refuses this host; 418 and 429 mean it is rate-limiting or banning it. */
function accessOf(requests: RequestRecord[]): Access {
  for (const { status, retryAfterSeconds, retryAfterUnparsed } of requests) {
    if (status === 403 || status === 451) return { state: 'restricted', status };
    if (status === 418 || status === 429)
      return { state: 'rate-limited', status, retryAfterSeconds, retryAfterUnparsed };
  }
  return { state: 'open' };
}

export async function captureBtcusdtLiveSnapshot({
  fetch,
  provenance,
  monotonicNow = () => performance.now(),
}: {
  /** Tests only. Any fetch passed in makes the data `simulated`. */
  fetch?: Fetch;
  provenance: LiveProvenance;
  monotonicNow?: () => number;
}) {
  if (fetch !== undefined && typeof fetch !== 'function')
    throw new TypeError('An injected fetch must be a function.');
  const dataOrigin: DataOrigin = fetch === undefined ? 'binance-usdm-public-rest' : 'simulated';
  const fields = Object.keys(PROVENANCE_FORMAT) as (keyof LiveProvenance)[];
  if (
    typeof provenance !== 'object' ||
    provenance === null ||
    Object.keys(provenance).length !== fields.length ||
    !fields.every((key) => PROVENANCE_FORMAT[key].test(String(provenance[key])))
  )
    throw new TypeError('The provenance is incomplete or malformed.');
  const transport = createBinancePublicRestTransport({ fetch: fetch ?? globalThis.fetch });

  // A request still pending when the capture ends is recorded as it stood then.
  const elapsed = (started: number | null) => {
    try {
      const now = monotonicNow();
      return started !== null && Number.isFinite(now) && now >= started
        ? Math.round(now - started)
        : null;
    } catch {
      return null;
    }
  };
  const requests: RequestRecord[] = [];
  const recording = {
    kind: TRANSPORT_KIND,
    async request(sent: MockRequest) {
      const record: RequestRecord = {
        sequence: requests.length + 1,
        path: sent.path,
        interval: sent.query['interval'] ?? null,
        status: null,
        transportError: null,
        durationMs: null,
        bodyChars: null,
        usedWeight1m: null,
        usedWeightReliable: sent.path !== UNRELIABLE_WEIGHT_PATH,
        retryAfterSeconds: null,
        retryAfterUnparsed: false,
      };
      requests.push(record);
      let started: number | null = null;
      try {
        started = monotonicNow();
      } catch {
        // The capture's own clock check reports an unreadable clock.
      }
      try {
        const response = await transport.request(sent);
        record.status = response.status;
        record.bodyChars = response.body?.length ?? 0;
        record.usedWeight1m = response.usedWeight1m ?? null;
        record.retryAfterSeconds = response.retryAfterSeconds ?? null;
        record.retryAfterUnparsed = response.retryAfterUnparsed === true;
        return response;
      } catch (error) {
        record.transportError = error instanceof RestTransportError ? error.code : 'UNEXPECTED';
        throw error;
      } finally {
        record.durationMs = elapsed(started);
      }
    },
  };

  const capture = await runCapture(recording, monotonicNow, TRANSPORT_KIND);
  const records = requests.map((record) => ({ ...record }));
  const reliable = records.flatMap((record) =>
    record.usedWeightReliable && record.usedWeight1m !== null ? [record.usedWeight1m] : [],
  );
  const snapshot = {
    schemaVersion: LIVE_SCHEMA_VERSION,
    provider: PROVIDER,
    captureMode: 'live' as const,
    dataOrigin,
    attestation: 'none' as const,
    provenance: { ...provenance },
    ...capture,
    diagnostics: capture.diagnostics.slice(0, MAX_DIAGNOSTICS),
    diagnosticsOmitted: Math.max(0, capture.diagnostics.length - MAX_DIAGNOSTICS),
    requests: records,
    access: accessOf(records),
    maxReliableUsedWeight1m: reliable.length ? Math.max(...reliable) : null,
  };
  return { ...snapshot, snapshotSha256: await webSha256(stableSerialize(snapshot)) };
}

export type LiveSnapshot = Awaited<ReturnType<typeof captureBtcusdtLiveSnapshot>>;

/**
 * Whether a parsed live snapshot still matches its own digest. That is integrity only: anyone can
 * recompute the digest of any content, so it never shows where the data came from.
 */
export async function liveSnapshotIntact(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { snapshotSha256, ...rest } = value as Record<string, unknown>;
  return (
    rest['schemaVersion'] === LIVE_SCHEMA_VERSION &&
    rest['attestation'] === 'none' &&
    typeof snapshotSha256 === 'string' &&
    snapshotSha256 === (await webSha256(stableSerialize(rest)))
  );
}
