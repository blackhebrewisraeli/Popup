import { describe, expect, it } from 'vitest';
import { analyzeSnapshot, INTERVALS, SCHEMA_VERSION } from './analysis.ts';

const time = 1_893_456_120_000;
const provenance = {
  source: 'synthetic' as const,
  fixture: 'generated-in-test',
  generator: 'arithmetic-test-series-v1',
  sha256: '0'.repeat(64),
};
const fixture = (slope = 0) => ({
  schemaVersion: SCHEMA_VERSION,
  source: 'synthetic',
  observationTime: time,
  contract: {
    symbol: 'TESTUSDT',
    baseAsset: 'TEST',
    quoteAsset: 'USDT',
    marginAsset: 'USDT',
    market: 'USD-M',
    contractType: 'PERPETUAL',
    assetClass: 'CRYPTO',
  },
  liquidity: {
    bid: '1999',
    ask: '2001',
    quoteVolume24h: '20000000',
    quoteTime: time - 15000,
    tickerTime: time - 60000,
  },
  candles: Object.fromEntries(
    Object.entries(INTERVALS).map(([key, interval]) => {
      const boundary = Math.floor(time / interval) * interval;
      return [
        key,
        Array.from({ length: 21 }, (_, i) => {
          const price = 2000 + slope * i;
          return {
            timestamp: boundary - (21 - i) * interval,
            closeTime: boundary - (20 - i) * interval - 1,
            open: price,
            close: price,
            high: price + 2,
            low: price - 2,
            baseVolume: 1,
            quoteVolume: 5,
          };
        }),
      ];
    }),
  ),
});
type Fixture = ReturnType<typeof fixture>;
type Candle = Fixture['candles'][string][number];
const run = (snapshot: unknown) => analyzeSnapshot(snapshot, provenance);
const frame = (snapshot: Fixture) => run(snapshot).timeframes!['15m']!;
const rows = (s: Fixture) => s.candles['15m']!;
const codes = (s: Fixture) => frame(s).diagnostics.map(({ code }) => code);
const book = (s: Fixture) => run(s).liquidity!;

