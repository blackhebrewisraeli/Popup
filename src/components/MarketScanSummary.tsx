import type { ReactNode } from 'react';
import type { ScanComparison } from '@/lib/scanChanges';
import type { BaselineChoice } from '@/components/ScanChanges';
import { ScanReview } from '@/components/ScanReview';
import { RecordedTime } from '@/components/RecordedTime';
import { Alert, LoadingState } from '@/components/ui/feedback';
import {
  scanStatusLabel,
  type MarketScan,
  type ScanAssetResult,
  type ScanCohort,
  type ScanStatus,
} from '@/lib/marketScanner';
import {
  ageLabel,
  CLASS_LABEL,
  cohortFreshness,
  dataAsOfLabel,
  PROVIDER_LABEL,
  UTC_TIME,
} from '@/lib/scanReview';
import {
  TRADINGVIEW_DEV_UNIVERSE_SOURCE,
  type TradingViewDevSource,
  type TradingViewSavedScan,
} from '@/lib/tradingViewDevScan';
import { cn } from '@/lib/utils';

const STATUS_LABEL: Record<ScanStatus, string> = {
  COMPLETE: 'Complete',
  PARTIAL: 'Incomplete',
  FAILED: 'Failed',
};

const UTC_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
});

/** "30 Oct, 17:54–17:55 UTC": when the agent session retrieved the bars. */
function retrievalLabel({
  startedAt,
  completedAt,
}: NonNullable<TradingViewDevSource['retrieval']>): string {
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  const sameDay = startedAt.slice(0, 10) === completedAt.slice(0, 10);
  return `${UTC_TIME.format(start)}–${(sameDay ? UTC_CLOCK : UTC_TIME).format(end)} UTC`;
}

/** The candle sources this scan scored from, so two scans on one page cannot be mistaken. */
function sourcesLabel(scan: MarketScan): string {
  const providers = scan.cohorts.flatMap((cohort) =>
    cohort.status === 'UNSUPPORTED' || !cohort.provider
      ? []
      : [PROVIDER_LABEL[cohort.provider] ?? cohort.provider],
  );
  return [...new Set(providers)].join(' + ') || 'No candle source';
}

function universeLabel(source: string): string {
  if (source === TRADINGVIEW_DEV_UNIVERSE_SOURCE) return 'requested';
  return source === 'assets_status' ? 'in the Markets universe' : 'in the sample preview universe';
}

/**
 * Where the scanned crypto pairs trade, from the instruments the scan recorded: "Binance
 * Spot" for `BINANCE:` pairs. A venue, never the data source. Null without crypto results.
 */
function venueLabel(scan: MarketScan): string | null {
  const venues = new Set(
    scan.results.flatMap((result) =>
      result.assetClass === 'crypto' && result.instrument ? [result.instrument.split(':')[0]] : [],
    ),
  );
  if (venues.size === 0) return null;
  return [...venues].map((venue) => (venue === 'BINANCE' ? 'Binance Spot' : venue)).join(' + ');
}

/** How a timeframe's days are cut, per scanned class. */
const DAY_BASIS: Record<ScanCohort['assetClass'], string> = {
  crypto: 'UTC days',
  equity: 'New York sessions',
  forex: 'not scanned',
};

/** What a scan's evaluated members are called in running text. */
const CLASS_NOUN: Record<ScanCohort['assetClass'], string> = {
  crypto: 'crypto',
  equity: 'equities & ETFs',
  forex: 'forex',
};

/** One fact in the scan header: a label, its value, and an optional quieter line under it. */
export function Fact({
  label,
  value,
  detail,
}: Readonly<{ label: string; value: ReactNode; detail?: ReactNode }>) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {detail && <dd className="market-scan-sub">{detail}</dd>}
    </div>
  );
}

