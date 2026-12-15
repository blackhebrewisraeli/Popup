/**
 * Saves one data file for the Short entry comparison (docs/PERP_SHORT_RETEST.md) from public
 * Binance USDⓈ-M endpoints: 15m klines for the contracts and the reference basket, 5m klines for
 * the contracts, and the contracts' exchangeInfo filters. No key, no account, no order. The file
 * and a provenance record beside it go to DATA_DIR, which is gitignored; neither is overwritten.
 *
 * The exchangeInfo filters are the current snapshot at fetch time, not the filters in force during
 * the window. The costs are the breakout scan's defaults, not an account's fee rate.
 */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SYMBOL } from '../supabase/functions/futures-execution/plan';
import { CANDLES, DEFAULT_SETTINGS, INTERVAL_MS as M15, REFERENCE } from './perpBreakoutScan';
import { DATA_SCHEMA, type Dataset, HORIZON_MS, M5 } from './perpShortRetest';
import { DATA_DIR } from './perpShortRetestRun';

export const BASE = 'https://fapi.binance.com';
const LIMIT = 1500;

/**
 * Kline ranges for setups in [from, to): 15m from 98 candles before `from` (the rule's warm-up),
 * 5m from `from`, both through the latest exit of the last setup (to − 15m + HORIZON_MS), 15m
 * rounded up to its close. `endClose` is the close of the last candle requested.
 */
export function ranges(from: number, to: number) {
  const exitEnd = to - M15 + HORIZON_MS;
  return {
    m15: { start: from - CANDLES * M15, endClose: Math.ceil(exitEnd / M15) * M15 },
    m5: { start: from, endClose: exitEnd },
  };
}

export type Get = (url: string) => Promise<unknown>;

export interface RequestRecord {
  url: string;
  requestedAt: string;
  rows: number;
}

export interface SeriesRecord {
  symbol: string;
  interval: '15m' | '5m';
  start: string;
  endClose: string;
  expected: number;
  received: number;
  /** Open times in the range with no row. */
  missing: number;
}

export async function klines(
  get: Get,
  now: () => number,
  log: RequestRecord[],
  symbol: string,
  interval: '15m' | '5m',
  range: { start: number; endClose: number },
): Promise<{ rows: unknown[]; record: SeriesRecord }> {
  const ms = interval === '15m' ? M15 : M5;
  const rows: unknown[] = [];
  for (let t = range.start; t < range.endClose;) {
    const url = `${BASE}/fapi/v1/klines?symbol=${symbol}&interval=${interval}&startTime=${t}&endTime=${range.endClose - ms}&limit=${LIMIT}`;
    const requestedAt = new Date(now()).toISOString();
    const page = await get(url);
    if (!Array.isArray(page)) throw new Error(`unreadable klines answer for ${symbol} ${interval}`);
    log.push({ url, requestedAt, rows: page.length });
    const last = page.at(-1) as unknown[] | undefined;
    if (!last || !Number.isSafeInteger(last[0])) break;
    rows.push(...page);
    t = (last[0] as number) + ms;
  }
  const opens = new Set(rows.map((r) => (Array.isArray(r) ? r[0] : null)));
  const expected = (range.endClose - range.start) / ms;
  let missing = 0;
  for (let t = range.start; t < range.endClose; t += ms) if (!opens.has(t)) missing++;
  const iso = (x: number) => new Date(x).toISOString();
  return {
    rows,
    record: {
      symbol,
      interval,
      start: iso(range.start),
      endClose: iso(range.endClose),
      expected,
      received: rows.length,
      missing,
    },
  };
}

export interface Provenance {
  source: string;
  setupWindow: { from: string; toExclusive: string };
  contracts: string[];
  reference: string[];
  exchangeInfo: { fetchedAt: string; serverTime: number | null; note: string };
  costs: Dataset['costs'] & { note: string };
  series: SeriesRecord[];
  requests: RequestRecord[];
}

