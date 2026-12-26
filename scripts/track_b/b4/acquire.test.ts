import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from './cli.ts';
import type { CliHost } from './cli.ts';
import { Ledger, canonical, recoverLock } from './control.ts';
import type { Entry } from './control.ts';
import { LIMITS, ORIGIN, TERMS, md5, sha256 } from './plan.ts';
import { SYNTHETIC_TERMS, prepare, response, smallArchive, writeRecord } from './synthetic.ts';

const archive = smallArchive();
const roots: string[] = [];
const newRoot = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-')));
  roots.push(root);
  return root;
};
const setup = () => prepare(newRoot(), archive);
type Test = ReturnType<typeof setup>;
type Respond = (
  url: string,
  init: RequestInit,
  count: number,
) => Promise<Response> | Response | null;

const NONCE = sha256('synthetic nonce');
const FIRST = archive.plan.files[0]!;
const SIDECAR_URL = `${ORIGIN}${FIRST.key}.CHECKSUM`;
const ZIP_URL = ORIGIN + FIRST.key;
const bodyOf = (url: string) => archive.bodies.get(url.slice(ORIGIN.length))!;

beforeEach(() => {
  // cli.test.ts observes the real flush; here it would only make 1,600 writes slow.
  vi.spyOn(fs, 'fsyncSync').mockImplementation(() => undefined);
});
afterAll(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** Overrides the replies to one URL; everything else comes from the synthetic archive. */
function intercept(host: CliHost, url: string, respond: Respond) {
  const original = host.fetch;
  let count = 0;
  host.fetch = async (input, init) => {
    if (String(input) !== url) return original(input, init);
    const reply = await respond(url, init!, ++count);
    return reply ?? original(input, init);
  };
  return () => count;
}
/** Stops a run after the first ZIP, so a test need not fetch all 399. */
const stopAfterFirstZip = (test: Test) =>
  intercept(
    test.host,
    ORIGIN + archive.plan.files[1]!.key,
    () => new Response(null, { status: 403 }),
  );
const entries = ({ host }: Test) => new Ledger(host, NONCE).entries;
const settled = (test: Test) =>
  entries(test).filter((e): e is Extract<Entry, { type: 'SETTLE' }> => e.type === 'SETTLE');
const spent = (test: Test) => entries(test).find((e) => e.type === 'SPENT');
const stream = (chunks: Uint8Array[], headers: Record<string, string>, end = true) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        if (end) controller.close();
      },
    }),
    { headers },
  );

/** From here every write fails, the lock's release included, as if the process had died. */
function crash() {
  for (const name of ['writeFileSync', 'linkSync', 'renameSync', 'unlinkSync'] as const)
    vi.spyOn(fs, name).mockImplementation(() => {
      throw new Error('crash');
    });
}
function afterCrash() {
  vi.restoreAllMocks();
  vi.spyOn(fs, 'fsyncSync').mockImplementation(() => undefined);
}
/** Dies when the ledger is about to write an entry of this type. */
function crashBefore(type: Entry['type']) {
  const append = Ledger.prototype.append;
  vi.spyOn(Ledger.prototype, 'append').mockImplementation(function (this: Ledger, body) {
    if (body.type === type) crash();
    return append.call(this, body);
  });
}
/** What the owner does next: recover the lock, then start again. */
async function restart(test: Test) {
  afterCrash();
  expect(await run('recover', test.host)).toEqual({ result: 'ok' });
  const before = test.requests.length;
  const output = await run('fetch', test.host);
  expect(test.requests).toHaveLength(before);
  return output;
}

describe('a complete download', () => {
  it('T04 T06 sends 799 planned requests in order, resumes nothing, and cannot run again', async () => {
    const test = setup();
    expect(await run('fetch', test.host)).toEqual({
      result: 'ok',
      state: 'DOWNLOADED',
      requests: 799,
      bytes:
        SYNTHETIC_TERMS.length + [...archive.bodies.values()].reduce((sum, b) => sum + b.length, 0),
    });
    // One at a time, 200 ms apart; the clock moves only when the tool waits.
    expect(test.clock.now - Date.UTC(2027, 0, 1)).toBe(798 * LIMITS.gapMs);
    const urls = test.requests.map(({ url }) => url);
    expect(urls[0]).toBe(TERMS.url);
    expect(urls.slice(1, 400)).toEqual(archive.plan.files.map((f) => `${ORIGIN}${f.key}.CHECKSUM`));
    expect(urls.slice(400)).toEqual(archive.plan.files.map((f) => ORIGIN + f.key));
    expect(test.requests.every(({ method }) => method === 'GET')).toBe(true);
    // A second start has nothing left to request.
    expect(await run('fetch', test.host)).toMatchObject({ result: 'ok', requests: 799 });
    expect(test.requests).toHaveLength(799);
  });

  it('T18 survives a crash between two requests and finishes without a second copy', async () => {
    const test = setup();
    const { sleep } = test.host;
    test.host.sleep = async (ms) => {
      if (test.requests.length < 600) return sleep(ms);
      crash();
      throw new Error('crash');
    };
    expect(await run('fetch', test.host)).toEqual({ result: 'failed', code: 'INTERNAL' });
    afterCrash();
    test.host.sleep = sleep;
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'LOCKED' });
    expect(await run('recover', test.host)).toEqual({ result: 'ok' });
    expect(new Ledger(test.host, NONCE).used().requests).toBe(600);
    expect(await run('fetch', test.host)).toMatchObject({ result: 'ok', requests: 799 });
    expect(new Set(test.requests.map(({ url }) => url)).size).toBe(799);
  });
});

