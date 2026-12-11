import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { RecordedTime, TechnicalTime } from '@/components/RecordedTime';
import { Button } from '@/components/ui/button';
import { Alert, Badge, LoadingState, TableSkeleton } from '@/components/ui/feedback';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { SegmentedButtons } from '@/components/ui/segmented-buttons';
import { Fact } from '@/components/MarketScanSummary';
import { moveRowFocus, useResearchSelection } from '@/hooks/useResearchSelection';
import { useAuth } from '@/lib/authStore';
import {
  DISCOVERY_POLICY,
  DISCOVERY_POLICY_ID,
  discoveryFeedState,
  slotForDate,
  UNSUCCESSFUL_ATTEMPTS,
  verifyDiscoveryBatch,
  type DiscoveryAttemptStatus,
  type DiscoveryCategory,
  type DiscoveryEvidence,
  type DiscoveryFeedState,
  type DiscoveryMember,
  type DiscoveryResult,
  type DiscoveryVerification,
} from '@/lib/dailyDiscovery';
import { ageLabel, UTC_TIME } from '@/lib/scanReview';
import { isSpotExperimentOwner } from '@/lib/spotExperiments';
import { supabase } from '@/lib/supabaseClient';
import { SpotChartLink } from '@/components/SpotChartLink';
import { cn } from '@/lib/utils';

const BATCH_COLUMNS =
  'policy_id, slot_date, collected_at, status, member_count, evidence, evidence_sha256';
const ATTEMPT_COLUMNS = 'attempt_id, slot_date, started_at, finished_at, status, failure_code';

type Attempt = {
  attempt_id: string;
  slot_date: string;
  started_at: string;
  finished_at: string;
  status: string;
  failure_code: string | null;
};

interface DailyFeed {
  batchDate: string | null;
  verification: DiscoveryVerification | null;
  attempt: Attempt | null;
}

/** The newest batch and the newest attempt; the batch is verified before anything shows it. */
async function readDailyFeed(): Promise<DailyFeed> {
  const [batches, attempts] = await Promise.all([
    supabase
      .from('discovery_batches')
      .select(BATCH_COLUMNS)
      .eq('policy_id', DISCOVERY_POLICY_ID)
      .order('slot_date', { ascending: false })
      .limit(1)
      .abortSignal(AbortSignal.timeout(15_000)),
    supabase
      .from('discovery_attempts')
      .select(ATTEMPT_COLUMNS)
      .eq('policy_id', DISCOVERY_POLICY_ID)
      .order('finished_at', { ascending: false })
      .limit(1)
      .abortSignal(AbortSignal.timeout(15_000)),
  ]);
  if (batches.error) throw new Error(batches.error.message);
  if (attempts.error) throw new Error(attempts.error.message);
  const batch = batches.data[0] ?? null;
  return {
    batchDate: batch?.slot_date ?? null,
    verification: batch ? await verifyDiscoveryBatch(batch) : null,
    attempt: attempts.data[0] ?? null,
  };
}

