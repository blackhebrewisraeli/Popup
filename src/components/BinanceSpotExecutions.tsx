import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { History } from 'lucide-react';
import { FillLinking, type FillLinkingView } from '@/components/LinkSpotFill';
import { RecordedTime } from '@/components/RecordedTime';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { Button } from '@/components/ui/button';
import { Alert, Status } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  readSpotExecutions,
  type SpotExecution,
  type SpotExecutionRead,
  type SpotExecutionSelection,
  type SpotFailure,
} from '@/lib/binanceSpotAccount';
import {
  executionIdentity,
  nextExecutionEvidence,
  requestedCoverageComplete,
  SPOT_EXECUTION_SYMBOLS,
  type SpotExecutionEvidence,
} from '@/lib/binanceSpotEvidence';
import { ACCOUNT_LABEL } from '@/lib/spotExperiments';
import { utcInputTime, utcText } from '@/lib/utils';

const RANGE_OPTIONS = [
  { hours: 1, label: 'Last hour' },
  { hours: 6, label: 'Last 6 hours' },
  { hours: 24, label: 'Last 24 hours' },
] as const;
const CUSTOM_RANGE = 'custom';
const HOUR_MS = 60 * 60 * 1000;
/** The function refuses anything longer; exactly 24 hours is allowed. */
const MAX_RANGE_MS = 24 * HOUR_MS;
const DEFAULT_BACKOFF_SECONDS = 60;

interface Selection {
  symbol: (typeof SPOT_EXECUTION_SYMBOLS)[number];
  /** Hours of a rolling preset, or `custom`. */
  range: string;
  /** `datetime-local` values, read as UTC. */
  start: string;
  end: string;
  /** The owner's name for this Binance account, given for linking fills; empty when not given. */
  accountLabel: string;
}

/** The custom window to request, or why none may be requested. */
function customWindow(
  start: string,
  end: string,
  now: number,
): { startTime: number; endTime: number } | string {
  if (start === '' || end === '') return 'Enter a complete start and end, in UTC.';
  const startTime = utcInputTime(start);
  const endTime = utcInputTime(end);
  if (startTime === null || endTime === null) {
    return 'Enter the start and end as valid UTC dates and times.';
  }
  if (endTime === startTime) return 'The start and end are the same time.';
  if (endTime < startTime) return 'The end is before the start.';
  if (endTime - startTime > MAX_RANGE_MS) return 'The range is longer than 24 hours.';
  if (endTime > now) return 'The range ends in the future. Choose an end no later than now.';
  return { startTime, endTime };
}

function selectedWindow(
  selection: Selection,
  now: number,
): { startTime: number; endTime: number } | string {
  if (selection.range === CUSTOM_RANGE) return customWindow(selection.start, selection.end, now);
  return { startTime: now - Number(selection.range) * HOUR_MS, endTime: now };
}

function failureText(failure: SpotFailure): string {
  switch (failure.error) {
    case 'invalid_request':
      return 'The pair, time range or continuation was not accepted.';
    case 'binance_auth':
      return 'Binance rejected the API key or signature.';
    case 'permissions_refused':
      return 'The API key can do more than read, so execution history was refused.';
    case 'permissions_unverified':
      return 'Binance did not confirm that the API key is read-only.';
    case 'rate_limited':
      return `Binance rate-limited this read. Loading is paused for about ${failure.retryAfterSeconds ?? DEFAULT_BACKOFF_SECONDS} seconds.`;
    case 'timeout':
      return 'Binance did not answer in time.';
    case 'network':
      return 'Could not reach the server or Binance.';
    case 'malformed_response':
      return 'Binance sent execution records that could not be read safely.';
    default:
      return 'Binance reported an error.';
  }
}

/** What a button says instead of its own label while no read can start. */
function busyLabel(loading: boolean, paused: boolean): string | null {
  if (loading) return 'Loading…';
  if (paused) return 'Rate limited';
  return null;
}

/** Seconds to hold off after a rate limit, whole-read or for one pair; null when there was none. */
function backoffSeconds(result: SpotExecutionRead): number | null {
  if (result.state === 'error') {
    if (result.error !== 'rate_limited') return null;
    return result.retryAfterSeconds ?? DEFAULT_BACKOFF_SECONDS;
  }
  if (result.state !== 'executions') return null;
  const limited = result.coverage.failures.find((item) => item.error === 'rate_limited');
  return limited ? (limited.retryAfterSeconds ?? DEFAULT_BACKOFF_SECONDS) : null;
}

