/**
 * POST-HOC sensitivity for post-impulse-short-entry 1.0.0, written after the holdout run
 * (docs/POST_IMPULSE_SHORT_ENTRY_POST_RUN_NOTE.md). Not part of the pre-registered result.
 *
 * Uses the frozen rule, simulator, statistics and decision function unchanged. It first proves it
 * reproduces the archived holdout numbers exactly, then reports holdout events overlapping the
 * Invo BTC Shorts of 2026-11-23 and the holdout with those events also excluded.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type Bars,
  clusterMean,
  decide,
  detectEvents,
  type Event,
  type Funding,
  M5,
  type PairStats,
  PAIRS,
  PARAMS,
  periodOf,
  type Slice,
  type StudyResult,
  trade,
  type Trade,
  type Variant,
  VARIANTS,
} from './postImpulseShort';
import { DATA_DIR, loadBars, loadFunding } from './postImpulseShortRun';

export const ARCHIVE_DIR = 'docs/post-impulse-short-entry';
type Span = readonly [number, number];
const span = (from: string, to: string): Span => [Date.parse(from), Date.parse(to)];
/**
 * Invo BTC Shorts of 2026-11-23. The exact holding windows come from the Invo cards (shown in
 * Asia/Jerusalem, UTC+2, minute precision); the two day-level windows were used before they were known.
 */
export const INVO_WINDOWS: Record<string, Span[]> = {
  'exact holding windows (03:17–13:57 losing, 14:17–14:52 winning)': [
    span('2026-11-23T03:17:00Z', '2026-11-23T13:57:00Z'),
    span('2026-11-23T14:17:00Z', '2026-11-23T14:52:00Z'),
  ],
  'UTC day': [span('2026-11-23T00:00:00Z', '2026-11-24T00:00:00Z')],
  'UTC day ± 1 day (original exclusion convention)': [
    span('2026-11-22T00:00:00Z', '2026-11-25T00:00:00Z'),
  ],
};

const iso = (t: number) => new Date(t).toISOString().slice(0, 16) + 'Z';
const bps = (x: number) => (Number.isFinite(x) ? (x * 1e4).toFixed(1) : '—');
const ci = (i: { mean: number; lo95: number; hi95: number }) =>
  `${bps(i.mean)} [${bps(i.lo95)}, ${bps(i.hi95)}]`;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

interface Row {
  ev: Event;
  t: Partial<Record<Variant, Trade>>;
  month: string;
  horizonEnd: number;
}

/** The armed holdout events with their primary-cost trades, in the frozen study's order. */
function holdoutRows(m5: Bars, m15: Bars, funding: Funding[]): Row[] {
  return detectEvents(m5, m15, Date.parse(PARAMS.start), Date.parse(PARAMS.end))
    .filter((ev) => ev.status === 'ARMED' && periodOf(ev) === 'holdout')
    .map((ev) => {
      const t: Partial<Record<Variant, Trade>> = {};
      for (const v of VARIANTS) {
        const s = ev.signal?.[v];
        if (s !== undefined) t[v] = trade(m5, funding, s, ev.atr, PARAMS.costs.primary, false);
      }
      const horizonEnd = ev.armT! + PARAMS.horizonBars * M5;
      return { ev, t, month: new Date(ev.armT!).toISOString().slice(0, 7), horizonEnd };
    });
}

/** The fields of the frozen Slice that `decide` and this note read, from the frozen helpers. */
function headline(rs: Row[]): Slice {
  const variants = Object.fromEntries(
    VARIANTS.map((v) => {
      const trades = rs.filter((r) => r.t[v]);
      return [
        v,
        {
          triggers: trades.length,
          triggerRate: trades.length / rs.length,
          perEvent: clusterMean(rs.map((r) => ({ month: r.month, value: r.t[v]?.net ?? 0 }))),
          perTrade: clusterMean(trades.map((r) => ({ month: r.month, value: r.t[v]!.net }))),
        },
      ];
    }),
  );
  const pairs = Object.fromEntries(
    PAIRS.map(([x, y]) => [
      `${x}-${y}`,
      {
        perEvent: clusterMean(
          rs.map((r) => ({ month: r.month, value: (r.t[x]?.net ?? 0) - (r.t[y]?.net ?? 0) })),
        ),
      },
    ]),
  );
  return { events: rs.length, variants, pairs } as unknown as Slice;
}

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

function matchesArchive(all: Slice, a: Slice): boolean {
  return (
    all.events === a.events &&
    VARIANTS.every(
      (v) =>
        all.variants[v].triggers === a.variants[v].triggers &&
        same(all.variants[v].perEvent, a.variants[v].perEvent) &&
        same(all.variants[v].perTrade, a.variants[v].perTrade),
    ) &&
    PAIRS.every(([x, y]) => same(all.pairs[`${x}-${y}`]!.perEvent, a.pairs[`${x}-${y}`]!.perEvent))
  );
}