describe('descriptive observations', () => {
  it.each([
    [1, 'bullish'],
    [-1, 'bearish'],
    [0, 'neutral'],
  ] as const)('classifies slope %s', (slope, trend) => {
    const result = run(fixture(slope));
    expect(result.trend).toBe(trend);
    expect(result.outcome).toBe('ok');
    expect(Object.values(result.timeframes!).map((tf) => tf.trend)).toEqual(Array(4).fill(trend));
  });
  it.each([
    [0.2, 0.1, 0.1, 'neutral'],
    [0.05, 0.1, 0.1, 'neutral'],
    [0.2, 0.1, 0.2, 'neutral'],
    [0.1, 0.2, 0.1, 'neutral'],
    [0.2, 0.1, 0.09999999999999999, 'bearish'],
    [0.05, 0.1, 0.10000000000000002, 'bullish'],
    [0.2, 0.1, 0.10000000000000002, 'neutral'],
    [0.05, 0.1, 0.09999999999999999, 'neutral'],
    [0.10000000000000002, 0.11, 0.1, 'bearish'],
    [0.1, 0.09, 0.10000000000000002, 'bullish'],
    [2e-7, 1e-7, 1e-7, 'neutral'],
  ] as const)('classifies exact decimal closes %s, %s, %s as %s', (first, middle, last, trend) => {
    const s = fixture();
    rows(s).forEach((candle, i) => {
      const price = i === 0 ? first : i === 20 ? last : middle;
      Object.assign(candle, { open: price, high: price, low: price, close: price });
    });
    expect(frame(s)).toMatchObject({ trend, status: 'valid' });
  });
  it('uses the nonconstant true ranges and Wilder seed from the fixed window', () => {
    const s = fixture();
    rows(s).forEach((c, i) => {
      const price = 100 + i * 2 + (i % 4) * 3;
      Object.assign(c, {
        open: price,
        close: price,
        high: price + 1 + (i % 4),
        low: price - 1 - (i % 3),
      });
    });
    // Independently evaluated rational ATR: seed 108/14, prior 7.936976955058813,
    // latest 8.084335743983184. Normalize by their corresponding closes.
    expect(frame(s)).toMatchObject({
      normalizedAtr: 5.774526,
      precedingNormalizedAtr: 5.399304,
      volatilityDirection: 'rising',
    });
  });
  it('reports mixed and unavailable separately', () => {
    const s = fixture(1);
    s.candles['1h'] = fixture(-1).candles['1h']!;
    delete s.candles['4h'];
    const result = run(s);
    expect(result.trend).toBe('mixed');
    expect(result.unavailableTimeframes).toEqual(['4h']);
    expect(result.outcome).toBe('partial');
  });
  it.each([
    [1, 'falling'],
    [-1, 'rising'],
    [0, 'unchanged'],
  ] as const)('reports normalized ATR direction %s', (slope, direction) => {
    const result = frame(fixture(slope));
    expect(result.normalizedAtr).toBe(Number((400 / (2000 + slope * 20)).toFixed(6)));
    expect(result.volatilityDirection).toBe(direction);
  });
  it('uses preceding quote volumes and ignores base volume', () => {
    const s = fixture();
    rows(s)[20]!.quoteVolume = 15;
    rows(s)[20]!.baseVolume = 1000;
    expect(frame(s).rvol).toBe(3);
  });
  it('accepts zero latest volume', () => {
    const s = fixture();
    rows(s)[20]!.quoteVolume = 0;
    expect(frame(s).rvol).toBe(0);
  });
  it.each([
    [Number.MIN_VALUE, Number.MIN_VALUE, false, 20],
    [Number.MIN_VALUE, Number.MIN_VALUE, true, 1],
    [Number.MAX_VALUE, Number.MAX_VALUE, false, 20],
    [Number.MAX_VALUE, Number.MAX_VALUE, true, 1],
    [Number.MAX_VALUE, 0, true, 0],
    [0.1, 0.3, true, 3],
    [1, Number.MIN_VALUE, true, 0],
    [1, Number.MAX_VALUE, true, Number.MAX_VALUE],
  ] as const)(
    'computes RVOL from reference %s and latest %s (all: %s)',
    (reference, latest, all, expected) => {
      const s = fixture();
      rows(s).forEach((c, i) => {
        c.quoteVolume = i === 20 ? latest : all || i === 0 ? reference : 0;
      });
      expect(frame(s)).toMatchObject({ rvol: expected, status: 'valid' });
      expect(frame(s).diagnostics).not.toContainEqual({ code: 'ZERO_RVOL_REFERENCE' });
    },
  );
  it.each([
    [Number.MIN_VALUE, Number.MAX_VALUE],
    [Number.MAX_VALUE, Number.MIN_VALUE],
    [2, Number.MIN_VALUE],
  ])('reports a positive unrepresentable RVOL from %s and %s', (reference, latest) => {
    const s = fixture();
    rows(s).forEach((c, i) => {
      c.quoteVolume = i === 20 ? latest : reference;
    });
    expect(frame(s)).toMatchObject({
      rvol: null,
      status: 'invalid',
      diagnostics: [{ code: 'RVOL_OUT_OF_RANGE' }],
    });
    expect(run(s)).toMatchObject({ outcome: 'invalid_input', exitCode: 2 });
  });
  it('rejects an exact RVOL just above the maximum even when Number would round it to MAX_VALUE', () => {
    const s = fixture();
    rows(s).forEach((c, i) => {
      c.quoteVolume = i === 20 ? Number.MAX_VALUE : i === 0 ? 0.9999999999999999 : 1;
    });
    expect(frame(s)).toMatchObject({
      rvol: null,
      status: 'invalid',
      diagnostics: [{ code: 'RVOL_OUT_OF_RANGE' }],
    });
  });
  it('reports undefined RVOL with available trend', () => {
    const s = fixture();
    rows(s)
      .slice(0, 20)
      .forEach((c) => {
        c.quoteVolume = 0;
      });
    expect(frame(s)).toMatchObject({
      rvol: null,
      trend: 'neutral',
      status: 'partial',
    });
    expect(codes(s)).toContain('ZERO_RVOL_REFERENCE');
  });
  it('excludes the legitimate current candle', () => {
    const s = fixture();
    const last = rows(s)[20]!;
    rows(s).push({
      ...last,
      timestamp: last.timestamp + INTERVALS['15m'],
      closeTime: last.closeTime + INTERVALS['15m'],
    });
    expect(frame(s)).toMatchObject({
      excludedOpenCount: 1,
      windowCount: 21,
      trend: 'neutral',
    });
    expect(codes(s)).toContain('OPEN_CANDLE_EXCLUDED');
  });
  it('uses only the last 21 candles', () => {
    const s = fixture();
    const first = rows(s)[0]!;
    rows(s).unshift({
      ...first,
      timestamp: first.timestamp - INTERVALS['15m'],
      closeTime: first.closeTime - INTERVALS['15m'],
      quoteVolume: 999,
    });
    expect(frame(s)).toMatchObject({
      closedCount: 22,
      windowCount: 21,
      rvol: 1,
    });
  });
});

