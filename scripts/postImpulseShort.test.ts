import { describe, expect, it } from 'vitest';
import {
  type Bars,
  clusterMean,
  detectEvents,
  M5,
  M15,
  PARAMS,
  periodOf,
  trade,
} from './postImpulseShort';

// SYNTHETIC fixtures only. 360 flat 5m bars (ATR 0.2), then a 2.1-point impulse to 102,
// a pullback to 101.2 confirmed by three higher lows, and the three variant triggers.
type Q = [number, number, number, number];
const T0 = Date.UTC(2021, 0, 1);
const FLAT: Q = [100, 100.1, 99.9, 100];
const RISE: Q[] = [
  [100, 100.5, 100, 100.5], // 360
  [100.5, 101, 100.5, 101], // 361
  [101, 101.5, 101, 101.5], // 362 — detection at its close (a 15m close)
  [101.5, 102, 101.5, 101.9], // 363 new high H = 102
  [101.9, 101.95, 101.6, 101.7], // 364
  [101.7, 101.7, 101.2, 101.3], // 365 PL = 101.2
  [101.3, 101.5, 101.3, 101.4], // 366
  [101.4, 101.5, 101.35, 101.45], // 367
  [101.45, 101.5, 101.4, 101.45], // 368 third higher low → armed at its close
];

function bars(list: Q[], interval: number): Bars {
  const col = (k: number) => Float64Array.from(list.map((q) => q[k]));
  return { t0: T0, interval, open: col(0), high: col(1), low: col(2), close: col(3) };
}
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
function scenario(after: Q[], tail: Q, total = 600) {
  const list = [...Array(360).fill(FLAT), ...RISE, ...after];
  while (list.length < total) list.push(tail);
  return { m5: bars(list, M5), m15: bars(agg15(list), M15) };
}
const at = (i: number) => T0 + i * M5;
const flat = (p: number): Q => [p, p, p, p];

