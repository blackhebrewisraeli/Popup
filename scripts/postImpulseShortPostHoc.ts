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
import {
  clusterMean,
  decide,
  detectEvents,
  M5,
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

const ARCHIVE = 'docs/post-impulse-short-entry';
const span = (from: string, to: string) => [Date.parse(from), Date.parse(to)] as const;
/**
 * Invo BTC Shorts of 2026-11-23. The exact holding windows come from the Invo cards (shown in
 * Asia/Jerusalem, UTC+2, minute precision); the two day-level windows were used before they were known.
 */
export const INVO_WINDOWS: Record<string, (readonly [number, number])[]> = {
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

async function main() {
  const text = (f: string) => readFile(join(DATA_DIR, f), 'utf8');
  const m5 = loadBars(await text('btcusdt-5m.csv'), M5).bars;
  const m15 = loadBars(await text('btcusdt-15m.csv'), 3 * M5).bars;
  const funding = loadFunding(await text('btcusdt-funding.csv'));
  const archived: StudyResult = JSON.parse(
    await readFile(join(ARCHIVE, 'holdout.result.json'), 'utf8'),
  );
  const dev: StudyResult = JSON.parse(await readFile(join(ARCHIVE, 'dev.result.json'), 'utf8'));

  const rows = detectEvents(m5, m15, Date.parse(PARAMS.start), Date.parse(PARAMS.end))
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
  type Row = (typeof rows)[number];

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

  // 1. Identity: reconstruction equals the archived frozen holdout output.
  const all = headline(rows);
  const a = archived.primary;
  const same =
    all.events === a.events &&
    VARIANTS.every(
      (v) =>
        all.variants[v].triggers === a.variants[v].triggers &&
        JSON.stringify(all.variants[v].perEvent) === JSON.stringify(a.variants[v].perEvent) &&
        JSON.stringify(all.variants[v].perTrade) === JSON.stringify(a.variants[v].perTrade),
    ) &&
    PAIRS.every(
      ([x, y]) =>
        JSON.stringify(all.pairs[`${x}-${y}`]!.perEvent) ===
        JSON.stringify(a.pairs[`${x}-${y}`]!.perEvent),
    );
  console.log(
    `Reconstruction of the archived holdout (613 events): ${same ? 'IDENTICAL' : 'DIFFERS'}`,
  );
  if (!same) process.exit(1);

  // 2. The "missed winners" metric, recomputed from trades.
  const winners = (rs: Row[]) => rs.map((r) => r.t.A?.net ?? 0).filter((n) => n > 0);
  const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  const allWin = winners(rows);
  console.log(
    `\nA in the holdout: ${rows.filter((r) => r.t.A).length} trades, ${allWin.length} with net > 0, ` +
      `sum of those positive net returns ${(sum(allWin) * 100).toFixed(2)} (sum of per-trade % of notional)`,
  );
  for (const x of ['B', 'C'] as const) {
    const missed = rows.filter((r) => r.t.A && !r.t[x]);
    const w = winners(missed);
    console.log(
      `  events A traded and ${x} did not: ${missed.length}; A net sum ${(sum(missed.map((r) => r.t.A!.net)) * 100).toFixed(2)}; ` +
        `A winning trades there ${w.length} (${((w.length / allWin.length) * 100).toFixed(1)}% of A's winners by count), ` +
        `positive net sum ${(sum(w) * 100).toFixed(2)} = ${((sum(w) / sum(allWin)) * 100).toFixed(1)}% of A's total positive net sum`,
    );
  }

  // 3. Holdout events overlapping the Invo 2026-11-23 windows.
  for (const [name, spans] of Object.entries(INVO_WINDOWS)) {
    // The frozen exclusion test (periodOf): detected before the window ends, horizon after it starts.
    const hit = rows.filter((r) =>
      spans.some(([w0, w1]) => r.ev.detectT < w1 && r.horizonEnd > w0),
    );
    const shown = spans.map(([w0, w1]) => `${iso(w0)} → ${iso(w1)}`).join(', ');
    console.log(`\nInvo window ${name}: ${shown}; holdout events overlapping: ${hit.length}`);
    for (const r of hit) {
      const tr = VARIANTS.map((v) =>
        r.t[v]
          ? `${v} ${iso(r.t[v]!.entryT)}→${iso(r.t[v]!.exitT)} ${bps(r.t[v]!.net)} bps`
          : `${v} no entry`,
      ).join('; ');
      console.log(
        `  #${rows.indexOf(r)} detect ${iso(r.ev.detectT)} arm ${iso(r.ev.armT!)} horizon end ${iso(r.horizonEnd)} H ${r.ev.H} PL ${r.ev.PL} | ${tr}`,
      );
    }
    if (!hit.length) continue;

    // 4. POST-HOC sensitivity: the same frozen statistics without those events.
    const kept = rows.filter((r) => !hit.includes(r));
    const s = headline(kept);
    console.log(`  POST-HOC holdout without them: ${s.events} events (primary costs, 6 h hold)`);
    for (const v of VARIANTS) {
      const x = s.variants[v];
      console.log(
        `    ${v}: trades ${x.triggers} (${(x.triggerRate * 100).toFixed(0)}%), per event ${bps(x.perEvent.mean)} [${bps(x.perEvent.lo95)}, ${bps(x.perEvent.hi95)}], per trade ${bps(x.perTrade.mean)} [${bps(x.perTrade.lo95)}, ${bps(x.perTrade.hi95)}]`,
      );
    }
    for (const [k, p] of Object.entries(s.pairs))
      console.log(
        `    ${k}: per event ${bps(p.perEvent.mean)} [${bps(p.perEvent.lo95)}, ${bps(p.perEvent.hi95)}], 97.5% low ${bps(p.perEvent.lo975)}`,
      );
    for (const v of decide(s, dev.primary.pairs))
      console.log(
        `    POST-HOC decision ${v.variant} vs A: ${v.verdict}\n      ${v.reasons.join('\n      ')}`,
      );
  }
}

main();
