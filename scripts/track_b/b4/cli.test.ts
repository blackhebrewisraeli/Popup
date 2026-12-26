import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  datasetState,
  datasetStatus,
  main,
  requireOffline,
  run,
  runSandboxed,
  sandboxProfile,
  verifyProcess,
  verifyTool,
} from './cli.ts';
import { MANIFEST, closure, importsOf, manifestText, toolFiles } from './manifest.ts';
import { PLAN_SHA256, Refusal, SPEC_SHA256, sha256 } from './plan.ts';
import type { CliHost } from './cli.ts';
import { acquireLock, canonical, checkVault } from './control.ts';
import { UUID, prepare, smallArchive, testHost, writeRecord } from './synthetic.ts';

const code = (value: string) => expect.objectContaining({ code: value });
const repository = path.resolve(import.meta.dirname, '../../..');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-')));
afterAll(() => {
  execFileSync('chmod', ['-R', 'u+w', root]);
  fs.rmSync(root, { recursive: true, force: true });
});
const mac = process.platform === 'darwin';
const archive = smallArchive();
beforeEach(() => {
  // T42 observes the real flush, in a process of its own.
  vi.spyOn(fs, 'fsyncSync').mockImplementation(() => undefined);
});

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
    const { host } = testHost(path.join(root, 'output'), archive);
    expect(await main(['plan'], () => ({ ...host, plan: broken }))).toBe(1);
    expect(await main(['fetch'], () => ({ ...host, tool: broken }))).toBe(1);
    expect(log.mock.calls.flat()).toEqual([
      '{"result":"refused","code":"INTERNAL"}',
      '{"result":"failed","code":"INTERNAL"}',
      '{"result":"failed","code":"INTERNAL"}',
    ]);
  });

  it('T38 opens nothing when the network is not blocked', async () => {
    const { host } = testHost(path.join(root, 'online'), archive);
    const offline = () => Promise.reject(Object.assign(new Error(), { code: 'x' }));
    const read = vi.spyOn(fs, 'readdirSync');
    expect(await run('validate-inner', { ...host, offline })).toMatchObject({ result: 'failed' });
    expect(read).not.toHaveBeenCalled();
    // The probe accepts only a refusal by the system. Here the test guard throws instead.
    await expect(requireOffline()).rejects.toThrow();
  });
});

