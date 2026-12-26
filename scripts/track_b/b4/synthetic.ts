import fs from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { canonical } from './control.ts';
import type { Host } from './control.ts';
import { runInner } from './cli.ts';
import type { CliHost } from './cli.ts';
import {
  INTERVAL_MS,
  LIMITS,
  PLAN_FILE,
  Refusal,
  SPEC_SHA256,
  SYMBOLS,
  TERMS,
  loadPlan,
  md5,
  monthEnd,
  monthStart,
  sha256,
} from './plan.ts';
import type { Plan, PlanEntry, SymbolName } from './plan.ts';

// Test support. Every price, volume and rate here is invented; only file names and sizes follow the
// plan. No command loads this file and TOOL-MANIFEST.sha256 does not list it.

export function random(seed: number) {
  let state = seed;
  return () => {
    state = Math.imul(state ^ (state >>> 15), state | 1) + 0x6d2b79f5;
    state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
    return ((state ^ (state >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// ---------------------------------------------------------------------------------------------
// ZIP files.

export type ZipOptions = { size?: number; method?: 0 | 8; mode?: number; flags?: number };

/** One member. With `size`, the file is padded to exactly that many bytes, inside its records. */
export function makeZip(name: string, content: Buffer, options: ZipOptions = {}): Buffer {
  const method = options.method ?? 8;
  let data = method === 8 ? deflateRawSync(content, { level: 9 }) : content;
  const fixed = 30 + 46 + 22 + 2 * name.length;
  let extra = Buffer.alloc(0);
  if (options.size !== undefined) {
    const padding = options.size - fixed - data.length;
    // Empty stored blocks take 5 bytes; a private extra field takes the rest.
    const rest = [0, 6, 7, 8, 4][((padding % 5) + 5) % 5]!;
    if (padding < rest) throw new Error(`synthetic ${name} is ${-padding} bytes too large`);
    if (rest) {
      extra = Buffer.alloc(rest);
      extra.writeUInt16LE(0x5342, 0);
      extra.writeUInt16LE(rest - 4, 2);
    }
    const blocks = Buffer.alloc(padding - rest);
    for (let at = 0; at < blocks.length; at += 5) blocks.writeUInt16LE(0xffff, at + 3);
    data = Buffer.concat([blocks, data]);
  }
  const crc = crc32(content);
  const common = (header: Buffer, at: number) => {
    header.writeUInt16LE(options.flags ?? 0, at);
    header.writeUInt16LE(method, at + 2);
    header.writeUInt32LE(crc, at + 8);
    header.writeUInt32LE(data.length, at + 12);
    header.writeUInt32LE(content.length, at + 16);
    header.writeUInt16LE(name.length, at + 20);
  };
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  common(local, 6);
  local.writeUInt16LE(extra.length, 28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x0314, 4);
  central.writeUInt16LE(20, 6);
  common(central, 8);
  central.writeUInt32LE(((options.mode ?? 0o100644) << 16) >>> 0, 38);
  const label = Buffer.from(name, 'latin1');
  const start = local.length + label.length + extra.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + label.length, 12);
  end.writeUInt32LE(start, 16);
  return Buffer.concat([local, label, extra, data, central, label, end]);
}

// ---------------------------------------------------------------------------------------------
// Rows. A candle holds integers: prices in 0.01, volume in 0.001, quote volume in 0.00001.

export type Candle = {
  open: number;
  prices: [number, number, number, number];
  volume: number;
  quote: number;
  count: number;
  takerVolume: number;
  takerQuote: number;
};
const fixed = (value: number, digits: number) => {
  const text = String(value).padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
};
export const CANDLE_HEADER =
  'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore';
export const FUNDING_HEADER = 'calc_time,funding_interval_hours,last_funding_rate';

export const candleRow = (candle: Candle, interval: number, traded = true) => {
  const prices = candle.prices.map((price) => fixed(price, 2)).join(',');
  const close = candle.open + interval - 1;
  return traded
    ? `${candle.open},${prices},${fixed(candle.volume, 3)},${close},${fixed(candle.quote, 5)},${candle.count},${fixed(candle.takerVolume, 3)},${fixed(candle.takerQuote, 5)},0`
    : `${candle.open},${prices},0,${close},0,60,0,0,0`;
};

export function minuteCandles(symbol: SymbolName, month: string, salt = 0): Candle[] {
  const next = random(Number(month.replace('-', '')) * 10 + SYMBOLS.indexOf(symbol) + salt * 1e7);
  const base = [10_000_000, 400_000, 20_000][SYMBOLS.indexOf(symbol)]!;
  const step = Math.ceil(base / 5_000);
  const grain = Math.max(1, Math.round(step / 100));
  const move = (size: number) => grain * Math.trunc(size / grain);
  const candles: Candle[] = [];
  let price = base;
  for (let open = monthStart(month); open < monthEnd(month); open += 60_000) {
    const start = price;
    // Pulled back to the base, so prices stay near it for the whole month.
    const pull = Math.round((base - price) / 500);
    price = Math.max(1, price + move(pull + (next() - 0.5) * 2 * step));
    const high = Math.max(start, price) + move(next() * step);
    const low = Math.max(1, Math.min(start, price) - move(next() * step));
    // Round lots keep the files compressible enough to be padded to the planned sizes.
    const volume = 10 * (1 + Math.floor(next() * 9_000));
    const quote = volume * price;
    const takerVolume = 10 * Math.floor((volume / 10) * next());
    candles.push({
      open,
      prices: [start, high, low, price],
      volume,
      quote,
      count: 1 + Math.floor(next() * 3_000),
      takerVolume,
      takerQuote: Math.min(quote, takerVolume * price),
    });
  }
  return candles;
}

export function aggregate(candles: Candle[], interval: number): Candle[] {
  const result: Candle[] = [];
  for (const candle of candles) {
    const open = candle.open - (candle.open % interval);
    const last = result.at(-1);
    if (last?.open !== open) {
      result.push({ ...candle, open, prices: [...candle.prices] });
      continue;
    }
    last.prices[1] = Math.max(last.prices[1], candle.prices[1]);
    last.prices[2] = Math.min(last.prices[2], candle.prices[2]);
    last.prices[3] = candle.prices[3];
    for (const field of ['volume', 'quote', 'count', 'takerVolume', 'takerQuote'] as const)
      last[field] += candle[field];
  }
  return result;
}

export function fundingRows(month: string): string[] {
  const next = random(Number(month.replace('-', '')));
  const rows: string[] = [];
  for (let at = monthStart(month); at < monthEnd(month); at += 8 * 3_600_000)
    rows.push(`${at + 3},8,0.0000${10 + Math.floor(next() * 90)}00`);
  return rows;
}

export const csv = (header: string, rows: string[]) =>
  Buffer.from(`${[header, ...rows].join('\n')}\n`, 'latin1');

/** The rows of one planned file, before any defect a test adds. */
export function rowsFor(file: PlanEntry, minutes: Candle[]): string[] {
  if (file.dataset === 'fundingRate') return fundingRows(file.month);
  const interval = INTERVAL_MS[file.interval!];
  if (file.dataset === 'klines')
    return aggregate(minutes, interval).map((candle) => candleRow(candle, interval));
  const shift = file.dataset === 'markPriceKlines' ? 1 : 2;
  return minutes.map((candle) =>
    candleRow(
      {
        ...candle,
        prices: candle.prices.map((price) => price + shift) as Candle['prices'],
      },
      interval,
      false,
    ),
  );
}

// ---------------------------------------------------------------------------------------------
// A synthetic archive: the plan's own keys, with invented bodies.

export const realPlanBytes = () => fs.readFileSync(path.join(import.meta.dirname, PLAN_FILE));

export function planFor(
  zips: (file: PlanEntry) => Buffer,
  put: (key: string, body: Buffer) => void,
) {
  const files = loadPlan(realPlanBytes()).files.map((file) => {
    const zip = zips(file);
    const sidecar = Buffer.from(`${sha256(zip)}  ${file.key.split('/').at(-1)}\n`);
    put(file.key, zip);
    put(`${file.key}.CHECKSUM`, sidecar);
    return {
      ...file,
      zip: { ...file.zip, bytes: zip.length, etag: md5(zip), lastModified: LAST_MODIFIED },
      checksum: {
        ...file.checksum,
        bytes: sidecar.length,
        etag: md5(sidecar),
        lastModified: LAST_MODIFIED,
      },
    };
  });
  const bytes = Buffer.from(canonical({ schemaVersion: 'synthetic', files }));
  return { bytes, plan: loadPlan(bytes, sha256(bytes)) };
}

/** 399 tiny files that differ from one another; enough for every acquisition test. */
export function smallArchive() {
  const bodies = new Map<string, Buffer>();
  const { plan } = planFor(
    (file) => makeZip(file.member, csv(CANDLE_HEADER, [file.key])),
    (key, body) => bodies.set(key, body),
  );
  return { plan, bodies };
}

export const LAST_MODIFIED = 'Tue, 02 Dec 2026 09:00:00 GMT';
export const response = (
  body: Buffer,
  init: { status?: number; headers?: Record<string, string> } = {},
) =>
  new Response(new Uint8Array(body), {
    status: init.status ?? 200,
    headers: {
      'content-length': String(body.length),
      etag: `"${md5(body)}"`,
      'last-modified': LAST_MODIFIED,
      ...init.headers,
    },
  });

// ---------------------------------------------------------------------------------------------
// Owner records for tests. They say so, and are never written outside a temporary folder.

export const UUID = '00000000-0000-4000-8000-00000000B4B4';
export const TOOL = {
  commit: 'c'.repeat(39) + '1',
  manifestSha256: sha256('synthetic manifest'),
  nodeSha256: sha256('synthetic node'),
  nodeVersion: 'v24.24.0',
};
const at = (ms: number) => new Date(ms).toISOString();

export function ownerRecords(
  now: number,
  planSha256: string,
  bound: { uuid?: string; tool?: Omit<typeof TOOL, 'nodeVersion'>; nonce?: string } = {},
) {
  const { commit, manifestSha256, nodeSha256 } = bound.tool ?? TOOL;
  const uuid = bound.uuid ?? UUID;
  const document = (title: string, digest: string) => ({
    title,
    version: 'synthetic',
    url: 'https://example.test/synthetic',
    retrievedAt: at(now),
    sha256: digest,
  });
  const terms = {
    schemaVersion: 'b4-terms-acceptance-v3',
    documents: [
      document('Binance Vision Dataset Terms', TERMS.sha256),
      document('Binance Terms of Use', sha256('synthetic terms of use')),
      document('CC BY-NC-SA 4.0', sha256('synthetic licence')),
    ],
    use: 'personal-non-commercial-research',
    aiProcessing: 'none',
    acceptedBy: 'synthetic test',
    acceptedAt: at(now),
    statement: 'synthetic test record, not an acceptance',
    attestation: 'unsigned-statement',
  };
  const environment = {
    schemaVersion: 'b4-environment-attestation-v1',
    volumeUuid: uuid,
    checkedAt: at(now),
    checkedBy: 'synthetic test',
    checks: {
      encryptedVolume: 'verified',
      fileVault: 'verified',
      spotlightOff: 'verified',
      backupCanaryAbsent: 'verified',
      cloudFoldersExcluded: 'verified',
      timeMachineExcluded: 'verified',
      separateAccountWithoutAiTools: 'verified',
    } as Record<string, string>,
    attestation: 'unsigned-statement',
  };
  const common = {
    planSha256,
    termsAcceptanceSha256: sha256(JSON.stringify(terms)),
    toolCommit: commit,
    toolManifestSha256: manifestSha256,
    nodeSha256,
    notBefore: at(now),
    authorizedBy: 'synthetic test',
    attestation: 'unsigned-statement',
  };
  const download = {
    ...common,
    schemaVersion: 'b4-download-authorization-v3',
    purpose: 'download-399-file-plan',
    specSha256: SPEC_SHA256,
    otherTermsConfirmedUnchangedAt: at(now),
    vaultUuid: uuid,
    maxRequests: LIMITS.requests,
    maxBodyBytes: LIMITS.bodyBytes,
    expiresAt: at(now + 72 * 3_600_000),
    nonce: bound.nonce ?? sha256('synthetic nonce'),
  };
  const upstream = (acquisitionId: string) => ({
    ...common,
    schemaVersion: 'b4-upstream-check-authorization-v1',
    purpose: 'head-only-upstream-check',
    method: 'HEAD',
    acquisitionId,
    maxRequests: LIMITS.headRequests,
    maxBodyBytes: 0,
    expiresAt: at(now + 24 * 3_600_000),
    nonce: sha256('synthetic head nonce'),
  });
  const acceptance = (ids: Record<string, unknown>) => ({
    schemaVersion: 'b4-dataset-acceptance-v1',
    specSha256: SPEC_SHA256,
    decision: 'ACCEPTED',
    evidenceClass: 'development-only',
    acknowledgedWarnings: 0,
    acceptedBy: 'synthetic test',
    acceptedAt: at(now),
    statement: 'synthetic test record',
    attestation: 'unsigned-statement',
    ...ids,
  });
  return { terms, environment, download, upstream, acceptance };
}

export const writeRecord = (host: Pick<Host, 'controlDir'>, name: string, value: unknown) =>
  fs.writeFileSync(path.join(host.controlDir, `${name}.json`), JSON.stringify(value));

// The pinned terms text is not in the repository, so tests pin an invented one. acquire.test.ts reads
// the real digest from plan.ts itself.
export const SYNTHETIC_TERMS = Buffer.alloc(TERMS.bytes, 'synthetic terms ');
Object.assign(TERMS, { sha256: sha256(SYNTHETIC_TERMS) });

/** A host in a temporary folder, with a manual clock and a synthetic archive behind `fetch`. */
export function testHost(root: string, archive: { plan: Plan; bodies: Map<string, Buffer> }) {
  const [controlDir, vaultDir] = ['control', 'vault'].map((name) => path.join(root, name));
  for (const dir of [controlDir!, vaultDir!]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const clock = { now: Date.UTC(2027, 0, 1) };
  const requests: { method: string; url: string }[] = [];
  const host: CliHost = {
    now: () => clock.now,
    async sleep(ms) {
      clock.now += ms;
    },
    pid: 4242,
    ppid: () => 4242,
    pidAlive: () => false,
    bootId: () => 'synthetic-boot',
    controlDir: controlDir!,
    vaultDir: vaultDir!,
    freeBytes: () => 50_000_000_000,
    volume: () => ({ uuid: UUID }),
    tool: () => TOOL,
    async fetch(input, init) {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      const body =
        url === TERMS.url ? SYNTHETIC_TERMS : archive.bodies.get(url.split('.vision/')[1]!);
      if (!body) return new Response(null, { status: 404 });
      return method === 'HEAD'
        ? new Response(null, { headers: response(body).headers })
        : response(body);
    },
    plan: () => archive.plan,
    /** The inner command, in this process. cli.test.ts and the rehearsal use the real sandbox. */
    sandbox(command, _writable, ticket) {
      try {
        return JSON.stringify(runInner(command, { ...host, ticket: () => ticket }));
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return JSON.stringify({ result: 'refused', code: error.code });
      }
    },
    ticket: () => '',
    offline: async () => undefined,
  };
  return { host, clock, requests };
}

/** Everything a download needs, written as a test's owner would. */
export function prepare(root: string, archive: { plan: Plan; bodies: Map<string, Buffer> }) {
  const test = testHost(root, archive);
  const records = ownerRecords(test.clock.now, archive.plan.sha256);
  writeRecord(test.host, 'terms-acceptance', records.terms);
  writeRecord(test.host, 'environment-attestation', records.environment);
  writeRecord(test.host, 'download-authorization', records.download);
  return { ...test, records };
}
