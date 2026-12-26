import { atr } from '../../../src/lib/indicators.ts';
import { validatePrices } from '../../../src/lib/candleValidation.ts';

export const SCHEMA_VERSION = 'ws05-snapshot-v1';
export const ANALYSIS_VERSION = 'b1.5-v1';
export const INTERVALS = {
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1D': 86_400_000,
};
export const PARAMETERS = {
  intervalsMs: INTERVALS,
  window: 21,
  sma: 20,
  atr: 14,
  rvolReference: 20,
  minQuoteVolume24h: '20000000',
  maxSpreadBps: 10,
  maxQuoteAgeMs: 15_000,
  maxTickerAgeMs: 60_000,
};

type Outcome = 'ok' | 'no_candidates' | 'partial' | 'insufficient_data' | 'invalid_input';
type Diagnostic = { code: string; index?: number };
type Quality = 'valid' | 'partial' | 'unavailable' | 'invalid';
type Trend = 'bullish' | 'bearish' | 'neutral';
type Candle = {
  timestamp: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  baseVolume: number;
  quoteVolume: number;
};
export type Provenance = {
  source: 'synthetic';
  fixture: string;
  generator: string;
  sha256: string;
};

export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const timestamp = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 100_000_000_000 &&
  value <= 10_000_000_000_000;
export const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const round = (value: number) => Number(value.toFixed(6));

// Same fixed-point decimal convention as futures-execution/plan.ts, without importing order planning.
function decimal(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^\d{1,20}(\.\d{1,18})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'));
}

// Convert validated numbers from their canonical decimal text into common exact units.
function exactUnits(values: number[]): bigint[] {
  const decimals = values.map((value) => {
    const [mantissa, exponent = '0'] = value.toString().split('e');
    const [whole, fraction = ''] = mantissa!.split('.');
    return {
      coefficient: BigInt(whole! + fraction),
      exponent: Number(exponent) - fraction.length,
    };
  });
  const unitExponent = Math.min(...decimals.map((decimal) => decimal.exponent));
  return decimals.map(
    ({ coefficient, exponent }) => coefficient * 10n ** BigInt(exponent - unitExponent),
  );
}

const exactSum = (values: bigint[]) => values.reduce((sum, value) => sum + value, 0n);

function relativeVolume(volumes: number[]): number | null {
  const units = exactUnits(volumes);
  const reference = exactSum(units.slice(0, PARAMETERS.rvolReference));
  if (reference === 0n) return null;
  const numerator = units[PARAMETERS.rvolReference]! * BigInt(PARAMETERS.rvolReference);
  if (numerator === 0n) return 0;
  // IEEE-754 binary64's smallest positive magnitude is 2^-1074; MAX_VALUE is an exact integer.
  if (numerator << 1074n < reference || numerator > reference * BigInt(Number.MAX_VALUE)) {
    return Number.NaN;
  }
  // Keep sufficient significant decimal digits for Number conversion without overflowing a sum,
  // underflowing a mean, or converting either huge integer separately.
  const scale = Math.max(0, 24 + reference.toString().length - numerator.toString().length);
  const quotient = (numerator * 10n ** BigInt(scale)) / reference;
  const ratio = Number(`${quotient}e-${scale}`);
  return ratio === 0 ? Number.NaN : ratio;
}

function identity(value: unknown) {
  if (!record(value)) return null;
  const { symbol, baseAsset, quoteAsset, marginAsset, market, contractType, assetClass } = value;
  if (
    typeof baseAsset !== 'string' ||
    !/^[A-Z0-9]{1,20}$/.test(baseAsset) ||
    symbol !== baseAsset + 'USDT' ||
    quoteAsset !== 'USDT' ||
    marginAsset !== 'USDT' ||
    market !== 'USD-M' ||
    contractType !== 'PERPETUAL' ||
    assetClass !== 'CRYPTO'
  )
    return null;
  return {
    symbol,
    baseAsset,
    quoteAsset,
    marginAsset,
    market,
    contractType,
    assetClass,
  };
}