describe('F4 inner commands started directly', () => {
  const INNER = ['seal-inner', 'validate-inner', 'accept-inner', 'upstream-inner'] as const;
  const OUTER = { 'seal-inner': 'seal', 'validate-inner': 'validate' } as const;
  let count = 0;
  const ready = () => prepare(path.join(root, `inner-${++count}`), archive);
  const lockFile = (host: CliHost) => path.join(host.controlDir, 'acquire.lock');
  /** Everything a real child sees, with one thing changed. */
  function child(command: keyof typeof OUTER, change: (host: CliHost) => void) {
    const { host } = ready();
    const { token } = acquireLock(host, OUTER[command]);
    host.ticket = () => JSON.stringify({ token, volumeUuid: UUID });
    change(host);
    return run(command, host);
  }
  const refused = (value: string) => ({ result: 'refused', code: value });

  it.each(INNER)(
    '%s refuses without a lock, and reads neither input nor vault',
    async (command) => {
      const { host } = ready();
      host.ticket = () => {
        throw new Error('read');
      };
      const list = vi.spyOn(fs, 'readdirSync');
      expect(await run(command, host)).toEqual(refused('LOCK_REQUIRED'));
      expect(list).not.toHaveBeenCalled();
      list.mockRestore();
    },
  );

  it.each(INNER)('%s refuses while another process holds the lock', async (command) => {
    const { host } = ready();
    acquireLock({ ...host, pid: 99 }, command.replace('-inner', ''));
    expect(await run(command, host)).toEqual(refused('LOCK_REQUIRED'));
  });

  it('is admitted with everything in place, and then finds nothing to work on', async () => {
    expect(await child('seal-inner', () => undefined)).toEqual(refused('AUTHORIZATION_REPLAYED'));
    expect(await child('validate-inner', () => undefined)).toEqual(refused('INCOMPLETE'));
  });

  it.each<[string, string, (host: CliHost) => void]>([
    [
      'another token',
      'LOCK_REQUIRED',
      (host) => (host.ticket = () => '{"token":"x","volumeUuid":"x"}'),
    ],
    ['no ticket', 'RECORD_INVALID', (host) => (host.ticket = () => '')],
    ['another parent', 'LOCK_REQUIRED', (host) => (host.ppid = () => 1)],
    [
      'the lock of another command',
      'LOCK_REQUIRED',
      (host) => {
        fs.rmSync(lockFile(host));
        const { token } = acquireLock(host, 'accept');
        host.ticket = () => JSON.stringify({ token, volumeUuid: UUID });
      },
    ],
    [
      'an unreviewed tool',
      'TOOL_CHANGED',
      (host) =>
        (host.tool = () => {
          throw new Refusal('TOOL_CHANGED');
        }),
    ],
    [
      'no terms record',
      'RECORD_MISSING',
      (host) => fs.rmSync(path.join(host.controlDir, 'terms-acceptance.json')),
    ],
    ['an open vault', 'VAULT_NOT_PRIVATE', (host) => fs.chmodSync(host.vaultDir, 0o755)],
    ['an open control folder', 'LOCATION_REFUSED', (host) => fs.chmodSync(host.controlDir, 0o755)],
  ])('refuses with %s', async (_, expected, change) => {
    for (const command of ['seal-inner', 'validate-inner'] as const)
      expect(await child(command, change), command).toEqual(refused(expected));
  });

  it('seal-inner checks the whole authorization, not only its digest', async () => {
    const wrong = (host: CliHost) => {
      const file = path.join(host.controlDir, 'download-authorization.json');
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify({ ...record, maxRequests: 841 }));
    };
    expect(await child('seal-inner', wrong)).toEqual(refused('RECORD_INVALID'));
    const volume = (host: CliHost) => {
      const { token } = JSON.parse(host.ticket());
      host.ticket = () => JSON.stringify({ token, volumeUuid: UUID.replace('B4B4', 'B4B5') });
    };
    expect(await child('seal-inner', volume)).toEqual(refused('RECORD_INVALID'));
  });

  it('lets no second operation start while a child is running', async () => {
    const { host } = ready();
    const others: Promise<unknown>[] = [];
    host.sandbox = () => {
      for (const command of ['fetch', 'seal', 'validate', 'accept', 'check-upstream'])
        others.push(run(command, host));
      return '{"result":"ok"}';
    };
    expect(await run('seal', host)).toEqual({ result: 'ok' });
    expect(await Promise.all(others)).toEqual(Array(5).fill(refused('LOCKED')));
  });
});