describe('T03 terms text', () => {
  it('pins the reviewed digest and stops before any sidecar when the text differs', async () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, 'plan.ts'), 'utf8');
    expect(source).toContain('4bceec727f9c6c7e5a747269900640ace4c205c9065ed1248f35864a06e00b07');
    const test = setup();
    intercept(test.host, TERMS.url, () => response(Buffer.from('new terms')));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'TERMS_CHANGED' });
    expect(test.requests).toHaveLength(0);
    expect(spent(test)).toMatchObject({ code: 'TERMS_CHANGED' });
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'NONCE_SPENT' });
  });

  it('refuses a text over its own limit', async () => {
    const test = setup();
    intercept(test.host, TERMS.url, () => response(Buffer.alloc(TERMS.maxBytes + 1)));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'BODY_TOO_LONG' });
  });
});

describe('T04 T05 responses', () => {
  it.each([
    [403, 'BLOCKED'],
    [418, 'BLOCKED'],
    [429, 'BLOCKED'],
    [451, 'BLOCKED'],
    [404, 'UPSTREAM_CHANGED'],
    [302, 'UNEXPECTED_STATUS'],
    [206, 'UNEXPECTED_STATUS'],
  ])('status %i stops at once and spends the nonce', async (status, code) => {
    const test = setup();
    const count = intercept(test.host, SIDECAR_URL, () => new Response(null, { status }));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code });
    expect(count()).toBe(1);
    expect(spent(test)).toMatchObject({ code });
  });

  it('refuses a reply from another address', async () => {
    const test = setup();
    intercept(test.host, SIDECAR_URL, () =>
      Object.defineProperty(response(bodyOf(SIDECAR_URL)), 'url', { value: 'https://evil.test/' }),
    );
    expect(await run('fetch', test.host)).toMatchObject({ code: 'UNEXPECTED_STATUS' });
  });

  it('sends no credential and asks for no redirect or encoding', async () => {
    const test = setup();
    let sent: RequestInit | undefined;
    intercept(test.host, TERMS.url, (_, init) => {
      sent = init;
      return new Response(null, { status: 403 });
    });
    await run('fetch', test.host);
    expect(sent).toMatchObject({
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'accept-encoding': 'identity' },
    });
    expect(sent).not.toHaveProperty('body');
  });

  it('retries a server error twice, waiting 5 s and 30 s, and can resume after that', async () => {
    const test = setup();
    const slept: number[] = [];
    const sleep = test.host.sleep;
    test.host.sleep = (ms) => {
      slept.push(ms);
      return sleep(ms);
    };
    const count = intercept(test.host, SIDECAR_URL, () => new Response(null, { status: 503 }));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'RETRIES_EXHAUSTED' });
    expect(count()).toBe(3);
    expect(slept.filter((ms) => ms > 200)).toEqual([5_000, 30_000]);
    expect(spent(test)).toBeUndefined();
    // The limit is per file over the whole authorization, not per run.
    expect(await run('fetch', test.host)).toMatchObject({ code: 'RETRIES_EXHAUSTED' });
    expect(count()).toBe(3);
  });

  it('never makes more than 41 retries in all', async () => {
    const test = setup();
    const original = test.host.fetch;
    const seen = new Set<string>();
    test.host.fetch = async (input, init) => {
      const url = String(input);
      if (seen.has(url)) return original(input, init);
      seen.add(url);
      return new Response(null, { status: 500 });
    };
    expect(await run('fetch', test.host)).toMatchObject({ code: 'RETRIES_EXHAUSTED' });
    expect(new Ledger(test.host, NONCE).retries()).toBe(LIMITS.retries);
  });

  it('times out a request that never answers, and one whose body never ends', async () => {
    const timer = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => {
      queueMicrotask(() => setImmediate(run));
      return 0;
    }) as unknown as typeof setTimeout);
    for (const reply of [
      () => new Promise<Response>(() => undefined),
      () => stream([], { 'content-length': String(FIRST.checksum.bytes) }, false),
    ]) {
      const test = setup();
      intercept(test.host, SIDECAR_URL, reply);
      const outcome = run('fetch', test.host);
      expect(await outcome).toMatchObject({ result: 'refused' });
      expect(settled(test).some((entry) => entry.code === 'TIMEOUT')).toBe(true);
    }
    expect(timer.mock.calls.some(([, ms]) => ms === LIMITS.requestMs)).toBe(true);
  });
});

