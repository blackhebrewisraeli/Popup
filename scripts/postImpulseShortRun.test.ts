// @vitest-environment node

import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { decide, M5, M15, type PairStats, type Slice, type StudyResult } from './postImpulseShort';
import { postHoc } from './postImpulseShortPostHoc';
import { command, loadBars, loadFunding } from './postImpulseShortRun';

/**
 * SYNTHETIC data only, written under a temporary directory. Nothing reads the real klines, the
 * archived results or the network. The frozen runner and the post-hoc script run unchanged on
 * three impulse blocks before the 2024-01-01 split (development) and three after it (holdout).
 */
type Q = [number, number, number, number];
const T0 = Date.UTC(2023, 11, 15);
const FLAT: Q = [100, 100.1, 99.9, 100];
const flat = (p: number): Q => [p, p, p, p];
/** 360 flat bars, the impulse to 102, a confirmed pullback to 101.2, then the A, B, C triggers. */
const BLOCK: Q[] = [
  ...Array<Q>(360).fill(FLAT),
  [100, 100.5, 100, 100.5],
  [100.5, 101, 100.5, 101],
  [101, 101.5, 101, 101.5],
  [101.5, 102, 101.5, 101.9],
  [101.9, 101.95, 101.6, 101.7],
  [101.7, 101.7, 101.2, 101.3],
  [101.3, 101.5, 101.3, 101.4],
  [101.4, 101.5, 101.35, 101.45],
  [101.45, 101.5, 101.4, 101.45],
  [101.45, 101.85, 101.4, 101.6],
  [101.6, 101.6, 101.0, 101.1],
  [101.1, 101.25, 101.0, 101.05],
  ...Array<Q>(528).fill(flat(100.5)),
];
const HOLDOUT_START = (Date.UTC(2024, 0, 2) - T0) / M5;
const SERIES: Q[] = [...BLOCK, ...BLOCK, ...BLOCK];
while (SERIES.length < HOLDOUT_START) SERIES.push(FLAT);
SERIES.push(...BLOCK, ...BLOCK, ...BLOCK);

function agg15(list: Q[]): Q[] {
  const out: Q[] = [];
  for (let i = 0; i + 2 < list.length; i += 3) {
    const g = list.slice(i, i + 3);
    out.push([
      g[0]![0],
      Math.max(...g.map((q) => q[1])),
      Math.min(...g.map((q) => q[2])),
      g[2]![3],
    ]);
  }
  return out;
}
const HEADER = 'openTime,open,high,low,close,volume,closeTime';
function rows(list: Q[], interval: number): string[] {
  return list.map((q, i) => {
    const t = T0 + i * interval;
    return [t, ...q, 1, t + interval - 1].join(',');
  });
}
/** 5m CSV with one zero-volume bar, one malformed row and one duplicate, all in flat filler. */
function m5Csv(): string {
  const r = rows(SERIES, M5);
  const z = 4000;
  r[z] = r[z]!.replace(/,1,(\d+)$/, ',0,$1');
  r[4100] = r[4100]!.replace(/(\d+)$/, (c) => String(Number(c) + 1));
  r.push(r[4200]!);
  return `${HEADER}\n${r.join('\n')}\n`;
}
function fundingCsv(): string {
  const out = ['fundingTime,fundingRate,markPrice'];
  const end = T0 + SERIES.length * M5;
  for (let t = T0; t < end; t += 8 * 3_600_000)
    if (t !== T0 + 48 * 3_600_000) out.push(`${t},0.0001,100`);
  return `${out.join('\n')}\n`;
}
async function writeData(dir: string) {
  await writeFile(join(dir, 'btcusdt-5m.csv'), m5Csv());
  await writeFile(
    join(dir, 'btcusdt-15m.csv'),
    `${HEADER}\n${rows(agg15(SERIES), M15).join('\n')}\n`,
  );
  await writeFile(join(dir, 'btcusdt-funding.csv'), fundingCsv());
}
const json = async (dir: string, f: string): Promise<StudyResult> =>
  JSON.parse(await readFile(join(dir, f), 'utf8'));