describe('data quality', () => {
  it.each([
    ['short', (r: Candle[]) => r.shift(), 'INSUFFICIENT_HISTORY', 'partial'],
    ['gap', (r: Candle[]) => r.splice(5, 1), 'MISSING_INTERVAL', 'partial'],
    ['stale', (r: Candle[]) => r.pop(), 'STALE_CANDLES', 'partial'],
    [
      'duplicate',
      (r: Candle[]) => r.splice(1, 0, { ...r[0]! }),
      'DUPLICATE_TIMESTAMP',
      'invalid_input',
    ],
    ['out of order', (r: Candle[]) => r.reverse(), 'TIMESTAMP_OUT_OF_ORDER', 'invalid_input'],
    [
      'seconds',
      (r: Candle[]) => {
        r[0]!.timestamp /= 1000;
      },
      'INVALID_TIMESTAMP',
      'invalid_input',
    ],
    [
      'misaligned',
      (r: Candle[]) => {
        r[0]!.timestamp += 1;
      },
      'INTERVAL_ALIGNMENT',
      'invalid_input',
    ],
    [
      'close offset',
      (r: Candle[]) => {
        r[0]!.closeTime += 1;
      },
      'INTERVAL_ALIGNMENT',
      'invalid_input',
    ],
    [
      'future',
      (r: Candle[]) => {
        const last = r[20]!;
        r.push({
          ...last,
          timestamp: last.timestamp + 2 * INTERVALS['15m'],
          closeTime: last.closeTime + 2 * INTERVALS['15m'],
        });
      },
      'FUTURE_CANDLE',
      'invalid_input',
    ],
    [
      'invalid open',
      (r: Candle[]) => {
        r[0]!.open = 0;
      },
      'NON_POSITIVE_PRICE',
      'invalid_input',
    ],
    [
      'bad range',
      (r: Candle[]) => {
        r[0]!.high = 1;
      },
      'HIGH_BELOW_LOW',
      'invalid_input',
    ],
    [
      'outside range',
      (r: Candle[]) => {
        r[0]!.close = 999;
      },
      'CLOSE_OUTSIDE_RANGE',
      'invalid_input',
    ],
    [
      'nonfinite price',
      (r: Candle[]) => {
        r[0]!.open = Infinity;
      },
      'NONFINITE_PRICE',
      'invalid_input',
    ],
    [
      'negative quote volume',
      (r: Candle[]) => {
        r[0]!.quoteVolume = -1;
      },
      'INVALID_VOLUME',
      'invalid_input',
    ],
    [
      'nonfinite base volume',
      (r: Candle[]) => {
        r[0]!.baseVolume = Infinity;
      },
      'INVALID_VOLUME',
      'invalid_input',
    ],
    [
      'ATR overflow',
      (r: Candle[]) => {
        r.forEach((c) => {
          c.high = Number.MAX_VALUE;
        });
      },
      'NONFINITE_CALCULATION',
      'invalid_input',
    ],
  ] as const)('%s', (_name, mutate, code, outcome) => {
    const s = fixture();
    mutate(rows(s));
    expect(codes(s)).toContain(code);
    expect(run(s).outcome).toBe(outcome);
  });
  it('returns insufficient_data when all windows are missing', () => {
    const s = fixture();
    s.candles = {};
    expect(run(s)).toMatchObject({
      outcome: 'insufficient_data',
      exitCode: 1,
      trend: null,
    });
  });
  it('rejects invalid contract and unsupported schema', () => {
    const s = fixture();
    s.contract.marginAsset = 'USDC';
    s.schemaVersion = 'unknown';
    expect(run(s)).toMatchObject({
      outcome: 'invalid_input',
      exitCode: 2,
      contract: null,
    });
    expect(run(s).diagnostics.map((d) => d.code)).toEqual(['INVALID_SCHEMA', 'INVALID_CONTRACT']);
  });
  it.each([null, [], {}, { schemaVersion: SCHEMA_VERSION }])(
    'rejects malformed snapshot %#',
    (snapshot) => {
      expect(run(snapshot)).toMatchObject({
        outcome: 'invalid_input',
        exitCode: 2,
      });
    },
  );
  it('requires provenance and synthetic source', () => {
    expect(analyzeSnapshot(fixture(), null).outcome).toBe('invalid_input');
    expect(run({ ...fixture(), source: 'historical' }).outcome).toBe('invalid_input');
  });
  it('rejects unsupported timeframe keys and withholds observations for invalid envelopes', () => {
    const s = fixture();
    s.candles['5m'] = rows(s);
    expect(run(s)).toMatchObject({
      outcome: 'invalid_input',
      timeframes: null,
      liquidity: null,
      trend: null,
      diagnostics: [{ code: 'UNSUPPORTED_TIMEFRAME' }],
    });
    expect(run({ ...fixture(), source: 'historical' }).timeframes).toBeNull();
  });
  it('uses the exact UTC boundary at the start of an interval', () => {
    const s = fixture();
    s.observationTime = Math.floor(time / INTERVALS['15m']) * INTERVALS['15m'];
    s.liquidity.quoteTime = s.observationTime;
    s.liquidity.tickerTime = s.observationTime;
    expect(frame(s)).toMatchObject({ expectedLastClose: s.observationTime - 1, status: 'valid' });
  });
  it('rejects malformed row', () => {
    const s = fixture();
    const malformed = { ...s, candles: { ...s.candles, '15m': [null] } };
    expect(run(malformed).timeframes!['15m']!.diagnostics).toContainEqual({
      code: 'MALFORMED_CANDLE',
      index: 0,
    });
  });
});

