/**
 * Command for the post-impulse Short entry study (docs/POST_IMPULSE_SHORT_ENTRY.md).
 *
 *   fetch     save BTCUSDT 15m + 5m klines and funding from public fapi endpoints (no key)
 *   coverage  print gaps, duplicates, invalid rows and 15m-vs-5m mismatches
 *   dev       run the development period only
 *   freeze    record rule, code hash, data hashes and the development result (never overwrites)
 *   holdout   refuse unless the freeze still matches, then run the holdout once
 *
 * Data and results live in DATA_DIR, which is gitignored. Nothing reads an account or orders.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCandle } from './perpBreakoutScan';
import { BASE, klines, type RequestRecord } from './perpShortRetestFetch';
import {
  type Bars,
  coverageOf,
  coverageText,
  type Funding,
  RULE,
  PARAMS,
  reportText,
  study,
} from './postImpulseShort';

export const DATA_DIR = '.zerochart-market-data/post-impulse-short';
const SYMBOL = 'BTCUSDT';
const M5 = 300_000;
const M15 = 900_000;
const FETCH = {
  m15Start: Date.UTC(2019, 11, 30),
  m5Start: Date.UTC(2019, 11, 31),
  end: Date.UTC(2026, 11, 14),
};
const FILES = { m5: 'btcusdt-5m.csv', m15: 'btcusdt-15m.csv', funding: 'btcusdt-funding.csv' };
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    await sleep(300); // ≤ 200 requests/min at weight 10 stays under fapi's 2,400/min
    const res = await fetch(url);
    if (res.ok) return res.json();
    if (attempt >= 4 || (res.status !== 429 && res.status < 500))
      throw new Error(`HTTP ${res.status} for ${url}`);
    await sleep(5_000 * attempt);
  }
}

const csvRow = (r: unknown[]) => r.slice(0, 7).join(',');

async function fetchAll(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  for (const f of Object.values(FILES))
    if (existsSync(join(dir, f))) return `refused: ${join(dir, f)} exists`;
  const log: RequestRecord[] = [];
  const now = () => Date.now();
  const series = [];
  for (const [key, interval, start] of [
    ['m15', '15m', FETCH.m15Start],
    ['m5', '5m', FETCH.m5Start],
  ] as const) {
    const { rows, record } = await klines(get, now, log, SYMBOL, interval, {
      start,
      endClose: FETCH.end,
    });
    const text = `openTime,open,high,low,close,volume,closeTime\n${(rows as unknown[][]).map(csvRow).join('\n')}\n`;
    await writeFile(join(dir, FILES[key]), text, { flag: 'wx' });
    series.push({ ...record, file: FILES[key], sha256: sha(text) });
  }
  const funding: { fundingTime: number; fundingRate: string; markPrice: string }[] = [];
  for (let t = FETCH.m5Start; t < FETCH.end;) {
    const url = `${BASE}/fapi/v1/fundingRate?symbol=${SYMBOL}&startTime=${t}&endTime=${FETCH.end - 1}&limit=1000`;
    const requestedAt = new Date().toISOString();
    const page = (await get(url)) as typeof funding;
    log.push({ url, requestedAt, rows: page.length });
    if (!Array.isArray(page) || page.length === 0) break;
    funding.push(...page);
    t = page.at(-1)!.fundingTime + 1;
  }
  const fText = `fundingTime,fundingRate,markPrice\n${funding.map((f) => `${f.fundingTime},${f.fundingRate},${f.markPrice}`).join('\n')}\n`;
  await writeFile(join(dir, FILES.funding), fText, { flag: 'wx' });
  const provenance = {
    source: `${BASE} public endpoints, no key`,
    symbol: SYMBOL,
    fetchedAt: new Date().toISOString(),
    series,
    funding: { records: funding.length, file: FILES.funding, sha256: sha(fText) },
    requests: log,
  };
  await writeFile(join(dir, 'provenance.json'), JSON.stringify(provenance, null, 2), {
    flag: 'wx',
  });
  return `saved ${series.map((s) => `${s.interval} ${s.received}/${s.expected} (${s.missing} missing)`).join(', ')}, funding ${funding.length}; ${log.length} requests`;
}

/** Parse a kline CSV into dense arrays from its first open time; missing bars are NaN. */
export function loadBars(text: string, interval: number) {
  const lines = text.trim().split('\n').slice(1);
  let invalid = 0;
  let duplicates = 0;
  let zeroVolume = 0;
  const parsed: [number, number, number, number, number][] = [];
  for (const line of lines) {
    const c = line.split(',');
    const row = [Number(c[0]), c[1], c[2], c[3], c[4], c[5], Number(c[6])];
    if (!parseCandle(row, interval)) {
      invalid++;
      continue;
    }
    // Exchange-outage fills (O=H=L=C, no volume) are not tradable: treated as missing.
    if (Number(c[5]) === 0) {
      zeroVolume++;
      continue;
    }
    parsed.push([Number(c[0]), Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4])]);
  }
  parsed.sort((a, b) => a[0] - b[0]);
  const t0 = parsed[0]![0];
  const n = (parsed.at(-1)![0] - t0) / interval + 1;
  const bars: Bars = {
    t0,
    interval,
    open: new Float64Array(n).fill(Number.NaN),
    high: new Float64Array(n).fill(Number.NaN),
    low: new Float64Array(n).fill(Number.NaN),
    close: new Float64Array(n).fill(Number.NaN),
  };
  for (const [t, o, h, l, c] of parsed) {
    const i = (t - t0) / interval;
    if (!Number.isInteger(i)) {
      invalid++;
      continue;
    }
    if (!Number.isNaN(bars.open[i]!)) duplicates++;
    bars.open[i] = o;
    bars.high[i] = h;
    bars.low[i] = l;
    bars.close[i] = c;
  }
  return { bars, invalid, duplicates, zeroVolume };
}