/** Where a development scan's bars came from, and what it does not establish. */
function DevSourceNotes({
  scan,
  source,
  fromFile,
}: Readonly<{ scan: MarketScan; source: TradingViewDevSource; fromFile: boolean }>) {
  const requested = new Set(Object.values(source.symbols));
  const asOfLabel = scan.cohorts[0] ? dataAsOfLabel(scan.cohorts[0]) : null;
  const crypto = scan.cohorts[0]?.assetClass === 'crypto';
  const venue = venueLabel(scan);
  const alerted = source.pineAlerts?.symbols.filter((symbol) => requested.has(symbol)) ?? [];
  const { retrieval } = source;
  let alerts = 'TradingView alerts were not checked.';
  if (source.snapshotOnly) alerts = 'No TradingView alert check is recorded with this snapshot.';
  else if (source.pineAlerts) {
    alerts =
      alerted.length === 0
        ? `No TradingView alert exists on any of these symbols (checked ${UTC_TIME.format(Date.parse(source.pineAlerts.checkedAt))} UTC), so none of these setups was emitted by Pine.`
        : `TradingView alerts exist on ${alerted.join(', ')}; a setup here is still Popup's calculation, not proof an alert fired.`;
  }
  return (
    <section className="market-scan-coverage" aria-label="Source and limitations">
      <h3 className="market-scan-label">Source and limitations</h3>
      <ul className="market-scan-list market-scan-notes">
        <li>
          {fromFile
            ? 'Opened from a file you chose, held in this tab’s memory only: closing it or reloading the page drops it, and nothing re-reads it. Opening it fetched no TradingView bars and ran no new scan, and nothing re-scans on a schedule.'
            : 'Reloading this page re-reads this import; it does not fetch new TradingView bars, and nothing re-scans on a schedule.'}{' '}
          A new scan needs the owner&rsquo;s agent session to retrieve bars and run the import again
          (owner runbook in docs/MARKET_SCANNER.md). Its ranks, scores and coverage are never merged
          into the browser’s daily model scan.
        </li>
        <li>
          Daily bars retrieved by the owner&rsquo;s agent session through TradingView&rsquo;s MCP
          server ({source.tool}, {source.interval}){' '}
          {retrieval
            ? `from ${UTC_TIME.format(Date.parse(retrieval.startedAt))} to ${UTC_TIME.format(Date.parse(retrieval.completedAt))} UTC`
            : `and scored as of ${UTC_TIME.format(scan.evaluationTime)} UTC`}
          , then imported and scored locally. The app has no TradingView connection; this is a
          development scan, not a licensed product feed, and it does not refresh.
        </li>
        {source.snapshotOnly && (
          <li>
            Only the saved snapshot is kept for this scan, not a view of it. A snapshot does not
            record when retrieval started, TradingView&rsquo;s notice, how its members were chosen
            or an alert check, so none of them is shown.
          </li>
        )}
        {source.notice !== null && (
          <li>TradingView&rsquo;s notice: &ldquo;{source.notice}&rdquo;</li>
        )}
        {crypto ? (
          <>
            <li>
              Instruments: {venue ?? 'crypto'} USDT pairs, requested by their exact TradingView
              symbols. {venue ?? 'The exchange'} is where these pairs trade, not where the candles
              came from: they are TradingView&rsquo;s, no Binance candle was read, and Popup places
              no orders.
            </li>
            <li>
              One cutoff for every pair, the retrieval start ({UTC_TIME.format(scan.evaluationTime)}{' '}
              UTC): a daily candle counts only once its UTC day closed before it, so{' '}
              {source.notice === null ? 'a' : 'the notice’s'} &ldquo;still forming&rdquo; bar, and
              any day that closed during retrieval, is never scored. Each score rests on the last{' '}
              {scan.cohorts[0]?.minClosedCandles} closed UTC days ({asOfLabel ?? 'none evaluated'}).
              Data may be delayed under the owner&rsquo;s plan.
            </li>
          </>
        ) : (
          <>
            <li>
              Split-adjusted only: dividends are not adjusted, and TradingView reports no split
              events, so an unadjusted split could not be cross-checked.
            </li>
            <li>
              {source.notice === null ? 'A' : 'The notice’s'} &ldquo;still forming&rdquo; bar is
              never scored: a session counts only once final (9h after its close), and each score
              rests on the last {scan.cohorts[0]?.minClosedCandles} final sessions (
              {asOfLabel ?? 'none evaluated'}). Data may be delayed under the owner&rsquo;s plan.
            </li>
          </>
        )}
        <li>{alerts}</li>
        <li>
          Universe:{' '}
          {source.selectionRule ??
            `${scan.universe.members.length} requested; how they were chosen is not recorded with this snapshot.`}
        </li>
      </ul>
    </section>
  );
}

