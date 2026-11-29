/**
 * Evaluate several Futures plans in one offline run (docs/FUTURES_EXECUTION.md, "Evaluate several
 * plans in one run"). Every input is read only from .zerochart-plans/futures/.
 *
 *   npx tsx scripts/futuresPlanBatch.ts <plan.json> [<plan.json> ...]
 *   npx tsx scripts/futuresPlanBatch.ts --entries <batch.json>
 *
 * Plan files: each file gets exactly the result `futuresPlanFile.ts --json <file>` prints.
 * --entries: one file holds the shared limits, account and assumptions once, and an ordered list
 * of entries, each { id, candidate, rules }. Each entry plus the shared groups goes through the
 * single-plan validation and planner, as one plan file holding both would; its result is that
 * plan's result with the entry's id. The entries are alternatives against the same account
 * snapshot: none is ranked, and no collateral is set aside between them.
 * Results keep the input order. A plan that is refused, unreadable, invalid or does not fit does
 * not stop the others. Offline: no network, key, account, order, database or Telegram.
 *
 * Prints one report on stdout: { version: 1, results: [...] }.
 * Batch exit 0: every result is planned. 1: the report is complete, but at least one result is
 * does_not_fit or invalid_input. 2: no report and nothing planned. Either the usage went to stderr,
 * or (--entries) the batch file or its shared groups are invalid, and stdout holds
 * { version: 1, status: 'invalid_batch_input', source, reasons }.
 */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  isRecord,
  PLAN_DIR,
  planFileCommand,
  planValue,
  resultJson,
  SHARED_GROUPS,
  sharedProblems,
  type Outcome,
} from './futuresPlanFile';
import { snapshotFile } from './perpBreakoutScanRun';

/** Bump when a report field changes meaning or goes away; each result keeps its own version. */
export const BATCH_JSON_VERSION = 1;
/** The --entries file's version: bump when one of its fields changes meaning or goes away. */
export const ENTRIES_FILE_VERSION = 1;
export const BATCH_USAGE = `usage: npx tsx scripts/futuresPlanBatch.ts <plan.json> [<plan.json> ...] | --entries <batch.json> (files in ${PLAN_DIR}/)`;
const USAGE: Outcome = { code: 2, text: BATCH_USAGE };
const SHARED: readonly string[] = SHARED_GROUPS;
const ENTRY_KEYS = new Set(['id', 'candidate', 'rules']);
const FILE_KEYS = ['version', ...SHARED_GROUPS, 'entries'];
/** A stable id a caller can match a result by. */
const ENTRY_ID = /^[A-Za-z0-9][\w.:-]{0,63}$/;

type Group = Record<string, unknown>;

const report = (results: unknown[], allPlanned: boolean): Outcome => ({
  code: allPlanned ? 0 : 1,
  text: JSON.stringify({ version: BATCH_JSON_VERSION, results }, null, 2),
});

/** One result per plan file, read from `dir` one after another. */
async function planFiles(names: string[], dir: string): Promise<Outcome> {
  const results: unknown[] = [];
  let allPlanned = true;
  for (const name of names) {
    // The single-file --json result parsed back: the same guard, validation and fields per file.
    const { code, text } = await planFileCommand(name, dir, true);
    results.push(JSON.parse(text));
    allPlanned &&= code === 0;
  }
  return report(results, allPlanned);
}

/** Problems with the entry list itself: each entry must be an object with its own unique id. */
function entryListProblems(entries: unknown, problems: string[]) {
  if (!Array.isArray(entries) || entries.length === 0) {
    problems.push('entries: a non-empty list of { id, candidate, rules } is required');
    return;
  }
  const seen = new Set<string>();
  entries.forEach((entry: unknown, i) => {
    const id = isRecord(entry) ? entry['id'] : undefined;
    if (!isRecord(entry))
      problems.push(`entries[${i}]: an object with id, candidate, rules is required`);
    else if (typeof id !== 'string' || !ENTRY_ID.test(id)) {
      problems.push(
        `entries[${i}].id: 1 to 64 letters, digits, ".", "_", ":" or "-", starting with a letter or digit, is required`,
      );
    } else if (seen.has(id)) problems.push(`entries[${i}].id: "${id}" is already used`);
    else seen.add(id);
  });
}