describe('T36 exact body length', () => {
  const N = FIRST.checksum.bytes;
  const good = bodyOf(SIDECAR_URL);
  const longer = Buffer.concat([good, Buffer.from('x')]);
  const headers = { 'content-length': String(N), etag: `"${FIRST.checksum.etag}"` };

  it('refuses N + 1 bytes whole, although the first N are correct', async () => {
    const test = setup();
    intercept(test.host, SIDECAR_URL, () => stream([good, longer.subarray(N)], headers));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'BODY_TOO_LONG' });
    expect(settled(test).at(-1)).toMatchObject({
      outcome: 'FAILED',
      delivered: N + 1,
      sha256: null,
    });
    expect(fs.existsSync(path.join(test.host.vaultDir, 'objects'))).toBe(false);
  });

  it('retries a short body and never keeps it', async () => {
    const test = setup();
    stopAfterFirstZip(test);
    const count = intercept(test.host, SIDECAR_URL, (_, _init, n) =>
      n === 1 ? stream([good.subarray(1)], headers) : null,
    );
    expect(await run('fetch', test.host)).toMatchObject({ code: 'BLOCKED' });
    expect(count()).toBe(2);
    expect(settled(test)[1]).toMatchObject({ code: 'BODY_TOO_SHORT', delivered: N - 1 });
  });

  it.each([
    ['a missing length', { 'content-length': '' }, 'UPSTREAM_CHANGED'],
    ['another length', { 'content-length': String(N + 1) }, 'UPSTREAM_CHANGED'],
    ['a compressed body', { 'content-encoding': 'gzip' }, 'CONTENT_ENCODING'],
    ['another ETag', { etag: `"${'0'.repeat(32)}"` }, 'UPSTREAM_CHANGED'],
  ])('refuses %s', async (_, change, code) => {
    const test = setup();
    intercept(test.host, SIDECAR_URL, () => response(good, { headers: change }));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code });
    expect(spent(test)).toMatchObject({ code });
  });
});

describe('T06 T07 content', () => {
  it('requests no ZIP until every sidecar has passed', async () => {
    const test = setup();
    const last = archive.plan.files.at(-1)!;
    const url = `${ORIGIN}${last.key}.CHECKSUM`;
    const changed = Buffer.from(bodyOf(url));
    changed[0]! ^= 1;
    intercept(test.host, url, () =>
      response(changed, { headers: { etag: `"${last.checksum.etag}"` } }),
    );
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'UPSTREAM_CHANGED' });
    expect(test.requests.some((request) => request.url.endsWith('.zip'))).toBe(false);
  });

  it('refuses one changed bit in a ZIP and stores nothing of it', async () => {
    const test = setup();
    const changed = Buffer.from(bodyOf(ZIP_URL));
    changed[40]! ^= 1;
    intercept(test.host, ZIP_URL, () =>
      response(changed, { headers: { etag: `"${FIRST.zip.etag}"` } }),
    );
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'UPSTREAM_CHANGED' });
    expect(fs.existsSync(path.join(test.host.vaultDir, 'objects', sha256(changed)))).toBe(false);
  });
});

describe('T06 T07 what the sidecars state', () => {
  /** The archive with other text in the second file's sidecar, which the plan's size and MD5 match. */
  function stating(digest: string) {
    const [, second] = archive.plan.files;
    const key = `${second!.key}.CHECKSUM`;
    const sidecar = Buffer.from(`${digest}  ${second!.key.split('/').at(-1)}\n`);
    const files = archive.plan.files.map((file) =>
      file === second ? { ...file, checksum: { ...file.checksum, etag: md5(sidecar) } } : file,
    );
    const bodies = new Map(archive.bodies).set(key, sidecar);
    return prepare(newRoot(), { plan: { ...archive.plan, files }, bodies });
  }

  it('refuses one digest stated twice, before any ZIP', async () => {
    const test = stating(sha256(bodyOf(ZIP_URL)));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'SIDECAR_INVALID' });
    expect(test.requests.some(({ url }) => url.endsWith('.zip'))).toBe(false);
    expect(await run('fetch', test.host)).toMatchObject({ code: 'NONCE_SPENT' });
  });

  it('refuses a ZIP that matches the plan but not its sidecar', async () => {
    const test = stating(sha256('another file'));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'DIGEST_MISMATCH' });
    expect(spent(test)).toMatchObject({ code: 'DIGEST_MISMATCH' });
  });
});