describe('liquidity and precedence', () => {
  it('accepts exact spread, volume and ages at their boundaries', () => {
    expect(book(fixture())).toMatchObject({
      eligible: true,
      spreadBps: 10,
      quoteAgeMs: 15000,
      tickerAgeMs: 60000,
    });
  });
  it.each([
    ['ask', '2001.000000000000000001'],
    ['quoteVolume24h', '19999999.999999999999999999'],
  ] as const)('rejects exact just-outside %s', (field, value) => {
    const s = fixture();
    s.liquidity[field] = value;
    expect(run(s)).toMatchObject({
      outcome: 'no_candidates',
      exitCode: 0,
      liquidity: { eligible: false },
    });
  });
  it.each([
    ['ask', '2000.999999999999999999'],
    ['quoteVolume24h', '20000000.000000000000000001'],
  ] as const)('accepts exact just-inside %s', (field, value) => {
    const s = fixture();
    s.liquidity[field] = value;
    expect(book(s).eligible).toBe(true);
  });
  it.each([
    ['quoteTime', time - 15001, 'STALE_QUOTE', 'partial'],
    ['tickerTime', time - 60001, 'STALE_TICKER', 'partial'],
    ['quoteTime', time + 1, 'FUTURE_QUOTE', 'invalid_input'],
    ['tickerTime', time + 1, 'FUTURE_TICKER', 'invalid_input'],
    ['ask', '1998', 'CROSSED_BOOK', 'invalid_input'],
    ['bid', '0', 'INVALID_BOOK_PRICE', 'invalid_input'],
    ['ask', 'NaN', 'INVALID_BOOK_PRICE', 'invalid_input'],
    ['quoteVolume24h', '-1', 'INVALID_TICKER_VOLUME', 'invalid_input'],
  ] as const)('diagnoses %s %s', (field, value, code, outcome) => {
    const s = fixture();
    Object.assign(s.liquidity, { [field]: value });
    expect(book(s).diagnostics).toContainEqual({ code });
    expect(run(s).outcome).toBe(outcome);
  });
  it('applies invalid > insufficient > partial > no_candidates > ok', () => {
    const s = fixture();
    s.liquidity.quoteVolume24h = '1';
    rows(s).pop();
    expect(run(s).outcome).toBe('partial');
    s.candles = {};
    expect(run(s).outcome).toBe('insufficient_data');
    s.liquidity.ask = '1';
    expect(run(s).outcome).toBe('invalid_input');
  });
});