/** Re-renders each minute so the freshness state crosses its bounds without a reload. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const FEED_LABEL: Record<DiscoveryFeedState, string> = {
  current: 'Current',
  awaiting: 'Today’s batch not in yet',
  'attempt-failed': 'Today’s attempt failed',
  stale: 'Stale',
  missing: 'No batch to show',
};

const FEED_TONE: Record<DiscoveryFeedState, string | undefined> = {
  current: undefined,
  awaiting: 'market-scan-partial',
  'attempt-failed': 'market-scan-failed',
  stale: 'market-scan-partial',
  missing: 'market-scan-failed',
};

const FEED_DETAIL: Record<DiscoveryFeedState, string> = {
  current: 'The latest slot’s batch.',
  awaiting:
    'This is the previous slot’s batch: today’s 00:30 UTC collection has not stored one yet. It may retry until 06:00 UTC.',
  'attempt-failed':
    'This is the previous slot’s batch: today’s collection failed. It may retry until 06:00 UTC.',
  stale:
    'Older than the daily bound: the next slot’s 06:00 UTC deadline passed without a newer batch.',
  missing: 'No daily batch has been stored yet.',
};

const ATTEMPT_LABEL: Record<DiscoveryAttemptStatus, string> = {
  complete: 'Collected',
  partial: 'Collected, partial',
  empty: 'Collected, no eligible pair',
  already_collected: 'Already collected; nothing fetched',
  unchanged: 'Identical retry; batch kept',
  conflict: 'Conflicting retry; first batch kept',
  failed: 'Failed',
  missed: 'Missed: started after 06:00 UTC',
};

const CATEGORY_LABEL: Record<DiscoveryCategory, string> = {
  'duplicate-exposure': 'Wrapped or staked receipt',
  'tokenized-commodity': 'Tokenized commodity',
  unclassified: 'Not classified',
};

const EXCLUSION_LABEL: Record<DiscoveryResult['exclusions'][number]['reason'], string> = {
  NOT_TRADING: 'Not trading (status other than TRADING)',
  SPOT_TRADING_NOT_ALLOWED: 'Spot trading not allowed',
  STABLECOIN_BASE: 'Stablecoin base asset (crypto-usdt-v1 record)',
  TICKER_MISSING: 'No 24h figure in the response',
  TICKER_DUPLICATE: '24h figure listed twice',
  QUOTE_VOLUME_INVALID: 'Quote volume not a decimal',
  WINDOW_INVALID: 'Window not exactly 24 hours',
  WINDOW_OUTDATED: 'Window ended over an hour before the cutoff',
  WINDOW_IN_FUTURE: 'Window ends after the response arrived',
};

const UTC_SECONDS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** "1,234,567,890" from Binance's exact decimal string: grouped, the fraction dropped, no float. */
function wholeUnits(decimal: string): string {
  return BigInt(decimal.split('.')[0] ?? '0').toLocaleString('en-US');
}

function attemptLabel(status: string): string {
  return ATTEMPT_LABEL[status as DiscoveryAttemptStatus] ?? status;
}

function CategoryLabel({ category }: Readonly<{ category: DiscoveryCategory }>) {
  return (
    <span className={cn('discovery-class', category !== 'unclassified' && 'is-classified')}>
      {CATEGORY_LABEL[category]}
    </span>
  );
}

function CandidateRow({
  member,
  showWindow,
  tabStop,
}: Readonly<{
  member: DiscoveryMember;
  /** False when every row's window closes at the same second; the caption then says it once. */
  showWindow: boolean;
  /** The one row button the Tab key reaches: the selected row, else the first. */
  tabStop: boolean;
}>) {
  const research = useResearchSelection();
  const selected = research?.selected === member.symbol;
  // Breaks after the slash on narrow screens, never inside a ticker.
  const pair = (
    <span className="discovery-asset">
      {member.baseAsset}/<wbr />
      USDT
    </span>
  );
  return (
    <tr className={cn(research && 'is-selectable', selected && 'is-selected')}>
      <td className="discovery-rank">{member.rank}</td>
      <th scope="row" className="discovery-pair">
        {research ? (
          <button
            type="button"
            className="research-row-button"
            data-research-row={member.symbol}
            aria-current={selected ? 'true' : undefined}
            aria-controls={research.wide ? (research.panelId ?? undefined) : undefined}
            aria-haspopup={research.wide ? undefined : 'dialog'}
            tabIndex={tabStop ? 0 : -1}
            onClick={(event) => research.select(member.symbol, event.currentTarget)}
            onKeyDown={(event) => moveRowFocus(event, 'tbody', '.research-row-button')}
          >
            {pair}
          </button>
        ) : (
          pair
        )}
        <span className="discovery-sub discovery-exchange">{member.symbol}</span>
        {/* A phone has no rank or Classification column: both ride under the pair. */}
        <span className="discovery-class-inline">
          Rank {member.rank}
          {/* "Not classified" stays readable to assistive tech; the legend says it for everyone else. */}
          <span className={cn(member.category === 'unclassified' && 'sr-only')}>
            {' · '}
            <CategoryLabel category={member.category} />
          </span>
        </span>
      </th>
      <td className="discovery-number">
        {wholeUnits(member.quoteVolume)}
        {showWindow && (
          <span className="discovery-sub">
            24h to {UTC_SECONDS.format(member.windowCloseTime)} UTC
          </span>
        )}
      </td>
      <td className="discovery-class-col">
        <CategoryLabel category={member.category} />
      </td>
      <td className="discovery-detail">
        <SpotChartLink symbol={member.symbol} />
      </td>
    </tr>
  );
}

