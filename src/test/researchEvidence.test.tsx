import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Research's shared evidence on SYNTHETIC data: the real collector runs against a fake Binance
 * into an in-process store, and a stand-in Supabase client serves those rows. One selection drives
 * the panel (from 1024px), the sheet and the dock (below), across both Research places.
 */
const db = vi.hoisted(() => ({
  rows: { discovery_batches: [] as unknown[], discovery_attempts: [] as unknown[] },
  reads: 0,
  fail: false,
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    rpc: async () => ({ data: true, error: null }),
    from: (table: 'discovery_batches' | 'discovery_attempts') => {
      db.reads += 1;
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: (n: number) => ({
          abortSignal: async () =>
            db.fail
              ? { data: null, error: { message: 'synthetic read failure' } }
              : { data: db.rows[table].slice(0, n), error: null },
        }),
      };
      return chain;
    },
  },
}));
vi.mock('@/lib/authStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/authStore')>()),
  useAuth: () => ({ user: { id: '00000000-0000-4000-8000-0000000000d1' } }),
}));
vi.mock('@/lib/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/assets')>()),
  fetchAssets: vi.fn(async () => []),
}));

import { createRef } from 'react';
import { EvidencePanel } from '@/components/ResearchEvidence';
import { DailyResearch } from '@/components/Workspace';
import { fetchAssets } from '@/lib/assets';
import { BINANCE_DAILY_CANDLE_POLICY_VERSION } from '@/lib/candleValidation';
import { CANONICAL_MODEL_VERSION } from '@/lib/canonicalModel';
import { evaluateScan, scanUniverse, SCANNER_VERSION } from '@/lib/marketScanner';
import { runDailyDiscovery } from '../../scripts/dailyDiscovery';
import {
  at,
  binanceFake,
  DAY,
  memoryDiscoveryStore,
  syntheticMarket,
  testClock,
} from './dailyDiscoveryFixtures';

/** The 1024px query, switchable mid-test as a resize or rotation would. */
const media = { wide: false, listeners: new Set<() => void>() };
function resize(wide: boolean) {
  media.wide = wide;
  act(() => media.listeners.forEach((listener) => listener()));
}

async function show(wide: boolean) {
  const storage = memoryDiscoveryStore();
  const clock = testClock(at(0, 33, 5));
  await runDailyDiscovery({
    store: storage.store,
    attemptId: 'gh-1-1',
    deps: {
      fetch: binanceFake(syntheticMarket(), clock).fetch,
      now: clock.now,
      sleep: clock.sleep,
    },
  });
  db.rows.discovery_batches = storage.batchRows();
  db.rows.discovery_attempts = storage.attemptRows();
  vi.setSystemTime(at(9));
  media.wide = wide;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DailyResearch />
    </QueryClientProvider>,
  );
  // The real collector and in-browser verification run first; allow for a loaded test machine.
  const table = await screen.findByRole(
    'table',
    { name: /Candidates for 2026-11-20/ },
    { timeout: 5000 },
  );
  // jsdom puts a space at the <wbr> line-break hint; Chrome names the button "ZCT001/USDT".
  const name = (pair: string) => new RegExp(`^${pair.replace('/', '/\\s?')}$`);
  return {
    client,
    table,
    row: (pair: string) => within(table).getByRole('button', { name: name(pair) }),
  };
}

const btc = () => screen.getByRole('button', { name: /^BTC\s*Future$/ });
// Scoped look-ups: whole-screen role queries over a 50-row table are slow in jsdom under load.
function named<T extends HTMLElement>(selector: string, name: RegExp | string) {
  const el = document.querySelector<T>(selector);
  if (el) expect(el).toHaveAccessibleName(name);
  return el;
}
const panel = () => named('section.research-evidence', 'ZCT001/USDT');
const dock = () => named('.evidence-dock__open', /^Evidence\s*ZCT001\/USDT$/);
const sheet = () => named<HTMLDialogElement>('dialog[open]', 'ZCT001/USDT');
const inDock = (name: string) =>
  within(document.querySelector<HTMLElement>('.evidence-dock')!).getByRole('button', { name });
