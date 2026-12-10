import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RecordedTime } from '@/components/RecordedTime';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/feedback';
import { parseEvidence } from '@/lib/spotExperiments';
import { loadNoEntryDecisions, NO_ENTRY_LIMIT, noEntryQueryKey } from '@/lib/spotNoEntry';

export function SpotNoEntryHistory({ userId }: Readonly<{ userId: string }>) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: noEntryQueryKey(userId),
    queryFn: () => loadNoEntryDecisions(userId),
    enabled: open,
    retry: false,
  });

  return (
    <details className="scan-guide-details" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>No-entry decisions</summary>
      {open && query.isPending && <output className="spot-status">Loading decisions…</output>}
      {open && query.isError && (
        <Alert
          tone="error"
          title="Couldn’t load no-entry decisions."
          actions={
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          }
        >
          Earlier decisions are not replaced with sample data.
        </Alert>
      )}
      {open &&
        query.isSuccess &&
        (query.data.length === 0 ? (
          <p className="spot-note">No no-entry decisions recorded yet.</p>
        ) : (
          <>
            {query.data.length === NO_ENTRY_LIMIT && (
              <p className="spot-note">Showing the newest {NO_ENTRY_LIMIT} decisions.</p>
            )}
            <ul className="experiment-list" aria-label="Recorded no-entry decisions">
              {query.data.map((decision) => {
                const evidence = parseEvidence(decision.source_evidence);
                return (
                  <li key={decision.id}>
                    <details className="experiment-item">
                      <summary>
                        <strong>{decision.symbol}</strong>
                      </summary>
                      <div className="experiment-detail">
                        <RecordedTime value={decision.recorded_at} label="Recorded" />
                        <div>
                          <strong>Reason</strong>
                          <p className="spot-note wrap-anywhere whitespace-pre-wrap" dir="auto">
                            {decision.reason}
                          </p>
                        </div>
                        <dl className="scan-facts">
                          <div>
                            <dt>Saved scan</dt>
                            <dd>
                              <code>{decision.source_scan_id}</code>
                            </dd>
                          </div>
                          <div>
                            <dt>Snapshot SHA-256</dt>
                            <dd>
                              <code>{decision.source_snapshot_sha256}</code>
                            </dd>
                          </div>
                          {evidence?.facts
                            .filter(([name]) => name !== 'Scan')
                            .map(([name, value], index) => (
                              <div key={index}>
                                <dt>{name}</dt>
                                <dd>{value}</dd>
                              </div>
                            ))}
                        </dl>
                        {!evidence && (
                          <p className="spot-note">The saved evidence could not be read.</p>
                        )}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          </>
        ))}
    </details>
  );
}
