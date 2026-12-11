import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { RecordedTime } from '@/components/RecordedTime';
import { Button } from '@/components/ui/button';
import { Alert, Status, TableSkeleton } from '@/components/ui/feedback';
import { ScrollRegion } from '@/components/ui/scroll-region';
import {
  fetchReceivedAlerts,
  RECEIVED_ALERT_LIMIT,
  receivedAlertsKey,
  watchReceivedAlerts,
  type LiveStatus,
} from '@/lib/receivedAlerts';

const LIVE_TEXT: Record<LiveStatus, string> = {
  connecting: 'Connecting to live updates…',
  live: 'Live. New alerts appear as they are received.',
  unavailable: 'Live updates unavailable. Use Refresh alerts to check for new ones.',
};

/**
 * The latest received TradingView alerts, kept live over Realtime. Read-only;
 * shown in the Journal beside the Binance Spot balances, after the owner check.
 */
export function ReceivedAlerts({ userId }: Readonly<{ userId: string }>) {
  const queryClient = useQueryClient();
  const alerts = useQuery({
    queryKey: receivedAlertsKey(userId),
    queryFn: () => fetchReceivedAlerts(userId),
    retry: 1,
  });
  const [live, setLive] = useState<LiveStatus>('connecting');

  useEffect(() => {
    let active = true;
    const stop = watchReceivedAlerts(
      userId,
      () => void queryClient.invalidateQueries({ queryKey: receivedAlertsKey(userId) }),
      (status) => {
        if (active) setLive(status);
      },
    );
    return () => {
      active = false;
      stop();
    };
  }, [queryClient, userId]);

  const rows = alerts.data;
  return (
    <section className="journal-panel" aria-labelledby="received-alerts-title">
      <div className="journal-section-head">
        <div>
          <h2 id="received-alerts-title" className="journal-section-title">
            Received TradingView alerts
          </h2>
          <p className="journal-meta">
            <Status tone="read-only">Read-only</Status> The {RECEIVED_ALERT_LIMIT} most recent
            alerts your TradingView webhook delivered, as recorded. This list places no orders.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="compact"
          aria-disabled={alerts.isFetching}
          onClick={alerts.isFetching ? undefined : () => void alerts.refetch()}
        >
          <RefreshCw size={13} aria-hidden="true" />{' '}
          {alerts.isFetching ? 'Reading…' : 'Refresh alerts'}
        </Button>
      </div>

      <output className="spot-status">
        {alerts.isPending && 'Reading received alerts… '}
        {LIVE_TEXT[live]}
      </output>

      {alerts.isError && (
        <Alert tone="error" title={rows ? 'Refresh failed.' : 'Could not read received alerts.'}>
          {rows
            ? 'Showing the alerts read earlier.'
            : 'No alert history is shown until the read succeeds.'}
        </Alert>
      )}

      {/* The first read: hold room for the list, so the page below does not jump. */}
      {alerts.isPending && <TableSkeleton rows={3} />}

      {rows &&
        (rows.length === 0 ? (
          <p className="spot-note">No TradingView alerts have been received for this account.</p>
        ) : (
          <ScrollRegion
            className="journal-scroll"
            label="Received TradingView alerts"
            hint="Scroll sideways to see every column."
          >
            <table className="spot-table">
              <caption className="sr-only">Received TradingView alerts</caption>
              <thead>
                <tr>
                  <th scope="col">Symbol</th>
                  <th scope="col">Action</th>
                  <th scope="col">Received</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((alert) => (
                  <tr key={alert.id}>
                    <th scope="row">{alert.ticker}</th>
                    <td>{alert.action}</td>
                    <td>
                      <RecordedTime value={alert.created_at} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        ))}
    </section>
  );
}