/** A collapsed secondary section; its content is already rendered, so opening it reads nothing. */
function Disclosure({
  summary,
  hint,
  className,
  children,
}: Readonly<{ summary: string; hint?: string; className?: string; children: ReactNode }>) {
  return (
    <details className={cn('daily-disclosure', className)}>
      <summary>
        <ChevronRight aria-hidden="true" className="daily-chevron" size={15} />
        <span>{summary}</span>
        {hint && <span className="daily-disclosure-hint">{hint}</span>}
      </summary>
      <div className="daily-disclosure-body">{children}</div>
    </details>
  );
}

function Exclusions({ result }: Readonly<{ result: DiscoveryResult }>) {
  const groups = new Map<string, string[]>();
  for (const { symbol, reason } of result.exclusions) {
    groups.set(reason, [...(groups.get(reason) ?? []), symbol]);
  }
  if (groups.size === 0 && result.coverage.malformed === 0) return null;
  return (
    <Disclosure
      className="discovery-exclusions"
      summary={`Excluded or unranked USDT pairs (${result.exclusions.length})`}
      hint="By reason"
    >
      <ul className="daily-exclusion-list">
        {[...groups].map(([reason, symbols]) => (
          <li key={reason}>
            <strong>
              {EXCLUSION_LABEL[reason as keyof typeof EXCLUSION_LABEL] ?? reason} ({symbols.length})
            </strong>
            <span className="discovery-symbol-list"> {symbols.join(', ')}</span>
          </li>
        ))}
        {result.coverage.malformed > 0 && (
          <li>
            <strong>Unreadable exchangeInfo entries ({result.coverage.malformed})</strong>: their
            pair could not be identified, so none of them is listed or ranked.
          </li>
        )}
      </ul>
    </Disclosure>
  );
}

function BatchNotes({ evidence }: Readonly<{ evidence: DiscoveryEvidence }>) {
  const { status, coverage } = evidence.result;
  if (status === 'EMPTY') {
    return (
      <output className="daily-empty">
        Collection succeeded and no USDT pair was eligible, so this date has no candidates. This is
        a recorded result, not a failed collection.
      </output>
    );
  }
  if (status === 'PARTIAL') {
    return (
      <Alert tone="warning" announce={false} className="daily-notice">
        Partial batch: {coverage.invalid} eligible{' '}
        {coverage.invalid === 1 ? 'pair has' : 'pairs have'} no valid 24h figure
        {coverage.malformed > 0 &&
          ` and ${coverage.malformed} exchangeInfo entries were unreadable`}
        . They are not ranked and nothing stands in for them, so a pair among them may belong in the
        list.
      </Alert>
    );
  }
  return null;
}

