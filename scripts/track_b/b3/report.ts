import { ANALYSIS_VERSION, analyzeMarket, PARAMETERS } from '../ws05/analysis.ts';
import {
  CONTRACT,
  type DataOrigin,
  INPUT_SCHEMA_VERSION,
  PROVIDER,
  SnapshotError,
  type VerifiedSnapshot,
} from './snapshot.ts';

export const REPORT_SCHEMA_VERSION = 'b3-market-analysis-v1';
export const REPORT_VERSION = 'b3.0-v1';
export const HEADER = {
  schemaVersion: REPORT_SCHEMA_VERSION,
  analysisVersion: REPORT_VERSION,
  analysisMode: 'offline-replay' as const,
};

/** The origin the snapshot claims, never a default. Nothing signs it, so `simulated: false` is a claim too. */
export const originOf = (dataOrigin: DataOrigin) => ({
  dataOrigin,
  simulated: dataOrigin !== 'binance-usdm-public-rest',
});

/** Market state only, from a verified snapshot. All the numbers are WS05's. */
export function buildReport(snapshot: VerifiedSnapshot) {
  const { provenance } = snapshot;
  const market = analyzeMarket(
    snapshot.observationServerTime,
    snapshot.candles,
    snapshot.liquidity,
  );
  // Verified data can still overflow a calculation; that is no analysis at all.
  if (market.outcome === 'invalid_input' || market.outcome === 'insufficient_data')
    throw new SnapshotError('CALCULATION_OUT_OF_RANGE');
  return {
    ...HEADER,
    engineVersion: ANALYSIS_VERSION,
    input: {
      schemaVersion: INPUT_SCHEMA_VERSION,
      snapshotSha256: snapshot.snapshotSha256,
      provider: PROVIDER,
      ...originOf(snapshot.dataOrigin),
      attestation: 'none' as const,
      acquisitionStartServerTime: snapshot.acquisitionStartServerTime,
      provenance: {
        releaseCommit: provenance.releaseCommit,
        manifestSha256: provenance.manifestSha256,
        nodeVersion: provenance.nodeVersion,
        startedAt: provenance.startedAt,
      },
      // Left out on purpose; the snapshot, named by its digest, still holds them.
      provenanceWithheld: ['authorizationNonce', 'hostIdSha256'],
    },
    observationTime: snapshot.observationServerTime,
    contract: CONTRACT,
    parameters: PARAMETERS,
    timeframes: market.timeframes,
    trendSummary: {
      overall: market.trend,
      byTimeframe: Object.fromEntries(
        Object.entries(market.timeframes).map(([key, frame]) => [key, frame.trend]),
      ),
    },
    liquidity: market.liquidity,
    outcome: market.outcome,
    exitCode: market.exitCode,
  };
}
