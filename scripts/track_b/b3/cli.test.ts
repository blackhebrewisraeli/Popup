import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { analyzeSnapshot, PARAMETERS, SCHEMA_VERSION } from '../ws05/analysis.ts';
import { runCli } from './cli.ts';
import { buildReport, originOf } from './report.ts';
import { capture, OBSERVED, reseal, STARTED_AT, VARIED } from './simulatedSnapshot.ts';
import { SnapshotError, verifySnapshot } from './snapshot.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const folder = mkdtempSync(join(tmpdir(), 'b3-cli-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
let files = 0;
/** The arguments that analyze this snapshot, stored as B2 stores it. */
const stored = (snapshot: { snapshotSha256: string }) => {
  const path = join(folder, `private-name-${files++}.json`);
  writeFileSync(path, `${JSON.stringify(snapshot)}\n`);
  return ['--input', path, '--expect-sha256', snapshot.snapshotSha256];
};
const report = async (snapshot: { snapshotSha256: string }) =>
  buildReport(await verifySnapshot(snapshot, snapshot.snapshotSha256));

describe('B3 report', () => {
  it('describes the market state of a simulated snapshot, labelled simulated', async () => {
    const snapshot = await capture(VARIED);
    const { text, exitCode } = await runCli(stored(snapshot));
    const result = JSON.parse(text);
    expect(exitCode).toBe(0);
    expect(result).toMatchObject({
      schemaVersion: 'b3-market-analysis-v1',
      analysisVersion: 'b3.0-v1',
      engineVersion: 'b1.5-v1',
      analysisMode: 'offline-replay',
      input: {
        schemaVersion: 'b2-binance-usdm-live-snapshot-v1',
        snapshotSha256: snapshot.snapshotSha256,
        provider: 'binance-usdm-futures',
        dataOrigin: 'simulated',
        simulated: true,
        attestation: 'none',
        provenance: {
          releaseCommit: 'a'.repeat(40),
          manifestSha256: 'b'.repeat(64),
          nodeVersion: 'v24.0.0',
          startedAt: STARTED_AT,
        },
        provenanceWithheld: ['authorizationNonce', 'hostIdSha256'],
      },
      observationTime: OBSERVED,
      contract: { symbol: 'BTCUSDT' },
      parameters: PARAMETERS,
      trendSummary: {
        overall: 'mixed',
        byTimeframe: { '15m': 'bullish', '1h': 'bearish', '4h': 'neutral', '1D': 'bullish' },
      },
      liquidity: { status: 'valid', eligible: true, quoteAgeMs: 500, tickerAgeMs: 1_000 },
      outcome: 'ok',
      exitCode: 0,
    });
    const rvol = Object.entries(result.timeframes).map(([key, frame]) => [
      key,
      (frame as { rvol: number }).rvol,
    ]);
    expect(Object.fromEntries(rvol)).toEqual({ '15m': 2, '1h': 0.5, '4h': 1, '1D': 0 });
    expect(result.timeframes['15m']).toMatchObject({
      volatilityDirection: 'rising',
      windowCount: 21,
      status: 'valid',
    });
  });

  it('keeps the two origins apart', () => {
    expect(originOf('simulated')).toEqual({ dataOrigin: 'simulated', simulated: true });
    expect(originOf('binance-usdm-public-rest')).toEqual({
      dataOrigin: 'binance-usdm-public-rest',
      simulated: false,
    });
  });

  it('gives exactly the numbers WS05 gives for the same invented data', async () => {
    const snapshot = await capture(VARIED);
    const { pair: _pair, status: _status, ...contract } = snapshot.contract!;
    const direct = analyzeSnapshot(
      {
        schemaVersion: SCHEMA_VERSION,
        source: 'synthetic',
        observationTime: OBSERVED,
        contract,
        candles: snapshot.candles,
        liquidity: snapshot.liquidity,
      },
      { source: 'synthetic', fixture: 'invented', generator: 'b3-test', sha256: '0'.repeat(64) },
    );
    const own = await report(snapshot);
    expect(direct.outcome).toBe('ok');
    for (const key of ['timeframes', 'liquidity', 'parameters', 'outcome', 'exitCode'] as const)
      expect(own[key]).toEqual(direct[key]);
    expect(own.trendSummary.overall).toBe(direct.trend);
    // WS05's own entry point still refuses the snapshot itself.
    expect(analyzeSnapshot(snapshot, null)).toMatchObject({
      outcome: 'invalid_input',
      timeframes: null,
      diagnostics: [
        { code: 'INVALID_SCHEMA' },
        { code: 'INVALID_SOURCE' },
        { code: 'INVALID_OBSERVATION_TIME' },
      ],
    });
  });

  it('reports ineligible liquidity and an undefined RVOL as WS05 does', async () => {
    const thin = structuredClone(await capture());
    thin.liquidity!.quoteVolume24h = '19999999.99';
    expect(await report(await reseal(thin))).toMatchObject({
      outcome: 'no_candidates',
      exitCode: 0,
      liquidity: { eligible: false, diagnostics: [{ code: 'VOLUME_BELOW_LIMIT' }] },
    });
    const silent = structuredClone(await capture());
    for (const candle of silent.candles!['1h']!) candle.quoteVolume = 0;
    expect(await report(await reseal(silent))).toMatchObject({
      outcome: 'partial',
      exitCode: 1,
      timeframes: { '1h': { rvol: null, diagnostics: [{ code: 'ZERO_RVOL_REFERENCE' }] } },
    });
  });

  it('refuses valid data that overflows a calculation', async () => {
    const extreme = structuredClone(await capture());
    const rows = extreme.candles!['1h']!;
    rows.forEach((candle, i) => (candle.quoteVolume = i === 20 ? 1e308 : i ? 0 : 5e-324));
    const failure = await report(await reseal(extreme)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SnapshotError);
    expect((failure as SnapshotError).reason).toBe('CALCULATION_OUT_OF_RANGE');
  });

  it('holds no signal, recommendation, target, leverage or probability field', async () => {
    const keys = (value: unknown): string[] =>
      value && typeof value === 'object'
        ? Object.entries(value).flatMap(([key, entry]) => [
            key.replace(/[A-Z]/g, ' $&'),
            ...keys(entry),
          ])
        : [];
    expect(keys(await report(await capture())).join(' ')).not.toMatch(
      /signal|recommend|entry|target|stop|leverage|confidence|probab|side|buy|sell/i,
    );
  });
});

