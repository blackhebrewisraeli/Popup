import { RefreshCw } from 'lucide-react';
import { RecordedTime } from '@/components/RecordedTime';
import { Button } from '@/components/ui/button';
import { Alert, Status, TableSkeleton } from '@/components/ui/feedback';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { BinanceSpotExecutions } from '@/components/BinanceSpotExecutions';
import { BinanceSpotReconciliation } from '@/components/BinanceSpotReconciliation';
import {
  isSpotSnapshotStale,
  readSpotAccount,
  type SpotFailure,
  type SpotRead,
} from '@/lib/binanceSpotAccount';
import {
  DEFAULT_BACKOFF_SECONDS,
  useSpotBalances,
  type SpotBalances,
} from '@/lib/spotBalanceSession';

function failureText(failure: SpotFailure): string {
  switch (failure.error) {
    case 'binance_auth':
      return 'Binance rejected the API key or its signature. Check the key, its IP restriction and that reading is enabled.';
    case 'permissions_refused':
      return `Refused: this API key can do more than read (${(failure.enabled ?? []).join(', ') || 'unnamed capability'}). Only a read-only key is accepted, so no balances were read.`;
    case 'permissions_unverified':
      return 'Unverified: Binance did not confirm what this API key may do, so no balances were read.';
    case 'rate_limited':
      return `Binance rate limit reached. Refresh is paused for about ${failure.retryAfterSeconds ?? DEFAULT_BACKOFF_SECONDS} seconds.`;
    case 'timeout':
      return 'Binance did not answer in time.';
    case 'network':
      return 'Could not reach the server or Binance.';
    case 'malformed_response':
      return 'Binance sent a response that could not be read as balances.';
    default:
      return 'Binance reported an error.';
  }
}

/** Manual refresh of the shared read. Waits while a read is in flight or Binance asked to wait. */
export function RefreshBalancesButton({ balances }: Readonly<{ balances: SpotBalances }>) {
  const { reading, paused, refresh } = balances;
  return (
    <Button
      type="button"
      variant="outline"
      size="compact"
      // aria-disabled, not disabled: a disabled button drops keyboard focus mid-refresh.
      aria-disabled={reading || paused}
      onClick={reading || paused ? undefined : refresh}
    >
      <RefreshCw size={13} aria-hidden="true" /> {reading ? 'Reading…' : 'Refresh balances'}
    </Button>
  );
}

/**
 * Status, failure and balances of the shared read: asset, available and
 * locked exactly as Binance reported them, and when they were read.
 */
export function SpotBalanceReadout({ balances }: Readonly<{ balances: SpotBalances }>) {
  const { view, reading, now } = balances;
  const { snapshot, failure } = view;
  const stale = snapshot !== null && isSpotSnapshotStale(snapshot.readAt, now);

  return (
    <>
      {/* A readout, not a live region: the read repeats every minute, and announcing each one
          would interrupt whatever is being read. A failed read is announced by its alert. */}
      <div className="spot-status">
        {reading && 'Reading balances from Binance… '}
        {view.access === 'hidden' &&
          'Unavailable. The server returned no Binance Spot balances for this sign-in.'}
        {view.access === 'not_configured' &&
          'Not configured. The server has no enabled read-only Binance connection.'}
        {snapshot !== null && (
          <>
            {failure
              ? 'Not current. Showing the last successful read, from '
              : 'Connected. Key verified read-only. Last successful read '}
            <RecordedTime value={snapshot.readAt} />
            {'. '}
            {stale && (
              <>
                <Status tone="stale">Stale</Status> Read more than 5 minutes ago.
              </>
            )}
          </>
        )}
      </div>

      {failure && (
        <Alert tone="error" title={snapshot !== null ? 'Refresh failed.' : 'Balances unavailable.'}>
          {failureText(failure)}
        </Alert>
      )}

      {/* The first read: hold room for the table, so the page below does not jump. */}
      {view.access === 'unknown' && <TableSkeleton rows={3} />}

      {snapshot !== null &&
        (snapshot.balances.length === 0 ? (
          <p className="spot-note">Binance reports no non-zero Spot balances.</p>
        ) : (
          <ScrollRegion
            className="journal-scroll"
            label="Binance Spot balances"
            hint="Scroll sideways to see every column."
          >
            <table className="spot-table">
              <caption className="sr-only">Binance Spot balances</caption>
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col" className="spot-figure">
                    Available
                  </th>
                  <th scope="col" className="spot-figure">
                    Locked
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshot.balances.map((balance) => (
                  <tr key={balance.asset}>
                    <th scope="row">{balance.asset}</th>
                    <td className="spot-figure">{balance.free}</td>
                    <td className="spot-figure">{balance.locked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        ))}
    </>
  );
}

/**
 * The owner's Binance Spot account data, read-only: balances, quantity reconciliation and
 * executions, each its own Journal section. Renders nothing until the server has answered, and
 * nothing at all for anyone but the configured owner. The read is shared across views
 * (lib/spotBalanceSession) and is display-only: it never becomes a deposit, position or transaction
 * in any Popup ledger.
 */
export function BinanceSpotBalances({
  accountContext,
  read = readSpotAccount,
}: Readonly<{
  /** The signed-in owner, so a reconciliation never mixes reads made for different owners. */
  accountContext: string;
  read?: () => Promise<SpotRead>;
}>) {
  const balances = useSpotBalances(accountContext, read);
  const { access } = balances.view;
  if (access === 'unknown' || access === 'hidden') return null;

  return (
    <>
      <section className="journal-panel journal-panel--half" aria-labelledby="spot-title">
        <div className="journal-section-head">
          <div>
            <h2 id="spot-title" className="journal-section-title">
              Balances
            </h2>
            <p className="journal-meta">
              <Status tone="read-only">Read-only · Binance Spot</Status> Shown exactly as Binance
              reports them.
            </p>
          </div>
          <RefreshBalancesButton balances={balances} />
        </div>
        <SpotBalanceReadout balances={balances} />
      </section>
      <BinanceSpotReconciliation key={accountContext} accountContext={accountContext} />
      <BinanceSpotExecutions linkFor={accountContext} />
    </>
  );
}