describe('post-impulse short entry (synthetic)', () => {
  const full = scenario(
    [
      [101.45, 101.85, 101.4, 101.6], // 369 A: high ≥ zone 101.8
      [101.6, 101.6, 101.0, 101.1], // 370 B: close < 101.2
      [101.1, 101.25, 101.0, 101.05], // 371 C: high ≥ 101.2, close < 101.2
    ],
    flat(100.5),
  );

  it('arms at the confirmation close and signals A, B, C on the expected bars', () => {
    const ev = detectEvents(full.m5, full.m15, T0, at(600))[0]!;
    expect(ev.status).toBe('ARMED');
    expect(ev.detectT).toBe(at(363));
    expect(ev.armT).toBe(at(369));
    expect(ev.H).toBe(102);
    expect(ev.PL).toBe(101.2);
    expect(ev.zone).toBeCloseTo(101.8, 12);
    expect(ev.atr).toBeCloseTo(0.2, 12);
    expect(ev.signal).toEqual({ A: 369, B: 370, C: 371 });
    expect(ev.cOutcome).toBe('signal');
    expect(ev.resumeAfter).toBe(368 + PARAMS.blockBars);
  });

  it('enters at the next open, exits 6 h later, charges costs and credits funding', () => {
    const funding = [{ time: at(400), rate: 0.0001 }];
    const cost = { feeBps: 5, slipBps: 2 };
    const a = trade(full.m5, funding, 369, 0.2, cost, false);
    expect(a.entryT).toBe(at(370));
    expect(a.exitT).toBe(at(370 + 72));
    const E = 101.6 * 0.9998;
    const X = 100.5 * 1.0002;
    expect(a.net).toBeCloseTo((E - X) / E - 0.0005 * (1 + X / E) + (0.0001 * 100.5) / E, 12);
    expect(a.mae).toBe(0);
    expect(a.mfe).toBeCloseTo(1 - 100.5 / 101.6, 12);
    const c = trade(full.m5, funding, 371, 0.2, cost, false);
    expect(c.entry).toBe(100.5);
    expect(c.net).toBeCloseTo(
      (100.5 * 0.9998 - 100.5 * 1.0002) / (100.5 * 0.9998) -
        0.0005 * (1 + 1.0002 / 0.9998) +
        0.0001 / 0.9998,
      12,
    );
    // funding at exactly the exit time counts; after it, it does not
    expect(
      trade(full.m5, [{ time: at(442), rate: 0.001 }], 369, 0.2, cost, false).funding,
    ).toBeGreaterThan(0);
    expect(trade(full.m5, [{ time: at(443), rate: 0.001 }], 369, 0.2, cost, false).funding).toBe(0);
  });

  it('a close above H invalidates after A touches; the common stop exits at the stop', () => {
    const s = scenario(
      [
        [101.45, 102.3, 101.4, 102.2],
        [102.2, 102.8, 102.2, 102.7],
      ],
      flat(102.7),
    );
    const ev = detectEvents(s.m5, s.m15, T0, at(600))[0]!;
    expect(ev.signal).toEqual({ A: 369 });
    expect(ev.cOutcome).toBe('invalidated');
    expect(ev.resumeAfter).toBe(369);
    const t = trade(s.m5, [], 369, 0.2, { feeBps: 0, slipBps: 0 }, true);
    expect(t.stopped).toBe(true);
    expect(t.exit).toBeCloseTo(102.6, 12);
    expect(t.net).toBeCloseTo((102.2 - 102.6) / 102.2, 12);
  });

  it('a missing bar in the horizon is DATA_GAP; a shallow pullback times out', () => {
    const gap = scenario([], flat(100.5));
    gap.m5.open[400] = Number.NaN;
    expect(detectEvents(gap.m5, gap.m15, T0, at(600))[0]!.status).toBe('DATA_GAP');
    const shallow = scenario([], [101.9, 101.95, 101.85, 101.9]);
    // RISE ends with the pullback; replace it with a shallow one
    for (let i = 364; i < 600; i++) {
      shallow.m5.open[i] = 101.9;
      shallow.m5.high[i] = 101.95;
      shallow.m5.low[i] = 101.85;
      shallow.m5.close[i] = 101.9;
    }
    const ev = detectEvents(shallow.m5, shallow.m15, T0, at(600))[0]!;
    expect(ev.status).toBe('NO_PULLBACK');
    expect(ev.resumeAfter).toBe(362 + PARAMS.armTimeoutBars);
  });

  it('periods follow detection and horizon end; the Invo window is excluded', () => {
    const ev = (d: string, armMin = 30) => ({
      status: 'ARMED' as const,
      detectT: Date.parse(d),
      armT: Date.parse(d) + armMin * 60_000,
      atr: 1,
      L: 1,
      resumeAfter: 0,
    });
    expect(periodOf(ev('2023-06-01T00:00:00Z'))).toBe('development');
    expect(periodOf(ev('2023-12-31T12:00:00Z'))).toBe('embargoed');
    expect(periodOf(ev('2024-01-01T00:00:00Z'))).toBe('holdout');
    expect(periodOf(ev('2026-11-27T12:00:00Z'))).toBe('excluded');
    expect(periodOf(ev('2026-12-13T12:00:00Z'))).toBe('beyond');
  });

  it('cluster bootstrap: mean is the plain mean, interval brackets it, draws are seeded', () => {
    const items = Array.from({ length: 60 }, (_, i) => ({
      month: `m${i % 12}`,
      value: (i % 7) - 3,
    }));
    const a = clusterMean(items);
    expect(a.mean).toBeCloseTo(items.reduce((s, x) => s + x.value, 0) / 60, 12);
    expect(a.lo95).toBeLessThanOrEqual(a.mean);
    expect(a.hi95).toBeGreaterThanOrEqual(a.mean);
    expect(a.lo975).toBeLessThanOrEqual(a.lo95);
    expect(clusterMean(items)).toEqual(a);
  });
});
