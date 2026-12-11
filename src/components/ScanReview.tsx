import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, Minus, X } from 'lucide-react';
import { SpotChartLink } from '@/components/SpotChartLink';
import { RecordSpotNoEntry } from '@/components/RecordSpotNoEntry';
import { ScanChanges, type BaselineChoice } from '@/components/ScanChanges';
import { Button, IconButton } from '@/components/ui/button';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { SearchField } from '@/components/ui/search-field';
import { SegmentedButtons } from '@/components/ui/segmented-buttons';
import { Select } from '@/components/ui/select';
import { SpotScenario } from '@/components/SpotScenario';
import { moveRowFocus, useResearchSelection } from '@/hooks/useResearchSelection';
import { useWide } from '@/hooks/useWide';
import {
  FLAT_MOMENTUM,
  LONG_SETUP_MIN_SCORE,
  momentumBias,
  REGIME_HIGH_VOLATILITY,
  REGIME_LABELS,
  RISK_SETUP_MAX_SCORE,
  type CanonicalScore,
  type MarketRegime,
  type ModelSetups,
} from '@/lib/canonicalModel';
import {
  compareTickers,
  type MarketScan,
  type ScanAssetResult,
  type ScanCohort,
} from '@/lib/marketScanner';
import { exactSymbol, type ScanComparison } from '@/lib/scanChanges';
import { spotSymbol } from '@/lib/tradingViewSymbol';
import {
  ageLabel,
  candidateStatus,
  CLASS_LABEL,
  clauseShortfall,
  clauseValue,
  cohortFreshness,
  dataAsOfLabel,
  explainResult,
  filtersActive,
  longContributions,
  matchesFilters,
  NO_FILTERS,
  percent,
  pineAlertNote,
  PROVIDER_LABEL,
  QUANT_FACTORS,
  ratio,
  resultAsOfLabel,
  riskLabel,
  rowReason,
  shortlist,
  symbolEvidence,
  UTC_TIME,
  viewResults,
  type ScanExplanation,
  type ScanFilters,
  type ScanView,
  type SetupCheck,
} from '@/lib/scanReview';
import { candidateEvidence } from '@/lib/spotExperiments';
import { toBinanceSymbol } from '@/lib/ticker';
import { plansSpot } from '@/lib/spotScenario';
import type { TradingViewDevSource, TradingViewSavedScan } from '@/lib/tradingViewDevScan';
import { cn } from '@/lib/utils';

/** Assets compared side by side, all from one cohort of one scan. */
const MAX_COMPARE = 3;

const VIEW_RULE: Record<ScanView, string> = {
  long: `ZC LONG: score ≥ ${LONG_SETUP_MIN_SCORE} and MACD momentum ≥ ${percent(FLAT_MOMENTUM)} of price`,
  risk: `ZC RISK: high volatility (ATR ≥ ${ratio(REGIME_HIGH_VOLATILITY)} of price), a low score (≤ ${RISK_SETUP_MAX_SCORE}), or both`,
  all: 'Every evaluated asset by score; most meet no setup',
};
const VIEW_NOUN: Record<ScanView, string> = {
  long: 'long setups',
  risk: 'risk warnings',
  all: 'ranked assets',
};

/** The factor bars shared with the asset details sheet: component score and applied weight. */
export function FactorBars({ model }: Readonly<{ model: Pick<CanonicalScore, 'components'> }>) {
  return (
    <ul className="quant-factors">
      {QUANT_FACTORS.map((factor) => {
        const value = model.components[factor.score];
        const weight = model.components.weights[factor.weight];
        return (
          <li key={factor.label} className="quant-factor">
            <span className="quant-factor-label">
              {factor.label} <span>({factor.source})</span>
            </span>
            <span className="quant-factor-track" aria-hidden="true">
              <span className="quant-factor-bar" style={{ width: `${value}%` }} />
            </span>
            <span className="quant-factor-value">{Math.round(value)}</span>
            <span className="quant-factor-weight">{Math.round(weight * 100)}% weight</span>
          </li>
        );
      })}
    </ul>
  );
}

function SetupTags({ result }: Readonly<{ result: ScanAssetResult }>) {
  const risk = riskLabel(result);
  return (
    <>
      {result.setups?.long && <span className="market-scan-tag is-long">Long setup</span>}
      {risk && <span className="market-scan-tag is-risk">{risk}</span>}
    </>
  );
}

/** Rank, score, setup and Pine alert are four different things; say so once, above the results. */
function ReadingGuide({
  scan,
  source,
}: Readonly<{ scan: MarketScan; source: TradingViewDevSource | undefined }>) {
  let alerts = 'This scan reads no TradingView alerts.';
  if (source) {
    const requested = new Set(Object.values(source.symbols));
    const alerted = source.pineAlerts?.symbols.filter((symbol) => requested.has(symbol)) ?? [];
    if (source.snapshotOnly) alerts = 'No alert check is recorded with this snapshot.';
    else if (!source.pineAlerts) alerts = 'Alerts were not checked for this import.';
    else if (alerted.length === 0) alerts = 'None exists on these symbols.';
    else alerts = `Alerts exist on ${alerted.join(', ')}.`;
  }
  return (
    <details className="scan-guide-details">
      <summary>How to read rank, score, setups and alerts</summary>
      <dl className="scan-guide">
        <div>
          <dt>Rank</dt>
          <dd>
            Order by score within one asset class in this scan. Relative only: #1 is not a buy, and
            ranks never cross classes.
            {source &&
              scan.cohorts.some((cohort) => cohort.assetClass === 'equity') &&
              ' A retrospective study of this universe found higher ranks followed by smaller price changes than the same-date average, not larger ones (docs/SCANNER_RESEARCH.md).'}
          </dd>
        </div>
        <div>
          <dt>Score</dt>
          <dd>
            How closely the asset meets the technical conditions of model {scan.modelVersion}: a
            0–100 blend of RSI, MACD and ATR factors. Not a probability, a valuation or a
            demonstrated expected return.
          </dd>
        </div>
        <div>
          <dt>Setup</dt>
          <dd>
            ZC LONG or ZC RISK holding on the last closed bar: a standing condition that may have
            held for days. Not an order. A Risk warning names the clause that holds it: high
            volatility (ATR ≥ {ratio(REGIME_HIGH_VOLATILITY)} of price), a low score (≤{' '}
            {RISK_SETUP_MAX_SCORE}), or both. It describes the readings; it is not a sell signal or
            a forecast.
            {source &&
              scan.cohorts.some((cohort) => cohort.assetClass === 'crypto') &&
              ' In the frozen crypto study’s history (25 pairs, Sep 2024 to Nov 2026), high volatility held on 85.5% of evaluated pair-days. It measures ATR relative to price, not a coming decline, and that share is not a rule for other periods (docs/MODEL_DIAGNOSTIC.md).'}
          </dd>
        </div>
        <div>
          <dt>Pine alert</dt>
          <dd>Fires only on the bar a condition turns true, where an alert is set. {alerts}</dd>
        </div>
      </dl>
    </details>
  );
}

/** The row's setup labels for its accessible name: the same words its tags show. */
function setupWords(result: ScanAssetResult): string {
  const words = [result.setups?.long && 'Long setup', riskLabel(result)];
  return words.filter(Boolean).join(', ') || 'No setup';
}