const N1 = FIRST.checksum.bytes;
const TERMINAL: [string, string, (body: Buffer) => Response][] = [
  ...[403, 418, 429, 451].map((status): [string, string, () => Response] => [
    `status ${status}`,
    'BLOCKED',
    () => new Response(null, { status }),
  ]),
  ['status 404', 'UPSTREAM_CHANGED', () => new Response(null, { status: 404 })],
  ['a redirect', 'UNEXPECTED_STATUS', () => new Response(null, { status: 302 })],
  [
    'another ETag',
    'UPSTREAM_CHANGED',
    (body) => response(body, { headers: { etag: `"${'0'.repeat(32)}"` } }),
  ],
  [
    'another date',
    'UPSTREAM_CHANGED',
    (body) => response(body, { headers: { 'last-modified': 'Wed, 03 Dec 2026 09:00:00 GMT' } }),
  ],
  [
    'another length',
    'UPSTREAM_CHANGED',
    (body) => response(body, { headers: { 'content-length': String(N1 + 1) } }),
  ],
  [
    'a compressed body',
    'CONTENT_ENCODING',
    (body) => response(body, { headers: { 'content-encoding': 'gzip' } }),
  ],
  ['changed bytes', 'UPSTREAM_CHANGED', (body) => changedBytes(body)],
  [
    'a long body',
    'BODY_TOO_LONG',
    (body) => stream([body, body], Object.fromEntries(response(body).headers)),
  ],
];
const changedBytes = (body: Buffer) => {
  const changed = Buffer.from(body);
  changed[0]! ^= 1;
  return stream([changed], Object.fromEntries(response(body).headers));
};
const counted = (test: Test, url: string, reply: () => Response) =>
  intercept(test.host, url, () => {
    test.requests.push({ method: 'GET', url });
    return reply();
  });

describe('F1 a terminal reply is final, wherever the process dies', () => {
  it.each(TERMINAL)('%s: before SPENT', async (_, expected, reply) => {
    const test = setup();
    counted(test, SIDECAR_URL, () => reply(bodyOf(SIDECAR_URL)));
    crashBefore('SPENT');
    expect(await run('fetch', test.host)).toEqual({ result: 'failed', code: 'INTERNAL' });
    expect(await restart(test)).toEqual({ result: 'refused', code: 'NONCE_SPENT' });
    expect(spent(test)).toBeUndefined();
    expect(settled(test).at(-1)).toMatchObject({ code: expected, terminal: true });
  });

  it.each(TERMINAL)('%s: before SETTLE', async (_, _expected, reply) => {
    const test = setup();
    // The terms request must settle, so the crash waits for the reply under test.
    counted(test, SIDECAR_URL, () => {
      crashBefore('SETTLE');
      return reply(bodyOf(SIDECAR_URL));
    });
    expect(await run('fetch', test.host)).toEqual({ result: 'failed', code: 'INTERNAL' });
    expect(await restart(test)).toEqual({ result: 'refused', code: 'UNRECONCILED' });
  });

  it('a changed terms text: before SPENT', async () => {
    const test = setup();
    counted(test, TERMS.url, () => response(Buffer.from('other terms')));
    crashBefore('SPENT');
    await run('fetch', test.host);
    expect(await restart(test)).toEqual({ result: 'refused', code: 'NONCE_SPENT' });
  });

  it('a block on the first request, with a crash at every single write', async () => {
    const outcomes = new Set<unknown>();
    for (let point = 1; ; point++) {
      const test = setup();
      counted(test, TERMS.url, () => new Response(null, { status: 403 }));
      let calls = 0;
      for (const name of ['writeFileSync', 'linkSync', 'renameSync', 'unlinkSync'] as const) {
        const original = fs[name] as (...args: unknown[]) => unknown;
        vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
          if (++calls >= point) throw new Error('crash');
          return original(...args);
        }) as never);
      }
      const first = await run('fetch', test.host);
      afterCrash();
      if (first.result === 'refused') break; // The run ended before this many writes.
      if (fs.existsSync(path.join(test.host.controlDir, 'acquire.lock'))) recoverLock(test.host);
      const sent = test.requests.length;
      outcomes.add((await run('fetch', test.host))['code']);
      expect(test.requests.length, `write ${point}`).toBeLessThanOrEqual(1);
      if (sent) expect(test.requests).toHaveLength(sent);
    }
    expect(outcomes).toEqual(new Set(['BLOCKED', 'UNRECONCILED', 'NONCE_SPENT']));
  });

  it('resumes after a failure that is not terminal', async () => {
    const test = setup();
    intercept(test.host, SIDECAR_URL, (_, _init, n) =>
      n <= 3 ? new Response(null, { status: 503 }) : null,
    );
    expect(await run('fetch', test.host)).toMatchObject({ code: 'RETRIES_EXHAUSTED' });
    expect(settled(test).every(({ terminal }) => !terminal)).toBe(true);
    expect(new Ledger(test.host, NONCE).stopped()).toBeNull();
  });
});

