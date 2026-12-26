// The label contract, exercised on invented data only. No command loads this file, and B4 sets no
// target or stop distance.

export type Bar = { open: number; high: number; low: number };
export type Outcome = 'TARGET_FIRST' | 'STOP_FIRST' | 'TIMEOUT' | 'DATA_GAP';
type Label = { primary: Outcome; optimistic: Outcome; ambiguous: boolean };

const same = (outcome: Outcome): Label => ({
  primary: outcome,
  optimistic: outcome,
  ambiguous: false,
});

/** `primary` counts an ambiguous candle as the stop and `optimistic` as the target. */
export function label(
  eligible: boolean,
  side: 'LONG' | 'SHORT',
  bars: Bar[],
  target: number,
  stop: number,
): Label {
  if (!eligible) return same('DATA_GAP');
  const sign = side === 'LONG' ? 1 : -1;
  for (const bar of bars) {
    const best = side === 'LONG' ? bar.high : bar.low;
    const worst = side === 'LONG' ? bar.low : bar.high;
    const reached = (price: number) => sign * (price - target) >= 0;
    const stopped = (price: number) => sign * (price - stop) <= 0;
    if (stopped(bar.open)) return same('STOP_FIRST');
    if (reached(bar.open)) return same('TARGET_FIRST');
    if (reached(best) && stopped(worst))
      return { primary: 'STOP_FIRST', optimistic: 'TARGET_FIRST', ambiguous: true };
    if (stopped(worst)) return same('STOP_FIRST');
    if (reached(best)) return same('TARGET_FIRST');
  }
  return same('TIMEOUT');
}
