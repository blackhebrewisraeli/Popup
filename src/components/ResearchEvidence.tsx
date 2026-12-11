import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { DailyCandidateEvidence } from '@/components/DailyCandidates';
import { TechnicalTime } from '@/components/RecordedTime';
import { ScanModelEvidence } from '@/components/ScanReview';
import { Button, IconButton } from '@/components/ui/button';
import { LoadingState } from '@/components/ui/feedback';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { pairLabel } from '@/hooks/useResearchSelection';
import { useMarketScan } from '@/hooks/useMarketScan';
import { fetchAssets } from '@/lib/assets';
import { isBinanceCrypto, toBinanceSymbol } from '@/lib/ticker';

/**
 * The modelled half of a pair's evidence, from the live check already computed in this session.
 * It only reads the cache: opening evidence never starts the universe read or a scan.
 */
function ModelEvidencePart({
  symbol,
  onOpenModel,
}: Readonly<{ symbol: string; onOpenModel: () => void }>) {
  const universe = useQuery({ queryKey: ['assets-status'], queryFn: fetchAssets, enabled: false });
  const tickers = (universe.data ?? []).map((asset) => asset.ticker).filter(isBinanceCrypto);
  const scan = useMarketScan(tickers, 'assets_status', false);
  const result = scan.data?.results.find((item) => toBinanceSymbol(item.ticker) === symbol);
  const inUniverse = tickers.some((ticker) => toBinanceSymbol(ticker) === symbol);
  // The Model Evidence page's own states: a re-scan or a failed refresh keeps the last completed
  // check on screen, said as such, with its own Calculated time.
  const notes = scan.data
    ? [
        universe.isError && 'The universe refresh failed; this check uses the last loaded list.',
        scan.isFetching
          ? 'Re-scanning in this browser…'
          : scan.isError && 'The latest check failed. These figures are from the earlier check.',
      ].filter((text): text is string => Boolean(text))
    : [];
  let body: ReactNode;
  if (scan.data && result?.model && result.setups) {
    body = (
      <>
        <dl className="research-evidence-facts">
          <div>
            <dt>Calculated</dt>
            <dd>
              <TechnicalTime
                value={scan.dataUpdatedAt}
                provenance={{ derived: 'this browser’s clock when the check finished' }}
              />
            </dd>
          </div>
        </dl>
        <ScanModelEvidence scan={scan.data} result={result} />
      </>
    );
  } else if (scan.data) {
    body = <p className="research-evidence-note">Not evaluated in this Model Evidence check.</p>;
  } else if (universe.data && !inUniverse) {
    body = <p className="research-evidence-note">Not in the Model Evidence universe.</p>;
  } else if (universe.isError && !universe.data) {
    body = (
      <p className="research-evidence-note">
        Could not load the Binance Spot scan universe. No Model Evidence is shown.
      </p>
    );
  } else if (scan.isError) {
    body = (
      <p className="research-evidence-note">
        The Model Evidence check could not run. Scores are unavailable.
      </p>
    );
  } else if (scan.isFetching || universe.isFetching) {
    body = <LoadingState>Calculating Model Evidence…</LoadingState>;
  } else {
    body = (
      <>
        <p className="research-evidence-note">
          Not calculated in this session yet. Model Evidence runs in this browser on closed daily
          candles.
        </p>
        <Button type="button" variant="outline" size="compact" onClick={onOpenModel}>
          Open Model Evidence
        </Button>
      </>
    );
  }
  return (
    <section className="research-evidence-section">
      <h3 className="research-evidence-section-title">Model evidence</h3>
      {notes.map((text) => (
        <p key={text} className="research-evidence-note">
          {text}
        </p>
      ))}
      {body}
    </section>
  );
}

/** Measurable before modelled: the daily batch's facts, then the model's, then what neither is. */
function EvidenceContent({
  symbol,
  titleId,
  closeRef,
  onClose,
  onOpenModel,
}: Readonly<{
  symbol: string;
  titleId: string;
  closeRef?: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onOpenModel: () => void;
}>) {
  return (
    <>
      <header className="research-evidence-head">
        <div>
          <p className="research-evidence-eyebrow">Evidence</p>
          <h2 id={titleId} className="research-evidence-title">
            {pairLabel(symbol)}
          </h2>
        </div>
        <IconButton
          ref={closeRef}
          type="button"
          variant="ghost"
          aria-label="Close evidence"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </IconButton>
      </header>
      <DailyCandidateEvidence symbol={symbol} />
      <ModelEvidencePart symbol={symbol} onOpenModel={onOpenModel} />
      <p className="research-evidence-limit">
        Evidence explains published rules. It is not a recommendation, and Popup places no orders.
      </p>
    </>
  );
}

type EvidenceProps = Readonly<{
  symbol: string;
  onClose: () => void;
  onOpenModel: () => void;
}>;

/**
 * At least 1024px: the evidence beside the list. It keeps its own scroll, so reading one pair
 * never moves the list; focus stays on the row, and Escape here closes it.
 */
export function EvidencePanel({
  id,
  panelRef,
  symbol,
  onClose,
  onOpenModel,
}: EvidenceProps & Readonly<{ id: string; panelRef: RefObject<HTMLElement | null> }>) {
  const titleId = useId();
  useEffect(() => {
    if (panelRef.current) panelRef.current.scrollTop = 0;
  }, [panelRef, symbol]);
  return (
    <section // NOSONAR(S6847): a focusable region; Escape here returns focus to the pair's row
      id={id}
      ref={panelRef}
      className="research-evidence"
      aria-labelledby={titleId}
      tabIndex={0} // NOSONAR(S6845): a scrollable region must take focus so the keyboard can scroll it
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}
    >
      <EvidenceContent
        symbol={symbol}
        titleId={titleId}
        onClose={onClose}
        onOpenModel={onOpenModel}
      />
    </section>
  );
}

/** Below 1024px: the same evidence in a modal sheet; closing it leaves the pair in the dock. */
export function EvidenceSheet({
  symbol,
  onClose,
  onOpenModel,
  returnFocus,
}: EvidenceProps & Readonly<{ returnFocus: () => void }>) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  return (
    <ModalDialog
      variant="sheet"
      labelledBy={titleId}
      dismissOnOutside
      initialFocus={closeRef}
      returnFocus={returnFocus}
      onDismiss={onClose}
      className="research-evidence-sheet"
    >
      <EvidenceContent
        symbol={symbol}
        titleId={titleId}
        closeRef={closeRef}
        onClose={onClose}
        onOpenModel={onOpenModel}
      />
    </ModalDialog>
  );
}

/** Keeps the selected pair one step from its evidence once the sheet is closed. */
export function EvidenceDock({
  symbol,
  openRef,
  onOpen,
  onClear,
}: Readonly<{
  symbol: string;
  openRef: RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
  onClear: () => void;
}>) {
  return (
    <div className="evidence-dock">
      <button
        ref={openRef}
        type="button"
        className="evidence-dock__open"
        aria-haspopup="dialog"
        onClick={onOpen}
      >
        <span className="evidence-dock__kicker">Evidence</span>{' '}
        <span className="evidence-dock__pair">{pairLabel(symbol)}</span>
      </button>
      <IconButton type="button" variant="ghost" aria-label="Clear selection" onClick={onClear}>
        <X size={18} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