describe('F2 delivered bytes are never understated', () => {
  const BIG = 1_000_000;
  it.each([
    ['the terms text', TERMS.url, {}],
    ['a planned file', SIDECAR_URL, { 'content-length': String(N1) }],
  ])('%s: an oversized chunk, then a crash before SETTLE', async (_, url, headers) => {
    const test = setup();
    counted(test, url, () => {
      crashBefore('SETTLE');
      return stream([Buffer.alloc(BIG)], headers as Record<string, string>);
    });
    await run('fetch', test.host);
    afterCrash();
    expect(new Ledger(test.host, NONCE).used().bytes).toBeGreaterThanOrEqual(LIMITS.bodyBytes);
    expect(await restart(test)).toEqual({ result: 'refused', code: 'UNRECONCILED' });
  });

  it('records an oversized chunk in full when the settlement is written', async () => {
    const test = setup();
    counted(test, TERMS.url, () => stream([Buffer.alloc(BIG)], {}));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'BODY_TOO_LONG' });
    expect(settled(test)).toMatchObject([{ outcome: 'FAILED', delivered: BIG, terminal: true }]);
    expect(new Ledger(test.host, NONCE).used()).toEqual({ requests: 1, bytes: BIG });
  });

  it('exhausts the budget across resumes, and never sends past it', async () => {
    const { bodyBytes } = LIMITS;
    LIMITS.bodyBytes = 300_000;
    try {
      const test = setup();
      counted(test, SIDECAR_URL, () => new Response(null, { status: 503 }));
      const codes = [];
      for (let start = 0; start < 3; start++) codes.push((await run('fetch', test.host))['code']);
      expect(codes).toEqual(['RETRIES_EXHAUSTED', 'RETRIES_EXHAUSTED', 'RETRIES_EXHAUSTED']);
      const { bytes } = new Ledger(test.host, NONCE).used();
      expect(bytes).toBe(TERMS.bytes + 3 * (N1 + LIMITS.reserveExtraBytes));
      // Room for one more small file, not for two.
      LIMITS.bodyBytes = bytes + N1 + LIMITS.reserveExtraBytes - 1;
      const sent = test.requests.length;
      vi.spyOn(Ledger.prototype, 'attempts').mockReturnValue(0);
      const authorization = { ...test.records.download, maxBodyBytes: LIMITS.bodyBytes };
      const ledger = new Ledger(test.host, NONCE);
      const { context, download } = await import('./acquire.ts');
      const ctx = context(test.host, ledger, {
        ...authorization,
        ...{ purpose: 'download-399-file-plan', acquisitionId: null },
        ...{ notBefore: 0, expiresAt: Infinity },
      });
      await expect(download(ctx, archive.plan)).rejects.toMatchObject({ code: 'BYTE_CAP' });
      expect(test.requests).toHaveLength(sent);
    } finally {
      LIMITS.bodyBytes = bodyBytes;
    }
  });
});

describe('T32 budget', () => {
  it('charges a failed transfer its whole reservation', async () => {
    const test = setup();
    const received = 10;
    intercept(test.host, SIDECAR_URL, (_, _init, n) =>
      n === 1
        ? stream([Buffer.alloc(received)], { 'content-length': String(FIRST.checksum.bytes) })
        : new Response(null, { status: 403 }),
    );
    await run('fetch', test.host);
    const reserved = FIRST.checksum.bytes + LIMITS.reserveExtraBytes;
    expect(new Ledger(test.host, NONCE).used()).toEqual({
      requests: 3,
      bytes: TERMS.bytes + 2 * reserved,
    });
  });

  it('cuts a transfer that crosses the byte cap while it is streaming', async () => {
    const test = setup();
    // One chunk larger than the whole cap, claimed without being allocated.
    const huge = Object.defineProperty(new Uint8Array(1), 'length', {
      value: LIMITS.bodyBytes + 1,
    });
    let cancelled = false;
    intercept(test.host, SIDECAR_URL, () => {
      const reply = response(bodyOf(SIDECAR_URL));
      const reader = {
        read: async () => ({ done: false, value: huge }),
        cancel: async () => void (cancelled = true),
      };
      return Object.defineProperty(reply, 'body', { value: { getReader: () => reader } });
    });
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'BYTE_CAP' });
    expect(cancelled).toBe(true);
    expect(spent(test)).toMatchObject({ code: 'BYTE_CAP' });
    expect(new Ledger(test.host, NONCE).used().bytes).toBeGreaterThan(LIMITS.bodyBytes);
  });

  it.each([
    ['BYTE_CAP', { bytes: LIMITS.bodyBytes - 1 }],
    ['REQUEST_CAP', { requests: LIMITS.requests }],
  ])('refuses a reservation past the cap: %s', async (code, used) => {
    const test = setup();
    vi.spyOn(Ledger.prototype, 'used').mockReturnValue({ requests: 0, bytes: 0, ...used });
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code });
    expect(test.requests).toHaveLength(0);
  });
});