function unsupportedBreakdown(results: readonly ScanAssetResult[]): string {
  const count = (assetClass: ScanAssetResult['assetClass']) =>
    results.filter((result) => result.status === 'UNSUPPORTED' && result.assetClass === assetClass)
      .length;
  const equities = count('equity');
  const forex = count('forex');
  return [
    equities > 0 && `${equities} ${equities === 1 ? 'equity' : 'equities'}`,
    forex > 0 && `${forex} forex`,
  ]
    .filter(Boolean)
    .join(', ');
}

function CachedAge({ result, scan }: Readonly<{ result: ScanAssetResult; scan: MarketScan }>) {
  if (!result.cached || result.fetchedAt === null) return null;
  return (
    <span className="market-scan-fit">
      Cached data, fetched {ageLabel(scan.evaluationTime - result.fetchedAt)} before this scan
    </span>
  );
}

/** "2 from cache, fetched up to 3h 05m before this scan"; null when nothing was cached. */
function cacheLabel(members: readonly ScanAssetResult[], evaluationTime: number): string | null {
  const ages = members.flatMap((result) =>
    result.cached && result.fetchedAt !== null ? [evaluationTime - result.fetchedAt] : [],
  );
  if (ages.length === 0) return null;
  return `${ages.length} from cache, fetched up to ${ageLabel(Math.max(...ages))} before this scan`;
}

function CohortRow({ cohort, scan }: Readonly<{ cohort: ScanCohort; scan: MarketScan }>) {
  const { coverage } = cohort;
  const members = scan.results.filter((result) => result.assetClass === cohort.assetClass);
  const unsupported = cohort.status === 'UNSUPPORTED';
  // Source, policy and data time are the scan header's; only why a class was skipped is new here.
  const source = unsupported
    ? (members.find((result) => result.status === 'UNSUPPORTED')?.detail ??
      'No validated daily candle source.')
    : null;
  return (
    <li className="market-scan-cohort">
      <span className="market-scan-cohort-name">
        {CLASS_LABEL[cohort.assetClass]}{' '}
        <span className="market-scan-rule">{cohort.timeframe.toUpperCase()}</span>
      </span>
      <span className="market-scan-cohort-count">
        {unsupported
          ? `Not scanned · ${coverage.configured}`
          : `${coverage.evaluated} of ${coverage.supported} evaluated`}
      </span>
      {source && <span className="market-scan-rationale">{source}</span>}
    </li>
  );
}

/** A development import, and whether it is the published view, a saved scan or an opened file. */
function DevImportBadges({ saved }: Readonly<{ saved: TradingViewSavedScan | undefined }>) {
  let shown = 'Latest published scan';
  if (saved?.fromFile) shown = 'Opened from a file you chose';
  else if (saved) shown = 'Saved scan, not the published view';
  return (
    <>
      <span className="market-scan-status market-scan-dev">Historical dev import</span>
      <span className="market-scan-status market-scan-dev">{shown}</span>
    </>
  );
}

/** When the agent session retrieved the bars; a saved snapshot alone never recorded it. */
function RetrievedFact({ retrieval }: Readonly<{ retrieval: TradingViewDevSource['retrieval'] }>) {
  return retrieval ? (
    <Fact
      label="Retrieved"
      value={retrievalLabel(retrieval)}
      detail="Owner's agent session; does not refresh"
    />
  ) : (
    <Fact label="Retrieved" value="Not recorded" detail="Saved snapshot only; does not refresh" />
  );
}

/**
 * Which scan this is, before anything in it: a live check computed in this browser (never
 * saved, no scan ID) or a saved TradingView scan read from a local file. It states study
 * eligibility as separate, never as a property of being saved.
 */