function ExecutionResults({
  snapshot,
  busy,
  onNextPage,
  linkCell,
  linkArea,
}: Readonly<
  {
    snapshot: SpotExecutionEvidence;
    busy: string | null;
    onNextPage: (continuation: string) => void;
  } & Partial<FillLinkingView>
>) {
  const next = snapshot.continuation;
  const complete = requestedCoverageComplete(snapshot);
  return (
    <>
      <dl className="spot-coverage" aria-label="Execution history coverage">
        <div>
          <dt>Pairs</dt>
          <dd>{snapshot.symbols.join(', ')}</dd>
        </div>
        <div>
          <dt>Requested range</dt>
          <dd>
            <time dateTime={new Date(snapshot.startTime).toISOString()}>
              {utcText(snapshot.startTime)}
            </time>{' '}
            –{' '}
            <time dateTime={new Date(snapshot.endTime).toISOString()}>
              {utcText(snapshot.endTime)}
            </time>
          </dd>
        </div>
        <div>
          <dt>Records shown</dt>
          <dd>{snapshot.executions.length}</dd>
        </div>
        <div>
          <dt>Conflicting identities</dt>
          <dd>{snapshot.conflicts.length}</dd>
        </div>
        <div>
          <dt>Retrieved</dt>
          <dd>
            <RecordedTime value={snapshot.retrievedAt} seconds />
          </dd>
        </div>
        <div>
          <dt>Continuation</dt>
          <dd>{next ? 'Available' : 'None'}</dd>
        </div>
        <div>
          <dt>Requested coverage</dt>
          <dd>{complete ? 'Complete for requested pairs and window' : 'Incomplete'}</dd>
        </div>
      </dl>

      {snapshot.partialFailures.length > 0 && (
        <Alert tone="error">
          Partial retrieval. Failed pairs/pages:{' '}
          {snapshot.partialFailures
            .map((item) => `${item.symbol} (${item.error.replaceAll('_', ' ')})`)
            .join(', ')}
          . Records shown are retained.
        </Alert>
      )}

      {snapshot.continuationFailures.length > 0 && (
        <Alert tone="error">
          Continuation failed earlier. This retrieval remains unresolved even if a later request
          succeeded: {snapshot.continuationFailures.map((item) => failureText(item)).join(' ')}
        </Alert>
      )}

      {snapshot.conflicts.length > 0 && (
        <Alert tone="error">
          Inconsistent execution evidence. Conflicting rows share one pair and trade ID; no variant
          is authoritative:{' '}
          {snapshot.conflicts
            .map(
              (conflict) =>
                `${conflict.symbol} trade ${conflict.tradeId} (${conflict.variants.length} variants)`,
            )
            .join(', ')}
          .
        </Alert>
      )}

      {snapshot.executions.length === 0 ? (
        <p className="spot-note">
          {snapshot.conflicts.length > 0 || snapshot.partialFailures.length > 0
            ? 'No consistent executions are available for this requested range.'
            : 'Binance returned no executions for the selected pair in this requested range. That does not show the account had none: Binance does not state how long it keeps this history.'}
        </p>
      ) : (
        <ScrollRegion
          className="journal-scroll"
          label="Binance Spot execution history"
          hint="Scroll sideways to see every column."
        >
          <table className="spot-table spot-execution-table">
            <caption className="sr-only">Binance Spot execution history</caption>
            <thead>
              <tr>
                <th scope="col">Local time</th>
                <th scope="col">Pair</th>
                <th scope="col">Side</th>
                <th scope="col">Trade ID</th>
                <th scope="col">Order ID</th>
                <th scope="col" className="spot-figure">
                  Quantity
                </th>
                <th scope="col" className="spot-figure">
                  Price
                </th>
                <th scope="col" className="spot-figure">
                  Quote quantity
                </th>
                <th scope="col" className="spot-figure">
                  Commission
                </th>
                {linkCell && <th scope="col">Experiment</th>}
              </tr>
            </thead>
            <tbody>
              {snapshot.executions.map((execution: SpotExecution) => (
                <tr key={`${execution.symbol}:${execution.tradeId}`}>
                  <td>
                    <RecordedTime value={execution.time} provenance="binance" seconds />
                  </td>
                  <th scope="row">{execution.symbol}</th>
                  <td>{execution.side}</td>
                  <td>{execution.tradeId}</td>
                  <td>{execution.orderId}</td>
                  <td className="spot-figure">{execution.quantity}</td>
                  <td className="spot-figure">{execution.price}</td>
                  <td className="spot-figure">{execution.quoteQuantity}</td>
                  <td className="spot-figure">
                    {execution.commission} {execution.commissionAsset}
                  </td>
                  {linkCell && <td>{linkCell(execution)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}

      {linkArea}

      {snapshot.conflicts.length > 0 && (
        <ScrollRegion
          className="journal-scroll"
          label="Conflicting Binance Spot execution evidence"
          hint="Scroll sideways to see every column."
        >
          <table className="spot-table spot-execution-table">
            <caption className="sr-only">Conflicting Binance Spot execution evidence</caption>
            <thead>
              <tr>
                <th scope="col">Variant</th>
                <th scope="col">Local time</th>
                <th scope="col">Pair</th>
                <th scope="col">Side</th>
                <th scope="col">Trade ID</th>
                <th scope="col">Order ID</th>
                <th scope="col" className="spot-figure">
                  Quantity
                </th>
                <th scope="col" className="spot-figure">
                  Price
                </th>
                <th scope="col" className="spot-figure">
                  Quote quantity
                </th>
                <th scope="col" className="spot-figure">
                  Commission
                </th>
              </tr>
            </thead>
            <tbody>
              {snapshot.conflicts.flatMap((conflict) =>
                conflict.variants.map((variant, index) => (
                  <tr key={`${executionIdentity(variant)}:${index}`}>
                    <th scope="row">{index + 1}</th>
                    <td>
                      <RecordedTime value={variant.time} provenance="binance" seconds />
                    </td>
                    <td>{variant.symbol}</td>
                    <td>{variant.side}</td>
                    <td>{variant.tradeId}</td>
                    <td>{variant.orderId}</td>
                    <td className="spot-figure">{variant.quantity}</td>
                    <td className="spot-figure">{variant.price}</td>
                    <td className="spot-figure">{variant.quoteQuantity}</td>
                    <td className="spot-figure">
                      {variant.commission} {variant.commissionAsset}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </ScrollRegion>
      )}

      <p className="spot-note">
        Commissions stay in the asset Binance recorded; Popup does not convert BNB or another fee
        asset into USDT or USD. Execution history alone cannot reconstruct all balances.
      </p>
      <Button
        type="button"
        variant="outline"
        size="compact"
        aria-disabled={busy !== null || !next}
        onClick={next ? () => onNextPage(next) : undefined}
      >
        {busy ?? (next ? 'Load next page' : 'No continuation')}
      </Button>
    </>
  );
}

export function BinanceSpotExecutions({
  read = readSpotExecutions,
  linkFor,
}: Readonly<{
  read?: (request: SpotExecutionSelection | { continuation: string }) => Promise<SpotExecutionRead>;
  /** The signed-in user, when fills may be linked to their Manual Spot experiments. */
  linkFor?: string;
}>) {
  const [selection, setSelection] = useState<Selection>({
    symbol: 'BTCUSDT',
    range: '24',
    start: '',
    end: '',
    accountLabel: '',
  });
  const [problem, setProblem] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SpotExecutionEvidence | null>(null);
  const [failure, setFailure] = useState<SpotFailure | null>(null);
  const [failureContext, setFailureContext] = useState<'refresh' | 'continuation' | null>(null);
  const [loading, setLoading] = useState(false);
  const [pausedUntil, setPausedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const mountedRef = useRef(true);
  // Every selection change and every read bumps this, so only the newest read's answer applies.
  const seqRef = useRef(0);
  const hintId = useId();
  const labelHintId = useId();

  useEffect(() => {
    mountedRef.current = true;
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      clearInterval(tick);
    };
  }, []);

  /** Evidence belongs to the selection it was read for, so any change discards it. */
  const changeSelection = (change: Partial<Selection>) => {
    seqRef.current += 1;
    setSelection((current) => ({ ...current, ...change }));
    setProblem(null);
    setSnapshot(null);
    setFailure(null);
    setFailureContext(null);
    setLoading(false);
  };

  const paused = now < pausedUntil;
  const busy = busyLabel(loading, paused);
  const custom = selection.range === CUSTOM_RANGE;

  /**
   * A null continuation starts a retrieval with the pair and window fixed now; a continuation
   * sends only that retrieval's cursor.
   */
  const load = useCallback(
    (continuation: string | null) => {
      if (busy !== null) return;
      let request: SpotExecutionSelection | { continuation: string };
      if (continuation === null) {
        if (selection.accountLabel !== '' && !ACCOUNT_LABEL.test(selection.accountLabel)) {
          setProblem(
            'The account label must be 1 to 40 lowercase letters, digits, hyphens or underscores, starting with a letter or digit.',
          );
          return;
        }
        const bounds = selectedWindow(selection, Date.now());
        if (typeof bounds === 'string') {
          setProblem(bounds);
          return;
        }
        request = { symbols: [selection.symbol], ...bounds };
      } else {
        request = { continuation };
      }
      const seq = ++seqRef.current;
      setProblem(null);
      setLoading(true);
      setFailure(null);
      setFailureContext(null);
      void read(request)
        .catch((): SpotExecutionRead => ({ state: 'error', error: 'network' }))
        .then((result) => {
          if (!mountedRef.current || seq !== seqRef.current) return;
          setLoading(false);
          setFailure(result.state === 'error' ? result : null);
          setFailureContext(
            result.state === 'error' ? (continuation ? 'continuation' : 'refresh') : null,
          );
          setSnapshot((shown) => nextExecutionEvidence(shown, result, continuation !== null));
          const backoff = backoffSeconds(result);
          if (backoff !== null) setPausedUntil(Date.now() + backoff * 1000);
        });
    },
    [busy, read, selection],
  );

  return (
    <section className="journal-panel" aria-labelledby="spot-executions-title">
      <div className="spot-executions-head">
        <div>
          <h2 id="spot-executions-title" className="journal-section-title">
            Executions
          </h2>
          <p className="journal-meta">
            <Status tone="read-only">Read-only · Binance Spot</Status> Executed fills for selected
            pairs and a finite window. This is not complete account history, and it does not include
            deposits, withdrawals, transfers or conversions.
          </p>
        </div>
        <div className="spot-execution-controls">
          <label>
            <span>Pair</span>
            <Select
              name="binance-execution-symbol"
              value={selection.symbol}
              onChange={(event) =>
                changeSelection({ symbol: event.target.value as Selection['symbol'] })
              }
            >
              {SPOT_EXECUTION_SYMBOLS.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </Select>
          </label>
          <label>
            <span>Range</span>
            <Select
              name="binance-execution-range"
              value={selection.range}
              onChange={(event) => changeSelection({ range: event.target.value })}
            >
              {RANGE_OPTIONS.map((option) => (
                <option key={option.hours} value={option.hours}>
                  {option.label}
                </option>
              ))}
              <option value={CUSTOM_RANGE}>Custom range (UTC)</option>
            </Select>
          </label>
          {custom && (
            <>
              <label>
                <span>Start (UTC)</span>
                <Input
                  type="datetime-local"
                  name="binance-execution-start"
                  value={selection.start}
                  aria-describedby={hintId}
                  onChange={(event) => changeSelection({ start: event.target.value })}
                />
              </label>
              <label>
                <span>End (UTC)</span>
                <Input
                  type="datetime-local"
                  name="binance-execution-end"
                  value={selection.end}
                  aria-describedby={hintId}
                  onChange={(event) => changeSelection({ end: event.target.value })}
                />
              </label>
            </>
          )}
          {linkFor && (
            <label>
              <span>Account label</span>
              <Input
                type="text"
                name="binance-execution-account-label"
                value={selection.accountLabel}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby={labelHintId}
                onChange={(event) => changeSelection({ accountLabel: event.target.value })}
              />
            </label>
          )}
          <Button
            type="button"
            variant="outline"
            size="compact"
            loading={loading}
            aria-disabled={busy !== null}
            onClick={() => load(null)}
          >
            <History size={13} aria-hidden="true" /> {busy ?? 'Load executions'}
          </Button>
        </div>
        {linkFor && (
          <p id={labelHintId} className="spot-note">
            Account label: optional, your own name for this Binance account as in your experiments
            (such as main). It is needed only to link fills, belongs to this retrieval, and clears
            the result when changed. It does not identify the account to Binance.
          </p>
        )}
        {custom && (
          <p id={hintId} className="spot-note">
            Enter both times in UTC, not your local time. The range may be at most 24 hours and must
            end no later than now. One page of up to 100 fills is read per request.
          </p>
        )}
      </div>

      {problem && <Alert tone="error">{problem} Nothing was requested.</Alert>}

      {failure && (
        <Alert tone="error">
          {snapshot &&
            failureContext === 'continuation' &&
            'Continuation failed. Retaining the accumulated evidence below. '}
          {snapshot &&
            failureContext === 'refresh' &&
            'Refresh failed. Retaining the previous result below unchanged. '}
          {failureText(failure)}
        </Alert>
      )}

      {snapshot &&
        (linkFor ? (
          <FillLinking userId={linkFor} accountLabel={selection.accountLabel} snapshot={snapshot}>
            {(view): ReactNode => (
              <ExecutionResults snapshot={snapshot} busy={busy} onNextPage={load} {...view} />
            )}
          </FillLinking>
        ) : (
          <ExecutionResults snapshot={snapshot} busy={busy} onNextPage={load} />
        ))}
    </section>
  );
}