const said = () => document.querySelector('.research ~ output')?.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  db.reads = 0;
  db.fail = false;
  media.listeners.clear();
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        get matches() {
          return query === '(min-width: 1024px)' && media.wide;
        },
        media: query,
        addEventListener: (_: string, listener: () => void) => media.listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => media.listeners.delete(listener),
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The real collector runs per test; under a loaded full suite one test can pass 5 s.
describe('Research evidence', { timeout: 20_000 }, () => {
  it('shows the pair beside the list from 1024px, measurable facts first, exactly as stored', async () => {
    const { row } = await show(true);
    const zct = row('ZCT001/USDT');
    zct.focus();
    fireEvent.click(zct);
    expect(sheet()).toBeNull();
    const evidence = panel()!;
    expect(zct).toHaveAttribute('aria-current', 'true');
    expect(zct).toHaveAttribute('aria-controls', evidence.id);
    expect(zct).toHaveFocus();
    expect(said()).toBe('Evidence for ZCT001/USDT is shown beside the list.');

    const fact = (name: string) =>
      within(evidence).getByText(name, { selector: 'dt' }).nextElementSibling!;
    expect(fact('Rank in batch')).toHaveTextContent('1 of 50');
    expect(fact('Quote volume (24h)')).toHaveTextContent(/^60,000,000 USDTExact value60000000\.5$/);
    expect(fact('Classification')).toHaveTextContent('Not classified');
    expect(fact('Batch')).toHaveTextContent('2026-11-20 (UTC day)');
    expect(fact('Collected').querySelector('code')?.textContent).toMatch(/^2026-11-20T00:33:/);
    // Daily facts come before the model's, and the model's are not calculated on their own.
    const headings = within(evidence)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual(['Daily candidate', 'Model evidence']);
    expect(evidence).toHaveTextContent('Not calculated in this session yet.');
    expect(fetchAssets).not.toHaveBeenCalled();
    expect(evidence).toHaveTextContent('It is not a recommendation, and Popup places no orders.');

    // Escape in the panel closes it and leaves focus on the row.
    fireEvent.keyDown(evidence, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(zct).toHaveFocus();
    expect(zct).not.toHaveAttribute('aria-current');
    expect(said()).toBe('Evidence closed.');
  });

  it('carries the evidence in a sheet below 1024px and keeps the pair in the dock', async () => {
    const { row } = await show(false);
    const zct = row('ZCT001/USDT');
    expect(zct).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(zct);
    const close = () => within(sheet()!).getByRole('button', { name: 'Close evidence' });
    expect(close()).toHaveFocus();
    expect(dock()).toBeNull();

    fireEvent.click(close());
    expect(sheet()).toBeNull();
    expect(zct).toHaveFocus();
    expect(zct).toHaveAttribute('aria-current', 'true');
    fireEvent.click(dock()!);
    expect(sheet()).toBeVisible();
    fireEvent.click(close());
    // Opened from the dock, so focus returns to the dock.
    expect(dock()).toHaveFocus();

    fireEvent.click(inDock('Clear selection'));
    expect(dock()).toBeNull();
    expect(zct).toHaveFocus();
    expect(zct).not.toHaveAttribute('aria-current');
  });

  it('keeps the selection across 1024px without opening a modal on its own', async () => {
    const { row } = await show(false);
    const zct = row('ZCT001/USDT');
    fireEvent.click(zct);
    expect(sheet()).toBeVisible();

    resize(true);
    expect(sheet()).toBeNull();
    expect(panel()).toBeVisible();
    expect(zct).toHaveAttribute('aria-current', 'true');
    expect(document.activeElement).not.toBe(document.body);

    resize(false);
    expect(sheet()).toBeNull();
    expect(panel()).toBeNull();
    expect(dock()).toBeVisible();
    expect(zct).toHaveAttribute('aria-current', 'true');
  });

  it('keeps one selection across Daily candidates and Model Evidence', async () => {
    const { row } = await show(true);
    fireEvent.click(row('ZCT001/USDT'));
    // The model part never starts a calculation itself; it opens the Model Evidence place.
    fireEvent.click(within(panel()!).getByRole('button', { name: 'Open Model Evidence' }));
    expect(screen.getByRole('tab', { name: 'Model Evidence' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(panel()).toBeVisible();
    // That place reads the universe; the synthetic one is empty, and the evidence says so.
    expect(await within(panel()!).findByText('Not in the Model Evidence universe.')).toBeVisible();

    fireEvent.click(screen.getByRole('tab', { name: 'Daily candidates' }));
    expect(panel()).toBeVisible();
    expect(row('ZCT001/USDT')).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the BTC market separate and shows no BTC data', async () => {
    const { table } = await show(true);
    const reads = db.reads;
    fireEvent.click(btc());
    expect(btc()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('BTC-quoted pairs are not available')).toBeVisible();
    expect(table).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(db.reads).toBe(reads);

    fireEvent.click(screen.getByRole('button', { name: 'USDT' }));
    expect(await screen.findByRole('table', { name: /Candidates for 2026-11-20/ })).toBeVisible();
  });
});

describe('Research evidence states', { timeout: 20_000 }, () => {
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  it('opens without a read of its own and withholds what the board withholds after a failed re-read', async () => {
    const { client, row } = await show(true);
    const reads = db.reads;
    fireEvent.click(row('ZCT001/USDT'));
    await settle();
    // The panel shares the board's batch: opening it is no reason to read again.
    expect(db.reads).toBe(reads);
    expect(within(panel()!).getByText('Rank in batch')).toBeInTheDocument();

    // A later re-read fails: the board drops the batch it had, and so does the evidence.
    db.fail = true;
    await act(() => client.refetchQueries({ queryKey: ['daily-discovery'] }));
    await settle(); // the query cache tells its observers on its own next tick
    expect(
      screen.getByText(/Couldn.t read daily batches \(synthetic read failure\)/),
    ).toBeInTheDocument();
    const evidence = panel()!;
    expect(
      within(evidence).getByText('Couldn’t read daily batches. Nothing is shown in their place.'),
    ).toBeInTheDocument();
    expect(within(evidence).queryByText('Rank in batch')).toBeNull();
    expect(within(evidence).queryByText('Exact value')).toBeNull();
    expect(within(evidence).queryByText(/60,000,000/)).toBeNull();
  });

  const TICKER = 'ZCT001-USDT';
  const SCAN_KEY = [
    'market-scan',
    SCANNER_VERSION,
    CANONICAL_MODEL_VERSION,
    BINANCE_DAILY_CANDLE_POLICY_VERSION,
    'assets_status',
    scanUniverse([TICKER]),
  ];
  /** A labeled synthetic Model Evidence check of one pair: invented daily closes, not market data. */
  function syntheticCheck() {
    const count = 199;
    const candles = Array.from({ length: count }, (_, i) => {
      const close = 100 + Math.sin(i / 9) * 3;
      const timestamp = DAY - (count - i) * 86_400_000;
      return {
        timestamp,
        closeTime: timestamp + 86_399_999,
        open: close,
        high: close * 1.005,
        low: close * 0.995,
        close,
      };
    });
    const symbol = 'BINANCE:ZCT001USDT';
    return evaluateScan(
      [
        {
          ticker: TICKER,
          instrument: symbol,
          providerSymbol: { requested: symbol, validated: symbol },
          candles,
        },
      ],
      { evaluationTime: at(9), universeSource: 'assets_status' },
    );
  }
  /** The panel alone, on a cache seeded as the Model Evidence page would have left it. */
  function modelPart(seed: (client: QueryClient) => void) {
    vi.setSystemTime(at(9, 30));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Not the owner: the daily half says so and reads nothing.
    client.setQueryData(['binance-spot-owner', '00000000-0000-4000-8000-0000000000d1'], false);
    seed(client);
    render(
      <QueryClientProvider client={client}>
        <EvidencePanel
          id="evidence"
          panelRef={createRef()}
          symbol="ZCT001USDT"
          onClose={() => {}}
          onOpenModel={() => {}}
        />
      </QueryClientProvider>,
    );
    const section = () =>
      screen.getByRole('heading', { name: 'Model evidence' }).parentElement as HTMLElement;
    const figures = () => section().querySelector('.scan-explain-body')?.textContent;
    const set = async (key: readonly unknown[], state: Record<string, unknown>) => {
      const query = client.getQueryCache().find({ queryKey: key })!;
      query.setState({ ...query.state, ...state });
      await settle(); // the query cache tells its observers on its own next tick
    };
    return { client, section, set, figures };
  }

  it('keeps the last completed check on screen, said as such, while it re-scans or after a failed refresh', async () => {
    const check = syntheticCheck();
    const { section, set, figures } = modelPart((client) => {
      client.setQueryData(['assets-status'], [{ ticker: TICKER }]);
      client.setQueryData(SCAN_KEY, check, { updatedAt: at(9) });
    });
    expect(
      screen.getByText(
        'During the private beta, daily candidates are visible only to the configured owner.',
      ),
    ).toBeInTheDocument();
    expect(db.reads).toBe(0);
    const calculated = () => within(section()).getByText('Calculated').nextElementSibling!;
    expect(calculated()).toHaveTextContent('2026-11-20T09:00:00.000Z');
    const shown = figures();
    expect(shown).toMatch(/\d/);

    await set(SCAN_KEY, { fetchStatus: 'fetching' });
    expect(within(section()).getByText('Re-scanning in this browser…')).toBeInTheDocument();

    await set(SCAN_KEY, { fetchStatus: 'idle', status: 'error', error: new Error('failed') });
    expect(within(section()).queryByText('Re-scanning in this browser…')).toBeNull();
    expect(
      within(section()).getByText(
        'The latest check failed. These figures are from the earlier check.',
      ),
    ).toBeInTheDocument();
    // Same figures, same provenance: the earlier check, timed when it finished.
    expect(figures()).toBe(shown);
    expect(calculated()).toHaveTextContent('2026-11-20T09:00:00.000Z');

    await set(['assets-status'], { status: 'error', error: new Error('refresh failed') });
    expect(
      within(section()).getByText(
        'The universe refresh failed; this check uses the last loaded list.',
      ),
    ).toBeInTheDocument();
    expect(figures()).toBe(shown);
  });

  it('shows no model figures when the universe or the check itself could not be read', async () => {
    const { section, set, client, figures } = modelPart((seeded) => {
      seeded.getQueryCache().build(seeded, { queryKey: ['assets-status'] });
    });
    await set(['assets-status'], { status: 'error', error: new Error('universe failed') });
    expect(
      within(section()).getByText(
        'Could not load the Binance Spot scan universe. No Model Evidence is shown.',
      ),
    ).toBeInTheDocument();
    expect(figures()).toBeUndefined();

    act(() => client.setQueryData(['assets-status'], [{ ticker: TICKER }]));
    client.getQueryCache().build(client, { queryKey: SCAN_KEY });
    await set(SCAN_KEY, { status: 'error', error: new Error('check failed') });
    expect(
      within(section()).getByText(
        'The Model Evidence check could not run. Scores are unavailable.',
      ),
    ).toBeInTheDocument();
    expect(figures()).toBeUndefined();
    expect(within(section()).queryByText('Calculated')).toBeNull();
  });
});
