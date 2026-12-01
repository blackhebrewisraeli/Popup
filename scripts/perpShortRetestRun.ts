/**
 * The Short entry comparison's command (docs/PERP_SHORT_RETEST.md). Offline: it reads one saved
 * candle set from DATA_DIR and never fetches. `freeze` records the contracts, coverage, split,
 * costs, assumptions and the data's SHA-256 in `<name>.protocol.json` before any result exists;
 * `run` refuses unless that protocol still matches, then writes `<name>.result.json` and prints
 * the comparison. Data that can't support the comparison prints exactly what is missing.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { fmt } from '../supabase/functions/futures-execution/plan';
import { snapshotFile } from './perpBreakoutScanRun';
import {
  blockerText,
  coverage,
  evaluate,
  type Protocol,
  datasetProblems,
  type Dataset,
  protocolFor,
  reportText,
  viewOf,
} from './perpShortRetest';

export const DATA_DIR = '.zerochart-market-data/perp-short-retest';
const USAGE = `usage: npx tsx scripts/perpShortRetestRun.ts freeze|run <data.json in ${DATA_DIR}/>`;

const withoutTime = ({ frozenAt: _, ...rest }: Protocol & { frozenAt?: string }) =>
  JSON.stringify(rest);

function frozenText(p: Protocol): string {
  const c = p.coverage;
  return [
    `Frozen before any result: ${p.rule.id} ${p.rule.version} on ${p.baseline.id} ${p.baseline.version} setups`,
    `Data SHA-256 ${p.dataSha256}`,
    `Contracts: ${c.contracts.join(', ')}`,
    `Setups ${c.firstSetup} → ${c.lastSetup}; development before ${c.evaluationFrom} (embargo before it), evaluation from it`,
    `Costs per fill: taker fee ${p.costs.takerFeeBps} bps, slippage ${p.costs.slippageBps} bps; minimum net reward:risk ${p.costs.minNetRewardRisk}`,
    ...p.assumptions.map((a) => `- ${a}`),
    ...c.series.map(
      (s) =>
        `  ${s.symbol} ${s.interval}: ${s.candles} candles ${s.first} → ${s.last}, ${s.missing} missing, ${s.invalidRows} invalid rows`,
    ),
  ].join('\n');
}

/** One command; returns the exit code (0 done, 1 blocked or refused, 2 invalid input) and text. */
export async function command(
  mode: string | undefined,
  argument: string | undefined,
  dir = DATA_DIR,
): Promise<{ code: number; text: string }> {
  if ((mode !== 'freeze' && mode !== 'run') || !argument) return { code: 2, text: USAGE };
  const file = await snapshotFile(argument, dir).catch(() => null);
  if (!file)
    return { code: 2, text: `Data is read only as regular .json files in ${dir}/\n${USAGE}` };
  const bytes = await readFile(file);
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { code: 2, text: 'Invalid data file: not JSON' };
  }
  const problems = datasetProblems(raw);
  if (problems.length > 0)
    return { code: 2, text: ['Invalid data file:', ...problems.map((p) => `- ${p}`)].join('\n') };
  const view = viewOf(raw as Dataset);
  const cov = coverage(view);
  if (cov.blockers.length > 0) return { code: 1, text: blockerText(cov) };
  const protocol = protocolFor(view, cov, createHash('sha256').update(bytes).digest('hex'));
  const protocolFile = file.replace(/\.json$/, '.protocol.json');
  const stored = (await readFile(protocolFile, 'utf8').then(JSON.parse, () => null)) as
    (Protocol & { frozenAt?: string }) | null;
  const matches = stored !== null && withoutTime(stored) === withoutTime(protocol);
  if (mode === 'freeze') {
    if (stored)
      return matches
        ? { code: 0, text: `Already frozen\n${frozenText(protocol)}` }
        : {
            code: 1,
            text: 'A different protocol is already frozen for this data; not overwritten',
          };
    const frozen = { ...protocol, frozenAt: new Date().toISOString() };
    await writeFile(protocolFile, `${JSON.stringify(frozen, null, 2)}\n`, { flag: 'wx' });
    return { code: 0, text: frozenText(protocol) };
  }
  if (!stored) return { code: 1, text: `Not frozen: run freeze on ${argument} first` };
  if (!matches)
    return { code: 1, text: 'Refused: the data or the fixed assumptions changed since the freeze' };
  const report = evaluate(view, cov);
  const bigints = (_: string, v: unknown) => (typeof v === 'bigint' ? fmt(v) : v);
  await writeFile(
    file.replace(/\.json$/, '.result.json'),
    `${JSON.stringify(report, bigints, 2)}\n`,
  );
  return { code: 0, text: reportText(report) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, argument] = process.argv.slice(2);
  const { code, text } = await command(mode, argument);
  (code === 0 ? console.log : console.error)(text);
  process.exitCode = code;
}
