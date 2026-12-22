import { pathToFileURL } from 'node:url';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { analyzeSnapshot } from './analysis.ts';
import { loadSnapshot, SnapshotError } from './snapshot.ts';

export async function runCli(args: string[]) {
  const json = args.includes('--json');
  let result: ReturnType<typeof analyzeSnapshot>;
  if (
    args.length !== (json ? 3 : 2) ||
    args[0] !== '--input' ||
    !args[1] ||
    (json && args[2] !== '--json')
  ) {
    result = analyzeSnapshot(null, null, 'INVALID_ARGUMENTS');
  } else {
    try {
      const { snapshot, provenance } = await loadSnapshot(args[1]);
      result = analyzeSnapshot(snapshot, provenance);
    } catch (error) {
      result = analyzeSnapshot(
        null,
        null,
        error instanceof SnapshotError ? error.message : 'FIXTURE_READ_FAILED',
      );
    }
  }
  const canonical = stableSerialize(result);
  const text = json
    ? canonical
    : 'Popup intraday market analysis\n' + JSON.stringify(JSON.parse(canonical), null, 2);
  return { text: text + '\n', exitCode: result.exitCode };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await runCli(process.argv.slice(2));
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}