describe('post-impulse Short runner and post-hoc script (synthetic)', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'post-impulse-'));
    await writeData(dir);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('loads bars and funding, treating zero-volume, malformed and duplicate rows as reported', async () => {
    const loaded = loadBars(await readFile(join(dir, 'btcusdt-5m.csv'), 'utf8'), M5);
    expect(loaded).toMatchObject({ invalid: 1, duplicates: 1, zeroVolume: 1 });
    expect(loaded.bars.open.length).toBe(SERIES.length);
    expect(Number.isNaN(loaded.bars.open[4000]!)).toBe(true);
    const funding = loadFunding('fundingTime,fundingRate,markPrice\n1700000000123,0.0002,1\n');
    expect(funding).toEqual([{ time: 1_699_999_980_000, rate: 0.0002 }]);
  });

  it('reports coverage and refuses a holdout before any freeze', async () => {
    const text = await command('coverage', dir);
    expect(text).toContain('zero-volume bars treated as missing 1');
    expect(text).toContain('gaps: ');
    expect(text).toContain('intervals > 8 h 1');
    expect(await command('holdout', dir)).toBe('refused: run freeze first');
    expect(await command(undefined, dir)).toMatch(/^usage:/);
  });

  it('runs development, freezes once, then runs the holdout with the frozen decision', async () => {
    const devText = await command('dev', dir);
    expect(devText).toContain('development');
    const dev = await json(dir, 'dev.result.json');
    expect(dev.armedEligible).toBe(3);
    expect(dev.events.map((e) => e.signal)).toHaveLength(3);

    const frozen = await command('freeze', dir);
    expect(frozen).toMatch(/^frozen: code [0-9a-f]{64}/);
    const protocol = JSON.parse(await readFile(join(dir, 'protocol.json'), 'utf8'));
    const devBytes = await readFile(join(dir, 'dev.result.json'));
    expect(protocol.devResultSha256).toBe(createHash('sha256').update(devBytes).digest('hex'));
    expect(await command('freeze', dir)).toMatch(/^refused: .*protocol\.json exists$/);

    const holdoutText = await command('holdout', dir);
    expect(holdoutText).toContain('B vs A: INCONCLUSIVE');
    expect(holdoutText).toContain('C vs A: INCONCLUSIVE');
    const holdout = await json(dir, 'holdout.result.json');
    expect(holdout.armedEligible).toBe(3);
    expect(holdout.verdicts?.[0]?.reasons[0]).toMatch(/^thin: A 3, B 3 trades/);
  });

  it('reproduces the archived holdout, then reports a window and its POST-HOC sensitivity', async () => {
    const holdout = await json(dir, 'holdout.result.json');
    const second = Date.parse(holdout.events[1]!.detect);
    const { identical, text } = await postHoc({
      dataDir: dir,
      archiveDir: dir,
      windows: {
        test: [[second - 3_600_000, second + 3_600_000]],
        empty: [[Date.UTC(2025, 0, 1), Date.UTC(2025, 0, 2)]],
      },
    });
    expect(identical).toBe(true);
    expect(text).toMatch(/^Reconstruction of the archived holdout \(3 events\): IDENTICAL/);
    expect(text).toContain('A in the holdout: 3 trades');
    expect(text).toContain('holdout events overlapping: 1\n  #1 detect');
    expect(text).toContain('POST-HOC holdout without them: 2 events');
    expect(text).toContain('POST-HOC decision C vs A: INCONCLUSIVE');
    expect(text).toContain(
      'Invo window empty: 2025-01-01T00:00Z → 2025-01-02T00:00Z; holdout events overlapping: 0',
    );
  });

  it('stops at DIFFERS when the archive does not match the reconstruction', async () => {
    const archive = await mkdtemp(join(tmpdir(), 'post-impulse-archive-'));
    try {
      await cp(join(dir, 'dev.result.json'), join(archive, 'dev.result.json'));
      const holdout = await json(dir, 'holdout.result.json');
      holdout.primary.variants.A.triggers += 1;
      await writeFile(join(archive, 'holdout.result.json'), JSON.stringify(holdout));
      const { identical, text } = await postHoc({ dataDir: dir, archiveDir: archive });
      expect(identical).toBe(false);
      expect(text).toBe('Reconstruction of the archived holdout (3 events): DIFFERS');
    } finally {
      await rm(archive, { recursive: true, force: true });
    }
  });

  it('refuses the holdout once the data no longer matches the freeze', async () => {
    await writeFile(join(dir, 'btcusdt-funding.csv'), `${fundingCsv()}${T0 + 1},0.0001,100\n`);
    expect(await command('holdout', dir)).toBe('refused: data changed since freeze');
  });
});

