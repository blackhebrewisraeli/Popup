import { Link, Outlet, useMatch } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { LogOut } from 'lucide-react';
import { BrandLogo } from '@/components/Brand';
import { DailyCandidates } from '@/components/DailyCandidates';
import { MarketScanSummary } from '@/components/MarketScanSummary';
import { OwnerSummary } from '@/components/OwnerSummary';
import { OpenSavedScanFile, SavedScanFileView } from '@/components/SavedScanFile';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Button, IconButton } from '@/components/ui/button';
import { Alert, LoadingState } from '@/components/ui/feedback';
import { TabPanel, TabsList } from '@/components/ui/tabs';
import { useMarketScan } from '@/hooks/useMarketScan';
import { useSavedScanFile } from '@/hooks/useSavedScanFile';
import { fetchAssets } from '@/lib/assets';
import { useAuth } from '@/lib/authStore';
import { forgetOwnerSummary } from '@/lib/receivedAlerts';
import { isSpotExperimentOwner } from '@/lib/spotExperiments';
import { isBinanceCrypto } from '@/lib/ticker';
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

  return (
    <div className="research">
      <div className="research-bar">
        <TabsList
          id="research"
          value={place}
          ariaLabel="Research"
          className="scan-views research-places"
          onChange={onPlace}
          options={[
            { value: 'daily', label: 'Daily candidates' },
            { value: 'scan', label: 'Model scan (1D)' },
          ]}
        />
        {place === 'scan' && <OpenSavedScanFile onOpen={open} buttonRef={openButton} />}
        {place === 'scan' && (
          <p className="markets-score-help research-place-note">
            Closed daily candles provide context for your review. Use the pair’s intraday chart to
            assess timing.
          </p>
        )}
      </div>
      <TabPanel id="research" value="scan" activeValue={place}>
        {file && <SavedScanFileView file={file} onClose={closeFile} />}
        <div hidden={file !== null}>{scan(place === 'scan' && file === null)}</div>
      </TabPanel>
      <TabPanel id="research" value="daily" activeValue={place}>
        {place === 'daily' && daily}
      </TabPanel>
    </div>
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

/** The signed-in home screen: the owner's account and alerts summary above daily research. */
export function Home() {
  const { user } = useAuth();
  return (
    <>
      {user && <OwnerSummary userId={user.id} />}
      <DailyResearch />
    </>
  );
}

function SignIn() {
  const [open, setOpen] = useState(false);
  return (
    <main className="page-width mx-auto flex min-h-screen flex-col items-start justify-center gap-5">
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
  const linkClass = (active: boolean) =>
    cn(
      'rounded-md px-3 py-2 text-sm font-medium hover:bg-surface-secondary',
      active ? 'bg-surface-secondary text-text-primary' : 'text-text-secondary',
    );

  return (
    <div className="min-h-screen text-text-primary">
      <header className="terminal-header">
        <div className="page-width flex h-full items-center justify-between gap-2">
          <Link to="/" className="shrink-0" aria-label="Popup home">
            <BrandLogo />
          </Link>
          {owner.isSuccess && owner.data === true && (
            <nav aria-label="Workspace" className="flex items-center gap-1">
              <Link
                to="/"
                aria-current={onAccount ? undefined : 'page'}
                className={linkClass(!onAccount)}
              >
                Research
              </Link>
              <Link
                to="/account"
                aria-current={onAccount ? 'page' : undefined}
                className={linkClass(onAccount)}
              >
                Journal
              </Link>
            </nav>
          )}
          <div className="flex shrink-0 items-center gap-1">
            <ThemeToggle />
            <IconButton variant="ghost" aria-label="Log out" onClick={signOut}>
              <LogOut size={16} />
            </IconButton>
          </div>
        </div>
      </header>
      <main className="page-width mx-auto w-full pb-16 pt-8">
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
