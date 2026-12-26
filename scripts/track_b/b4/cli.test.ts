import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  datasetState,
  main,
  requireOffline,
  run,
  runSandboxed,
  sandboxProfile,
  verifyProcess,
  verifyTool,
} from './cli.ts';
import { MANIFEST, closure, importsOf, manifestText, toolFiles } from './manifest.ts';
import { PLAN_SHA256, SPEC_SHA256, sha256 } from './plan.ts';
import { canonical } from './control.ts';
import { smallArchive, testHost } from './synthetic.ts';

const code = (value: string) => expect.objectContaining({ code: value });
const repository = path.resolve(import.meta.dirname, '../../..');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-')));
afterAll(() => {
  execFileSync('chmod', ['-R', 'u+w', root]);
  fs.rmSync(root, { recursive: true, force: true });
});
const mac = process.platform === 'darwin';

/** What `git archive <commit> -- <listed files>` gives the owner. */
function exported(commit: string) {
  const dir = path.join(root, commit);
  for (const file of [...toolFiles(), MANIFEST]) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repository, file), target);
    fs.chmodSync(target, 0o444);
  }
  return dir;
}

describe('T22 module boundaries', () => {
  const staticFiles = (file: string) =>
    fs
      .readFileSync(path.join(repository, file), 'utf8')
      .split('\n')
      .filter((line) => /import\(/.test(line));
  const files = toolFiles().filter((file) => file.endsWith('.ts'));

  it('loads acquire.ts only on demand, from two commands, and nothing from B2 or B3', () => {
    const cli = 'scripts/track_b/b4/cli.ts';
    expect(
      staticFiles(cli).filter((line) => line.includes("await import('./acquire.ts')")),
    ).toHaveLength(2);
    const source = fs.readFileSync(path.join(repository, cli), 'utf8');
    expect(source).not.toMatch(/^import[^;]*acquire\.ts/m);
    for (const name of ['control', 'archive', 'eligibility', 'validate', 'plan', 'labels'])
      expect(closure(`scripts/track_b/b4/${name}.ts`)).not.toContain(
        'scripts/track_b/b4/acquire.ts',
      );
    expect(
      files.filter((file) => /track_b\/b[23]\/|labels|synthetic|rehearsal|test/.test(file)),
    ).toEqual([]);
  });

  it('uses only Node built-ins, and network modules nowhere but in the offline probe', () => {
    for (const file of files) {
      const modules = importsOf(file).filter((name) => !name.startsWith('.'));
      expect(
        modules.every((name) => name.startsWith('node:')),
        file,
      ).toBe(true);
      const network = modules.filter((name) => /net|http|tls|dns|dgram|child_process/.test(name));
      expect(network, file).toEqual(
        file.endsWith('b4/cli.ts') ? ['node:child_process', 'node:net'] : [],
      );
      const text = fs.readFileSync(path.join(repository, file), 'utf8');
      if (!file.endsWith('b4/cli.ts'))
        expect(text, file).not.toMatch(/globalThis\.fetch|[^.\w]fetch\(/);
    }
  });

  it('keeps market files out of the folder', () => {
    const names = fs.readdirSync(import.meta.dirname);
    expect(names.filter((name) => /\.(zip|csv|parquet|gz)$/i.test(name))).toEqual([]);
  });
});

describe('T37 the reviewed tool', () => {
  const commit = 'ab'.repeat(20);
  it('has a manifest of exactly the files the commands can load', () => {
    expect(fs.readFileSync(path.join(repository, MANIFEST), 'utf8')).toBe(manifestText());
    expect(toolFiles()).toEqual([
      'scripts/track_b/b4/acquire.ts',
      'scripts/track_b/b4/archive.ts',
      'scripts/track_b/b4/b4-acquisition-plan-v1.json',
      'scripts/track_b/b4/cli.ts',
      'scripts/track_b/b4/control.ts',
      'scripts/track_b/b4/eligibility.ts',
      'scripts/track_b/b4/plan.ts',
      'scripts/track_b/b4/validate.ts',
      'scripts/track_b/ws05/analysis.ts',
      'src/lib/candleValidation.ts',
      'src/lib/indicators.ts',
    ]);
  });

  it('runs from an export of those files alone, with an empty environment', () => {
    const dir = exported(commit);
    expect(verifyTool(dir)).toEqual({ commit, manifestSha256: sha256(manifestText()) });
    const cli = path.join(dir, 'scripts/track_b/b4/cli.ts');
    const plan = spawnSync(process.execPath, [cli, 'plan'], { env: {}, encoding: 'utf8' });
    // The tool is for macOS only: CI's Linux containers must see it load there and refuse.
    const macOs = process.platform === 'darwin';
    expect(JSON.parse(plan.stdout)).toMatchObject(
      macOs
        ? { result: 'ok', planSha256: PLAN_SHA256, specSha256: SPEC_SHA256, files: 399 }
        : { result: 'refused', code: 'UNSUPPORTED_PLATFORM' },
    );
    expect(plan.status).toBe(macOs ? 0 : 2);
    for (const args of [[], ['nope'], ['plan', '--force'], ['fetch', '/tmp']]) {
      const refused = spawnSync(process.execPath, [cli, ...args], { env: {}, encoding: 'utf8' });
      expect(refused.status).toBe(2);
      expect(refused.stdout).toMatch(/^\{"result":"refused","code":"[A-Z_]+"\}\n$/);
    }
  });

  it.each<[string, (dir: string) => void]>([
    ['changed', (dir) => fs.appendFileSync(path.join(dir, 'src/lib/indicators.ts'), ' ')],
    ['missing', (dir) => fs.rmSync(path.join(dir, 'src/lib/indicators.ts'))],
    ['unlisted', (dir) => fs.writeFileSync(path.join(dir, 'extra.ts'), '', { mode: 0o444 })],
    [
      'linked',
      (dir) => {
        const file = path.join(dir, 'src/lib/indicators.ts');
        fs.rmSync(file);
        fs.symlinkSync(path.join(repository, 'src/lib/indicators.ts'), file);
      },
    ],
    ['writable', (dir) => fs.chmodSync(path.join(dir, 'src/lib/indicators.ts'), 0o644)],
    ['listed wrongly', (dir) => fs.writeFileSync(path.join(dir, MANIFEST), 'x\n')],
  ])('refuses a file that is %s', (name, change) => {
    const dir = exported(sha256(name).slice(0, 40));
    execFileSync('chmod', ['-R', 'u+w', dir]);
    change(dir);
    if (name !== 'writable')
      execFileSync('find', [dir, '-type', 'f', '-exec', 'chmod', 'a-w', '{}', '+']);
    expect(() => verifyTool(dir)).toThrow(code('TOOL_CHANGED'));
  });

  it('refuses a folder not named after a commit', () => {
    expect(() => verifyTool(exported('main'))).toThrow(code('TOOL_CHANGED'));
  });

  it('refuses inherited variables and Node options', () => {
    expect(() => verifyProcess({ __CF_USER_TEXT_ENCODING: 'x' }, [])).not.toThrow();
    for (const name of ['NODE_OPTIONS', 'HTTPS_PROXY', 'DYLD_INSERT_LIBRARIES', 'PATH'])
      expect(() => verifyProcess({ [name]: 'x' }, [])).toThrow(code('ENVIRONMENT_NOT_EMPTY'));
    expect(() => verifyProcess({}, ['--require=x'])).toThrow(code('ENVIRONMENT_NOT_EMPTY'));
  });
});

describe('output', () => {
  it('prints one line and never a message, path or stack', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const broken = () => {
      throw new Error('secret /Users/someone');
    };
    expect(await main(['plan'], broken)).toBe(2);
    const { host } = testHost(path.join(root, 'output'), smallArchive());
    expect(await main(['plan'], () => ({ ...host, plan: broken }))).toBe(1);
    expect(await main(['fetch'], () => ({ ...host, tool: broken }))).toBe(1);
    expect(log.mock.calls.flat()).toEqual([
      '{"result":"refused","code":"INTERNAL"}',
      '{"result":"failed","code":"INTERNAL"}',
      '{"result":"failed","code":"INTERNAL"}',
    ]);
  });

  it('T38 opens nothing when the network is not blocked', async () => {
    const { host } = testHost(path.join(root, 'online'), smallArchive());
    const offline = () => Promise.reject(Object.assign(new Error(), { code: 'x' }));
    const read = vi.spyOn(fs, 'readdirSync');
    expect(await run('validate-inner', { ...host, offline })).toMatchObject({ result: 'failed' });
    expect(read).not.toHaveBeenCalled();
    // The probe accepts only a refusal by the system. Here the test guard throws instead.
    await expect(requireOffline()).rejects.toThrow();
  });
});

describe('T25 state follows from the records', () => {
  it('shows a failure or a rejection whatever else exists', () => {
    const { host } = testHost(path.join(root, 'state'), smallArchive());
    const put = (folder: string, value: object) => {
      const text = canonical(value);
      fs.mkdirSync(path.join(host.vaultDir, folder), { recursive: true });
      fs.writeFileSync(path.join(host.vaultDir, folder, `${sha256(text)}.json`), text);
    };
    const datasetId = 'd';
    expect(datasetState(host)).toBe('INCOMPLETE');
    put('acquisitions', { datasetId });
    expect(datasetState(host)).toBe('SEALED');
    put('reports/full', { datasetId, specSha256: SPEC_SHA256, result: 'PASSED' });
    expect(datasetState(host)).toBe('VALIDATED_PASSED');
    put('acceptances', { datasetId: 'another', decision: 'ACCEPTED' });
    expect(datasetState(host)).toBe('VALIDATED_PASSED');
    put('reports/full', { datasetId, specSha256: SPEC_SHA256, result: 'FAILED' });
    expect(datasetState(host)).toBe('VALIDATED_FAILED');
    put('acceptances', { datasetId, decision: 'ACCEPTED' });
    expect(datasetState(host)).toBe('ACCEPTED');
    put('acceptances', { datasetId, decision: 'REJECTED' });
    expect(datasetState(host)).toBe('REJECTED');
  });
});

describe.runIf(mac)('T38 the macOS sandbox', () => {
  const report = (script: string, writable: string[]) =>
    JSON.parse(runSandboxed(['--input-type=module', '-e', script], writable));
  it('blocks the network and every write outside the given folder', () => {
    const [allowed, other] = ['allowed', 'other'].map((name) => path.join(root, name));
    fs.mkdirSync(allowed!);
    fs.mkdirSync(other!);
    const script = `
      import fs from 'node:fs'; import net from 'node:net';
      const connect = (o) => new Promise((r) => { const s = net.connect(o); s.on('error', (e) => r(e.code)); s.on('connect', () => r('CONNECTED')); });
      const write = (d) => { try { fs.writeFileSync(d + '/x', ''); return 'WROTE'; } catch (e) { return e.code; } };
      console.log(JSON.stringify({
        tcp: await connect({ host: '192.0.2.1', port: 9 }),
        dns: await connect({ path: '/private/var/run/mDNSResponder' }),
        allowed: write(${JSON.stringify(allowed)}), other: write(${JSON.stringify(other)}),
        env: Object.keys(process.env).filter((name) => !name.startsWith('__CF')),
      }));`;
    expect(report(script, [allowed!])).toEqual({
      tcp: 'EPERM',
      dns: 'EPERM',
      allowed: 'WROTE',
      other: 'EPERM',
      env: [],
    });
    expect(sandboxProfile(['/a"b'])).toContain('(subpath "/a\\"b")');
  });

  it('lets the real inner command pass its own probe, then find no vault', () => {
    const cli = path.join(exported('cd'.repeat(20)), 'scripts/track_b/b4/cli.ts');
    expect(JSON.parse(runSandboxed([cli, 'validate-inner'], [root]))).toEqual({
      result: 'refused',
      code: 'INCOMPLETE',
    });
  });

  const clang = spawnSync('/usr/bin/xcrun', ['--find', 'clang']).status === 0;
  it.runIf(clang)('T42 flushes files and folders with F_FULLFSYNC', () => {
    // Interposes fcntl and fsync, so it sees the calls Node really makes.
    const source = path.join(root, 'calls.c');
    const library = path.join(root, 'calls.dylib');
    fs.writeFileSync(
      source,
      `#include <fcntl.h>
#include <stdarg.h>
#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>
static void say(const char *call, int fd, int result) {
  struct stat s; fstat(fd, &s); char line[80];
  int n = snprintf(line, 80, "%s %s %d\\n", call, S_ISDIR(s.st_mode) ? "folder" : "file", result);
  write(2, line, n);
}
int my_fcntl(int fd, int cmd, ...) {
  va_list v; va_start(v, cmd); void *p = va_arg(v, void *); va_end(v);
  int r = fcntl(fd, cmd, p);
  if (cmd == F_FULLFSYNC) say("F_FULLFSYNC", fd, r);
  if (cmd == F_BARRIERFSYNC) say("F_BARRIERFSYNC", fd, r);
  return r;
}
int my_fsync(int fd) { int r = fsync(fd); say("fsync", fd, r); return r; }
__attribute__((used, section("__DATA,__interpose")))
static struct { const void *a, *b; } t[] = {{my_fcntl, fcntl}, {my_fsync, fsync}};
`,
    );
    execFileSync('/usr/bin/xcrun', ['clang', '-dynamiclib', '-o', library, source]);
    const control = JSON.stringify(path.join(import.meta.dirname, 'control.ts'));
    const target = path.join(root, 'flushed');
    fs.mkdirSync(target);
    const script = `const { writeOnce } = await import(${control}); writeOnce(${JSON.stringify(target)}, 'a', 'x');`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { DYLD_INSERT_LIBRARIES: library },
      encoding: 'utf8',
    });
    const calls = child.stderr.split('\n').filter((line) => /FSYNC|fsync/.test(line));
    expect(calls).toEqual(['F_FULLFSYNC file 0', 'F_FULLFSYNC folder 0']);
  });
});