describe('post-impulse Short fetch (stubbed network)', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'post-impulse-fetch-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));
  afterEach(() => vi.unstubAllGlobals());

  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

  it('saves klines, funding and provenance, then refuses to overwrite them', async () => {
    let page15 = 0;
    let pageFunding = 0;
    const fetch = vi.fn(async (url: string) => {
      if (url.includes('interval=15m') && page15++ === 0) {
        const t = Date.UTC(2019, 11, 30);
        return ok([
          [t, '1', '1', '1', '1', '1', t + M15 - 1],
          [t + M15, '1', '1', '1', '1', '1', t + 2 * M15 - 1],
        ]);
      }
      if (url.includes('fundingRate') && pageFunding++ === 0)
        return ok([{ fundingTime: Date.UTC(2020, 0, 1), fundingRate: '0.0001', markPrice: '1' }]);
      return ok([]);
    });
    vi.stubGlobal('fetch', fetch);
    const text = await command('fetch', dir);
    expect(text).toMatch(
      /^saved 15m 2\/\d+ \(\d+ missing\), 5m 0\/\d+ \(\d+ missing\), funding 1; 5 requests$/,
    );
    expect(fetch).toHaveBeenCalledTimes(5);
    const provenance = JSON.parse(await readFile(join(dir, 'provenance.json'), 'utf8'));
    expect(provenance.requests).toHaveLength(5);
    expect(await readFile(join(dir, 'btcusdt-funding.csv'), 'utf8')).toContain(',0.0001,1');
    expect(await command('fetch', dir)).toMatch(/^refused: .*btcusdt-5m\.csv exists$/);
  }, 10_000);

  it('stops on a client error without retrying', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'post-impulse-fetch-error-'));
    try {
      const fetch = vi.fn(async () => ({ ok: false, status: 400, json: async () => null }));
      vi.stubGlobal('fetch', fetch);
      await expect(command('fetch', empty)).rejects.toThrow(/^HTTP 400 for /);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('frozen decision rule', () => {
  const iv = (mean: number, lo975 = mean) => ({
    n: 40,
    mean,
    lo95: lo975,
    hi95: mean,
    lo975,
    hi975: mean,
  });
  const variant = (triggers: number, perEvent: number, perTrade: number) => ({
    triggers,
    perEvent: iv(perEvent),
    perTrade: iv(perTrade),
  });
  const slice = (b: { pair: [number, number] }, c: { pair: [number, number] }, triggers = 40) =>
    ({
      events: 100,
      variants: {
        A: variant(40, -0.001, -0.002),
        B: variant(triggers, 0.001, 0.003),
        C: variant(triggers, -0.0005, -0.003),
      },
      pairs: { 'B-A': { perEvent: iv(...b.pair) }, 'C-A': { perEvent: iv(...c.pair) } },
    }) as unknown as Slice;
  const devPairs = {
    'B-A': { perEvent: iv(0.001) },
    'C-A': { perEvent: iv(0.001) },
  } as unknown as Record<string, PairStats>;

  it('warrants validation only when every criterion holds; otherwise not supported or inconclusive', () => {
    const [b, c] = decide(slice({ pair: [0.002, 0.0005] }, { pair: [-0.001, -0.002] }), devPairs);
    expect(b).toMatchObject({ variant: 'B', verdict: 'WARRANTS FURTHER VALIDATION' });
    expect(c).toMatchObject({ variant: 'C', verdict: 'NOT SUPPORTED' });
    const [b2] = decide(slice({ pair: [0.002, -0.001] }, { pair: [0, 0] }), devPairs);
    expect(b2).toMatchObject({ verdict: 'INCONCLUSIVE' });
    expect(b2!.reasons[0]).toBe('NOT met: paired B−A per event > 0 with 97.5% CI above 0');
    const [thin] = decide(slice({ pair: [0.002, 0.0005] }, { pair: [0, 0] }, 29), devPairs);
    expect(thin).toMatchObject({ verdict: 'INCONCLUSIVE' });
    expect(thin!.reasons[0]).toBe('thin: A 40, B 29 trades (< 30)');
  });
});
