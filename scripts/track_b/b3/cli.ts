import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { buildReport, HEADER } from './report.ts';
import { readSnapshotFile, SnapshotError, verifySnapshot } from './snapshot.ts';

// cli.ts --input <snapshot file> --expect-sha256 <digest>
// Prints one line of canonical JSON, a report or a rejection. It reads that one file, writes none,
// opens no socket and never reads the clock. A rejection names a reason code only: never the path,
// the content or a system error message.

const rejected = (reason: string, exitCode: number) => ({
  ...HEADER,
  outcome: 'rejected' as const,
  reason,
  exitCode,
});

async function analyze(args: string[]) {
  const [inputFlag, path, digestFlag, expected] = args;
  if (
    args.length !== 4 ||
    inputFlag !== '--input' ||
    !path ||
    digestFlag !== '--expect-sha256' ||
    !/^[0-9a-f]{64}$/.test(expected!)
  )
    return rejected('INVALID_ARGUMENTS', 64);
  try {
    return buildReport(await verifySnapshot(readSnapshotFile(path), expected!));
  } catch (error) {
    return rejected(error instanceof SnapshotError ? error.reason : 'INTERNAL_ERROR', 2);
  }
}

export async function runCli(args: string[]) {
  const result = await analyze(args);
  return { text: `${stableSerialize(result)}\n`, exitCode: result.exitCode };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { text, exitCode } = await runCli(process.argv.slice(2));
  process.stdout.write(text);
  process.exitCode = exitCode;
}