function ViewingNote({
  scan,
  completedAt,
  scanning,
  source,
  scanId,
}: Readonly<{
  scan: MarketScan;
  completedAt: number;
  scanning: boolean;
  source: TradingViewDevSource | undefined;
  scanId: string | undefined;
}>) {
  const scanned = scan.cohorts.filter((cohort) => cohort.status !== 'UNSUPPORTED');
  const classes = scanned.map((cohort) => CLASS_NOUN[cohort.assetClass]).join(' + ');
  const asOf = scanned.map(dataAsOfLabel).filter(Boolean).join('; ') || 'no candle evaluated';
  const scope = `${scan.coverage.evaluated} of ${scan.coverage.supported} ${classes || 'assets'} evaluated`;
  if (source) {
    const retrieved = source.retrieval
      ? `retrieved ${retrievalLabel(source.retrieval)}`
      : 'retrieval time not recorded';
    return (
      <div className="scan-viewing is-saved" role="note" aria-label="What this view shows">
        <p className="scan-viewing-title">
          <strong>Saved TradingView scan</strong>{' '}
          {scanId ? <code>{scanId}</code> : <span>scan ID not recorded</span>}
        </p>
        <p>
          {sourcesLabel(scan)} · {asOf} · {scope} · {retrieved}
        </p>
        <p className="market-scan-sub">
          Read from a local file; it does not refresh. Study eligibility is checked separately:
          being saved does not make a scan part of any study.
        </p>
      </div>
    );
  }
  const sample = scan.universe.source !== 'assets_status';
  return (
    <div className="scan-viewing is-live" role="note" aria-label="What this view shows">
      <p className="scan-viewing-title">
        <strong>{sample ? 'Sample preview check' : 'Live browser check'}</strong>{' '}
        <span>not saved, no scan ID</span>
      </p>
      <p>
        {sourcesLabel(scan)} · {asOf} · {scope} ·{' '}
        {scanning ? 'Re-scanning in this browser' : 'computed in this browser'}
      </p>
    </div>
  );
}

/**
 * What a Markets scan covered and found: universe, coverage, freshness, and
 * every evaluated asset for review, each explainable from its recorded values.
 * Setups are chart conditions, not orders — there is nothing to execute here.
 */
