import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCTION } from './liveCli.ts';

// The deployment files in deploy/track-b, checked offline against the code they ship.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8');
const lines = (text: string) => text.split('\n').filter((line) => line && !line.startsWith('#'));

/** Every file liveCli.ts loads, followed through relative imports. */
function closure(entry: string) {
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    for (const [, spec] of read(path).matchAll(/^(?:import|export)[^;]*?from '([^']+)';/gms)) {
      if (spec!.startsWith('.')) visit(relative(repo, resolve(repo, dirname(path), spec!)));
      else expect(spec, `${path} imports ${spec}`).toMatch(/^node:/);
    }
  };
  visit(entry);
  return [...seen].sort();
}

describe('B2.3 release and units', () => {
  it('ships exactly the CLI, what it imports and the host installer, with no npm package', () => {
    const shipped = lines(read('deploy/track-b/release-files.txt'));
    const deploy = shipped.filter((path) => path.startsWith('deploy/'));
    expect(shipped.filter((path) => !path.startsWith('deploy/'))).toEqual(
      closure('scripts/track_b/b2/liveCli.ts'),
    );
    expect(deploy).toEqual([
      'deploy/track-b/popup-track-b-capture.service',
      'deploy/track-b/popup-track-b-selfcheck.service',
      'deploy/track-b/release.sh',
    ]);
  });

  const capture = lines(read('deploy/track-b/popup-track-b-capture.service'));
  const selfcheck = lines(read('deploy/track-b/popup-track-b-selfcheck.service'));
  const node = `/opt/popup-track-b/node/bin/node --disable-warning=ExperimentalWarning --max-old-space-size=192 ${PRODUCTION.release}/scripts/track_b/b2/liveCli.ts`;

  it('runs the capture once, by hand, only with an authorization present', () => {
    expect(capture).toEqual(
      expect.arrayContaining([
        `ConditionPathExists=${PRODUCTION.authorization}`,
        'Type=oneshot',
        `ExecStart=${node} --once`,
        `User=${PRODUCTION.serviceUser}`,
        `WorkingDirectory=${PRODUCTION.release}`,
        `StateDirectory=${PRODUCTION.state.replace('/var/lib/', '')}`,
        'Restart=no',
        'TimeoutStartSec=60',
        'NoNewPrivileges=yes',
        'ProtectSystem=strict',
        'CapabilityBoundingSet=',
      ]),
    );
    const deny = capture.find((line) => line.startsWith('IPAddressDeny='))!.split(/[= ]/);
    expect(deny).toEqual(
      expect.arrayContaining(['link-local', '168.63.129.16', '100.64.0.0/10', '10.0.0.0/8']),
    );
    const text = capture.join('\n');
    expect(text).not.toMatch(/RuntimeMaxSec|\[Install\]|WantedBy|OnCalendar|Restart=(?!no$)/m);
    expect(
      readdirSync(join(repo, 'deploy/track-b')).filter((name) => /\.timer$/.test(name)),
    ).toEqual([]);
  });

  it('self-checks with the same sandbox, no network and no authorization', () => {
    const own = (unit: string[]) =>
      unit.filter(
        (line) => !/^(Description|ExecStart|ConditionPathExists|After|Wants)=/.test(line),
      );
    expect(own(selfcheck)).toEqual([
      '[Unit]',
      '[Service]',
      'Type=oneshot',
      'PrivateNetwork=yes',
      ...own(capture).slice(3),
    ]);
    expect(selfcheck).toContain(`ExecStart=${node} --check`);
    expect(selfcheck.join('\n')).not.toMatch(/ConditionPathExists|\[Install\]/);
  });
});
