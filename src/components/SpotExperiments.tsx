import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { CloseComposer, ExperimentEntries, StatedRecorded } from '@/components/ExperimentEntries';
import { ExperimentScanReview } from '@/components/ExperimentScanReview';
import { LocalTime, RecordedTime } from '@/components/RecordedTime';
import { SpotNoEntryHistory } from '@/components/SpotNoEntryHistory';
import { ScenarioSnapshotFacts } from '@/components/ScenarioFacts';
import { Button } from '@/components/ui/button';
import { Alert, TableSkeleton } from '@/components/ui/feedback';
import { isDevAuthUser } from '@/lib/authStore';
import {
  afterClose,
  EXPERIMENT_LIMIT,
  ExperimentReadError,
  loadOwnerExperiments,
  NAMED_RULES,
  parseEvidence,
  RULE_NAME,
  ruleVersions,
  SPOT_EXPERIMENTS_ANCHOR,
  type CandidateEvidence,
  type ExperimentEntry,
  type LinkedFill,
  type SpotExperimentRecord,
} from '@/lib/spotExperiments';
import { readScenarioSnapshot } from '@/lib/spotScenarioSnapshot';
import { utcText } from '@/lib/utils';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const REPRODUCTION: Record<string, string> = {
  match: 'Match: reproduced offline when recorded, as the browser reported it',
  not_checked: 'Not checked when recorded',
};