describe('T35 time', () => {
  const HOURS = 3_600_000;
  it('refuses before notBefore and after expiry, without a request', async () => {
    for (const [shift, code] of [
      [-1, 'NOT_YET_VALID'],
      [72 * HOURS, 'EXPIRED'],
    ] as const) {
      const test = setup();
      const { records } = test;
      const now = test.clock.now + shift;
      records.environment.checkedAt = new Date(now).toISOString();
      records.terms.acceptedAt = records.environment.checkedAt;
      records.download.otherTermsConfirmedUnchangedAt = records.environment.checkedAt;
      records.download.termsAcceptanceSha256 = sha256(JSON.stringify(records.terms));
      writeRecord(test.host, 'environment-attestation', records.environment);
      writeRecord(test.host, 'terms-acceptance', records.terms);
      writeRecord(test.host, 'download-authorization', records.download);
      test.clock.now = now;
      expect(await run('fetch', test.host)).toEqual({ result: 'refused', code });
      expect(test.requests).toHaveLength(0);
    }
  });

  it('checks again after the reservation is durable, and charges it no bytes', async () => {
    const test = setup();
    const { append } = Ledger.prototype;
    vi.spyOn(Ledger.prototype, 'append').mockImplementation(function (this: Ledger, body) {
      const seq = append.call(this, body);
      if (body.type === 'RESERVE') test.clock.now += 73 * HOURS;
      return seq;
    });
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'EXPIRED' });
    vi.mocked(Ledger.prototype.append).mockRestore();
    expect(test.requests).toHaveLength(0);
    expect(new Ledger(test.host, NONCE).used()).toEqual({ requests: 1, bytes: 0 });
    expect(spent(test)).toMatchObject({ code: 'EXPIRED' });
  });

  const expiresIn = (test: Test, ms: number) =>
    writeRecord(test.host, 'download-authorization', {
      ...test.records.download,
      expiresAt: new Date(test.clock.now + ms).toISOString(),
    });

  it('checks again after waiting to retry', async () => {
    const test = setup();
    expiresIn(test, 4_000);
    const count = intercept(test.host, TERMS.url, () => new Response(null, { status: 500 }));
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'EXPIRED' });
    expect(count()).toBe(1);
  });

  it('gives a request no longer than the time left', async () => {
    const test = setup();
    expiresIn(test, 1_000);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    intercept(test.host, TERMS.url, () => new Response(null, { status: 403 }));
    await run('fetch', test.host);
    expect(timer.mock.calls.map(([, ms]) => ms)).toEqual([1_000]);
  });

  it('stops after an hour and may resume', async () => {
    const test = setup();
    intercept(test.host, TERMS.url, () => {
      test.clock.now += LIMITS.runMs;
      return null;
    });
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'RUN_TIME_LIMIT' });
    expect(spent(test)).toBeUndefined();
  });

  it('stops when the clock runs backwards', async () => {
    const test = setup();
    intercept(test.host, TERMS.url, () => {
      test.clock.now -= 1_000;
      return null;
    });
    expect(await run('fetch', test.host)).toEqual({ result: 'refused', code: 'CLOCK_REGRESSED' });
  });
});

