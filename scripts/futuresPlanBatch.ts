/**
 * Evaluate several Futures plan files in one offline run (docs/FUTURES_EXECUTION.md, "Evaluate
 * several plans in one run"). Each file gets exactly the result `futuresPlanFile.ts --json <file>`
 * prints, in the order given. A file that is refused, unreadable or does not fit does not stop the
 * others. Offline: no network, key, account, order, database or Telegram.
 *
 *   npx tsx scripts/futuresPlanBatch.ts <plan.json> [<plan.json> ...]   (files in .zerochart-plans/futures/)
 *
 * Prints one report on stdout: { version: 1, results: [<one per-plan result per file>] }.
 * Batch exit 0: every plan is planned. 1: the report is complete, but at least one result is
 * does_not_fit or invalid_input. 2: no file named; the usage goes to stderr and there is no report.
 */
import { pathToFileURL } from 'node:url';
import { PLAN_DIR, planFileCommand, type Outcome } from './futuresPlanFile';

/** Bump when a report field changes meaning or goes away; each result keeps its own version. */
export const BATCH_JSON_VERSION = 1;
export const BATCH_USAGE = `usage: npx tsx scripts/futuresPlanBatch.ts <plan.json> [<plan.json> ...] (files in ${PLAN_DIR}/)`;

/** One report for `names`, read from `dir` one after another, in input order. */
export async function planBatchCommand(names: string[], dir = PLAN_DIR): Promise<Outcome> {
  if (names.length === 0) return { code: 2, text: BATCH_USAGE };
  const results: unknown[] = [];
  let allPlanned = true;
  for (const name of names) {
    // The single-file --json result parsed back: the same guard, validation and fields per file.
    const { code, text } = await planFileCommand(name, dir, true);
    results.push(JSON.parse(text));
    allPlanned &&= code === 0;
  }
  const report = { version: BATCH_JSON_VERSION, results };
  return { code: allPlanned ? 0 : 1, text: JSON.stringify(report, null, 2) };
}

/** The command line: the report on stdout, or the usage on stderr, and the batch exit code. */
export async function main(names = process.argv.slice(2), dir = PLAN_DIR) {
  const result = await planBatchCommand(names, dir);
  (result.code === 2 ? console.error : console.log)(result.text);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
