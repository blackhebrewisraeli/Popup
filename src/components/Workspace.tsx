import { Link, Outlet, useMatch } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { LogOut } from 'lucide-react';
import { WorkspaceNavigation } from '@/components/AppShell';
import { BrandLogo } from '@/components/Brand';
import { DailyCandidates } from '@/components/DailyCandidates';
import { MarketScanSummary } from '@/components/MarketScanSummary';
import { EvidenceDock, EvidencePanel, EvidenceSheet } from '@/components/ResearchEvidence';
import { OpenSavedScanFile, SavedScanFileView } from '@/components/SavedScanFile';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Button, IconButton } from '@/components/ui/button';
import { Alert, LoadingState } from '@/components/ui/feedback';
import { TabPanel, TabsList } from '@/components/ui/tabs';
import { useMarketScan } from '@/hooks/useMarketScan';
import {
  pairLabel,
  ResearchSelectionContext,
  type ResearchSelection,
} from '@/hooks/useResearchSelection';
import { useSavedScanFile } from '@/hooks/useSavedScanFile';
import { useWide } from '@/hooks/useWide';
import { fetchAssets } from '@/lib/assets';
import { useAuth } from '@/lib/authStore';
import { forgetOwnerSummary } from '@/lib/receivedAlerts';
import { isSpotExperimentOwner } from '@/lib/spotExperiments';
import { isBinanceCrypto, toBinanceSymbol } from '@/lib/ticker';
import { cn } from '@/lib/utils';

const AuthModal = lazy(() =>
  import('@/components/AuthModal').then((m) => ({ default: m.AuthModal })),
);

export type ResearchPlace = 'daily' | 'scan';

function DailyModelScan({ active }: Readonly<{ active: boolean }>) {
  const universe = useQuery({
    queryKey: ['assets-status'],
    queryFn: fetchAssets,
    enabled: active,
    retry: 1,
  });
  const tickers = (universe.data ?? []).map((asset) => asset.ticker).filter(isBinanceCrypto);
  const scan = useMarketScan(tickers, 'assets_status', active);

  if (universe.isPending) {
    return <LoadingState>Loading the scan universe…</LoadingState>;
  }
  return (
    <>
      {universe.isError && (
        <Alert
          tone="error"
          title={
            universe.data ? 'Refresh failed.' : 'Could not load the Binance Spot scan universe.'
          }
          actions={
            <Button variant="outline" size="compact" onClick={() => void universe.refetch()}>
              Retry
            </Button>
          }
        >
          <span>
            {universe.data
              ? 'The scan uses the last loaded symbol list.'
              : 'No scan is shown until the universe can be loaded.'}
          </span>
        </Alert>
      )}
      {universe.isSuccess && tickers.length === 0 && (
        <Alert tone="unavailable">
          No Binance Spot pairs are configured for the daily model scan.
        </Alert>
      )}
      {tickers.length > 0 && (
        <MarketScanSummary
          scan={scan.data}
          completedAt={scan.dataUpdatedAt}
          scanning={scan.isFetching}
          failed={scan.isError}
          reviewByTicker
        />
      )}
      {scan.isError && (
        <Button variant="outline" size="compact" onClick={() => void scan.refetch()}>
          Retry scan
        </Button>
      )}
    </>
  );
}

/** Focuses the pair's row in whichever list is shown, daily or model; false when none is. */
function focusRow(zone: HTMLElement | null, symbol: string | null): boolean {
  const rows = [
    ...(zone?.querySelectorAll<HTMLElement>('[data-research-row], [data-scan-row]') ?? []),
  ];
  const row = rows.find(
    (item) =>
      symbol !== null &&
      !item.closest('[hidden]') &&
      (item.dataset['researchRow'] ?? toBinanceSymbol(item.dataset['scanRow'] ?? '')) === symbol,
  );
  row?.focus();
  return row !== undefined;
}

/**
 * Research's two tabs and the one selection they share. Selecting a pair shows its evidence
 * beside the list from 1024px, in a modal sheet below that, and keeps it in a dock once the sheet
 * closes (DESIGN.md §3.3). Selection, tab and filters survive resizing and theme changes; crossing
 * 1024px never opens a sheet on its own, and focus never falls to the page body.
 */