/** Fetch everything one comparison needs. Contracts must be USDT symbols; dates 15m-aligned. */
export async function fetchDataset(o: {
  get: Get;
  now: () => number;
  contracts: string[];
  from: number;
  to: number;
  pause?: () => Promise<void>;
}): Promise<{ dataset: Dataset; provenance: Provenance }> {
  const { get, now, contracts, from, to } = o;
  if (contracts.length === 0 || contracts.some((c) => !SYMBOL.test(c)))
    throw new Error('contracts must be USDT symbols such as BTCUSDT');
  if (from >= to || from % M15 !== 0 || to % M15 !== 0)
    throw new Error('the setup window must be 15m-aligned with from before to');
  const r = ranges(from, to);
  const requests: RequestRecord[] = [];
  const series: SeriesRecord[] = [];
  const klines15m: Record<string, unknown> = {};
  const klines5m: Record<string, unknown> = {};
  const jobs = [
    ...[...new Set([...contracts, ...REFERENCE])].map((s) => [s, '15m'] as const),
    ...contracts.map((s) => [s, '5m'] as const),
  ];
  for (const [symbol, interval] of jobs) {
    const got = await klines(
      get,
      now,
      requests,
      symbol,
      interval,
      interval === '15m' ? r.m15 : r.m5,
    );
    (interval === '15m' ? klines15m : klines5m)[symbol] = got.rows;
    series.push(got.record);
    await o.pause?.();
  }
  const fetchedAt = new Date(now()).toISOString();
  const info = await get(`${BASE}/fapi/v1/exchangeInfo`);
  const listed =
    typeof info === 'object' &&
    info !== null &&
    Array.isArray((info as Record<string, unknown>)['symbols'])
      ? ((info as Record<string, unknown>)['symbols'] as unknown[])
      : [];
  const entries = listed.filter(
    (e) =>
      typeof e === 'object' &&
      e !== null &&
      contracts.includes((e as Record<string, unknown>)['symbol'] as string),
  );
  const serverTime = (info as Record<string, unknown> | null)?.['serverTime'];
  const costs = {
    takerFeeBps: DEFAULT_SETTINGS.takerFeeBps,
    slippageBps: DEFAULT_SETTINGS.slippageBps,
  };
  return {
    dataset: {
      schema: DATA_SCHEMA,
      schemaVersion: 1,
      contracts: entries,
      costs,
      klines15m,
      klines5m,
    },
    provenance: {
      source: `${BASE} public market data (GET /fapi/v1/klines, GET /fapi/v1/exchangeInfo), no key`,
      setupWindow: { from: new Date(from).toISOString(), toExclusive: new Date(to).toISOString() },
      contracts,
      reference: [...REFERENCE],
      exchangeInfo: {
        fetchedAt,
        serverTime: Number.isSafeInteger(serverTime) ? (serverTime as number) : null,
        note: 'Current snapshot at fetch time, not the filters in force during the window.',
      },
      costs: {
        ...costs,
        note: 'The breakout scan defaults per fill (taker fee, adverse slippage), not an account fee rate.',
      },
      series,
      requests,
    },
  };
}

async function httpGet(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const day = (text: string | undefined) =>
  text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const value = (flag: string) => args[args.indexOf(flag) + 1];
  const contracts = (value('--contracts') ?? '').split(',').filter(Boolean);
  const from = day(value('--from'));
  const to = day(value('--to'));
  const { dataset, provenance } = await fetchDataset({
    get: httpGet,
    now: Date.now,
    contracts,
    from,
    to,
    pause: () => new Promise((resolve) => setTimeout(resolve, 250)),
  });
  const name = `${provenance.setupWindow.from.slice(0, 10)}_${provenance.setupWindow.toExclusive.slice(0, 10)}_${contracts.join('-')}`;
  const bytes = `${JSON.stringify(dataset)}\n`;
  await writeFile(join(DATA_DIR, `${name}.json`), bytes, { flag: 'wx' });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const record = { ...provenance, dataFile: `${name}.json`, dataSha256: sha256 };
  await writeFile(
    join(DATA_DIR, `${name}.provenance.json`),
    JSON.stringify(record, null, 2) + '\n',
    {
      flag: 'wx',
    },
  );
  console.log(`Saved ${name}.json (${sha256}) and its provenance in ${DATA_DIR}/`);
  for (const s of provenance.series)
    console.log(
      `  ${s.symbol} ${s.interval}: ${s.received} of ${s.expected} rows, ${s.missing} missing`,
    );
}