describe('T19 HEAD-only upstream check', () => {
  const HEAD_NONCE = sha256('synthetic head nonce');
  /** A sealed acquisition record without 799 requests: the check reads nothing else. */
  type Manifest = { files: { zip: Stored; sidecar: Stored }[]; [field: string]: unknown };
  type Stored = Record<string, unknown>;
  function sealed(change: (manifest: Manifest) => void = () => {}) {
    const test = setup();
    const files = archive.plan.files.map((file) => {
      const of = (key: string) => {
        const body = archive.bodies.get(key)!;
        const reply = response(body);
        return {
          key,
          url: ORIGIN + key,
          bytes: body.length,
          sha256: sha256(body),
          etag: reply.headers.get('etag')!.slice(1, -1),
          lastModified: reply.headers.get('last-modified')!,
          retrievedAt: 0,
        };
      };
      const key = `${file.key}.CHECKSUM`;
      const text = archive.bodies.get(key)!.toString('latin1');
      return { zip: of(file.key), sidecar: { ...of(key), text } };
    });
    const manifest: Manifest = {
      schemaVersion: 'b4-acquisition-manifest-v1',
      datasetId: 'synthetic',
      planSha256: archive.plan.sha256,
      files,
    };
    change(manifest);
    const text = canonical(manifest);
    const id = sha256(text);
    const folder = path.join(test.host.vaultDir, 'acquisitions');
    fs.mkdirSync(folder, { mode: 0o700 });
    fs.writeFileSync(path.join(folder, `${id}.json`), text, { mode: 0o600 });
    writeRecord(test.host, 'upstream-check-authorization', test.records.upstream(id));
    return { ...test, id };
  }
  const ledger = (host: CliHost) => new Ledger(host, HEAD_NONCE);

  it('sends 798 HEAD requests, reserves no bytes and reports no change', async () => {
    const test = sealed();
    expect(await run('check-upstream', test.host)).toMatchObject({
      result: 'ok',
      overall: 'UNCHANGED',
      stopped: null,
      counts: { METADATA_UNCHANGED: 798 },
    });
    expect(test.requests).toHaveLength(798);
    expect(test.requests.every(({ method }) => method === 'HEAD')).toBe(true);
    expect(ledger(test.host).used()).toEqual({ requests: 798, bytes: 0 });
    const reserved = ledger(test.host).entries.flatMap((e) =>
      e.type === 'RESERVE' ? [e.bytes] : [],
    );
    expect(new Set(reserved)).toEqual(new Set([0]));
    expect(await run('check-upstream', test.host)).toMatchObject({ code: 'NONCE_SPENT' });
  });

  const other = 'https://example.test/';
  it.each<[string, (manifest: Manifest) => void]>([
    ['another origin', ({ files }) => (files[0]!.zip['url'] = other + FIRST.key)],
    ['another sidecar origin', ({ files }) => (files[5]!.sidecar['url'] = `${other}x`)],
    [
      'a live API host',
      ({ files }) => (files[0]!.zip['url'] = 'https://fapi.binance.com/fapi/v1/time'),
    ],
    ['another path', ({ files }) => (files[3]!.zip['url'] = `${ORIGIN}data/spot/x.zip`)],
    ['a query', ({ files }) => (files[3]!.zip['url'] += '?x=1')],
    ['another key', ({ files }) => (files[3]!.zip['key'] += 'x')],
    ['a file twice', ({ files }) => (files[1] = files[0]!)],
    ['two files swapped', ({ files }) => files.reverse()],
    ['an extra file', ({ files }) => files.push(files[0]!)],
    ['a missing file', ({ files }) => files.pop()],
    ['no files', (manifest) => (manifest.files = [])],
    ['another size', ({ files }) => (files[0]!.zip['bytes'] = 1)],
    ['another ETag', ({ files }) => (files[0]!.sidecar['etag'] = 'f'.repeat(32))],
    [
      'another date',
      ({ files }) => (files[0]!.zip['lastModified'] = 'Wed, 03 Dec 2026 09:00:00 GMT'),
    ],
    ['another sidecar digest', ({ files }) => (files[0]!.sidecar['sha256'] = sha256('x'))],
    ['another ZIP digest', ({ files }) => (files[0]!.zip['sha256'] = sha256('x'))],
    [
      'another sidecar text',
      ({ files }) => (files[0]!.sidecar['text'] = files[1]!.sidecar['text']),
    ],
    ['another plan', (manifest) => (manifest['planSha256'] = sha256('x'))],
    ['another schema', (manifest) => (manifest['schemaVersion'] = 'x')],
  ])('F3 sends nothing for a stored acquisition with %s', async (_, change) => {
    const test = sealed((manifest) => void change(manifest));
    const output = await run('check-upstream', test.host);
    expect(test.requests).toHaveLength(0);
    expect(output.result).toBe('refused');
    expect(output['code']).toMatch(/^(ACQUISITION_MISMATCH|SIDECAR_INVALID)$/);
    // The nonce is untouched, so a correct record can still use it.
    expect(fs.existsSync(path.join(test.host.controlDir, 'nonces'))).toBe(false);
  });

  it('F1 cannot be restarted after a block, even if SPENT was never written', async () => {
    const test = sealed();
    counted(test, SIDECAR_URL, () => new Response(null, { status: 451 }));
    crashBefore('SPENT');
    await run('check-upstream', test.host);
    afterCrash();
    recoverLock(test.host);
    expect(await run('check-upstream', test.host)).toMatchObject({ code: 'NONCE_SPENT' });
    expect(test.requests).toHaveLength(1);
  });

  it('reads 404 and 410 as missing, without a retry, and goes on', async () => {
    const test = sealed();
    const a = intercept(test.host, SIDECAR_URL, () => new Response(null, { status: 404 }));
    const b = intercept(test.host, ZIP_URL, () => new Response(null, { status: 410 }));
    expect(await run('check-upstream', test.host)).toMatchObject({
      overall: 'NOT_UNCHANGED',
      stopped: null,
      counts: { MISSING: 2, METADATA_UNCHANGED: 796 },
    });
    expect([a(), b()]).toEqual([1, 1]);
  });

  it('reports a changed size, ETag or date, and an absent one as indeterminate', async () => {
    const test = sealed();
    const headers = (change: Record<string, string>) => () =>
      new Response(null, {
        headers: { ...Object.fromEntries(response(bodyOf(ZIP_URL)).headers), ...change },
      });
    const urls = archive.plan.files.slice(1, 4).map((file) => ORIGIN + file.key);
    intercept(test.host, ZIP_URL, headers({ 'content-length': '1' }));
    intercept(test.host, urls[0]!, headers({}));
    intercept(test.host, urls[1]!, () => {
      const same = Object.fromEntries(response(bodyOf(urls[1]!)).headers);
      return new Response(null, {
        headers: { ...same, 'last-modified': 'Wed, 03 Dec 2026 09:00:00 GMT' },
      });
    });
    intercept(test.host, urls[2]!, () => new Response(null));
    expect(await run('check-upstream', test.host)).toMatchObject({
      counts: { METADATA_CHANGED: 3, INDETERMINATE: 1, METADATA_UNCHANGED: 794 },
    });
  });

  it.each([403, 418, 429, 451, 302])(
    'stops at once on %i, without calling it missing',
    async (status) => {
      const test = sealed();
      const count = intercept(test.host, SIDECAR_URL, () => new Response(null, { status }));
      expect(await run('check-upstream', test.host)).toMatchObject({
        overall: 'NOT_UNCHANGED',
        stopped: status === 302 ? 'UNEXPECTED_STATUS' : 'BLOCKED',
        counts: { INDETERMINATE: 1, NOT_CHECKED: 797 },
      });
      expect(count()).toBe(1);
      expect(await run('check-upstream', test.host)).toMatchObject({ code: 'NONCE_SPENT' });
    },
  );

  it('retries a server error once per file and 40 times in all', async () => {
    const test = sealed();
    const original = test.host.fetch;
    const failing = new Set(archive.plan.files.slice(0, 50).map((file) => ORIGIN + file.key));
    test.host.fetch = async (input, init) =>
      failing.has(String(input))
        ? (test.requests.push({ method: 'HEAD', url: String(input) }),
          new Response(null, { status: 500 }))
        : original(input, init);
    expect(await run('check-upstream', test.host)).toMatchObject({
      stopped: null,
      counts: { INDETERMINATE: 50, METADATA_UNCHANGED: 748 },
    });
    expect(test.requests).toHaveLength(838);
    expect(ledger(test.host).used()).toEqual({ requests: 838, bytes: 0 });
  });

  it('stops on any delivered body byte', async () => {
    const test = sealed();
    intercept(test.host, SIDECAR_URL, () => stream([Buffer.from('x')], {}));
    expect(await run('check-upstream', test.host)).toMatchObject({ stopped: 'BODY_ON_HEAD' });
    expect(ledger(test.host).entries.find((e) => e.type === 'SETTLE')).toMatchObject({
      delivered: 1,
    });
  });

  it('accepts neither authorization in place of the other, nor a resumed check', async () => {
    const test = sealed();
    const { records, host, id } = test;
    writeRecord(host, 'upstream-check-authorization', records.download);
    expect(await run('check-upstream', host)).toMatchObject({ code: 'RECORD_INVALID' });
    writeRecord(host, 'download-authorization', records.upstream(id));
    expect(await run('fetch', host)).toMatchObject({ code: 'RECORD_INVALID' });
    expect(test.requests).toHaveLength(0);
    writeRecord(host, 'upstream-check-authorization', records.upstream(id));
    host.fetch = async () => {
      vi.spyOn(fs, 'linkSync').mockImplementation(() => {
        throw new Error('crash');
      });
      return new Response(null);
    };
    await run('check-upstream', host);
    vi.mocked(fs.linkSync).mockRestore();
    expect(await run('check-upstream', host)).toMatchObject({ code: 'UNRECONCILED' });

    const between = sealed();
    between.host.sleep = () => Promise.reject(new Error('crash'));
    await run('check-upstream', between.host);
    expect(await run('check-upstream', between.host)).toMatchObject({ code: 'NOT_RESUMABLE' });
    expect(between.requests).toHaveLength(1);
  });
});

