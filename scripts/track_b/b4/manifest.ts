import fs from 'node:fs';
import path from 'node:path';
import { PLAN_FILE, byText, sha256 } from './plan.ts';

// Maintenance: `node scripts/track_b/b4/manifest.ts` rewrites TOOL-MANIFEST.sha256 after a reviewed
// change. The tool never runs this file; cli.test.ts fails while the manifest is out of date.

const root = path.resolve(import.meta.dirname, '../../..');
const FOLDER = 'scripts/track_b/b4';
export const MANIFEST = `${FOLDER}/TOOL-MANIFEST.sha256`;

const IMPORT = /(?:^import\s[^;]*?from\s*|^import\s*|\bimport\()\s*'([^']+)'/gm;
export const importsOf = (file: string) =>
  [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(IMPORT)].map((match) => match[1]!);

/** Every repository file that `entry` can load, type-only and dynamic imports included. */
export function closure(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const name of importsOf(file))
      if (name.startsWith('.')) visit(path.posix.join(path.posix.dirname(file), name));
  };
  visit(entry);
  return [...seen].sort(byText);
}

export const toolFiles = () =>
  [...closure(`${FOLDER}/cli.ts`), `${FOLDER}/${PLAN_FILE}`].sort(byText);
export const manifestText = () =>
  toolFiles()
    .map((file) => `${sha256(fs.readFileSync(path.join(root, file)))}  ${file}\n`)
    .join('');

if (process.argv[1] === import.meta.filename)
  fs.writeFileSync(path.join(root, MANIFEST), manifestText());