export function liquidity(value: unknown, time: number) {
  const diagnostics: Diagnostic[] = [];
  let status: Quality = 'valid';
  let spreadBps: number | null = null;
  let quoteVolume24h: string | null = null;
  let quoteAgeMs: number | null = null;
  let tickerAgeMs: number | null = null;
  let eligible: boolean | null = null;
  if (!record(value)) {
    return {
      status: 'invalid' as Quality,
      eligible,
      spreadBps,
      quoteVolume24h,
      quoteAgeMs,
      tickerAgeMs,
      diagnostics: [{ code: 'INVALID_LIQUIDITY' }],
    };
  }
  const bid = decimal(value['bid']);
  const ask = decimal(value['ask']);
  const volume = decimal(value['quoteVolume24h']);
  if (bid === null || ask === null || bid <= 0n || ask <= 0n)
    diagnostics.push({ code: 'INVALID_BOOK_PRICE' });
  else if (ask < bid) diagnostics.push({ code: 'CROSSED_BOOK' });
  else spreadBps = round(Number(20_000n * (ask - bid)) / Number(ask + bid));
  if (volume === null) diagnostics.push({ code: 'INVALID_TICKER_VOLUME' });
  else quoteVolume24h = value['quoteVolume24h'] as string;
  for (const [field, limit, kind] of [
    ['quoteTime', PARAMETERS.maxQuoteAgeMs, 'QUOTE'],
    ['tickerTime', PARAMETERS.maxTickerAgeMs, 'TICKER'],
  ] as const) {
    const stamp = value[field];
    if (!timestamp(stamp)) {
      diagnostics.push({ code: 'INVALID_' + kind + '_TIME' });
      continue;
    }
    const age = time - stamp;
    if (kind === 'QUOTE') quoteAgeMs = age;
    else tickerAgeMs = age;
    if (age < 0) diagnostics.push({ code: 'FUTURE_' + kind });
    else if (age > limit) diagnostics.push({ code: 'STALE_' + kind });
  }
  if (diagnostics.some(({ code }) => !code.startsWith('STALE_'))) status = 'invalid';
  else if (diagnostics.length) status = 'unavailable';
  if (status === 'valid' && bid !== null && ask !== null && volume !== null) {
    const spreadOk = 20_000n * (ask - bid) <= BigInt(PARAMETERS.maxSpreadBps) * (ask + bid);
    const volumeOk = volume >= decimal(PARAMETERS.minQuoteVolume24h)!;
    if (!spreadOk) diagnostics.push({ code: 'SPREAD_ABOVE_LIMIT' });
    if (!volumeOk) diagnostics.push({ code: 'VOLUME_BELOW_LIMIT' });
    eligible = spreadOk && volumeOk;
  }
  return {
    status,
    eligible,
    spreadBps,
    quoteVolume24h,
    quoteAgeMs,
    tickerAgeMs,
    diagnostics,
  };
}