/**
 * One ranked asset. The row itself opens its evidence: beside the list on a wide
 * screen, in the explanation sheet on a narrow one. Compare is a small checkbox.
 */
function ResultRow({
  result,
  symbol,
  showModelRank,
  selected,
  tabStop,
  wide,
  evidenceId,
  compared,
  compareDisabled,
  onCompare,
  onSelect,
}: Readonly<{
  result: ScanAssetResult;
  symbol: string | undefined;
  showModelRank: boolean;
  selected: boolean;
  /** The one row the Tab key reaches: the selected row, else the first. */
  tabStop: boolean;
  wide: boolean;
  evidenceId: string | undefined;
  compared: boolean;
  /** The id of the visible note saying why Compare is off, or null when it is on. */
  compareDisabled: string | null;
  onCompare: (ticker: string) => void;
  onSelect: (ticker: string, opener: HTMLElement | null) => void;
}>) {
  const setup = result.setups?.long || result.setups?.risk;
  const reasonId = useId();
  const score = result.model?.signal_score;
  const rankLabel = showModelRank ? `, rank ${result.rank}, score ${score}` : '';
  return (
    <li className={cn('scan-row', selected && 'is-selected')}>
      <button
        type="button"
        className="scan-row-main"
        data-scan-row={result.ticker}
        aria-label={`${result.ticker}${rankLabel}, ${setupWords(result)}`}
        aria-describedby={reasonId}
        aria-current={selected ? 'true' : undefined}
        aria-controls={wide ? evidenceId : undefined}
        aria-haspopup={wide ? undefined : 'dialog'}
        tabIndex={tabStop ? 0 : -1}
        onClick={(event) => onSelect(result.ticker, event.currentTarget)}
        onKeyDown={(event) => moveRowFocus(event, '.scan-results', '.scan-row-main')}
      >
        {showModelRank && <span className="market-scan-rank">#{result.rank}</span>}
        <span className="scan-row-asset">
          <span className="market-scan-ticker underline decoration-text-muted underline-offset-4">
            {result.ticker}
          </span>
          {symbol && <span className="scan-row-symbol">{symbol}</span>}
        </span>
        {showModelRank && (
          <span className="market-scan-score">
            <span className="scan-score-label">Score </span>
            {score}
          </span>
        )}
        <span className="scan-row-setup">
          {setup ? (
            <SetupTags result={result} />
          ) : (
            <span className="market-scan-tag">No setup</span>
          )}
        </span>
        <span id={reasonId} className="scan-row-reason">
          {result.model && result.setups && rowReason(explainResult(result.model, result.setups))}
        </span>
      </button>
      <label className="scan-compare-toggle">
        <input
          type="checkbox"
          name="scan-compare"
          value={result.ticker}
          aria-label={`Compare ${result.ticker}`}
          aria-describedby={compareDisabled ?? undefined}
          checked={compared}
          disabled={compareDisabled !== null}
          onChange={() => onCompare(result.ticker)}
        />
      </label>
    </li>
  );
}

function setupCell(check: SetupCheck): string {
  if (check.holds) {
    const met = check.clauses.filter((clause) => clause.met);
    return `Holds: ${met.map(clauseValue).join(', ')}`;
  }
  const unmet = check.clauses.filter((clause) => !clause.met);
  return `Not met: ${unmet.map(clauseShortfall).join('; ')}`;
}

function fetchedLabel(result: ScanAssetResult, scan: MarketScan): string {
  if (result.assetClass === 'crypto') return 'During this scan';
  if (result.fetchedAt === null) return 'Not recorded';
  const age = scan.evaluationTime - result.fetchedAt;
  return result.cached
    ? `Cached, ${ageLabel(age)} before the scan`
    : `${ageLabel(age)} before the scan`;
}

/** Up to three assets of one cohort side by side, every cell a recorded value. */
function Comparison({
  id,
  results,
  cohort,
  scan,
  source,
  onRemove,
  onClear,
}: Readonly<{
  id: string;
  results: readonly ScanAssetResult[];
  cohort: ScanCohort;
  scan: MarketScan;
  source: TradingViewDevSource | undefined;
  onRemove: (ticker: string) => void;
  onClear: () => void;
}>) {
  const rows = results.flatMap((result) =>
    result.model && result.setups
      ? [{ result, model: result.model, explanation: explainResult(result.model, result.setups) }]
      : [],
  );
  const label = CLASS_LABEL[cohort.assetClass];
  const field = (
    name: string,
    value: (row: (typeof rows)[number]) => string,
  ): [string, (row: (typeof rows)[number]) => string] => [name, value];
  const fields = [
    field('Rank', ({ result }) => `#${result.rank} of ${cohort.coverage.evaluated}`),
    field('Score', ({ model }) => String(model.signal_score)),
    field(
      'Regime',
      ({ model, explanation }) => `${REGIME_LABELS[model.regime]}: ${explanation.regimeRule}`,
    ),
    field('ZC LONG', ({ explanation }) => setupCell(explanation.long)),
    field('ZC RISK', ({ explanation }) => setupCell(explanation.risk)),
    ...QUANT_FACTORS.map((factor) =>
      field(factor.label, ({ model }) => {
        const score = Math.round(model.components[factor.score]);
        const weight = Math.round(model.components.weights[factor.weight] * 100);
        return `${factor.reading(model.inputs)} → ${score} × ${weight}%`;
      }),
    ),
    field('Last evaluated', ({ result }) => resultAsOfLabel(result)),
    field('Window', ({ result }) => `${result.closedCandles} closed`),
    field('Fetched', ({ result }) => fetchedLabel(result, scan)),
  ];
  return (
    <section id={id} tabIndex={-1} className="scan-compare" aria-label={`${label} comparison`}>
      <div className="scan-compare-head">
        <h4 className="market-scan-label">
          Compare {rows.length} of {MAX_COMPARE}{' '}
          <span className="market-scan-rule">{label} only, this scan</span>
        </h4>
        <Button type="button" variant="outline" size="compact" onClick={onClear}>
          Clear
        </Button>
      </div>
      {rows.length < 2 ? (
        <p className="market-scan-empty">
          Select up to {MAX_COMPARE - rows.length} more {label.toLowerCase()} to compare.
        </p>
      ) : (
        <div
          className="scan-compare-scroll"
          role="region"
          tabIndex={0} // NOSONAR(S6845): a scrollable region must take focus so the keyboard can scroll it
          aria-label="Comparison table, scrolls sideways on narrow screens"
        >
          <table className="scan-compare-table">
            <thead>
              <tr>
                <th scope="col">Recorded</th>
                {rows.map(({ result }) => (
                  <th key={result.ticker} scope="col">
                    <span className="market-scan-ticker">{result.ticker}</span>
                    {source?.symbols[result.ticker] && (
                      <span className="market-scan-rank">{source.symbols[result.ticker]}</span>
                    )}
                    <IconButton
                      type="button"
                      variant="outline"
                      aria-label={`Remove ${result.ticker} from comparison`}
                      onClick={() => onRemove(result.ticker)}
                    >
                      <X size={12} aria-hidden="true" />
                    </IconButton>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fields.map(([name, value]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {rows.map((row) => (
                    <td key={row.result.ticker}>{value(row)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="market-scan-note">
        Same scan, asset class, {scan.timeframe.toUpperCase()} timeframe and model{' '}
        {scan.modelVersion}. The scores order these assets within this scan; their gaps are not
        probabilities or expected returns.
      </p>
    </section>
  );
}

/**
 * One candidate: rank, score, Long status and model Risk status in plain words, the blend
 * terms behind a disclosure, and a button that opens its existing evidence.
 */
function Candidate({
  result,
  evaluated,
  selected,
  wide,
  evidenceId,
  onSelect,
}: Readonly<{
  result: ScanAssetResult;
  evaluated: number;
  selected: boolean;
  wide: boolean;
  evidenceId: string | undefined;
  onSelect: (ticker: string, opener: HTMLElement) => void;
}>) {
  const statusId = useId();
  if (!result.model || !result.setups) return null;
  const { long, risk, terms } = candidateStatus(explainResult(result.model, result.setups));
  return (
    <li className={cn('scan-candidate', selected && 'is-selected')}>
      <p className="scan-candidate-head">
        <span className="market-scan-ticker">{result.ticker}</span>
        <span className="scan-row-symbol">
          {exactSymbol(result) ?? result.instrument ?? 'Instrument not recorded'}
        </span>
      </p>
      <dl id={statusId} className="scan-candidate-status">
        <div>
          <dt>Rank</dt>
          <dd>
            {result.rank} of {evaluated} evaluated
          </dd>
        </div>
        <div>
          <dt>Score</dt>
          <dd>{result.model.signal_score} of 100</dd>
        </div>
        <div>
          <dt>Long</dt>
          <dd>
            <span className={cn('scan-candidate-state', long.holds && 'is-long')}>
              {long.label}
            </span>{' '}
            <span className="scan-candidate-detail">({long.detail})</span>
          </dd>
        </div>
        <div>
          <dt>Model Risk</dt>
          <dd>
            <span className={cn('scan-candidate-state', risk.holds && 'is-risk')}>
              {risk.label}
            </span>{' '}
            <span className="scan-candidate-detail">({risk.detail})</span>
          </dd>
        </div>
      </dl>
      <details className="scan-candidate-terms">
        <summary>Score contributions</summary>
        <p className="market-scan-fit">
          Each factor&rsquo;s component score × its weight in the recorded blend, largest first.
        </p>
        <ul className="market-scan-fit">
          {terms.map((term) => (
            <li key={term}>{term}</li>
          ))}
        </ul>
      </details>
      <Button
        type="button"
        className="scan-candidate-open"
        aria-label={`Open evidence: ${result.ticker}, rank ${result.rank} of ${evaluated}, score ${result.model.signal_score}, ${setupWords(result)}`}
        aria-describedby={statusId}
        aria-current={selected ? 'true' : undefined}
        aria-controls={wide ? evidenceId : undefined}
        aria-haspopup={wide ? undefined : 'dialog'}
        onClick={(event) => onSelect(result.ticker, event.currentTarget)}
      >
        Open evidence
      </Button>
    </li>
  );
}

/** Rank, score, Long and model Risk in plain words, with the model's own thresholds. */
function CandidateKey({ modelVersion }: Readonly<{ modelVersion: string }>) {
  return (
    <dl className="scan-candidate-key" data-tour="scan-key">
      <div>
        <dt>Rank</dt>
        <dd>
          Order by score among the pairs evaluated in this scan only. Not a buy recommendation.
        </dd>
      </div>
      <div>
        <dt>Score</dt>
        <dd>
          0–100: how closely the readings match model {modelVersion}&rsquo;s technical conditions.
          Not a probability of profit.
        </dd>
      </div>
      <div>
        <dt>Long</dt>
        <dd>
          Long conditions are met only when score ≥ {LONG_SETUP_MIN_SCORE} and MACD momentum ≥{' '}
          {percent(FLAT_MOMENTUM)} of price, both on the last closed daily candle.
        </dd>
      </div>
      <div>
        <dt>Model Risk</dt>
        <dd>
          A model Risk flag means high volatility (ATR ≥ {ratio(REGIME_HIGH_VOLATILITY)} of price),
          a low score (≤ {RISK_SETUP_MAX_SCORE}), or both. It describes recorded readings; it is not
          a sell signal or a forecast.
        </dd>
      </div>
    </dl>
  );
}

/**
 * The candidates to review first in one asset class: up to five of its evaluated assets in
 * recorded rank, from the whole scan (docs/MARKET_SCANNER.md#candidates-to-review-first).
 * Prioritized for review by this model, relative to this universe and scan; never a
 * recommendation, and never narrowed by the view or filters.
 */
function Candidates({
  cohort,
  scan,
  scanId,
  selected,
  wide,
  evidenceId,
  primary,
  onSelect,
}: Readonly<{
  cohort: ScanCohort;
  scan: MarketScan;
  scanId: string | undefined;
  selected: string | null;
  wide: boolean;
  evidenceId: string | undefined;
  /** The first ranked class carries the review's one Start review action. */
  primary: boolean;
  onSelect: (ticker: string, opener: HTMLElement) => void;
}>) {
  const titleId = useId();
  const label = CLASS_LABEL[cohort.assetClass];
  const noun = label.toLowerCase();
  const { coverage } = cohort;
  const candidates = shortlist(scan.results, cohort.assetClass);
  const freshness = cohortFreshness(cohort, Date.now());
  const stale = freshness?.stale === true;
  const longs = viewResults(scan.results, cohort.assetClass, 'long').length;
  const risks = candidates.filter((result) => result.setups?.risk).length;

  let longNote: string | null = null;
  if (candidates.length > 0 && !candidates.some((result) => result.setups?.long)) {
    const lower = longs === 1 ? 'asset meets' : 'assets meet';
    longNote =
      longs === 0
        ? `Long conditions not met by any evaluated ${noun} in this scan. These are the highest ranks only, not Long setups.`
        : `Long conditions not met by any of these; ${longs} lower-ranked ${lower} them (Long setups).`;
  }
  const first = candidates[0];

  return (
    <section className="scan-candidates" aria-labelledby={titleId}>
      <h3 id={titleId} className="market-scan-label">
        {stale ? 'Historical top ranks' : 'Candidates to review first'}{' '}
        <span className="market-scan-rule">
          {label}, prioritized by model {scan.modelVersion} in this scan
        </span>
      </h3>
      {/* Source, data time and freshness are the scan header's; only a stale verdict repeats. */}
      {(stale || scanId) && (
        <p className="scan-candidates-meta">
          {stale && <span className="market-scan-status market-scan-partial">Historical</span>}
          {scanId && (
            <span>
              Scan <code>{scanId}</code>
            </span>
          )}
          {stale && <span className="scan-stale">{freshness?.detail}</span>}
        </p>
      )}
      {candidates.length === 0 ? (
        <p className="market-scan-empty">
          No candidates: no {noun} asset was evaluated in this scan, so there is nothing to rank.
        </p>
      ) : (
        <>
          <p className="market-scan-fit scan-changes-note">
            {stale &&
              `Historical, not a current shortlist: these were the top ranks of their evaluated day, and the data no longer passes this scan's freshness rule. `}
            Ranked on {dataAsOfLabel(cohort)}: the top {candidates.length} of {coverage.evaluated}{' '}
            evaluated, relative to this universe and scan. Not a buy recommendation, a probability
            of profit or an executable order, and research has not shown that a higher rank predicts
            a better outcome. The view and filters do not change this list.
          </p>
          {primary && first && (
            <div className="scan-start">
              <Button
                type="button"
                size="compact"
                aria-controls={wide ? evidenceId : undefined}
                aria-haspopup={wide ? undefined : 'dialog'}
                onClick={(event) => onSelect(first.ticker, event.currentTarget)}
              >
                Start review: #{first.rank} {first.ticker}
              </Button>
              <p className="market-scan-fit">
                Opens the evidence for the highest-ranked candidate. Reviewing evidence is not a
                decision to buy, and a rank is not a buy recommendation.
              </p>
            </div>
          )}
          <CandidateKey modelVersion={scan.modelVersion} />
          <ul className="market-scan-list scan-candidate-list" aria-label={`${label} candidates`}>
            {candidates.map((result) => (
              <Candidate
                key={result.ticker}
                result={result}
                evaluated={coverage.evaluated}
                selected={selected === result.ticker}
                wide={wide}
                evidenceId={evidenceId}
                onSelect={onSelect}
              />
            ))}
          </ul>
          {longNote && <p className="market-scan-fit">{longNote}</p>}
          {risks > 0 && (
            <p className="market-scan-fit">
              {risks} of {candidates.length} carry a model Risk flag, named on each; a high rank
              does not remove it.
            </p>
          )}
        </>
      )}
      {coverage.notEvaluated > 0 && (
        <p className="market-scan-fit">
          {coverage.notEvaluated} of {coverage.supported} supported {noun} were not evaluated this
          scan and cannot appear here.
        </p>
      )}
    </section>
  );
}

function CohortResults({
  cohort,
  scan,
  view,
  filters,
  source,
  reviewByTicker,
  solo,
  selected,
  wide,
  evidenceId,
  compare,
  onCompare,
  onSelect,
  onClearCompare,
  onClearFilters,
}: Readonly<{
  cohort: ScanCohort;
  scan: MarketScan;
  view: ScanView;
  filters: ScanFilters;
  source: TradingViewDevSource | undefined;
  reviewByTicker: boolean;
  /** The scan's only cohort: its status, coverage and data time are the scan header's. */
  solo: boolean;
  selected: string | null;
  wide: boolean;
  evidenceId: string | undefined;
  compare: readonly string[];
  onCompare: (ticker: string) => void;
  onSelect: (ticker: string, opener: HTMLElement | null) => void;
  onClearCompare: () => void;
  onClearFilters: () => void;
}>) {
  const label = CLASS_LABEL[cohort.assetClass];
  const inView = viewResults(scan.results, cohort.assetClass, view);
  const viewNoun = reviewByTicker && view === 'all' ? 'evaluated assets' : VIEW_NOUN[view];
  if (reviewByTicker) inView.sort((a, b) => compareTickers(a.ticker, b.ticker));
  const shown = inView.filter((result) =>
    matchesFilters(result, filters, source?.symbols[result.ticker]),
  );
  const compared = compare.flatMap((ticker) => {
    const result = scan.results.find((item) => item.ticker === ticker);
    return result?.status === 'EVALUATED' && result.assetClass === cohort.assetClass
      ? [result]
      : [];
  });
  const compareClass = scan.results.find((item) => item.ticker === compare[0])?.assetClass;
  const freshness = cohortFreshness(cohort, Date.now());
  const { coverage } = cohort;
  const compareId = useId();
  const compareNoteId = useId();

  let empty = `None — all ${coverage.evaluated} supported assets were evaluated.`;
  if (coverage.evaluated === 0) empty = 'No asset in this class was evaluated this scan.';
  else if (cohort.status !== 'COMPLETE') {
    empty = `None among the ${coverage.evaluated} evaluated. This class's scan is incomplete, so this is not a full answer.`;
  }

  // One reason covers the whole cohort, so it is said once, in view, rather than per row.
  let compareOff: string | null = null;
  if (compareClass && compareClass !== cohort.assetClass) {
    compareOff = 'Compare assets from one asset class only.';
  } else if (compare.length >= MAX_COMPARE) {
    compareOff = `Compare at most ${MAX_COMPARE} assets. Remove one to add another.`;
  }
  const tabStop = shown.find((result) => result.ticker === selected)?.ticker ?? shown[0]?.ticker;

  return (
    <section className="market-scan-cohort-setups" aria-label={`${label} results`}>
      <h3 className="market-scan-label">
        {label}
        {!reviewByTicker && (
          <span className="market-scan-rule"> ranked only among {label.toLowerCase()}</span>
        )}
      </h3>
      {!solo && (
        <p className="scan-asof">
          <span className={cn('market-scan-status', `market-scan-${cohort.status.toLowerCase()}`)}>
            {cohort.status === 'COMPLETE' ? 'Complete' : 'Incomplete'}
          </span>
          <span>
            {coverage.evaluated} of {coverage.supported} evaluated
          </span>
          <span>{dataAsOfLabel(cohort) ?? 'No evaluated data'}</span>
          {freshness && (
            <span className={cn(freshness.stale && 'scan-stale')}>{freshness.detail}</span>
          )}
        </p>
      )}
      {compared.length > 0 && (
        <p className="market-scan-rule scan-view-rule">
          <Button
            type="button"
            variant="link"
            onClick={() => document.getElementById(compareId)?.focus()}
          >
            Comparing {compared.length}: go to comparison
          </Button>
        </p>
      )}
      {compareOff && shown.length > 0 && (
        <p id={compareNoteId} className="market-scan-fit scan-compare-off">
          {compareOff}
        </p>
      )}
      {shown.length > 0 && (
        <div className="scan-list-head" aria-hidden="true">
          <span className="scan-list-cols">
            {!reviewByTicker && <span>#</span>}
            <span>Asset</span>
            {!reviewByTicker && <span className="scan-list-score">Score</span>}
            <span>Setup</span>
            <span>Reason</span>
          </span>
          <span>Compare</span>
        </div>
      )}
      {shown.length > 0 ? (
        <ul className="market-scan-list scan-results">
          {shown.map((result) => (
            <ResultRow
              key={result.ticker}
              result={result}
              symbol={source?.symbols[result.ticker]}
              showModelRank={!reviewByTicker}
              selected={selected === result.ticker}
              tabStop={tabStop === result.ticker}
              wide={wide}
              evidenceId={evidenceId}
              compared={compare.includes(result.ticker)}
              compareDisabled={
                compareOff && !compare.includes(result.ticker) ? compareNoteId : null
              }
              onCompare={onCompare}
              onSelect={onSelect}
            />
          ))}
        </ul>
      ) : (
        <p className="market-scan-empty">
          {inView.length > 0 ? (
            <>
              No {viewNoun} match these filters ({inView.length} hidden).{' '}
              <Button type="button" variant="link" onClick={onClearFilters}>
                Clear filters
              </Button>
            </>
          ) : (
            empty
          )}
        </p>
      )}
      {shown.length > 0 && shown.length < inView.length && (
        <p className="market-scan-fit">
          Showing {shown.length} of {inView.length} {viewNoun}.
        </p>
      )}
      {cohort.assetClass === 'equity' && (
        <p className="market-scan-note">
          The model&rsquo;s predictive performance on equities and ETFs has not been validated.
          These are technical setups under model {scan.modelVersion}, not evidence that a company is
          undervalued.
        </p>
      )}
      {compared.length > 0 && (
        <Comparison
          id={compareId}
          results={compared}
          cohort={cohort}
          scan={scan}
          source={source}
          onRemove={onCompare}
          onClear={onClearCompare}
        />
      )}
    </section>
  );
}

export function ClauseList({ check }: Readonly<{ check: SetupCheck }>) {
  return (
    <div className="scan-check">
      <p className="scan-check-head">
        <span className="font-mono">{check.name}</span>
        <span className={cn('scan-check-state', check.holds && 'is-met')}>
          {check.holds ? 'Holds' : 'Does not hold'}
        </span>
        <span className="market-scan-rule">
          {check.join === 'all' ? 'needs every clause' : 'needs any clause'}
        </span>
      </p>
      <ul className="scan-clauses">
        {check.clauses.map((clause) => (
          <li key={clause.label} className={cn(clause.met && 'is-met')}>
            {clause.met ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Minus size={13} aria-hidden="true" />
            )}
            <span>
              {clause.name && `${clause.name} — `}
              {clause.label} {clause.rule}: <strong className="font-mono">{clause.actual}</strong>{' '}
              <span className="market-scan-rule">{clause.met ? 'met' : 'not met'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "+12.3" or "−4.0": a margin to one decimal, never "-0.0". */
function signedMargin(margin: number): string {
  const value = Number(margin.toFixed(1)) || 0;
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}`;
}

/** Two titled lists side by side: what moves toward a threshold and what moves away. */
function Effects({
  toward,
  away,
}: Readonly<{
  toward: { title: string; lines: readonly string[]; empty: string };
  away: { title: string; lines: readonly string[]; empty: string };
}>) {
  return (
    <div className="scan-effects">
      {[toward, away].map(({ title, lines, empty }) => (
        <div key={title}>
          <h5 className="scan-effects-title">{title}</h5>
          {lines.length > 0 ? (
            <ul className="market-scan-notes">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="market-scan-empty">{empty}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * What holds or does not hold ZC RISK when it is the setup the explanation weighs: the
 * high-volatility regime by itself, or each factor's points against score ≤ 28.
 */
function RiskEffects({ explanation }: Readonly<{ explanation: ScanExplanation }>) {
  return (
    <div className="scan-check-effects">
      {explanation.weighed && (
        <p className="market-scan-fit">
          Weighed against ZC RISK&rsquo;s score ≤ {explanation.threshold}. Each factor&rsquo;s
          points are its weight × its distance from {explanation.threshold}; together they come to{' '}
          {signedMargin(explanation.margin)}, the unrounded score&rsquo;s margin.
        </p>
      )}
      <Effects
        toward={{
          title: 'Toward the model Risk flag',
          lines: explanation.supports,
          empty: 'Nothing recorded moves toward it.',
        }}
        away={{
          title: 'Away from it',
          lines: explanation.weakens,
          empty: 'Nothing recorded moves away from it.',
        }}
      />
      <p className="market-scan-fit">
        Toward and away refer only to ZC RISK&rsquo;s clauses. The flag describes recorded readings;
        it is not a sell signal or a forecast.
      </p>
    </div>
  );
}

/** Each factor's points against ZC LONG's score threshold, and what "supports" means here. */
function LongContributions({ explanation }: Readonly<{ explanation: ScanExplanation }>) {
  const { margin, supports, weakens } = longContributions(explanation);
  const gate = explanation.long.clauses[1];
  return (
    <>
      <p className="market-scan-fit">
        Each factor&rsquo;s points are its weight × (its component score − {LONG_SETUP_MIN_SCORE}),
        where {LONG_SETUP_MIN_SCORE} is ZC LONG&rsquo;s score threshold. Together they come to{' '}
        {signedMargin(margin)}, the unrounded score&rsquo;s margin from {LONG_SETUP_MIN_SCORE}.
      </p>
      <Effects
        toward={{
          title: `Supports: component above ${LONG_SETUP_MIN_SCORE}`,
          lines: supports,
          empty: `No component is above ${LONG_SETUP_MIN_SCORE}.`,
        }}
        away={{
          title: `Weakens: component below ${LONG_SETUP_MIN_SCORE}`,
          lines: weakens,
          empty: `No component is below ${LONG_SETUP_MIN_SCORE}.`,
        }}
      />
      <p className="market-scan-fit">
        &ldquo;Supports&rdquo; and &ldquo;weakens&rdquo; describe only this arithmetic: whether a
        factor lifts the blended score toward {LONG_SETUP_MIN_SCORE} or holds it below. They say
        nothing about price direction, a trade or a forecast.
        {gate && ` ZC LONG’s other clause, ${gate.label} ${gate.rule}, is under Model conditions.`}
      </p>
    </>
  );
}

function limitations(
  result: ScanAssetResult,
  cohort: ScanCohort,
  scan: MarketScan,
  source: TradingViewDevSource | undefined,
): string[] {
  const equity = cohort.assetClass === 'equity';
  const items: string[] = [];
  if (source) {
    const { retrieval } = source;
    const when = retrieval
      ? `between ${UTC_TIME.format(Date.parse(retrieval.startedAt))} and ${UTC_TIME.format(Date.parse(retrieval.completedAt))} UTC`
      : `(the saved snapshot does not record when), scored as of ${UTC_TIME.format(scan.evaluationTime)} UTC`;
    items.push(
      `Imported historical development data: bars the owner's agent session retrieved from TradingView ${when}, scored locally. Not a licensed feed, and it does not refresh.`,
      cohort.assetClass === 'crypto'
        ? `TradingView's daily candles for ${result.instrument ?? 'this pair'}, not Binance's own; the pair trades on Binance Spot, and Popup places no orders. Only UTC days closed before the cutoff (${UTC_TIME.format(scan.evaluationTime)} UTC) are scored.`
        : 'Split-adjusted only: dividends are not adjusted, and no split events were reported to cross-check.',
    );
  }
  if (equity) {
    items.push(
      "The model's predictive performance on equities and ETFs has not been validated, nor whether its volatility bands suit single stocks. This is a technical reading, not a valuation of the company.",
    );
  }
  items.push(
    `The score rests on the last ${result.closedCandles} closed ${equity ? 'sessions' : 'daily candles'}; the Pine HUD sees 200 bars at a close, so its readings can differ.`,
    'No liquidity filter is applied.',
    pineAlertNote(source, result.ticker),
  );
  return items;
}

/**
 * The warnings a reader must not miss, kept in the open summary rather than a closed section:
 * stale data, an incomplete scan and a TradingView symbol the evidence did not confirm.
 */
function warnings(
  result: ScanAssetResult,
  cohort: ScanCohort,
  scan: MarketScan,
  source: TradingViewDevSource | undefined,
): { stale: string | null; others: string[] } {
  const freshness = cohortFreshness(cohort, Date.now());
  const others: string[] = [];
  if (scan.status !== 'COMPLETE' || cohort.status !== 'COMPLETE') {
    others.push(
      `This scan is incomplete: the rank is among ${cohort.coverage.evaluated} evaluated, not all ${cohort.coverage.supported} supported.`,
    );
  }
  if (source && !exactSymbol(result)) {
    others.push(`TradingView symbol: ${symbolEvidence(result, source)}`);
  }
  return { stale: freshness?.stale ? `${freshness.detail}.` : null, others };
}

/** One evaluated asset and where it sits in its cohort. */
interface Selection {
  result: ScanAssetResult;
  model: CanonicalScore;
  setups: ModelSetups;
  cohort: ScanCohort;
}

/** "Crypto · 1D · #2 of 5" over the ticker: the asset's place, shared by the panel and the sheet. */
function EvidenceTitle({
  selection: { result, cohort },
  scan,
  placeId,
}: Readonly<{ selection: Selection; scan: MarketScan; placeId?: string }>) {
  return (
    <div>
      <span id={placeId} className="asset-details-eyebrow">
        {CLASS_LABEL[cohort.assetClass]} · {scan.timeframe.toUpperCase()} · #{result.rank} of{' '}
        {cohort.coverage.evaluated}
      </span>
      <h3 className="asset-details-name">{result.ticker}</h3>
    </div>
  );
}

/** One part of the full evidence, closed until the reader opens it. */
function EvidenceSection({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <details className="scan-guide-details scan-evidence-section">
      <summary>{title}</summary>
      {children}
    </details>
  );
}

/**
 * What a reader needs before opening anything: the asset, its evaluated day, rank and
 * score, its Long and model Risk status, the model's own reading, and every warning about
 * stale data, an incomplete scan or an unconfirmed symbol. Always open.
 */
function EvidenceSummary({
  selection: { result, model, cohort },
  explanation,
  scan,
  source,
  titleId,
}: Readonly<{
  selection: Selection;
  explanation: ScanExplanation;
  scan: MarketScan;
  source: TradingViewDevSource | undefined;
  titleId: string;
}>) {
  const { long, risk } = candidateStatus(explanation);
  const { stale, others } = warnings(result, cohort, scan, source);
  const symbol = spotSymbol((source ? exactSymbol(result) : result.instrument) ?? '');
  const status = (line: typeof long, tone: string) => (
    <>
      <span className={cn('scan-candidate-state', line.holds && tone)}>{line.label}</span>{' '}
      <span className="scan-candidate-detail">({line.detail})</span>
    </>
  );
  return (
    <section aria-labelledby={`${titleId}-summary`} className="scan-evidence-summary">
      <div className="scan-evidence-summary-head">
        <h4 id={`${titleId}-summary`} className="quant-breakdown-title">
          Summary
        </h4>
        {source && <span className="market-scan-status market-scan-dev">Historical import</span>}
      </div>
      {(stale || others.length > 0) && (
        <ul className="scan-evidence-warnings">
          {stale && (
            <li>
              <span className="market-scan-status market-scan-partial">Historical</span>{' '}
              <span className="scan-stale">{stale}</span>
            </li>
          )}
          {others.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <dl className="scan-candidate-status">
        <div>
          <dt>Instrument</dt>
          <dd>{result.instrument ?? 'Not recorded'}</dd>
        </div>
        <div>
          <dt>Last evaluated</dt>
          <dd>{resultAsOfLabel(result)}</dd>
        </div>
        <div>
          <dt>Rank</dt>
          <dd>
            {result.rank} of {cohort.coverage.evaluated} evaluated
          </dd>
        </div>
        <div>
          <dt>Score</dt>
          <dd>{model.signal_score} of 100</dd>
        </div>
        <div>
          <dt>Long</dt>
          <dd>{status(long, 'is-long')}</dd>
        </div>
        <div>
          <dt>Model Risk</dt>
          <dd>{status(risk, 'is-risk')}</dd>
        </div>
        <div>
          <dt>Main reasons</dt>
          <dd>
            <span className="quant-rationale">{model.rationale}</span>{' '}
            <span className="scan-candidate-detail">
              (momentum is MACD&rsquo;s direction; the {REGIME_LABELS[model.regime]} regime is a
              classification that selects the factor weights, not a direction)
            </span>
          </dd>
        </div>
      </dl>
      {symbol && <SpotChartLink symbol={symbol} />}
    </section>
  );
}

/**
 * One evaluated asset, explained from its recorded values. The summary stays open,
 * with the no-entry form beside it when the saved scan supports recording. `scanFacts` repeats the scan's source, model and time for the sheet,
 * which covers the scan header; beside the list the header already shows them. The
 * optional Manual Spot scenario comes after the evidence, apart from it.
 */
function Evidence({
  selection,
  scan,
  scanId,
  source,
  saved,
  scanFacts,
}: Readonly<{
  selection: Selection;
  scan: MarketScan;
  scanId: string | undefined;
  source: TradingViewDevSource | undefined;
  saved: TradingViewSavedScan | undefined;
  scanFacts: boolean;
}>) {
  const { result, model, setups, cohort } = selection;
  const spotSource = plansSpot(result, source) ? source : undefined;
  const titleId = useId();
  const explanation = explainResult(model, setups);
  const raw = model.components.weights;
  const unrounded =
    raw.rsi * model.components.rsiScore +
    raw.momentum * model.components.momentumScore +
    raw.volatility * model.components.volatilityScore;
  const scanRow = (row: [string, string]) => (scanFacts ? [row] : []);
  const sourceRows: [string, string][] = [
    ...scanRow([
      'Source',
      PROVIDER_LABEL[cohort.provider ?? ''] ?? cohort.provider ?? 'Not recorded',
    ]),
    ...(source ? [['TradingView symbol', symbolEvidence(result, source)] as [string, string]] : []),
    ...scanRow(['Timeframe', `${scan.timeframe.toUpperCase()} · ${cohort.calendar}`]),
    ...scanRow(['Model', `${model.version} · scanner ${scan.scannerVersion}`]),
    ...scanRow(['Candle policy', cohort.candlePolicyVersion ?? 'Not recorded']),
    [
      'Window',
      `${result.closedCandles} closed ${cohort.assetClass === 'equity' ? 'sessions' : 'candles'}`,
    ],
    ...scanRow(['Scored', `${UTC_TIME.format(scan.evaluationTime)} UTC`]),
    ['Fetched', fetchedLabel(result, scan)],
  ];

  return (
    <div className="scan-explain-body">
      <div className="scan-evidence-review">
        <EvidenceSummary
          selection={selection}
          explanation={explanation}
          scan={scan}
          source={source}
          titleId={titleId}
        />

        {spotSource && saved && scanId && (
          <RecordSpotNoEntry
            key={`${scanId}|${saved.snapshotSha256}|${result.ticker}`}
            scanId={scanId}
            snapshotSha256={saved.snapshotSha256}
            evidence={() =>
              candidateEvidence({
                result,
                model,
                setups,
                cohort,
                scan,
                scanId,
                source: spotSource,
                now: Date.now(),
              })
            }
          />
        )}

        <EvidenceSection title="Model conditions">
          <ClauseList check={explanation.long} />
          <ClauseList check={explanation.risk} />
          {explanation.focus === 'risk' && <RiskEffects explanation={explanation} />}
          <p className="market-scan-fit">
            Each is a standing condition on the last closed bar, not a transition: Pine alerts only
            on the bar a condition turns true.
          </p>
        </EvidenceSection>

        <EvidenceSection title="Indicators and score calculation">
          <dl className="scan-facts">
            <div>
              <dt>RSI(14)</dt>
              <dd>{model.inputs.rsi.toFixed(1)}</dd>
            </div>
            <div>
              <dt>MACD hist / price</dt>
              <dd>
                {percent(model.inputs.momentumPercent)} ·{' '}
                {momentumBias(model.inputs.momentumPercent)} momentum
              </dd>
            </div>
            <div>
              <dt>ATR(14) / price</dt>
              <dd>{ratio(model.inputs.volatilityPercent)}</dd>
            </div>
            <div>
              <dt>Regime (selects the weights)</dt>
              <dd>
                {REGIME_LABELS[model.regime]}: {explanation.regimeRule}
              </dd>
            </div>
          </dl>
          <FactorBars model={model} />
          <p className="market-scan-fit">
            Score {model.signal_score} is the weighted blend {unrounded.toFixed(1)}, rounded.
            Weights are the {REGIME_LABELS[model.regime].toLowerCase()} regime&rsquo;s.
          </p>
        </EvidenceSection>

        <EvidenceSection title="Score contributions relative to the Long threshold">
          <LongContributions explanation={explanation} />
        </EvidenceSection>

        <EvidenceSection title="Data provenance and limitations">
          <dl className="scan-facts">
            {sourceRows.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <ul className="market-scan-notes">
            {limitations(result, cohort, scan, source).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </EvidenceSection>
      </div>

      {spotSource && (
        // Keyed by scan and asset: another selection starts from empty inputs, never these.
        <SpotScenario
          key={`${scanId ?? ''}|${scan.evaluationTime}|${result.ticker}`}
          result={result}
          model={model}
          setups={setups}
          cohort={cohort}
          scan={scan}
          scanId={scanId}
          source={spotSource}
          saved={saved}
        />
      )}
    </div>
  );
}

/**
 * One evaluated pair's Model Evidence for Research's shared evidence. The same published-rule
 * evidence as the scan's own panel, with the scan's source, model and time repeated, since it may
 * sit beside Daily candidates rather than beside the scan. Nothing for a pair without a score.
 */
export function ScanModelEvidence({
  scan,
  result,
}: Readonly<{ scan: MarketScan; result: ScanAssetResult }>) {
  const cohort = scan.cohorts.find(
    (item) => item.assetClass === result.assetClass && item.status !== 'UNSUPPORTED',
  );
  if (!result.model || !result.setups || !cohort) return null;
  return (
    <Evidence
      selection={{ result, model: result.model, setups: result.setups, cohort }}
      scan={scan}
      scanId={undefined}
      source={undefined}
      saved={undefined}
      scanFacts
    />
  );
}

/** The evidence as a modal sheet, on screens too narrow to show it beside the list. */
function ExplanationSheet({
  selection,
  scan,
  scanId,
  source,
  saved,
  onClose,
  returnFocus,
}: Readonly<{
  selection: Selection;
  scan: MarketScan;
  scanId: string | undefined;
  source: TradingViewDevSource | undefined;
  saved: TradingViewSavedScan | undefined;
  onClose: () => void;
  /** Called once the sheet is gone; the review puts focus back on the selected row. */
  returnFocus: () => void;
}>) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const placeId = useId();

  return (
    <ModalDialog
      variant="sheet"
      label={`${selection.result.ticker} explanation`}
      describedBy={placeId}
      dismissOnOutside
      initialFocus={closeRef}
      returnFocus={returnFocus}
      onDismiss={onClose}
      className="scan-explain"
    >
      <header className="asset-details-header">
        <EvidenceTitle selection={selection} scan={scan} placeId={placeId} />
        <IconButton
          ref={closeRef}
          type="button"
          variant="ghost"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={18} />
        </IconButton>
      </header>
      <Evidence
        selection={selection}
        scan={scan}
        scanId={scanId}
        source={source}
        saved={saved}
        scanFacts
      />
    </ModalDialog>
  );
}

/**
 * The evidence beside the list on a wide screen. It keeps its own scroll, so
 * reading one asset never moves the list, its filters or the page.
 */
function EvidencePanel({
  id,
  selection,
  filteredOut,
  scan,
  scanId,
  source,
  saved,
}: Readonly<{
  id: string;
  selection: Selection | undefined;
  /** The selected asset is outside the current view or filters. */
  filteredOut: boolean;
  scan: MarketScan;
  scanId: string | undefined;
  source: TradingViewDevSource | undefined;
  saved: TradingViewSavedScan | undefined;
}>) {
  const ref = useRef<HTMLElement>(null);
  const ticker = selection?.result.ticker;
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [ticker]);
  return (
    <section
      id={id}
      ref={ref}
      className="scan-evidence"
      tabIndex={0} // NOSONAR(S6845): a scrollable region must take focus so the keyboard can scroll it
      aria-label={ticker ? `${ticker} evidence` : 'Evidence'}
    >
      <output className="sr-only">{ticker ? `Showing ${ticker} evidence` : ''}</output>
      {selection ? (
        <>
          <header className="scan-evidence-head">
            <EvidenceTitle selection={selection} scan={scan} />
            {filteredOut && (
              <p className="market-scan-fit">
                Hidden from the list by the current view or filters.
              </p>
            )}
          </header>
          <Evidence
            selection={selection}
            scan={scan}
            scanId={scanId}
            source={source}
            saved={saved}
            scanFacts={false}
          />
        </>
      ) : (
        <p className="scan-evidence-empty">
          Select an asset to read its evidence. Click its name in the Asset column. The Compare
          checkbox adds it to the comparison table.
        </p>
      )}
    </section>
  );
}

const REGIME_OPTIONS = Object.entries(REGIME_LABELS) as [MarketRegime, string][];

/**
 * The scan's results for review: long setups, risk warnings or every ranked
 * asset, narrowed by recorded fields, each explainable and comparable within
 * its own cohort. No order or broker link: a TradingView Binance Spot pair adds only the
 * owner's own hypothetical scenario, held in memory.
 */
export function ScanReview({
  scan,
  scanId,
  source,
  changes,
  choice,
  reviewByTicker,
}: Readonly<{
  scan: MarketScan;
  /** TradingView imports only: the scan's own ID, which a Spot scenario names. */
  scanId?: string | undefined;
  source: TradingViewDevSource | undefined;
  /** TradingView imports only: the displayed scan against its baseline. */
  changes?: ScanComparison | undefined;
  choice?: BaselineChoice | undefined;
  reviewByTicker: boolean;
}>) {
  // Start with all evaluated assets so the list is usable when no Long setup holds.
  const [view, setView] = useState<ScanView>('all');
  const [filters, setFilters] = useState<ScanFilters>(NO_FILTERS);
  const [compare, setCompare] = useState<readonly string[]>([]);
  const wide = useWide();
  /**
   * Research's live check shares one selection, panel, sheet and dock with Daily candidates,
   * keyed by Binance symbol (DESIGN.md §3.3). A saved TradingView scan keeps its own.
   */
  const research = useResearchSelection();
  const shared = research !== null && source === undefined ? research : null;
  const [ownSelected, setOwnSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const reviewRef = useRef<HTMLDivElement>(null);
  /** Where the sheet returns focus when the selection did not come from a ranked row. */
  const openerRef = useRef<HTMLElement | null>(null);
  const ownEvidenceId = useId();
  const selected = shared
    ? (scan.results.find((result) => toBinanceSymbol(result.ticker) === shared.selected)?.ticker ??
      null)
    : ownSelected;
  const evidenceId = shared ? (shared.panelId ?? undefined) : ownEvidenceId;
  const select = (ticker: string, opener: HTMLElement | null = null) => {
    if (shared) {
      shared.select(toBinanceSymbol(ticker) ?? ticker, opener);
      return;
    }
    openerRef.current = opener;
    setOwnSelected(ticker);
    if (!wide) setSheetOpen(true);
  };
  // Crossing to a wide screen moves the evidence beside the list; it never reopens a sheet later.
  useEffect(() => {
    if (wide) setSheetOpen(false);
  }, [wide]);
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const focusSelectedRow = useCallback(() => {
    if (openerRef.current?.isConnected) {
      openerRef.current.focus();
      return;
    }
    const rows = reviewRef.current?.querySelectorAll<HTMLElement>('[data-scan-row]') ?? [];
    [...rows].find((row) => row.dataset['scanRow'] === selected)?.focus();
  }, [selected]);
  const toggleCompare = useCallback((ticker: string) => {
    setCompare((current) => {
      if (current.includes(ticker)) return current.filter((item) => item !== ticker);
      return current.length < MAX_COMPARE ? [...current, ticker] : current;
    });
  }, []);

  const cohorts = scan.cohorts.filter((cohort) => cohort.status !== 'UNSUPPORTED');
  const count = (which: ScanView) =>
    cohorts.reduce(
      (sum, cohort) => sum + viewResults(scan.results, cohort.assetClass, which).length,
      0,
    );
  const filteredCount = cohorts.reduce(
    (sum, cohort) =>
      sum +
      viewResults(scan.results, cohort.assetClass, view).filter((result) =>
        matchesFilters(result, filters, source?.symbols[result.ticker]),
      ).length,
    0,
  );
  const set = <K extends keyof ScanFilters>(key: K, value: ScanFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const picked = scan.results.find((result) => result.ticker === selected);
  const pickedCohort = cohorts.find((cohort) => cohort.assetClass === picked?.assetClass);
  const selection: Selection | undefined =
    picked?.model && picked.setups && pickedCohort
      ? { result: picked, model: picked.model, setups: picked.setups, cohort: pickedCohort }
      : undefined;
  const filteredOut =
    picked !== undefined &&
    ((view !== 'all' && picked.setups?.[view] !== true) ||
      !matchesFilters(picked, filters, source?.symbols[picked.ticker]));

  return (
    <div className={cn('scan-review', reviewByTicker && 'scan-review-by-ticker')} ref={reviewRef}>
      <div className="scan-toolbar">
        <SegmentedButtons
          value={view}
          ariaLabel="Scan view"
          className="scan-views"
          onChange={setView}
          options={(['long', 'risk', 'all'] as const).map((value) => ({
            value,
            label: (
              <>
                {
                  {
                    long: 'Long setups',
                    risk: 'Risk warnings',
                    all: reviewByTicker ? 'All evaluated' : 'All ranked',
                  }[value]
                }
                <span className="segment-tag">{count(value)}</span>
              </>
            ),
          }))}
        />
        <div className="scan-filters">
          <SearchField
            className="scan-search"
            name="scan-query"
            label="Search ticker or symbol"
            placeholder="Ticker or symbol"
            value={filters.query}
            resultCount={filteredCount}
            onValueChange={(value) => set('query', value)}
          />
          <Select
            name="scan-regime"
            aria-label="Filter by regime"
            value={filters.regime}
            onChange={(event) => set('regime', event.target.value as ScanFilters['regime'])}
          >
            <option value="any">Any regime</option>
            {REGIME_OPTIONS.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            name="scan-momentum"
            aria-label="Filter by MACD momentum"
            value={filters.momentum}
            onChange={(event) => set('momentum', event.target.value as ScanFilters['momentum'])}
          >
            <option value="any">Any momentum</option>
            <option value="Bullish">Bullish</option>
            <option value="Flat">Flat</option>
            <option value="Bearish">Bearish</option>
          </Select>
          {filtersActive(filters) && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={() => setFilters(NO_FILTERS)}
            >
              Reset
            </Button>
          )}
        </div>
      </div>
      <p className="scan-caption">
        {reviewByTicker ? (
          <>
            {view !== 'all' && `${VIEW_RULE[view]}. `}Results are ordered by ticker. Open Daily
            candidates to prioritize review by 24h quote volume.
          </>
        ) : (
          <>
            {VIEW_RULE[view]}. Ranked by model score within each asset class: a rank is relative,
            not a recommendation; a score is not a probability or an expected return.
          </>
        )}
      </p>
      <div className={cn('scan-desk', wide && !shared && 'is-wide')}>
        <div className="scan-desk-list">
          {!reviewByTicker &&
            cohorts.map((cohort, index) => (
              <Candidates
                key={cohort.assetClass}
                cohort={cohort}
                scan={scan}
                scanId={scanId}
                selected={selected}
                wide={wide}
                evidenceId={evidenceId}
                primary={index === 0}
                onSelect={select}
              />
            ))}
          {changes && (
            <ScanChanges
              comparison={changes}
              choice={choice}
              symbols={source?.symbols ?? {}}
              selected={selected}
              wide={wide}
              evidenceId={evidenceId}
              onSelect={select}
            />
          )}
          {cohorts.map((cohort) => (
            <CohortResults
              key={cohort.assetClass}
              cohort={cohort}
              scan={scan}
              view={view}
              filters={filters}
              source={source}
              reviewByTicker={reviewByTicker}
              solo={cohorts.length === 1}
              selected={selected}
              wide={wide}
              evidenceId={evidenceId}
              compare={compare}
              onCompare={toggleCompare}
              onSelect={select}
              onClearCompare={() => setCompare([])}
              onClearFilters={() => setFilters(NO_FILTERS)}
            />
          ))}
          <ReadingGuide scan={scan} source={source} />
        </div>
        {wide && !shared && (
          <EvidencePanel
            id={ownEvidenceId}
            selection={selection}
            filteredOut={filteredOut}
            scan={scan}
            scanId={scanId}
            source={source}
            saved={choice?.saved}
          />
        )}
      </div>
      {!wide && !shared && sheetOpen && selection && (
        <ExplanationSheet
          selection={selection}
          scan={scan}
          scanId={scanId}
          source={source}
          saved={choice?.saved}
          onClose={closeSheet}
          returnFocus={focusSelectedRow}
        />
      )}
    </div>
  );
}