describe('F5 the privacy boundary', () => {
  const make = (name: string) => prepare(path.join(root, `private-${name}`), archive);

  it('opens no report or manifest in the launching process', async () => {
    const { host, records } = make('launcher');
    const put = (folder: string, value: object) => {
      const text = canonical(value);
      fs.mkdirSync(path.join(host.vaultDir, folder), { recursive: true, mode: 0o700 });
      const file = path.join(host.vaultDir, folder, `${sha256(text)}.json`);
      fs.writeFileSync(file, text, { mode: 0o600 });
      return sha256(text);
    };
    const report = { datasetId: 'd', specSha256: SPEC_SHA256, result: 'PASSED', warnings: [] };
    const validationId = put('reports/full', report);
    const summarySha256 = put('reports/summary', { validationId });
    const acquisitionId = put('acquisitions', { datasetId: 'd' });
    const ids = { datasetId: 'd', acquisitionId, validationId, summarySha256 };
    writeRecord(host, 'dataset-acceptance', records.acceptance(ids));
    writeRecord(host, 'upstream-check-authorization', records.upstream(acquisitionId));
    const commands: string[] = [];
    host.sandbox = (command) => {
      commands.push(command);
      return JSON.stringify({ result: 'ok', validationId, acquisitionId });
    };
    const read = vi.spyOn(fs, 'readFileSync');
    for (const command of ['seal', 'validate', 'accept', 'check-upstream'])
      expect(await run(command, host), command).toMatchObject({ result: 'ok' });
    const opened = read.mock.calls.map(([file]) => String(file));
    read.mockRestore();
    expect(
      opened.filter((file) => /\/(reports|acquisitions|datasets|objects)\//.test(file)),
    ).toEqual([]);
    expect(commands).toEqual(['seal-inner', 'validate-inner', 'accept-inner', 'upstream-inner']);
  });

  it.each<[string, (vault: string) => void]>([
    ['a root others can enter', (vault) => fs.chmodSync(vault, 0o711)],
    ['a root its group can read', (vault) => fs.chmodSync(vault, 0o740)],
    [
      'a folder others can enter',
      (vault) => fs.mkdirSync(path.join(vault, 'reports'), { mode: 0o755 }),
    ],
    [
      'a file others can read',
      (vault) => {
        fs.mkdirSync(path.join(vault, 'objects'), { mode: 0o700 });
        fs.writeFileSync(path.join(vault, 'objects/a'), '', { mode: 0o644 });
      },
    ],
    ['a link out of it', (vault) => fs.symlinkSync(root, path.join(vault, 'reports'))],
  ])('refuses %s, without a request', async (name, change) => {
    const { host, requests } = make(name.replaceAll(' ', '-'));
    change(host.vaultDir);
    for (const command of ['fetch', 'seal', 'validate', 'accept', 'check-upstream'])
      expect(await run(command, host), command).toEqual({
        result: 'refused',
        code: 'VAULT_NOT_PRIVATE',
      });
    expect(requests).toHaveLength(0);
  });

  it('refuses a vault of another account, a missing one and a link to one', () => {
    const { host } = make('owner');
    expect(() => checkVault(host.vaultDir)).not.toThrow();
    expect(() => checkVault(host.vaultDir, 1)).toThrow(code('VAULT_NOT_PRIVATE'));
    expect(() => checkVault(path.join(host.vaultDir, 'none'))).toThrow(code('VAULT_NOT_PRIVATE'));
    const link = path.join(root, 'vault-link');
    fs.symlinkSync(host.vaultDir, link);
    expect(() => checkVault(link)).toThrow(code('VAULT_NOT_PRIVATE'));
  });

  it('writes nothing that another account could read', async () => {
    const { host } = make('written');
    host.fetch = async () => new Response(null, { status: 403 });
    await run('fetch', host);
    expect(() => checkVault(host.vaultDir)).not.toThrow();
  });
});

describe('T25 F6 state follows from the records', () => {
  const OLD_SPEC = sha256('an earlier specification');
  const ACQUISITION = { datasetId: 'd' };
  const acquisitionId = sha256(canonical(ACQUISITION));
  let count = 0;
  function vault() {
    const { host, records } = prepare(path.join(root, `state-${++count}`), archive);
    const put = (folder: string, value: object) => {
      const text = canonical(value);
      fs.mkdirSync(path.join(host.vaultDir, folder), { recursive: true });
      fs.writeFileSync(path.join(host.vaultDir, folder, `${sha256(text)}.json`), text);
      return sha256(text);
    };
    /** A validation is distinct when its tool digest, here `tool`, is. */
    const validation = (tool: string, result = 'PASSED', specSha256: string = SPEC_SHA256) => {
      const common = { datasetId: 'd', specSha256, result, toolManifestSha256: sha256(tool) };
      const validationId = put('reports/full', { ...common, warnings: [] });
      const summarySha256 = put('reports/summary', { ...common, validationId });
      return { datasetId: 'd', acquisitionId, validationId, summarySha256, specSha256 };
    };
    const decide = (bound: object, decision = 'ACCEPTED', change: object = {}) =>
      put('acceptances', records.acceptance({ ...bound, decision, ...change }));
    const files = () =>
      ['reports/full', 'reports/summary', 'acceptances'].flatMap((folder) =>
        fs.readdirSync(path.join(host.vaultDir, folder)),
      );
    return { host, put, validation, decide, files, state: () => datasetState(host) };
  }
  const sealed = () => {
    const made = vault();
    made.put('acquisitions', ACQUISITION);
    return made;
  };
  /** Several distinct tools, so that a result cannot rest on the order of the digests. */
  const TOOLS = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

  it('goes from nothing to accepted', () => {
    const { put, validation, decide, state } = vault();
    expect(state()).toBe('INCOMPLETE');
    put('acquisitions', ACQUISITION);
    expect(state()).toBe('SEALED');
    const a = validation('a');
    expect(state()).toBe('VALIDATED_PASSED');
    decide(a);
    expect(state()).toBe('ACCEPTED');
  });

  it.each(TOOLS)('PASSED, ACCEPTED, then a distinct FAILED (%s) is a failure', (tool) => {
    const { host, validation, decide, files, state } = sealed();
    const a = validation('a');
    decide(a);
    const kept = files();
    validation(tool, 'FAILED');
    expect(state()).toBe('VALIDATED_FAILED');
    expect(datasetStatus(host).failedValidations).toBe(1);
    expect(files()).toEqual(expect.arrayContaining(kept));
    // Nothing later under the same specification waives it.
    decide(validation('later'));
    expect(state()).toBe('VALIDATED_FAILED');
  });

  it.each(TOOLS)('a distinct PASSED (%s) needs an acceptance of its own', (tool) => {
    const { validation, decide, state } = sealed();
    decide(validation('a'));
    const b = validation(tool);
    expect(state()).toBe('VALIDATED_PASSED');
    decide(b);
    expect(state()).toBe('ACCEPTED');
  });

  it('an identical validation leaves its acceptance in force', () => {
    const { validation, decide, files, state } = sealed();
    const a = validation('a');
    decide(a);
    const before = files();
    expect(validation('a')).toEqual(a);
    expect(files()).toEqual(before);
    expect(state()).toBe('ACCEPTED');
  });

  it.each<[string, object]>([
    ['validation', { validationId: sha256('x') }],
    ['acquisition', { acquisitionId: sha256('x') }],
    ['dataset', { datasetId: 'another' }],
    ['summary', { summarySha256: sha256('x') }],
    ['warning count', { acknowledgedWarnings: 1 }],
  ])('refuses an acceptance bound to another %s', (_, change) => {
    for (const decision of ['ACCEPTED', 'REJECTED']) {
      const { validation, decide, state } = sealed();
      decide(validation('a'), decision, change);
      expect(state).toThrow(code('INCONSISTENT_RECORDS'));
    }
  });

  it('refuses an acceptance bound to the summary of another validation', () => {
    const { validation, decide, state } = sealed();
    const { summarySha256 } = validation('b');
    decide({ ...validation('a'), summarySha256 });
    expect(state).toThrow(code('INCONSISTENT_RECORDS'));
  });

  it('gives decisions of an earlier specification no effect, and still shows its failures', () => {
    const { host, validation, decide, state } = sealed();
    decide(validation('a', 'PASSED', OLD_SPEC));
    expect(state()).toBe('SEALED');
    const a = validation('a');
    decide(a, 'ACCEPTED', { specSha256: OLD_SPEC });
    expect(state()).toBe('VALIDATED_PASSED');
    const old = validation('b', 'FAILED', OLD_SPEC);
    decide(old, 'REJECTED');
    decide(a);
    expect(datasetStatus(host)).toEqual({ state: 'ACCEPTED', failedValidations: 1 });
  });

  it('never shows ACCEPTED beside a rejection, whichever validation it names', () => {
    for (const statement of TOOLS) {
      const { validation, decide, state } = sealed();
      const a = validation('a');
      decide(a);
      decide(a, 'REJECTED', { statement });
      expect(state()).toBe('REJECTED');
      const other = sealed();
      const b = other.validation('b');
      other.decide(other.validation('a'));
      other.decide(b);
      other.decide(b, 'REJECTED', { statement });
      expect(other.state()).toBe('REJECTED');
    }
  });

  it.each<[string, string, (made: ReturnType<typeof vault>) => void]>([
    ['two acquisitions', 'AMBIGUOUS_VAULT', ({ put }) => put('acquisitions', { datasetId: 'e' })],
    [
      'an accepted failure',
      'INCONSISTENT_RECORDS',
      ({ validation, decide }) => decide(validation('b', 'FAILED')),
    ],
    [
      'a report of another dataset',
      'INCONSISTENT_RECORDS',
      ({ put }) => {
        const common = { specSha256: SPEC_SHA256, result: 'PASSED' };
        const validationId = put('reports/full', { ...common, datasetId: 'e', warnings: [] });
        put('reports/summary', { ...common, datasetId: 'd', validationId });
      },
    ],
    [
      'a report with an unknown result',
      'INCONSISTENT_RECORDS',
      ({ validation }) => validation('b', 'WAIVED'),
    ],
    [
      'a report without a summary',
      'INCONSISTENT_RECORDS',
      ({ put }) =>
        put('reports/full', {
          ...{ datasetId: 'd', specSha256: SPEC_SHA256, result: 'PASSED', warnings: [] },
        }),
    ],
    [
      'a second summary of one report',
      'INCONSISTENT_RECORDS',
      ({ put, validation }) => {
        const { validationId, datasetId, specSha256 } = validation('b');
        put('reports/summary', { validationId, datasetId, specSha256, result: 'PASSED' });
      },
    ],
    [
      'a malformed decision',
      'RECORD_INVALID',
      ({ put }) => put('acceptances', { datasetId: 'd', decision: 'ACCEPTED' }),
    ],
  ])('refuses %s', (_, expected, change) => {
    const made = sealed();
    made.decide(made.validation('a'));
    change(made);
    expect(made.state).toThrow(code(expected));
  });

  it('refuses a summary that disagrees with its report, and records without an acquisition', () => {
    for (const change of [{ result: 'PASSED' }, { datasetId: 'e' }, { specSha256: OLD_SPEC }]) {
      const { put, state } = sealed();
      const common = { datasetId: 'd', specSha256: SPEC_SHA256, result: 'FAILED' };
      const validationId = put('reports/full', { ...common, warnings: [] });
      put('reports/summary', { ...common, validationId, ...change });
      expect(state).toThrow(code('INCONSISTENT_RECORDS'));
    }
    const { validation, state } = vault();
    validation('a');
    expect(state).toThrow(code('INCONSISTENT_RECORDS'));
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

  it('is the direct child of the launcher, and passes the ticket on', () => {
    const script = `import fs from 'node:fs';
      console.log(JSON.stringify({ ppid: process.ppid, ticket: fs.readFileSync(0, 'utf8') }));`;
    const line = runSandboxed(['--input-type=module', '-e', script], [root], 'a ticket');
    expect(JSON.parse(line)).toEqual({ ppid: process.pid, ticket: 'a ticket' });
  });

  it('lets the real inner commands pass their own probe, then refuse a direct start', () => {
    // This Mac may or may not have the owner's folder; without the owner's setup both are refusals.
    const cli = path.join(exported('cd'.repeat(20)), 'scripts/track_b/b4/cli.ts');
    for (const command of ['seal-inner', 'validate-inner', 'accept-inner', 'upstream-inner'])
      expect(JSON.parse(runSandboxed([cli, command], [root]))['code']).toMatch(
        /^(LOCATION_REFUSED|TOOL_CHANGED)$/,
      );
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