function Fact({
  name,
  value,
  className,
}: Readonly<{ name: string; value: ReactNode; className?: string | undefined }>) {
  return (
    <div className={className}>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The copied candidate facts the overview leads with, by the names they were stored under. */
const ENTRY_EVIDENCE = [
  'ZC LONG',
  'ZC RISK',
  'Technical rank',
  'Evaluated',
  'Freshness',
  'Data quality',
];

const STATUS_NOTE: Record<string, string> = { proposed: 'proposal', withdrawn: 'withdrawn' };

/**
 * The leading facts of the evidence copied when the experiment was recorded, in their stored
 * text: never re-derived or compared with a current scan. ZC LONG and ZC RISK stay separate, and a
 * fact the copy lacks stays unknown rather than reading as "does not hold".
 */
function EntryEvidence({ evidence }: Readonly<{ evidence: CandidateEvidence | null }>) {
  if (!evidence) {
    return (
      <>Unknown: the copied evidence is not in a form this view can read, so none of it is shown.</>
    );
  }
  const stored = new Map(evidence.facts);
  return (
    <>
      <p className="market-scan-fit">
        Copied when you recorded this experiment: historical, not current.
      </p>
      <dl className="scan-facts">
        {ENTRY_EVIDENCE.map((name) => (
          <Fact key={name} name={name} value={stored.get(name) ?? 'Unknown: not in this copy'} />
        ))}
      </dl>
    </>
  );
}

/** An owner's statement with its stated and recorded times. */
function Statement({ entry, note }: Readonly<{ entry: ExperimentEntry; note?: string }>) {
  return (
    <>
      <p className="experiment-statement">
        {entry.statement}
        {note && <span className="market-scan-rule"> {note}</span>}
      </p>
      <StatedRecorded stated={entry.stated_at} recorded={entry.recorded_at} />
    </>
  );
}

/** One linked fill: the copied values, the read it came from, and when the database stored the link. */
function Fill({ fill, closedAt }: Readonly<{ fill: LinkedFill; closedAt: string | null }>) {
  const late = afterClose(fill.recorded_at, closedAt);
  return (
    <li className="experiment-fill">
      <p className="spot-standing">
        <span className="market-scan-ticker">{fill.side === 'buy' ? 'Buy' : 'Sell'}</span>{' '}
        <span>
          trade <code>{fill.trade_id}</code> · order <code>{fill.order_id}</code>
        </span>{' '}
        {late && <span className="market-scan-tag scan-stale">Linked after the close</span>}
      </p>
      <dl className="scan-facts">
        <Fact
          name="Trade time"
          value={<RecordedTime value={fill.trade_time_ms} provenance="binance" seconds />}
        />
        <Fact name="Quantity" value={<code>{fill.quantity}</code>} />
        <Fact name="Price" value={<code>{fill.price}</code>} />
        <Fact name="Quote quantity" value={<code>{fill.quote_quantity}</code>} />
        <Fact
          name="Commission"
          value={
            <code>
              {fill.commission} {fill.commission_asset}
            </code>
          }
        />
        <Fact
          name="Copied from"
          value={
            <div className="time-line">
              A read retrieved <RecordedTime value={fill.retrieved_at} seconds /> (the
              function&rsquo;s clock) for {utcText(fill.window_start_ms)} –{' '}
              {utcText(fill.window_end_ms)};{' '}
              {fill.coverage_complete
                ? 'coverage complete for that pair and window'
                : 'coverage incomplete'}
            </div>
          }
        />
        <Fact
          name="Linked"
          value={
            <div className="time-line">
              <RecordedTime value={fill.recorded_at} />, the database&rsquo;s clock
            </div>
          }
        />
      </dl>
    </li>
  );
}

function Fills({ fills, closedAt }: Readonly<{ fills: LinkedFill[]; closedAt: string | null }>) {
  if (fills.length === 0) return <p className="market-scan-fit">No linked fills</p>;
  const ordered = [...fills].sort(
    (a, b) => a.trade_time_ms - b.trade_time_ms || a.trade_id.localeCompare(b.trade_id),
  );
  return (
    <>
      <p className="market-scan-fit">
        Client-submitted copies of Popup Binance reads, in trade time order. The server did not
        verify them against Binance. Nothing is derived from them: no position, total or P&amp;L.
      </p>
      <ol className="experiment-fills" aria-label="Linked fills, in trade time order">
        {ordered.map((fill) => (
          <Fill key={fill.id} fill={fill} closedAt={closedAt} />
        ))}
      </ol>
    </>
  );
}

/**
 * The scenario the owner included when recording, exactly as stored: never worked out again, so
 * a later planner cannot change it. Anything else stored there is named, not shown.
 */
function RecordedScenario({
  experiment,
  modelBacked,
}: Readonly<{ experiment: SpotExperimentRecord; modelBacked: boolean }>) {
  const id = useId();
  const stored = readScenarioSnapshot(experiment.scenario_snapshot);
  let body: ReactNode;
  if (stored.state === 'none') body = <p className="market-scan-fit">No scenario recorded</p>;
  else if (stored.state === 'unsupported') {
    body = (
      <p className="market-scan-fit">
        A scenario is stored in a format this view does not read ({stored.version}), so none of it
        is shown. It stays stored unchanged.
      </p>
    );
  } else if (stored.state === 'malformed') {
    body = (
      <p className="market-scan-fit">
        A scenario is stored, but not in a form this view can read, so none of it is shown.
      </p>
    );
  } else {
    body = (
      <>
        <div className="market-scan-fit time-line">
          Included when you recorded this experiment, as its review showed it, and stored with it at{' '}
          <RecordedTime value={experiment.recorded_at} /> (the database&rsquo;s clock). Shown as
          stored.
        </div>
        <ScenarioSnapshotFacts
          snapshot={stored.snapshot}
          base={experiment.symbol.replace(/USDT$/, '')}
          symbol={experiment.symbol}
          modelBacked={modelBacked}
        />
      </>
    );
  }
  return (
    <section aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="journal-subtitle">
        Scenario, as recorded
      </h3>
      {body}
    </section>
  );
}

/**
 * What the record holds, stated as counts and the owner's words only: no sale is inferred and
 * nothing is totalled, valued or rated. The overview leads with the entry evidence; the close
 * review names the source scan instead.
 */
function RecordSummary({
  experiment,
  overview = false,
}: Readonly<{ experiment: SpotExperimentRecord; overview?: boolean }>) {
  const entries = experiment.spot_experiment_entries;
  const fills = experiment.spot_experiment_fills;
  const close = entries.find((entry) => entry.kind === 'close');
  const closedAt = close?.recorded_at ?? null;
  const observations = entries.filter((entry) => entry.kind === 'observation');
  const rules = ruleVersions(entries);
  const approved = NAMED_RULES.filter((rule) => rules.named[rule]?.rule_status === 'approved');
  // A proposal or withdrawal is the current version, still not decided.
  const undecided = NAMED_RULES.filter((rule) => !approved.includes(rule)).map((rule) => {
    const note = STATUS_NOTE[rules.named[rule]?.rule_status ?? ''];
    return note ? `${RULE_NAME[rule]} (${note})` : RULE_NAME[rule];
  });
  const otherApproved = rules.other.filter((entry) => entry.rule_status === 'approved').length;
  const ruleParts = [
    approved.length > 0 && `Approved: ${approved.map((rule) => RULE_NAME[rule]).join(', ')}`,
    undecided.length > 0 && `Not decided: ${undecided.join(', ')}`,
    otherApproved > 0 && `Other approved: ${otherApproved}`,
    `History: ${count(rules.history.length, 'entry', 'entries')}`,
  ].filter(Boolean);
  const buys = fills.filter((fill) => fill.side === 'buy').length;
  const late = (items: { recorded_at: string }[]) =>
    items.filter((item) => afterClose(item.recorded_at, closedAt)).length;
  return (
    <dl className="scan-facts">
      <Fact
        className={overview ? 'experiment-overview-wide' : undefined}
        name="Decision"
        value={
          <>
            <p className="experiment-statement">{experiment.decision}</p>
            <StatedRecorded
              stated={experiment.decision_stated_at}
              recorded={experiment.recorded_at}
            />
          </>
        }
      />
      {overview ? (
        <Fact
          className="experiment-overview-wide"
          name="Entry evidence, as recorded"
          value={<EntryEvidence evidence={parseEvidence(experiment.source_evidence)} />}
        />
      ) : (
        <Fact
          name="Source scan"
          value={`${experiment.source_scan_id} · reproduction: ${experiment.source_reproduction.replace('_', ' ')} · authenticity not established`}
        />
      )}
      <Fact
        name="Rules"
        value={
          <>
            {ruleParts.join(' · ')}
            {overview && (
              <>
                {' '}
                <span className="market-scan-rule">
                  Approved means you recorded it; Popup does not evaluate, follow or execute it.
                </span>
              </>
            )}
          </>
        }
      />
      <Fact
        name="Linked fills"
        value={
          fills.length === 0
            ? 'None linked'
            : `${fills.length} linked: ${buys} buy, ${fills.length - buys} sell. Counts only, not a holding: nothing is derived from them.`
        }
      />
      <Fact
        name="Observations"
        value={observations.length === 0 ? 'None recorded' : `${observations.length} recorded`}
      />
      <Fact
        name="Close"
        value={
          close ? (
            <Statement entry={close} note="Ends the record; not evidence of a sale." />
          ) : (
            'Not closed: no close recorded'
          )
        }
      />
      {close && (
        <Fact
          name="Recorded after the close"
          value={[
            count(late(fills), 'linked fill', 'linked fills'),
            count(
              late(entries.filter((entry) => entry.kind === 'rule')),
              'rule entry',
              'rule entries',
            ),
            count(late(observations), 'observation', 'observations'),
          ].join(', ')}
        />
      )}
    </dl>
  );
}

function Detail({
  experiment,
  onRefresh,
}: Readonly<{ experiment: SpotExperimentRecord; onRefresh: () => Promise<boolean> }>) {
  const id = useId();
  const evidence = parseEvidence(experiment.source_evidence);
  const entries = experiment.spot_experiment_entries;
  const close = entries.find((entry) => entry.kind === 'close');
  return (
    <div className="experiment-detail">
      <section aria-labelledby={`${id}-overview`} className="experiment-overview">
        <h3 id={`${id}-overview`} className="journal-subtitle">
          Experiment overview
        </h3>
        <RecordSummary experiment={experiment} overview />
      </section>

      <details className="experiment-history experiment-provenance">
        <summary>Provenance and copied evidence</summary>
        <dl className="scan-facts">
          <Fact
            name="Stated decision time"
            value={
              experiment.decision_stated_at ? (
                <div className="time-line">
                  <RecordedTime value={experiment.decision_stated_at} />, your statement
                </div>
              ) : (
                'Not stated'
              )
            }
          />
          <Fact
            name="Recorded"
            value={
              <div className="time-line">
                <RecordedTime value={experiment.recorded_at} />, the database&rsquo;s clock
              </div>
            }
          />
          <Fact
            name="Account label"
            value={`${experiment.account_label} (your label; it does not identify a Binance account)`}
          />
        </dl>

        <h3 className="journal-subtitle">Source</h3>
        <dl className="scan-facts">
          <Fact name="Scan" value={<code>{experiment.source_scan_id}</code>} />
          <Fact name="Snapshot SHA-256" value={<code>{experiment.source_snapshot_sha256}</code>} />
          <Fact
            name="Reproduction"
            value={REPRODUCTION[experiment.source_reproduction] ?? experiment.source_reproduction}
          />
          <Fact name="Authenticity" value="Not established: local snapshots are unsigned" />
        </dl>

        <h3 className="journal-subtitle">Candidate evidence, as copied when recorded</h3>
        {evidence ? (
          <dl className="scan-facts">
            {evidence.facts.map(([name, value]) => (
              <Fact key={name} name={name} value={value} />
            ))}
          </dl>
        ) : (
          <p className="market-scan-fit">
            This copy is not in a form this view can read, so none of it is shown.
          </p>
        )}
      </details>

      <ExperimentScanReview experiment={experiment} />

      <RecordedScenario experiment={experiment} modelBacked={evidence?.long !== false} />

      <ExperimentEntries experiment={experiment} onRefresh={onRefresh} />

      <h3 className="journal-subtitle">Linked fills</h3>
      <Fills fills={experiment.spot_experiment_fills} closedAt={close?.recorded_at ?? null} />

      <div className="experiment-entry-actions">
        <CloseComposer
          experiment={experiment}
          onRefresh={onRefresh}
          summary={<RecordSummary experiment={experiment} />}
        />
      </div>
    </div>
  );
}

function ExperimentList({
  experiments,
  onRefresh,
}: Readonly<{ experiments: SpotExperimentRecord[]; onRefresh: () => Promise<boolean> }>) {
  if (experiments.length === 0) {
    return (
      <p className="spot-note">
        No experiments recorded yet. Record one from a saved scan&rsquo;s Manual Spot scenario in
        Research.
      </p>
    );
  }
  return (
    <>
      <ol className="experiment-list" aria-label="Experiments, newest recorded first">
        {experiments.map((experiment) => {
          const stale = parseEvidence(experiment.source_evidence)?.stale === true;
          return (
            <li key={experiment.id}>
              <details className="experiment-item">
                <summary>
                  <span className="market-scan-ticker">{experiment.symbol}</span>{' '}
                  <span className="market-scan-rule">
                    {experiment.account_label} · recorded{' '}
                    <LocalTime value={experiment.recorded_at} />
                  </span>
                  {(experiment.decision_stated_at || stale) && (
                    <span className="market-scan-tag">Retrospective</span>
                  )}
                  {stale && <span className="market-scan-tag scan-stale">Historical scan</span>}
                </summary>
                <Detail experiment={experiment} onRefresh={onRefresh} />
              </details>
            </li>
          );
        })}
      </ol>
      {experiments.length === EXPERIMENT_LIMIT && (
        <p className="spot-note">
          Showing the {EXPERIMENT_LIMIT} most recently recorded. Older ones are stored but not shown
          here.
        </p>
      )}
    </>
  );
}

function failureText(error: Error): string {
  if (error instanceof ExperimentReadError && error.code === '42501') {
    return `The database refused the read: permission denied (${error.message}). Nothing is shown.`;
  }
  return `Couldn't load experiments (${error.message}). Nothing is shown, so none is assumed.`;
}

/**
 * The owner's journal. The database enforces its own access check independently of Binance reads.
 */
export function SpotExperiments({
  userId,
  reveal = false,
}: Readonly<{
  userId: string;
  /** The workspace link asked for this section: scroll to it and focus its heading. */
  reveal?: boolean;
}>) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Direct links and back/forward both reveal the journal section.
  useEffect(() => {
    const heading = headingRef.current;
    if (!reveal || !heading) return;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  }, [reveal]);
  const devAuth = isDevAuthUser(userId);
  const query = useQuery({
    queryKey: ['spot-experiments', userId],
    queryFn: () => loadOwnerExperiments(userId),
    // The dev stub has no session to read with.
    enabled: !devAuth,
    retry: false,
  });

  // The first read: hold room for the list, so the sections below do not jump when it arrives.
  const loading = (
    <>
      <output className="spot-status">Loading experiments…</output>
      <TableSkeleton rows={2} />
    </>
  );
  let body: ReactNode;
  if (devAuth) {
    body = <p className="spot-note">The ?devAuth preview has no session to read them with.</p>;
  } else if (query.isPending) {
    body = loading;
  } else if (query.isError && query.data === undefined) {
    body = (
      <Alert
        tone="error"
        title="Couldn’t load experiments."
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
        {failureText(query.error)}
      </Alert>
    );
  } else if (query.data === undefined) {
    body = loading;
  } else if (!query.data.owner) {
    body = (
      <p className="spot-note">
        Unavailable: the database names no Binance owner, or names another account, so it shows and
        accepts no experiment for this sign-in. A database administrator sets the owner.
      </p>
    );
  } else {
    body = (
      <>
        <ExperimentList
          experiments={query.data.experiments}
          onRefresh={async () => (await query.refetch()).isSuccess}
        />
      </>
    );
  }

  return (
    <>
      <section
        id={SPOT_EXPERIMENTS_ANCHOR}
        aria-labelledby="spot-experiments-title"
        className="journal-panel spot-experiments"
      >
        <div className="journal-section-head">
          <div>
            <h2
              id="spot-experiments-title"
              ref={headingRef}
              tabIndex={-1}
              className="journal-section-title"
            >
              Manual Spot experiments
            </h2>
            <p className="journal-meta">
              Popup records · evidence copied when recorded. Your recorded decisions on real Spot
              trades you place yourself on Binance, and the scans they came from. Link an execution
              to the decision that led to it. Balances and current holdings are shown separately.
            </p>
          </div>
        </div>
        {body}
      </section>
      {/* Only the owner has no-entry decisions to read, by the same database check. */}
      {query.data?.owner && <SpotNoEntryHistory userId={userId} />}
    </>
  );
}