function timeframe(value: unknown, time: number, interval: number) {
  const boundary = Math.floor(time / interval) * interval;
  const result = {
    status: 'unavailable' as Quality,
    boundary,
    expectedLastOpen: boundary - interval,
    expectedLastClose: boundary - 1,
    inputCount: Array.isArray(value) ? value.length : 0,
    closedCount: 0,
    excludedOpenCount: 0,
    windowCount: 0,
    firstOpen: null as number | null,
    lastOpen: null as number | null,
    lastClose: null as number | null,
    trend: null as Trend | null,
    normalizedAtr: null as number | null,
    precedingNormalizedAtr: null as number | null,
    volatilityDirection: null as 'rising' | 'falling' | 'unchanged' | null,
    rvol: null as number | null,
    diagnostics: [] as Diagnostic[],
  };
  if (value === undefined) {
    result.diagnostics.push({ code: 'TIMEFRAME_MISSING' });
    return result;
  }
  if (!Array.isArray(value)) {
    result.status = 'invalid';
    result.diagnostics.push({ code: 'INVALID_CANDLE_ARRAY' });
    return result;
  }
  const candles: Candle[] = [];
  const seen = new Set<number>();
  let previous: number | null = null;
  let invalid = false;
  let missing = false;
  for (const [index, row] of value.entries()) {
    let rowInvalid = false;
    const report = (code: string) => {
      result.diagnostics.push({ code, index });
      invalid = true;
      rowInvalid = true;
    };
    if (!record(row)) {
      report('MALFORMED_CANDLE');
      continue;
    }
    const { timestamp: open, closeTime } = row;
    if (!timestamp(open) || !timestamp(closeTime)) {
      report('INVALID_TIMESTAMP');
      continue;
    }
    if (open % interval !== 0 || closeTime !== open + interval - 1) report('INTERVAL_ALIGNMENT');
    if (seen.has(open)) report('DUPLICATE_TIMESTAMP');
    if (previous !== null && open < previous) report('TIMESTAMP_OUT_OF_ORDER');
    if (previous !== null && open - previous > interval) {
      missing = true;
      result.diagnostics.push({ code: 'MISSING_INTERVAL', index });
    }
    seen.add(open);
    previous = open;
    if (open > boundary) report('FUTURE_CANDLE');
    const priceFields = [row['open'], row['high'], row['low'], row['close']];
    if (!priceFields.every(finite)) report('NONFINITE_PRICE');
    else {
      for (const issue of validatePrices(row as Candle, index)) report(issue.code);
    }
    if (![row['baseVolume'], row['quoteVolume']].every((v) => finite(v) && v >= 0))
      report('INVALID_VOLUME');
    if (open === boundary) {
      if (!rowInvalid) {
        result.excludedOpenCount++;
        result.diagnostics.push({ code: 'OPEN_CANDLE_EXCLUDED', index });
      }
    } else if (open < boundary) candles.push(row as Candle);
  }
  result.closedCount = candles.length;
  const window = candles.slice(-PARAMETERS.window);
  result.windowCount = window.length;
  result.firstOpen = window[0]?.timestamp ?? null;
  result.lastOpen = window.at(-1)?.timestamp ?? null;
  result.lastClose = window.at(-1)?.closeTime ?? null;
  if (invalid) {
    result.status = 'invalid';
    return result;
  }
  if (window.length !== PARAMETERS.window)
    result.diagnostics.push({ code: 'INSUFFICIENT_HISTORY' });
  if (result.lastOpen !== null && result.lastOpen !== result.expectedLastOpen) {
    result.diagnostics.push({ code: 'STALE_CANDLES' });
    missing = true;
  }
  if (missing || window.length !== PARAMETERS.window) return result;
  const closes = window.map((c) => c.close);
  const ranges = atr(
    window.map((c) => c.high),
    window.map((c) => c.low),
    closes,
    PARAMETERS.atr,
  );
  const latest = closes[20]!;
  const currentAtr = (100 * ranges[20]!) / latest;
  const previousAtr = (100 * ranges[19]!) / closes[19]!;
  const rvol = relativeVolume(window.map((candle) => candle.quoteVolume));
  if (![currentAtr, previousAtr].every(Number.isFinite)) {
    result.status = 'invalid';
    result.diagnostics.push({ code: 'NONFINITE_CALCULATION' });
    return result;
  }
  if (rvol !== null && !Number.isFinite(rvol)) {
    result.status = 'invalid';
    result.diagnostics.push({ code: 'RVOL_OUT_OF_RANGE' });
    return result;
  }
  const exactCloses = exactUnits(closes);
  const currentSum = exactSum(exactCloses.slice(1));
  const previousSum = exactSum(exactCloses.slice(0, PARAMETERS.sma));
  const latestTimesWindow = exactCloses[20]! * BigInt(PARAMETERS.sma);
  result.trend =
    latestTimesWindow > currentSum && currentSum > previousSum
      ? 'bullish'
      : latestTimesWindow < currentSum && currentSum < previousSum
        ? 'bearish'
        : 'neutral';
  result.normalizedAtr = round(currentAtr);
  result.precedingNormalizedAtr = round(previousAtr);
  result.volatilityDirection =
    currentAtr > previousAtr ? 'rising' : currentAtr < previousAtr ? 'falling' : 'unchanged';
  result.rvol = rvol === null ? null : round(rvol);
  result.status = rvol === null ? 'partial' : 'valid';
  if (rvol === null) result.diagnostics.push({ code: 'ZERO_RVOL_REFERENCE' });
  return result;
}

