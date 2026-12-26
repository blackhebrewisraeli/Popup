import { createHash } from 'node:crypto';

/** The frozen B4.1.2 specification (revision 5). It is kept outside Git; records bind this digest. */
export const SPEC_SHA256 = 'e5f9aa5493a44b5cdee4a04c502c82e4bb81bd86836d370714a466e4566d0e73';
export const PLAN_SHA256 = '629fad1a5abb1da5827798ed09443e37112b2eaf08dcd0d853391b56268f6746';
export const PLAN_FILE = 'b4-acquisition-plan-v1.json';
export const DATASET_NAME = 'b4-binance-um-pilot';

export const ORIGIN = 'https://data.binance.vision/';
export const TERMS = {
  url: 'https://raw.githubusercontent.com/binance/binance-public-data/master/TERMS_AND_CONDITIONS.md',
  sha256: '4bceec727f9c6c7e5a747269900640ace4c205c9065ed1248f35864a06e00b07',
  bytes: 15_758,
  maxBytes: 65_536,
};

export const LIMITS = {
  requests: 840,
  bodyBytes: 250_000_000,
  retries: 41,
  headRequests: 838,
  headRetries: 40,
  reserveExtraBytes: 65_536,
  attemptsPerFile: 3,
  headAttemptsPerFile: 2,
  requestMs: 60_000,
  runMs: 3_600_000,
  gapMs: 200,
  memberBytes: 16 * 1024 * 1024,
  inflationRatio: 20,
  inflatedBytes: 1_500_000_000,
  vaultBytes: 2_000_000_000,
  freeBytes: 10_000_000_000,
};

export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;
export type SymbolName = (typeof SYMBOLS)[number];

/** Every refusal carries a fixed code and nothing else, so no output can quote data or a path. */
export class Refusal extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export const sha256 = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex');
// The archive's ETag is an MD5. It is compared as a published checksum, never used for security.
export const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex');

/** Code-unit order, the same on every machine. `localeCompare` would depend on the locale. */
export const byText = (a: string, b: string) => Number(a > b) - Number(a < b);

type Remote = { bytes: number; etag: string; lastModified: string };
export type PlanEntry = {
  key: string;
  dataset: 'klines' | 'markPriceKlines' | 'indexPriceKlines' | 'fundingRate';
  symbol: SymbolName;
  interval: '1m' | '15m' | '1h' | '4h' | null;
  month: string;
  use: 'warm-up' | 'development';
  member: string;
  expectedRows: number | null;
  zip: Remote;
  checksum: Remote;
};
export type Plan = { sha256: string; files: PlanEntry[] };

export const monthStart = (month: string) => Date.parse(`${month}-01T00:00:00Z`);
export const monthEnd = (month: string) => {
  const start = new Date(monthStart(month));
  return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
};
export const MONTHS = Array.from({ length: 19 }, (_, i) =>
  new Date(Date.UTC(2025, 4 + i, 1)).toISOString().slice(0, 7),
);

export const INTERVAL_MS = { '1m': 60_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000 };
const SERIES = [
  ['fundingRate', null],
  ['indexPriceKlines', '1m'],
  ['klines', '15m'],
  ['klines', '1h'],
  ['klines', '1m'],
  ['klines', '4h'],
  ['markPriceKlines', '1m'],
] as const;

const isRemote = (value: Remote | undefined, maximum: number) =>
  value !== undefined &&
  Number.isSafeInteger(value.bytes) &&
  value.bytes > 0 &&
  value.bytes <= maximum &&
  /^[0-9a-f]{32}$/.test(value.etag) &&
  !Number.isNaN(Date.parse(value.lastModified));

/** `expected` is the pinned digest in every command; only the synthetic tests pass another one. */
export function loadPlan(bytes: Uint8Array, expected: string = PLAN_SHA256): Plan {
  if (sha256(bytes) !== expected) throw new Refusal('PLAN_CHANGED');
  const files = (JSON.parse(Buffer.from(bytes).toString('utf8')) as { files: PlanEntry[] }).files;
  const keys = SERIES.flatMap(([dataset, interval]) =>
    SYMBOLS.flatMap((symbol) =>
      MONTHS.map((month) => {
        const name = interval ?? 'fundingRate';
        const folder = interval ? `${symbol}/${interval}` : symbol;
        return `data/futures/um/monthly/${dataset}/${folder}/${symbol}-${name}-${month}.zip`;
      }),
    ),
  ).sort(byText);
  if (!Array.isArray(files) || files.length !== keys.length) throw new Refusal('PLAN_INVALID');
  files.forEach((file, index) => {
    const name = file.key.split('/').at(-1)!;
    const [, , , , dataset, symbol] = file.key.split('/');
    const span = monthEnd(file.month) - monthStart(file.month);
    const rows = file.interval ? span / INTERVAL_MS[file.interval] : null;
    if (
      file.key !== keys[index] ||
      file.dataset !== dataset ||
      file.symbol !== symbol ||
      !name.endsWith(`-${file.interval ?? 'fundingRate'}-${file.month}.zip`) ||
      file.member !== name.replace(/zip$/, 'csv') ||
      file.expectedRows !== rows ||
      file.use !== (file.month === MONTHS[0] ? 'warm-up' : 'development') ||
      !isRemote(file.zip, 4_000_000) ||
      !isRemote(file.checksum, 200) ||
      file.checksum.bytes !== 67 + name.length
    )
      throw new Refusal('PLAN_INVALID');
  });
  return { sha256: expected, files };
}

/** An HTTP date has whole seconds; the plan pins the same instant as an ISO time. */
export const sameInstant = (header: string, pinned: string) =>
  Date.parse(header) === Math.floor(Date.parse(pinned) / 1000) * 1000;

export type Target = {
  key: string;
  url: string;
  bytes: number;
  etag: string;
  lastModified: string;
};
export const zipTarget = (file: PlanEntry): Target => ({
  key: file.key,
  url: ORIGIN + file.key,
  bytes: file.zip.bytes,
  etag: file.zip.etag,
  lastModified: file.zip.lastModified,
});
export const sidecarTarget = (file: PlanEntry): Target => ({
  key: `${file.key}.CHECKSUM`,
  url: `${ORIGIN}${file.key}.CHECKSUM`,
  bytes: file.checksum.bytes,
  etag: file.checksum.etag,
  lastModified: file.checksum.lastModified,
});