export function ResearchZone({
  place,
  onPlace,
  daily,
  scan,
}: Readonly<{
  place: ResearchPlace;
  onPlace: (place: ResearchPlace) => void;
  daily: ReactNode;
  scan: (active: boolean) => ReactNode;
}>) {
  const { file, open, close } = useSavedScanFile();
  const openButton = useRef<HTMLButtonElement>(null);
  const closeFile = () => {
    close();
    openButton.current?.focus();
  };

  const wide = useWide();
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [said, setSaid] = useState('');
  const zoneRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const dockRef = useRef<HTMLButtonElement>(null);
  // The sheet returns focus to what opened it: a row, or the dock.
  const openedFromDock = useRef(false);
  const panelId = useId();
  // A saved scan file shows its own evidence; the shared panel, sheet and dock stand aside for it.
  const shared = !(place === 'scan' && file !== null);
  const pair = shared ? selected : null;
  const showPanel = wide && pair !== null;
  const showSheet = !wide && sheetOpen && pair !== null;
  const showDock = !wide && !sheetOpen && pair !== null;

  const select = useCallback(
    (symbol: string) => {
      setSelected(symbol);
      openedFromDock.current = false;
      if (wide) setSaid(`Evidence for ${pairLabel(symbol)} is shown beside the list.`);
      else setSheetOpen(true);
    },
    [wide],
  );
  const clear = () => {
    setSelected(null);
    setSheetOpen(false);
    setSaid('Evidence closed.');
    if (!focusRow(zoneRef.current, selected)) {
      document.getElementById(`research-tab-${place}`)?.focus();
    }
  };
  const openModel = () => onPlace('scan');

  // Crossing 1024px moves the evidence between panel and sheet without opening a modal, and puts
  // focus that was in the part that went away on its counterpart: the row, else the panel, else
  // the dock.
  const wasWide = useRef(wide);
  useEffect(() => {
    if (wasWide.current === wide) return;
    wasWide.current = wide;
    if (wide) setSheetOpen(false);
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!lost || selected === null) return;
    if (wide) {
      if (!focusRow(zoneRef.current, selected)) panelRef.current?.focus();
    } else {
      dockRef.current?.focus();
    }
  }, [wide, selected]);

  const value = useMemo<ResearchSelection>(
    () => ({
      selected: pair,
      wide,
      panelId: showPanel ? panelId : null,
      select,
    }),
    [pair, wide, showPanel, panelId, select],
  );

  return (
    <ResearchSelectionContext.Provider value={value}>
      <div
        ref={zoneRef}
        className={cn('research', showPanel && 'has-evidence', showDock && 'has-dock')}
      >
        <div className="research-list">
          <div className="research-bar">
            <TabsList
              id="research"
              value={place}
              ariaLabel="Research"
              className="scan-views research-places"
              onChange={onPlace}
              options={[
                { value: 'daily', label: 'Daily candidates' },
                { value: 'scan', label: 'Model Evidence' },
              ]}
            />
            {place === 'scan' && <OpenSavedScanFile onOpen={open} buttonRef={openButton} />}
            {place === 'scan' && (
              <p className="markets-score-help research-place-note">
                Closed daily candles provide context for your review. Use the pair’s intraday chart
                to assess timing.
              </p>
            )}
          </div>
          <TabPanel id="research" value="scan" activeValue={place}>
            {file && (
              <ResearchSelectionContext.Provider value={null}>
                <SavedScanFileView file={file} onClose={closeFile} />
              </ResearchSelectionContext.Provider>
            )}
            <div hidden={file !== null}>{scan(place === 'scan' && file === null)}</div>
          </TabPanel>
          <TabPanel id="research" value="daily" activeValue={place}>
            {place === 'daily' && daily}
          </TabPanel>
        </div>
        {showPanel && (
          <EvidencePanel
            id={panelId}
            panelRef={panelRef}
            symbol={pair}
            onClose={clear}
            onOpenModel={openModel}
          />
        )}
      </div>
      {showSheet && (
        <EvidenceSheet
          symbol={pair}
          onClose={() => setSheetOpen(false)}
          onOpenModel={openModel}
          returnFocus={() => {
            if (openedFromDock.current || !focusRow(zoneRef.current, pair)) {
              dockRef.current?.focus();
            }
          }}
        />
      )}
      {showDock && (
        <EvidenceDock
          symbol={pair}
          openRef={dockRef}
          onOpen={() => {
            openedFromDock.current = true;
            setSheetOpen(true);
          }}
          onClear={clear}
        />
      )}
      <output className="sr-only">{said}</output>
    </ResearchSelectionContext.Provider>
  );
}