describe('B3 command line', () => {
  it('replays to the same bytes, whatever the clock says and however the file is laid out', async () => {
    const snapshot = await capture(VARIED);
    const args = stored(snapshot);
    const first = await runCli(args);
    vi.useFakeTimers({ now: 0 });
    expect(await runCli(args)).toEqual(first);
    vi.setSystemTime(4_000_000_000_000);
    expect(await runCli(args)).toEqual(first);
    // The digest covers the parsed content, so other bytes with the same content are accepted.
    for (const text of [stableSerialize(snapshot), JSON.stringify(snapshot, null, 2)]) {
      writeFileSync(args[1]!, text);
      expect(await runCli(args)).toEqual(first);
    }
    expect(first.text).toBe(`${stableSerialize(JSON.parse(first.text))}\n`);
  });

  it('refuses every other argument list with exit 64', async () => {
    const good = stored(await capture());
    const [input, path, expect_, digest] = good as [string, string, string, string];
    for (const args of [
      [],
      [input, path],
      [...good, '--json'],
      [expect_, digest, input, path],
      [input, '', expect_, digest],
      [input, path, expect_, digest.toUpperCase()],
      [input, path, expect_, digest.slice(1)],
      [input, path, '--digest', digest],
    ]) {
      const { text, exitCode } = await runCli(args);
      expect(exitCode).toBe(64);
      expect(JSON.parse(text)).toMatchObject({ outcome: 'rejected', reason: 'INVALID_ARGUMENTS' });
    }
  });

  it('rejects with a reason code only, leaking no path, content or identifier', async () => {
    const snapshot = await capture();
    const [input, path, flag] = stored(snapshot) as [string, string, string];
    expect(await runCli([input, path, flag, '0'.repeat(64)])).toEqual({
      text: '{"analysisMode":"offline-replay","analysisVersion":"b3.0-v1","exitCode":2,"outcome":"rejected","reason":"EXPECTED_DIGEST_MISMATCH","schemaVersion":"b3-market-analysis-v1"}\n',
      exitCode: 2,
    });
    const missing = await runCli([input, `${path}.gone`, flag, '0'.repeat(64)]);
    expect(missing.text).toContain('"reason":"INPUT_UNREADABLE"');
    const accepted = await runCli([input, path, flag, snapshot.snapshotSha256]);
    for (const { text } of [missing, accepted]) {
      expect(text).not.toContain('private-name');
      expect(text).not.toContain('c'.repeat(64));
      expect(text).not.toContain('d'.repeat(32));
      expect(text).not.toContain('50010');
    }
  });

  it('runs as a program under plain Node, writing nothing but its one line', async () => {
    const args = stored(await capture(VARIED));
    const before = readdirSync(folder);
    const run = (...argv: string[]) =>
      spawnSync(process.execPath, [join(repo, 'scripts/track_b/b3/cli.ts'), ...argv], {
        cwd: folder,
        encoding: 'utf8',
      });
    const done = run(...args);
    expect([done.status, done.stdout]).toEqual([0, (await runCli(args)).text]);
    expect(run().status).toBe(64);
    expect(run(...args.slice(0, 3), '0'.repeat(64)).status).toBe(2);
    expect(readdirSync(folder)).toEqual(before);
  });
});

describe('B3 isolation', () => {
  it('loads no B2 module, network module or npm package, and names no network or clock API', () => {
    const seen = new Set<string>();
    const node = new Set<string>();
    const visit = (path: string) => {
      if (seen.has(path)) return;
      seen.add(path);
      const source = readFileSync(join(repo, path), 'utf8');
      expect(source, path).not.toMatch(
        /\bfetch\s*\(|globalThis|WebSocket|Date\.now|new Date\(\)|import\(|require\(|process\.env/,
      );
      for (const [, spec] of source.matchAll(/^(?:import|export)[^;]*?from '([^']+)';/gms)) {
        if (spec!.startsWith('.')) visit(relative(repo, resolve(repo, dirname(path), spec!)));
        else node.add(spec!);
      }
    };
    visit('scripts/track_b/b3/cli.ts');
    expect([...seen].sort()).toEqual([
      'scripts/track_b/b3/cli.ts',
      'scripts/track_b/b3/report.ts',
      'scripts/track_b/b3/snapshot.ts',
      'scripts/track_b/ws05/analysis.ts',
      'src/lib/candleValidation.ts',
      'src/lib/indicators.ts',
      'supabase/functions/_shared/stableSerialize.ts',
      'supabase/functions/_shared/webSha256.ts',
    ]);
    expect([...node].sort()).toEqual(['node:fs', 'node:url']);
  });

  it('runs under the B2 network guard without touching it', async () => {
    expect((await runCli(stored(await capture()))).exitCode).toBe(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(() => globalThis.fetch('https://example.invalid')).toThrow(/offline/);
  });
});