function CandidatesTable({
  evidence,
}: Readonly<{
  evidence: DiscoveryEvidence;
}>) {
  const research = useResearchSelection();
  const { members, coverage } = evidence.result;
  if (members.length === 0) return null;
  const windows = new Set(members.map((member) => UTC_SECONDS.format(member.windowCloseTime)));
  const sharedWindow = windows.size === 1 ? [...windows][0] : null;
  const selected = members.some((member) => member.symbol === research?.selected)
    ? research?.selected
    : members[0]?.symbol;
  return (
    <div className="daily-list">
      <ScrollRegion className="scan-compare-scroll daily-table-scroll" label="Candidates">
        <table className={cn('discovery-table', research && 'is-selectable')}>
          <caption>
            <strong>Candidates for {evidence.slot.date}</strong>{' '}
            <span>
              Top {members.length} of {coverage.ranked} eligible pairs by rolling 24-hour quote
              volume{sharedWindow && `, every window to ${sharedWindow} UTC`}
            </span>
            <span className="discovery-class-legend">
              Pairs without a classification label are not classified.
            </span>
            {research && <span className="sr-only">Select a pair to show its evidence.</span>}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="discovery-rank">
                #
              </th>
              <th scope="col">Pair</th>
              <th scope="col" className="discovery-number">
                24h quote volume (USDT)
              </th>
              <th scope="col" className="discovery-class-col">
                Classification
              </th>
              <th scope="col" className="discovery-detail">
                Chart
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <CandidateRow
                key={member.symbol}
                member={member}
                showWindow={sharedWindow === null}
                tabStop={member.symbol === selected}
              />
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}

function AttemptFact({ attempt }: Readonly<{ attempt: Attempt | null }>) {
  if (!attempt) return <Fact label="Latest attempt" value="None recorded" />;
  const late =
    Date.parse(attempt.started_at) - Date.parse(slotForDate(attempt.slot_date).scheduledFor);
  const unsuccessful = UNSUCCESSFUL_ATTEMPTS.has(attempt.status as DiscoveryAttemptStatus);
  return (
    <Fact
      label="Latest attempt"
      value={
        <span className={cn(unsuccessful && 'daily-attempt-failed')}>
          {attemptLabel(attempt.status)}
        </span>
      }
      detail={[
        `slot ${attempt.slot_date}`,
        attempt.failure_code,
        `started ${UTC_TIME.format(Date.parse(attempt.started_at))} UTC (${ageLabel(late)} after the slot)`,
      ]
        .filter(Boolean)
        .join(' · ')}
    />
  );
}

/** Provenance, policy, coverage and verification: every fact the summary leaves out. */
function BatchDetails({
  verified,
  refused,
  collected,
}: Readonly<{
  verified: DiscoveryEvidence | null;
  refused: string | null;
  collected: number | null;
}>) {
  let verification = 'No stored batch to verify.';
  if (verified) {
    verification =
      'Passed in this browser before display: the stored evidence matches its recorded SHA-256, was recorded under this policy for its own slot, its inputs pass the collector’s rules, and its members, order and exclusions re-derive exactly from those inputs.';
  } else if (refused) {
    verification = `Refused: ${refused}. Nothing from the batch is shown.`;
  }
  return (
    <Disclosure summary="Batch details" hint="Source, policy, coverage, verification">
      <dl className="daily-facts">
        {verified && (
          <Fact
            label="Slot and collection"
            value={`Slot 00:30 UTC; ticker received ${UTC_SECONDS.format(collected ?? 0)} UTC, ${ageLabel(
              (collected ?? 0) - Date.parse(verified.slot.scheduledFor),
            )} after the slot`}
          />
        )}
        <Fact
          label="Source"
          value="Binance Spot public REST"
          detail="exchangeInfo and 24hr ticker (MINI)"
        />
        <Fact
          label="Policy"
          value={DISCOVERY_POLICY_ID}
          detail={`${DISCOVERY_POLICY.kind}; top ${DISCOVERY_POLICY.ranking.maxMembers}`}
        />
        {verified && (
          <Fact
            label="Coverage"
            value={`${verified.result.coverage.selected} of ${verified.result.coverage.eligible} eligible`}
            detail={[
              `${verified.result.coverage.usdtQuoted} USDT pairs listed`,
              `${verified.result.coverage.notTrading} not trading`,
              `${verified.result.coverage.stablecoin} stablecoin bases`,
              `${verified.result.coverage.invalid} without a valid 24h figure`,
              verified.result.coverage.malformed > 0 &&
                `${verified.result.coverage.malformed} unreadable`,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )}
        <Fact label="Verification" value={verification} />
        <Fact
          label="How it is collected"
          value="Collected unattended once a day for the 00:30 UTC slot from Binance’s public Spot market data; it does not refresh between batches and shows no prices. The 24-hour window is rolling, not a UTC calendar day."
          detail="Saved TradingView scans are a separate source: open one under Model Evidence. They are owner-session imports and are not collected daily."
        />
      </dl>
    </Disclosure>
  );
}

const LEDE = (
  <p className="daily-lede">
    Review Binance Spot USDT pairs starting with the highest rolling 24-hour quote volume at the
    time of collection. Quote volume measures trading activity.
  </p>
);

function Board({
  feed,
}: Readonly<{
  feed: DailyFeed;
}>) {
  const now = useMinuteClock();
  const verified = feed.verification?.ok ? feed.verification.evidence : null;
  const refused = feed.verification && !feed.verification.ok ? feed.verification.reason : null;
  // A refused batch is never current: the feed then has no batch to show.
  const state = discoveryFeedState(verified ? feed.batchDate : null, feed.attempt, now);
  const collected = verified ? Date.parse(verified.collection.ticker.receivedAt) : null;
  const coverage = verified?.result.coverage;
  return (
    <section className="market-scan daily-candidates" aria-label="Daily candidates">
      <header className="daily-head">
        <div className="daily-title-row">
          <h2 className="market-scan-title">Daily candidates</h2>
          <p className="market-scan-state">
            <span className={cn('market-scan-status', FEED_TONE[state])}>{FEED_LABEL[state]}</span>
            {verified?.result.status === 'PARTIAL' && (
              <span className="market-scan-status market-scan-partial">Partial</span>
            )}
            {refused && (
              <span className="market-scan-status market-scan-failed">Failed verification</span>
            )}
          </p>
        </div>
        {LEDE}
      </header>
      {refused && (
        <Alert tone="error" className="daily-notice">
          The {feed.batchDate} batch failed verification: {refused}. Its candidates are not shown,
          and no earlier batch is shown in its place.
        </Alert>
      )}
      {!refused && state !== 'current' && (
        <Alert
          tone={FEED_TONE[state] === 'market-scan-failed' ? 'error' : 'warning'}
          announce={false}
          className="daily-notice"
        >
          {FEED_DETAIL[state]}
        </Alert>
      )}
      <dl className="daily-summary">
        <Fact
          label="Batch date"
          value={feed.batchDate ?? 'None'}
          detail={feed.batchDate ? 'Daily slot, 00:30 UTC' : undefined}
        />
        <Fact
          label="Batch collected"
          value={<RecordedTime value={verified?.collection.ticker.receivedAt} />}
          detail={collected === null ? undefined : `${ageLabel(now - collected)} ago`}
        />
        <Fact
          label="Candidates"
          value={coverage ? `${coverage.selected} of ${coverage.eligible} eligible` : '—'}
          detail={
            coverage &&
            (coverage.invalid > 0
              ? `${coverage.invalid} eligible without a valid 24h figure`
              : `Top ${DISCOVERY_POLICY.ranking.maxMembers} by 24h quote volume`)
          }
        />
        <AttemptFact attempt={feed.attempt} />
      </dl>
      {verified && <BatchNotes evidence={verified} />}
      {verified && <CandidatesTable evidence={verified} />}
      <div className="daily-disclosures">
        <BatchDetails verified={verified} refused={refused} collected={collected} />
        {verified && <Exclusions result={verified.result} />}
      </div>
    </section>
  );
}

/** The owner check, then the newest batch and attempt: one read, shared by the board and the evidence. */
/**
 * The owner check and the daily feed. `observe` is for the evidence: it shares the board's reads
 * and never starts one of its own on mount (a read happens only when nothing is cached at all).
 */
function useDailyFeed(observe = false) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const onMount = observe ? { refetchOnMount: false, retryOnMount: false } : {};
  const owner = useQuery({
    queryKey: ['binance-spot-owner', userId],
    queryFn: isSpotExperimentOwner,
    enabled: userId !== null,
    retry: false,
    ...onMount,
  });
  const feed = useQuery({
    queryKey: ['daily-discovery', DISCOVERY_POLICY_ID, userId],
    queryFn: readDailyFeed,
    enabled: owner.data === true,
    retry: 1,
    refetchInterval: 10 * 60_000,
    ...onMount,
  });
  return { userId, owner, feed };
}

type QuoteMarket = 'USDT' | 'BTC';

/**
 * Research › Daily candidates: the latest verified batch from the unattended collector, with
 * its freshness and the latest attempt. Owner-only during the private beta, as the database
 * enforces. Never falls back to sample assets, assets_status or an older batch. USDT and BTC are
 * separate quote markets; the BTC view is a future capability and shows no data.
 */
export function DailyCandidates() {
  const { userId, owner, feed } = useDailyFeed();
  const [market, setMarket] = useState<QuoteMarket>('USDT');
  if (userId === null || owner.isPending) {
    return (
      <LoadingState className="market-scan-fit">
        Checking whether this sign-in may read daily candidates…
      </LoadingState>
    );
  }
  if (owner.isError) {
    return (
      <Alert
        tone="error"
        actions={
          <Button variant="outline" size="compact" onClick={() => void owner.refetch()}>
            Check again
          </Button>
        }
      >
        Couldn&rsquo;t check access to daily candidates ({owner.error.message}).
      </Alert>
    );
  }
  if (!owner.data) {
    return (
      <section className="market-scan daily-candidates" aria-label="Daily candidates">
        <header className="daily-head">
          <h2 className="market-scan-title">Daily candidates</h2>
          {LEDE}
          <p className="daily-lede">
            During the private beta, daily candidates are visible only to the configured owner.
          </p>
        </header>
      </section>
    );
  }
  let view: ReactNode;
  if (market === 'BTC') {
    view = (
      <Alert tone="unavailable" announce={false} title="BTC-quoted pairs are not available">
        The daily batch covers USDT-quoted Binance Spot pairs only. A BTC-quoted list is a planned
        capability; no BTC data exists yet.
      </Alert>
    );
  } else if (feed.isPending) {
    view = (
      <div className="daily-candidates">
        <LoadingState>Loading daily candidates…</LoadingState>
        <TableSkeleton rows={5} />
      </div>
    );
  } else if (feed.isError) {
    view = (
      <Alert
        tone="error"
        actions={
          <Button variant="outline" size="compact" onClick={() => void feed.refetch()}>
            Retry
          </Button>
        }
      >
        Couldn&rsquo;t read daily batches ({feed.error.message}). Nothing is shown in their place.
      </Alert>
    );
  } else {
    view = <Board feed={feed.data} />;
  }
  return (
    <>
      <SegmentedButtons
        value={market}
        ariaLabel="Quote market"
        className="daily-markets"
        onChange={setMarket}
        options={[
          { value: 'USDT', label: 'USDT' },
          {
            value: 'BTC',
            label: (
              <>
                BTC <span className="segment-tag">Future</span>
              </>
            ),
          },
        ]}
      />
      {view}
    </>
  );
}

function EvidenceFact({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * The measurable half of a pair's Research evidence: where the latest verified batch placed it.
 * Reads the board's own cached batch in the board's order: access, then a failed read, before any
 * cached batch. Whatever the board withholds, including a batch kept from before a failed re-read
 * or one that failed verification, shows no figures here either.
 */
/** Why the evidence shows no batch, in the board's own order; null once a batch may be shown. */
function withheldNote({ userId, owner, feed }: ReturnType<typeof useDailyFeed>): string | null {
  if (userId === null || owner.isPending) {
    return 'Checking whether this sign-in may read daily candidates…';
  }
  if (owner.isError) return 'Couldn’t check access to daily candidates.';
  if (!owner.data) {
    return 'During the private beta, daily candidates are visible only to the configured owner.';
  }
  if (feed.isError) return 'Couldn’t read daily batches. Nothing is shown in their place.';
  return feed.data ? null : 'Reading the daily batch…';
}

export function DailyCandidateEvidence({ symbol }: Readonly<{ symbol: string }>) {
  const daily = useDailyFeed(true);
  const withheld = withheldNote(daily);
  const data = withheld === null ? daily.feed.data : undefined;
  const verified = data?.verification?.ok ? data.verification.evidence : null;
  const refused = data?.verification && !data.verification.ok;
  const member = verified?.result.members.find((item) => item.symbol === symbol);
  const batchDate = verified ? data?.batchDate : null;
  const state = data && discoveryFeedState(batchDate ?? null, data.attempt, Date.now());
  const note = (text: string) => <p className="research-evidence-note">{text}</p>;
  let body: ReactNode;
  if (!data) {
    body = note(withheld ?? 'Reading the daily batch…');
  } else if (refused) {
    body = (
      <p className="research-evidence-note">
        The {data.batchDate} batch failed verification. No daily figures are shown.
      </p>
    );
  } else if (!verified) {
    body = <p className="research-evidence-note">No daily batch has been stored yet.</p>;
  } else if (!member) {
    body = <p className="research-evidence-note">Not in the {verified.slot.date} daily batch.</p>;
  } else {
    body = (
      <dl className="research-evidence-facts">
        <EvidenceFact label="Rank in batch">
          {member.rank} of {verified.result.members.length}
        </EvidenceFact>
        <EvidenceFact label="Quote volume (24h)">
          <span className="research-evidence-number">{wholeUnits(member.quoteVolume)} USDT</span>
          <details className="research-evidence-exact">
            <summary>Exact value</summary>
            <code>{member.quoteVolume}</code>
          </details>
        </EvidenceFact>
        <EvidenceFact label="24h window ends">
          <TechnicalTime value={member.windowCloseTime} provenance="binance" />
        </EvidenceFact>
        <EvidenceFact label="Classification">{CATEGORY_LABEL[member.category]}</EvidenceFact>
        <EvidenceFact label="Batch">{verified.slot.date} (UTC day)</EvidenceFact>
        <EvidenceFact label="Collected">
          <TechnicalTime value={verified.collection.ticker.receivedAt} />
        </EvidenceFact>
        <EvidenceFact label="Policy">
          <code>{DISCOVERY_POLICY_ID}</code>
        </EvidenceFact>
      </dl>
    );
  }
  return (
    <section className="research-evidence-section">
      <h3 className="research-evidence-section-title">
        Daily candidate
        {verified && state && state !== 'current' && (
          <Badge tone={state === 'stale' ? 'warning' : 'neutral'}>{FEED_LABEL[state]}</Badge>
        )}
      </h3>
      {body}
    </section>
  );
}