/** The report's "missed winners" figure, recomputed from trades. */
function missedWinners(rows: Row[]): string[] {
  const winners = (rs: Row[]) => rs.map((r) => r.t.A?.net ?? 0).filter((n) => n > 0);
  const allWin = winners(rows);
  const lines = [
    `\nA in the holdout: ${rows.filter((r) => r.t.A).length} trades, ${allWin.length} with net > 0, ` +
      `sum of those positive net returns ${(sum(allWin) * 100).toFixed(2)} (sum of per-trade % of notional)`,
  ];
  for (const x of ['B', 'C'] as const) {
    const missed = rows.filter((r) => r.t.A && !r.t[x]);
    const w = winners(missed);
    const missedNet = (sum(missed.map((r) => r.t.A!.net)) * 100).toFixed(2);
    const byCount = ((w.length / allWin.length) * 100).toFixed(1);
    const bySum = ((sum(w) / sum(allWin)) * 100).toFixed(1);
    lines.push(
      `  events A traded and ${x} did not: ${missed.length}; A net sum ${missedNet}; ` +
        `A winning trades there ${w.length} (${byCount}% of A's winners by count), ` +
        `positive net sum ${(sum(w) * 100).toFixed(2)} = ${bySum}% of A's total positive net sum`,
    );
  }
  return lines;
}

function eventLine(r: Row, id: number): string {
  const tr = VARIANTS.map((v) => {
    const x = r.t[v];
    return x ? `${v} ${iso(x.entryT)}→${iso(x.exitT)} ${bps(x.net)} bps` : `${v} no entry`;
  }).join('; ');
  const ev = r.ev;
  return `  #${id} detect ${iso(ev.detectT)} arm ${iso(ev.armT!)} horizon end ${iso(r.horizonEnd)} H ${ev.H} PL ${ev.PL} | ${tr}`;
}

/** POST-HOC: the same frozen statistics and decision without the overlapping events. */
function sensitivity(kept: Row[], devPairs: Record<string, PairStats>): string[] {
  const s = headline(kept);
  const lines = [`  POST-HOC holdout without them: ${s.events} events (primary costs, 6 h hold)`];
  for (const v of VARIANTS) {
    const x = s.variants[v];
    const rate = (x.triggerRate * 100).toFixed(0);
    lines.push(
      `    ${v}: trades ${x.triggers} (${rate}%), per event ${ci(x.perEvent)}, per trade ${ci(x.perTrade)}`,
    );
  }
  for (const [k, p] of Object.entries(s.pairs))
    lines.push(`    ${k}: per event ${ci(p.perEvent)}, 97.5% low ${bps(p.perEvent.lo975)}`);
  for (const v of decide(s, devPairs))
    lines.push(
      `    POST-HOC decision ${v.variant} vs A: ${v.verdict}\n      ${v.reasons.join('\n      ')}`,
    );
  return lines;
}

/** Holdout events overlapping a window, by the frozen exclusion test (periodOf). */
function windowLines(
  name: string,
  spans: Span[],
  rows: Row[],
  devPairs: Record<string, PairStats>,
) {
  const hit = rows.filter((r) => spans.some(([w0, w1]) => r.ev.detectT < w1 && r.horizonEnd > w0));
  const shown = spans.map(([w0, w1]) => `${iso(w0)} → ${iso(w1)}`).join(', ');
  const lines = [`\nInvo window ${name}: ${shown}; holdout events overlapping: ${hit.length}`];
  lines.push(...hit.map((r) => eventLine(r, rows.indexOf(r))));
  if (hit.length)
    lines.push(
      ...sensitivity(
        rows.filter((r) => !hit.includes(r)),
        devPairs,
      ),
    );
  return lines;
}

export async function postHoc({
  dataDir = DATA_DIR,
  archiveDir = ARCHIVE_DIR,
  windows = INVO_WINDOWS,
}: { dataDir?: string; archiveDir?: string; windows?: Record<string, Span[]> } = {}): Promise<{
  identical: boolean;
  text: string;
}> {
  const text = (f: string) => readFile(join(dataDir, f), 'utf8');
  const m5 = loadBars(await text('btcusdt-5m.csv'), M5).bars;
  const m15 = loadBars(await text('btcusdt-15m.csv'), 3 * M5).bars;
  const funding = loadFunding(await text('btcusdt-funding.csv'));
  const json = async (f: string): Promise<StudyResult> =>
    JSON.parse(await readFile(join(archiveDir, f), 'utf8'));
  const archived = await json('holdout.result.json');
  const dev = await json('dev.result.json');

  const rows = holdoutRows(m5, m15, funding);
  const identical = matchesArchive(headline(rows), archived.primary);
  const lines = [
    `Reconstruction of the archived holdout (${archived.primary.events} events): ${identical ? 'IDENTICAL' : 'DIFFERS'}`,
  ];
  if (!identical) return { identical, text: lines.join('\n') };
  lines.push(...missedWinners(rows));
  for (const [name, spans] of Object.entries(windows))
    lines.push(...windowLines(name, spans, rows, dev.primary.pairs));
  return { identical, text: lines.join('\n') };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { identical, text } = await postHoc();
  console.log(text);
  if (!identical) process.exitCode = 1;
}