export function MarketScanSummary({
  scan,
  completedAt,
  scanning,
  failed,
  source,
  scanId,
  changes,
  choice,
  reviewByTicker = false,
}: Readonly<{
  scan: MarketScan | undefined;
  completedAt: number;
  scanning: boolean;
  failed: boolean;
  /** Set for the local TradingView development scan, which adds its provenance and full ranking. */
  source?: TradingViewDevSource;
  /** The TradingView import's scan ID, named by a Spot scenario's evidence. */
  scanId?: string;
  /** The TradingView import against its baseline, and how that baseline was chosen. */
  changes?: ScanComparison;
  choice?: BaselineChoice;
  reviewByTicker?: boolean;
}>) {
  if (!scan) {
    return (
      <section className="market-scan" aria-label="Model Evidence" aria-busy={scanning}>
        <header className="market-scan-head">
          <h2 className="market-scan-title">Model Evidence</h2>
        </header>
        {failed ? (
          <Alert tone="error">
            The Model Evidence check could not run. Scores are unavailable.
          </Alert>
        ) : (
          <LoadingState>Scanning…</LoadingState>
        )}
      </section>
    );
  }
  const failures = scan.results.filter(
    (result) => result.status !== 'EVALUATED' && result.status !== 'UNSUPPORTED',
  );
  const { coverage } = scan;
  const title = source ? 'TradingView development scan' : 'Model Evidence';
  const scanned = scan.cohorts.filter((cohort) => cohort.status !== 'UNSUPPORTED');
  const now = Date.now();
  const freshness = scanned.flatMap((cohort) => cohortFreshness(cohort, now) ?? []);
  const stale = freshness.some((item) => item.stale);
  const policies = [...new Set(scanned.map((cohort) => cohort.candlePolicyVersion))];
  const cached = scanned.flatMap(
    (cohort) =>
      cacheLabel(
        scan.results.filter((result) => result.assetClass === cohort.assetClass),
        scan.evaluationTime,
      ) ?? [],
  );
  const coverageDetail = [
    `${coverage.configured} ${universeLabel(scan.universe.source)}`,
    coverage.notEvaluated > 0 && `${coverage.notEvaluated} failed`,
    coverage.unsupported > 0 &&
      `${coverage.unsupported} not scanned (${unsupportedBreakdown(scan.results)})`,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section className={cn('market-scan', source && 'market-scan-devscan')} aria-label={title}>
      <header className="market-scan-head">
        <div className="market-scan-heading">
          <h2 className="market-scan-title">{title}</h2>
          <div className="market-scan-state">
            <span className={cn('market-scan-status', `market-scan-${scan.status.toLowerCase()}`)}>
              {STATUS_LABEL[scan.status]}
            </span>
            {stale && <span className="market-scan-status market-scan-partial">Stale</span>}
            {source && <DevImportBadges saved={choice?.saved} />}
            {scanning && <span>Re-scanning…</span>}
            {source ? (
              <span>Imported {UTC_TIME.format(completedAt)} UTC</span>
            ) : (
              <RecordedTime
                value={completedAt}
                provenance={{ derived: 'this browser’s clock when the check finished' }}
                label="Calculated"
                seconds
              />
            )}
          </div>
        </div>
        <ViewingNote
          scan={scan}
          completedAt={completedAt}
          scanning={scanning}
          source={source}
          scanId={scanId}
        />
        <dl className="market-scan-stats">
          <Fact
            label="Source"
            value={sourcesLabel(scan)}
            detail={[`model ${scan.modelVersion}`, ...policies].filter(Boolean).join(' · ')}
          />
          <Fact
            label="Timeframe"
            value={scan.timeframe.toUpperCase()}
            detail={scanned.map((cohort) => DAY_BASIS[cohort.assetClass]).join(' · ') || null}
          />
          <Fact
            label="Data as of"
            value={scanned.map(dataAsOfLabel).filter(Boolean).join('; ') || 'None evaluated'}
            detail={
              (freshness.length > 0 || cached.length > 0) && (
                <>
                  <span className={cn(stale && 'scan-stale')}>
                    {freshness.map((item) => item.detail).join('; ')}
                  </span>
                  {cached.length > 0 && <span className="block">{cached.join('; ')}</span>}
                </>
              )
            }
          />
          <Fact
            label="Coverage"
            value={`${coverage.evaluated} of ${coverage.supported} evaluated`}
            detail={coverageDetail}
          />
          {source && <RetrievedFact retrieval={source.retrieval} />}
          {source && venueLabel(scan) && (
            <Fact
              label="Venue"
              value={venueLabel(scan)}
              detail="USDT pairs; where they trade, not the data source"
            />
          )}
        </dl>
      </header>
      {scanned.length > 0 && (
        <ScanReview
          scan={scan}
          scanId={scanId}
          source={source}
          changes={changes}
          choice={choice}
          reviewByTicker={reviewByTicker}
        />
      )}
      {failures.length > 0 && (
        <section className="market-scan-failures" aria-label="Not evaluated this scan">
          <h3 className="market-scan-label">Not evaluated this scan</h3>
          <ul className="market-scan-list">
            {failures.map((result) => (
              <li key={result.ticker} className="market-scan-failure">
                <span className="market-scan-ticker">{result.ticker}</span>
                <span className="market-scan-fail-code">{scanStatusLabel(result)}</span>
                <span className="market-scan-rationale">{result.detail}</span>
                <CachedAge result={result} scan={scan} />
              </li>
            ))}
          </ul>
          {source && failures.some((result) => result.assetClass === 'crypto') && (
            <p className="market-scan-fit">
              No score or setup was recorded for these, so none has evidence or a scenario panel:
              the evidence is missing, which is not a negative reading.
            </p>
          )}
        </section>
      )}
      {scan.cohorts.length > 1 && (
        <section className="market-scan-coverage" aria-label="Coverage by asset class">
          <h3 className="market-scan-label">Coverage by asset class and timeframe</h3>
          <ul className="market-scan-list">
            {scan.cohorts.map((cohort) => (
              <CohortRow key={cohort.assetClass} cohort={cohort} scan={scan} />
            ))}
          </ul>
        </section>
      )}
      {source && (
        <DevSourceNotes scan={scan} source={source} fromFile={choice?.saved?.fromFile === true} />
      )}
    </section>
  );
}