/**
 * The calculations alone, whatever the source of the data. The caller owns the schema, provenance,
 * contract and observation-time checks: WS05 through analyzeSnapshot, which accepts synthetic
 * snapshots only, and B3 through its own validation of B2 snapshots.
 */
export function analyzeMarket(
  observationTime: number,
  candles: Record<string, unknown>,
  bookAndTicker: unknown,
) {
  const timeframes = Object.fromEntries(
    Object.entries(INTERVALS).map(([key, interval]) => [
      key,
      timeframe(candles[key], observationTime, interval),
    ]),
  );
  const book = liquidity(bookAndTicker, observationTime);
  const observations = Object.values(timeframes);
  const trends = [
    ...new Set(observations.flatMap((frame) => (frame.trend === null ? [] : [frame.trend]))),
  ];
  const trend = trends.length > 1 ? ('mixed' as const) : (trends[0] ?? null);
  const unavailableTimeframes = Object.keys(INTERVALS).filter((key) => !timeframes[key]?.trend);
  let outcome: Outcome;
  if (book.status === 'invalid' || observations.some((frame) => frame.status === 'invalid'))
    outcome = 'invalid_input';
  else if (!trends.length) outcome = 'insufficient_data';
  else if (book.status !== 'valid' || observations.some((frame) => frame.status !== 'valid'))
    outcome = 'partial';
  else outcome = book.eligible ? 'ok' : 'no_candidates';
  const exitCode =
    outcome === 'invalid_input'
      ? 2
      : outcome === 'partial' || outcome === 'insufficient_data'
        ? 1
        : 0;
  return { liquidity: book, timeframes, trend, unavailableTimeframes, outcome, exitCode };
}

export function analyzeSnapshot(
  input: unknown,
  provenance: Provenance | null,
  inputDiagnostic?: string,
) {
  const diagnostics: Diagnostic[] = [];
  const snapshot = record(input) ? input : {};
  const contract = identity(snapshot['contract']);
  const observationTime = timestamp(snapshot['observationTime'])
    ? snapshot['observationTime']
    : null;
  if (inputDiagnostic) diagnostics.push({ code: inputDiagnostic });
  else {
    if (!record(input) || snapshot['schemaVersion'] !== SCHEMA_VERSION)
      diagnostics.push({ code: 'INVALID_SCHEMA' });
    if (snapshot['source'] !== 'synthetic' || !provenance)
      diagnostics.push({ code: 'INVALID_SOURCE' });
    if (!contract) diagnostics.push({ code: 'INVALID_CONTRACT' });
    if (observationTime === null) diagnostics.push({ code: 'INVALID_OBSERVATION_TIME' });
    if (!record(snapshot['candles'])) diagnostics.push({ code: 'INVALID_TIMEFRAMES' });
  }
  const frames = record(snapshot['candles']) ? snapshot['candles'] : {};
  if (Object.keys(frames).some((key) => !Object.hasOwn(INTERVALS, key))) {
    diagnostics.push({ code: 'UNSUPPORTED_TIMEFRAME' });
  }
  const market =
    observationTime === null || diagnostics.length > 0
      ? null
      : analyzeMarket(observationTime, frames, snapshot['liquidity']);
  const outcome = market?.outcome ?? 'invalid_input';
  return {
    schemaVersion: SCHEMA_VERSION,
    analysisVersion: ANALYSIS_VERSION,
    observationTime,
    provenance,
    snapshotSha256: provenance?.sha256 ?? null,
    parameters: PARAMETERS,
    contract,
    liquidity: market?.liquidity ?? null,
    timeframes: market?.timeframes ?? null,
    trend: market?.trend ?? null,
    unavailableTimeframes: market?.unavailableTimeframes ?? Object.keys(INTERVALS),
    dataQuality: outcome === 'ok' || outcome === 'no_candidates' ? 'valid' : outcome,
    diagnostics,
    outcome,
    exitCode: market?.exitCode ?? 2,
  };
}