export function loadFunding(text: string): Funding[] {
  return text
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split(','))
    .map(([t, r]) => ({ time: Math.floor(Number(t) / 60_000) * 60_000, rate: Number(r) }));
}

async function load(dir: string) {
  const raw = {
    m5: await readFile(join(dir, FILES.m5)),
    m15: await readFile(join(dir, FILES.m15)),
    funding: await readFile(join(dir, FILES.funding)),
  };
  const m5 = loadBars(raw.m5.toString('utf8'), M5);
  const m15 = loadBars(raw.m15.toString('utf8'), M15);
  return {
    m5,
    m15,
    funding: loadFunding(raw.funding.toString('utf8')),
    hashes: { m5: sha(raw.m5), m15: sha(raw.m15), funding: sha(raw.funding) },
  };
}

async function codeHash() {
  const files = ['./postImpulseShort.ts', './postImpulseShortRun.ts'];
  return sha(
    Buffer.concat(await Promise.all(files.map((f) => readFile(new URL(f, import.meta.url))))),
  );
}

export async function command(mode: string | undefined, dir = DATA_DIR): Promise<string> {
  if (mode === 'fetch') return fetchAll(dir);
  const d = await load(dir);
  const cov = coverageOf(d.m5, d.m15, d.funding);
  if (mode === 'coverage') return coverageText(cov);
  const protocolFile = join(dir, 'protocol.json');
  if (mode === 'dev') {
    const r = study(d.m5.bars, d.m15.bars, d.funding, 'development');
    await writeFile(join(dir, 'dev.result.json'), JSON.stringify(r, null, 2));
    return `${coverageText(cov)}\n\n${reportText(r)}`;
  }
  if (mode === 'freeze') {
    if (existsSync(protocolFile)) return `refused: ${protocolFile} exists`;
    const devResult = await readFile(join(dir, 'dev.result.json'));
    const protocol = {
      rule: RULE,
      params: PARAMS,
      codeSha256: await codeHash(),
      data: d.hashes,
      devResultSha256: sha(devResult),
      frozenAt: new Date().toISOString(),
    };
    await writeFile(protocolFile, JSON.stringify(protocol, null, 2), { flag: 'wx' });
    return `frozen: code ${protocol.codeSha256}\n${JSON.stringify(protocol, null, 2)}`;
  }
  if (mode === 'holdout') {
    if (!existsSync(protocolFile)) return 'refused: run freeze first';
    const p = JSON.parse(await readFile(protocolFile, 'utf8'));
    const code = await codeHash();
    const changed = [
      p.codeSha256 !== code && 'code',
      JSON.stringify(p.params) !== JSON.stringify(PARAMS) && 'params',
      JSON.stringify(p.data) !== JSON.stringify(d.hashes) && 'data',
    ].filter(Boolean);
    if (changed.length) return `refused: ${changed.join(', ')} changed since freeze`;
    const dev = study(d.m5.bars, d.m15.bars, d.funding, 'development');
    const r = study(d.m5.bars, d.m15.bars, d.funding, 'holdout', dev);
    await writeFile(join(dir, 'holdout.result.json'), JSON.stringify(r, null, 2));
    return `${coverageText(cov)}\n\n${reportText(r)}`;
  }
  return 'usage: npx tsx scripts/postImpulseShortRun.ts fetch|coverage|dev|freeze|holdout';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  command(process.argv[2]).then(
    (text) => {
      console.log(text);
      if (text.startsWith('refused') || text.startsWith('usage')) process.exitCode = 1;
    },
    (e) => {
      console.error(e);
      process.exitCode = 1;
    },
  );
}
