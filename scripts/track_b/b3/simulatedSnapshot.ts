import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { captureBtcusdtLiveSnapshot } from '../b2/binanceLiveCapture.ts';
import { clock, simulated, T0 } from '../b2/simulatedBinance.ts';
import { INTERVALS } from '../ws05/analysis.ts';

// Test-only. Snapshots written by B2's own capture code from invented responses, so B3 is tested
// against the contract B2 really produces. B2 labels them `simulated`. Nothing here is market data.

export const STARTED_AT = '2030-01-01T00:02:00.000Z';
export const OBSERVED = T0 + 1_000;

/** Invented rows whose price moves by `slope` a bar and whose last bar trades `lastVolume`. */
function series(interval: number, slope: number, lastVolume: string) {
  const first = (Math.floor(T0 / interval) - 21) * interval;
  return Array.from({ length: 21 }, (_, i) => {
    const open = first + i * interval;
    const price = 50_000 + slope * i;
    const range = 10 + i;
    return [
      open,
      `${price}.0`,
      `${price + range}.5`,
      `${price - range}.5`,
      `${price + 5}.0`,
      '12.5',
      open + interval - 1,
      i === 20 ? lastVolume : '625000.0',
      100,
      '6.0',
      '300000.0',
      '0',
    ];
  });
}

export const VARIED = {
  '15m': { body: series(INTERVALS['15m'], 100, '1250000.0') },
  '1h': { body: series(INTERVALS['1h'], -100, '312500.0') },
  '4h': { body: series(INTERVALS['4h'], 0, '625000.0') },
  '1d': { body: series(INTERVALS['1D'], 250, '0') },
};

export const capture = (override: Parameters<typeof simulated>[0] = {}) =>
  captureBtcusdtLiveSnapshot({
    fetch: simulated(override),
    provenance: {
      releaseCommit: 'a'.repeat(40),
      manifestSha256: 'b'.repeat(64),
      hostIdSha256: 'c'.repeat(64),
      authorizationNonce: 'd'.repeat(32),
      nodeVersion: 'v24.0.0',
      startedAt: STARTED_AT,
    },
    monotonicNow: clock(),
  });

/** A snapshot with its digest recomputed, as anyone could after editing it. */
export async function reseal(snapshot: object) {
  const { snapshotSha256: _, ...content } = snapshot as Record<string, unknown>;
  return { ...content, snapshotSha256: await webSha256(stableSerialize(content)) };
}