/** Every batch-level problem: the file's shape and version, the shared groups and the entry ids. */
function batchProblems(value: unknown): string[] {
  if (!isRecord(value)) return [`the file must hold one object with: ${FILE_KEYS.join(', ')}`];
  const problems = Object.keys(value)
    .filter((key) => !FILE_KEYS.includes(key))
    .map((key) => `${key}: unknown key`);
  if (value['version'] !== ENTRIES_FILE_VERSION) {
    problems.push(`version: ${ENTRIES_FILE_VERSION} is required`);
  }
  // The shared groups are checked once here, so a problem in them is one batch error.
  problems.push(...sharedProblems(value));
  entryListProblems(value['entries'], problems);
  return problems;
}

/**
 * One entry plus the shared groups, planned as one plan file holding both would be. An entry may
 * hold only id, candidate and rules: a shared group in it is refused, never applied.
 */
function planEntry(entry: Group, shared: Group, source: string) {
  const extra = Object.keys(entry)
    .filter((key) => !ENTRY_KEYS.has(key))
    .map((key) =>
      SHARED.includes(key)
        ? `${key}: shared by every entry; set it once at the top of the batch file`
        : `${key}: unknown key`,
    );
  const result = planValue({ candidate: entry['candidate'], rules: entry['rules'], ...shared });
  const own = result.status === 'invalid_input' ? result.reasons : [];
  const checked =
    extra.length === 0 ? result : { status: 'invalid_input' as const, reasons: [...extra, ...own] };
  return { id: entry['id'] as string, ...resultJson(checked, source) };
}

/** The --entries mode: one batch file from `dir`, its shared groups checked once. */
async function planEntries(name: string, dir: string): Promise<Outcome> {
  const refused = (reasons: string[]): Outcome => ({
    code: 2,
    text: JSON.stringify(
      { version: BATCH_JSON_VERSION, status: 'invalid_batch_input', source: name, reasons },
      null,
      2,
    ),
  });
  const path = await snapshotFile(name, dir).catch(() => null);
  if (!path) return refused([`batch files are read only as regular .json files in ${dir}/`]);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    // The error code alone: the message quotes the file's full path.
    const code = (error as NodeJS.ErrnoException | null)?.code ?? 'unknown error';
    return refused([`the batch file could not be read (${code})`]);
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return refused(['not valid JSON']); // JSON.parse messages quote the input.
  }
  const problems = batchProblems(value);
  if (problems.length > 0) return refused(problems);
  const file = value as Group & { entries: Group[] };
  const shared = Object.fromEntries(SHARED_GROUPS.map((group) => [group, file[group]]));
  const results = file.entries.map((entry) => planEntry(entry, shared, name));
  return report(
    results,
    results.every((result) => result.status === 'planned'),
  );
}

/** One report for the plan files named in `args`, or for one --entries batch file, from `dir`. */
export async function planBatchCommand(args: string[], dir = PLAN_DIR): Promise<Outcome> {
  if (args.includes('--entries')) {
    const [flag, name, ...rest] = args;
    return flag === '--entries' && name && rest.length === 0 ? planEntries(name, dir) : USAGE;
  }
  return args.length === 0 ? USAGE : planFiles(args, dir);
}

/** The command line: the report on stdout, or the usage on stderr, and the batch exit code. */
export async function main(args = process.argv.slice(2), dir = PLAN_DIR) {
  const result = await planBatchCommand(args, dir);
  (result.text === BATCH_USAGE ? console.error : console.log)(result.text);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