export function DailyResearch() {
  const [place, setPlace] = useState<ResearchPlace>('daily');
  return (
    <ResearchZone
      place={place}
      onPlace={setPlace}
      daily={<DailyCandidates />}
      scan={(active) => <DailyModelScan active={active} />}
    />
  );
}

/**
 * The signed-in home screen: Research, measurable before modelled. Account balances and received
 * alerts live in the Journal.
 */
export function Home() {
  return (
    <section aria-labelledby="research-heading">
      <h1 id="research-heading" className="workspace-title">
        Research
      </h1>
      <p className="research-lede">
        Review the verified daily shortlist first. Model Evidence is secondary: it explains, it
        never recommends.
      </p>
      <DailyResearch />
    </section>
  );
}

function SignIn() {
  const [open, setOpen] = useState(false);
  return (
    <main className="auth-shell mx-auto flex min-h-screen flex-col items-start justify-center gap-5">
      <BrandLogo />
      <h1 className="text-page font-semibold">Private Spot workspace</h1>
      <p className="text-text-secondary">
        Review Binance Spot candidates, inspect the chart and record your decisions.
      </p>
      <Button onClick={() => setOpen(true)}>Sign in</Button>
      {open && (
        <Suspense fallback={<LoadingState>Loading sign-in…</LoadingState>}>
          <AuthModal open onOpenChange={setOpen} />
        </Suspense>
      )}
    </main>
  );
}

function PrivateWorkspace({ userId, signOut }: Readonly<{ userId: string; signOut: () => void }>) {
  const onAccount = useMatch({ from: '/_workspace/account', shouldThrow: false }) !== undefined;
  const owner = useQuery({
    queryKey: ['binance-spot-owner', userId],
    queryFn: isSpotExperimentOwner,
    retry: false,
  });
  const queryClient = useQueryClient();
  const lostAccess = owner.data === false;
  useEffect(() => {
    if (lostAccess) forgetOwnerSummary(queryClient, null);
  }, [queryClient, lostAccess]);
  return (
    <div className="min-h-screen text-text-primary">
      <a className="skip-link" href="#workspace-main">
        Skip to main content
      </a>
      <header className="terminal-header">
        <div className="page-width shell-header__inner flex items-center justify-between gap-2">
          <Link to="/" className="shell-brand shrink-0" aria-label="Popup home">
            <BrandLogo />
          </Link>
          {owner.isSuccess && owner.data === true && <WorkspaceNavigation onJournal={onAccount} />}
          <div className="flex shrink-0 items-center gap-1">
            <ThemeToggle />
            <IconButton variant="ghost" aria-label="Log out" onClick={signOut}>
              <LogOut size={16} />
            </IconButton>
          </div>
        </div>
      </header>
      <main
        id="workspace-main"
        className={cn(
          'page-width workspace-main mx-auto w-full',
          onAccount ? 'workspace-main--journal' : 'workspace-main--research',
        )}
        tabIndex={-1}
      >
        {owner.isPending && <LoadingState>Checking workspace access…</LoadingState>}
        {owner.isError && (
          <Alert
            tone="error"
            title="Could not check workspace access."
            actions={
              <Button variant="outline" size="compact" onClick={() => void owner.refetch()}>
                Retry
              </Button>
            }
          >
            No private workspace content is shown until access is confirmed.
          </Alert>
        )}
        {owner.isSuccess &&
          (owner.data ? <Outlet /> : <p>This sign-in does not have workspace access.</p>)}
      </main>
    </div>
  );
}

export function Workspace() {
  const { user, loading, signOut } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  // Logout or a different sign-in drops the previous owner's balances and alerts,
  // and any answer still in flight for them.
  useEffect(() => forgetOwnerSummary(queryClient, userId), [queryClient, userId]);
  if (loading) {
    return <LoadingState className="page-width py-8">Loading your workspace…</LoadingState>;
  }
  if (!user) return <SignIn />;
  return <PrivateWorkspace key={user.id} userId={user.id} signOut={() => void signOut()} />;
}