describe('T32 T18 a crash at every write', () => {
  const MUTATORS = ['fsyncSync', 'writeFileSync', 'linkSync', 'renameSync', 'unlinkSync'] as const;

  it('leaves a ledger that opens and never undercounts what was sent', async () => {
    // The first 90 mutating calls cover opening the ledger, the nonce, the terms and two sidecars.
    for (let point = 1; point <= 90; point++) {
      const test = setup();
      vi.restoreAllMocks();
      let calls = 0;
      for (const name of MUTATORS) {
        const original = fs[name] as (...args: unknown[]) => unknown;
        vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
          if (++calls >= point) throw new Error('crash');
          return name === 'fsyncSync' ? undefined : original(...args);
        }) as never);
      }
      expect(await run('fetch', test.host)).toEqual({ result: 'failed', code: 'INTERNAL' });
      vi.restoreAllMocks();
      vi.spyOn(fs, 'fsyncSync').mockImplementation(() => undefined);
      if (fs.existsSync(path.join(test.host.controlDir, 'acquire.lock'))) recoverLock(test.host);
      const delivered = test.requests.reduce(
        (sum, { url }) => sum + (url === TERMS.url ? TERMS.bytes : bodyOf(url).length),
        0,
      );
      const ledger = new Ledger(test.host, NONCE);
      const used = ledger.used();
      const stopped = ledger.stopped();
      expect(used.requests).toBeGreaterThanOrEqual(test.requests.length);
      expect(used.bytes).toBeGreaterThanOrEqual(delivered);
      // The run goes on from there, unless a reply may have been lost.
      stopAfterFirstZip(test);
      if (stopped || point % 15 === 0)
        expect(await run('fetch', test.host)).toMatchObject({ code: stopped ?? 'BLOCKED' });
    }
  });
});
