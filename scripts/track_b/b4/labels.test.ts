import { describe, expect, it } from 'vitest';
import { label } from './labels.ts';
import type { Bar } from './labels.ts';

const quiet: Bar = { open: 100, high: 101, low: 99 };
const long = (...bars: Bar[]) => label(true, 'LONG', bars, 110, 90);
const short = (...bars: Bar[]) => label(true, 'SHORT', bars, 90, 110);
const outcome = (value: string) => ({ primary: value, optimistic: value, ambiguous: false });
const ambiguous = { primary: 'STOP_FIRST', optimistic: 'TARGET_FIRST', ambiguous: true };

describe('T15 labels', () => {
  it.each([
    ['target', { open: 100, high: 110, low: 99 }, 'TARGET_FIRST', 'STOP_FIRST'],
    ['stop', { open: 100, high: 101, low: 90 }, 'STOP_FIRST', 'TARGET_FIRST'],
    ['open above', { open: 111, high: 120, low: 80 }, 'TARGET_FIRST', 'STOP_FIRST'],
    ['open below', { open: 89, high: 120, low: 80 }, 'STOP_FIRST', 'TARGET_FIRST'],
    ['just inside', { open: 100, high: 109.99, low: 90.01 }, 'TIMEOUT', 'TIMEOUT'],
  ])('%s, for a Long and its mirror', (_, bar, forLong, forShort) => {
    expect(long(quiet, bar)).toEqual(outcome(forLong));
    expect(short(quiet, bar)).toEqual(outcome(forShort));
  });

  it('counts a candle that reaches both as the stop, and reports both bounds', () => {
    const both = { open: 100, high: 110, low: 90 };
    expect(long(quiet, both)).toEqual(ambiguous);
    expect(short(quiet, both)).toEqual(ambiguous);
  });

  it('takes the first candle that decides', () => {
    expect(long({ ...quiet, high: 110 }, { ...quiet, low: 80 })).toEqual(outcome('TARGET_FIRST'));
    expect(long()).toEqual(outcome('TIMEOUT'));
  });

  it('T28 is a data gap whenever the decision is ineligible, whatever was reached', () => {
    for (const bars of [[], [{ ...quiet, high: 200 }], [{ ...quiet, low: 1 }]])
      expect(label(false, 'LONG', bars, 110, 90)).toEqual(outcome('DATA_GAP'));
  });
});
