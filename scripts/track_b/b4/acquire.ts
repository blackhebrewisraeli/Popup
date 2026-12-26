import { checkBody, getObject, putObject, readSidecar, readZip, vaultBytes } from './archive.ts';
import type { Authorization, Host, Ledger } from './control.ts';
import { LIMITS, Refusal, TERMS, sameInstant, sha256, sidecarTarget, zipTarget } from './plan.ts';
import type { Plan, Target } from './plan.ts';

// The only module that sends requests, and only through the injected `host.fetch`.

type Context = {
  host: Host;
  ledger: Ledger;
  authorization: Authorization;
  startedAt: number;
  lastRequestAt: number;
};
type Reply = {
  status: number;
  body: Buffer;
  etag: string | null;
  lastModified: string | null;
  length: number | null;
};
/** A refusal after which the nonce can never be used again. Its settlement says so durably. */
class Stop extends Refusal {}
/** A failure that may be retried. */
class Transient extends Refusal {}

export const context = (host: Host, ledger: Ledger, authorization: Authorization): Context => ({
  host,
  ledger,
  authorization,
  startedAt: host.now(),
  lastRequestAt: -Infinity,
});

function checkTime({ host, authorization, startedAt }: Context) {
  const now = host.now();
  if (now < authorization.notBefore) throw new Refusal('NOT_YET_VALID');
  if (now >= authorization.expiresAt) throw new Stop('EXPIRED');
  if (now - startedAt >= LIMITS.runMs) throw new Refusal('RUN_TIME_LIMIT');
}

/** Reads to the real end of the body, checking both limits on every chunk. */
async function readBody(
  response: Response,
  limits: { file: number; budget: number },
  aborted: Promise<never>,
  delivered: (total: number) => void,
) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) return Buffer.concat(chunks);
      total += value.length;
      delivered(total);
      if (total > limits.budget) throw new Stop('BYTE_CAP');
      if (total > limits.file) throw new Stop('BODY_TOO_LONG');
      chunks.push(value);
    }
  } finally {
    // Not awaited: a peer that ignores the cancellation must not hold the run.
    reader.cancel().catch(() => undefined);
  }
}

const header = (response: Response, name: string) => response.headers.get(name);
const wholeNumber = (value: string | null) =>
  value !== null && /^\d{1,12}$/.test(value) ? Number(value) : null;

async function send(
  ctx: Context,
  method: 'GET' | 'HEAD',
  url: string,
  limits: { file: number; budget: number },
  exact: boolean,
  delivered: (total: number) => void,
): Promise<Reply> {
  const { host, authorization } = ctx;
  const controller = new AbortController();
  const allowed = Math.min(LIMITS.requestMs, authorization.expiresAt - host.now());
  let timer: NodeJS.Timeout | undefined;
  const aborted = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Transient('TIMEOUT'));
    }, allowed);
  });
  aborted.catch(() => undefined);
  try {
    const response = await Promise.race([
      host.fetch(url, {
        method,
        redirect: 'manual',
        credentials: 'omit',
        headers: { 'accept-encoding': 'identity' },
        signal: controller.signal,
      }),
      aborted,
    ]);
    const { status } = response;
    const reply = {
      status,
      body: Buffer.alloc(0),
      etag: header(response, 'etag')?.replace(/^"([0-9a-f]{32})"$/, '$1') ?? null,
      lastModified: header(response, 'last-modified'),
      length: wholeNumber(header(response, 'content-length')),
    };
    if (response.redirected || (response.url !== '' && response.url !== url))
      throw new Stop('UNEXPECTED_STATUS');
    if (method === 'HEAD') {
      await readBody(response, { file: 0, budget: 0 }, aborted, delivered).catch((error) => {
        throw error instanceof Stop ? new Stop('BODY_ON_HEAD') : error;
      });
      return reply;
    }
    if (status >= 500 && status <= 599) throw new Transient('SERVER_ERROR');
    if ([403, 418, 429, 451].includes(status)) throw new Stop('BLOCKED');
    if (status === 404 || status === 410) throw new Stop('UPSTREAM_CHANGED');
    if (status !== 200) throw new Stop('UNEXPECTED_STATUS');
    const encoding = header(response, 'content-encoding');
    if (encoding !== null && encoding !== 'identity') throw new Stop('CONTENT_ENCODING');
    if (exact && reply.length !== limits.file) throw new Stop('UPSTREAM_CHANGED');
    const body = await readBody(response, limits, aborted, delivered);
    if (exact && body.length !== limits.file) throw new Transient('BODY_TOO_SHORT');
    return { ...reply, body };
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Transient('CONNECTION');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * One request: reserved durably, sent, then settled durably. `accept` runs before the settlement, so
 * a request counts as OK only once its content is checked and stored.
 */
async function attempt(
  ctx: Context,
  method: 'GET' | 'HEAD',
  target: { key: string; url: string; expected: number; maximum: number; exact: boolean },
  accept: (reply: Reply) => string | null,
): Promise<Reply> {
  const { host, ledger, authorization } = ctx;
  const wait = LIMITS.gapMs - (host.now() - ctx.lastRequestAt);
  if (wait > 0) await host.sleep(wait);
  checkTime(ctx);
  // HEAD reserves a request and no bytes: its Content-Length describes the file, not a transfer.
  const reserved = method === 'HEAD' ? 0 : target.expected + LIMITS.reserveExtraBytes;
  const used = ledger.used();
  if (used.requests + 1 > authorization.maxRequests) throw new Refusal('REQUEST_CAP');
  if (used.bytes + reserved > authorization.maxBodyBytes) throw new Refusal('BYTE_CAP');
  const reserve = ledger.append({ type: 'RESERVE', key: target.key, method, bytes: reserved });
  let delivered = 0;
  let digest: string | null = null;
  const settle = (outcome: 'OK' | 'FAILED' | 'NOT_SENT', reply?: Reply, error?: unknown) =>
    ledger.append({
      type: 'SETTLE',
      reserve,
      outcome,
      code:
        reply && !error ? String(reply.status) : error instanceof Refusal ? error.code : 'INTERNAL',
      terminal: error instanceof Stop,
      delivered,
      sha256: outcome === 'OK' ? digest : null,
      etag: reply?.etag ?? null,
      lastModified: reply?.lastModified ?? null,
    });
  try {
    checkTime(ctx);
  } catch (error) {
    settle('NOT_SENT', undefined, error);
    throw error;
  }
  ctx.lastRequestAt = host.now();
  let reply: Reply | undefined;
  try {
    const limits = { file: target.maximum, budget: authorization.maxBodyBytes - used.bytes };
    reply = await send(ctx, method, target.url, limits, target.exact, (total) => {
      delivered = total;
    });
    digest = accept(reply);
  } catch (error) {
    settle('FAILED', reply, error);
    throw error;
  }
  settle('OK', reply);
  return reply;
}

/** Retries transient failures within both limits; a stop spends the nonce. */
async function withRetries(
  ctx: Context,
  key: string,
  limits: { perFile: number; total: number },
  run: () => Promise<Reply>,
) {
  const { ledger } = ctx;
  const exhausted = () =>
    ledger.attempts(key) >= limits.perFile ||
    (ledger.attempts(key) > 0 && ledger.retries() >= limits.total);
  for (;;) {
    if (exhausted()) throw new Refusal('RETRIES_EXHAUSTED');
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof Transient)) {
        if (error instanceof Stop) ledger.append({ type: 'SPENT', code: error.code });
        throw error;
      }
      if (exhausted()) throw new Refusal('RETRIES_EXHAUSTED');
      await ctx.host.sleep(ledger.attempts(key) === 1 ? 5_000 : 30_000);
    }
  }
}

/** Content that differs from the plan ends the authorization. */
const orStop = <T>(check: () => T): T => {
  try {
    return check();
  } catch (error) {
    throw error instanceof Refusal ? new Stop(error.code) : error;
  }
};

const GET_LIMITS = { perFile: LIMITS.attemptsPerFile, total: LIMITS.retries };
const HEAD_LIMITS = { perFile: LIMITS.headAttemptsPerFile, total: LIMITS.headRetries };

export async function download(ctx: Context, plan: Plan) {
  const { host, ledger } = ctx;
  let stored = vaultBytes(host.vaultDir);
  const get = (target: Target, check: (body: Buffer) => void) =>
    withRetries(ctx, target.key, GET_LIMITS, () =>
      attempt(
        ctx,
        'GET',
        { ...target, expected: target.bytes, maximum: target.bytes, exact: true },
        ({ body, etag, lastModified }) => {
          orStop(() => {
            if (
              etag !== target.etag ||
              lastModified === null ||
              !sameInstant(lastModified, target.lastModified)
            )
              throw new Refusal('UPSTREAM_CHANGED');
            checkBody(body, target);
            check(body);
          });
          if (stored + body.length > LIMITS.vaultBytes) throw new Refusal('VAULT_FULL');
          stored += body.length;
          return putObject(host, body);
        },
      ),
    );

  if (!ledger.completed().has('TERMS'))
    await withRetries(ctx, 'TERMS', GET_LIMITS, () =>
      attempt(
        ctx,
        'GET',
        {
          key: 'TERMS',
          url: TERMS.url,
          expected: TERMS.bytes,
          maximum: TERMS.maxBytes,
          exact: false,
        },
        ({ body }) => {
          if (sha256(body) !== TERMS.sha256) throw new Stop('TERMS_CHANGED');
          return TERMS.sha256;
        },
      ),
    );

  for (const file of plan.files) {
    const target = sidecarTarget(file);
    if (!ledger.completed().has(target.key))
      await get(target, (body) => void readSidecar(body, file));
  }
  // The stated digests, reread from the vault, so a resumed run checks the same thing.
  const stated = new Map<string, string>();
  const done = ledger.completed();
  for (const file of plan.files) {
    const digest = done.get(sidecarTarget(file).key)!.sha256!;
    stated.set(file.key, readSidecar(getObject(host, digest), file));
  }
  if (new Set(stated.values()).size !== plan.files.length) {
    ledger.append({ type: 'SPENT', code: 'SIDECAR_INVALID' });
    throw new Refusal('SIDECAR_INVALID');
  }
  for (const file of plan.files) {
    if (done.has(file.key)) continue;
    await get(zipTarget(file), (body) => {
      if (sha256(body) !== stated.get(file.key)) throw new Refusal('DIGEST_MISMATCH');
      readZip(body, file.member);
    });
  }
  return ledger.used();
}

export type HeadResult =
  'METADATA_UNCHANGED' | 'METADATA_CHANGED' | 'MISSING' | 'INDETERMINATE' | 'NOT_CHECKED';

/**
 * HEAD only. Addresses and expected metadata come from the pinned plan alone; the stored acquisition
 * must already have been found equal to it. It never changes the dataset.
 */
export async function checkUpstream(ctx: Context, plan: Plan) {
  const { ledger } = ctx;
  // Results live in memory only, so an interrupted check is not resumed.
  if (ledger.used().requests > 0) throw new Refusal('NOT_RESUMABLE');
  const files = plan.files.flatMap((file) => [sidecarTarget(file), zipTarget(file)]);
  const results: Record<string, HeadResult> = Object.fromEntries(
    files.map((file) => [file.key, 'NOT_CHECKED']),
  );
  let stopped: string | null = null;
  for (const file of files) {
    results[file.key] = 'INDETERMINATE';
    try {
      const reply = await withRetries(ctx, file.key, HEAD_LIMITS, () =>
        attempt(
          ctx,
          'HEAD',
          { key: file.key, url: file.url, expected: 0, maximum: 0, exact: false },
          ({ status }) => {
            if (status >= 500 && status <= 599) throw new Transient('SERVER_ERROR');
            if ([403, 418, 429, 451].includes(status)) throw new Stop('BLOCKED');
            if (![200, 404, 410].includes(status)) throw new Stop('UNEXPECTED_STATUS');
            return null;
          },
        ),
      );
      if (reply.status !== 200) results[file.key] = 'MISSING';
      else if (reply.etag && reply.lastModified && reply.length !== null)
        results[file.key] =
          reply.length === file.bytes &&
          reply.etag === file.etag &&
          sameInstant(reply.lastModified, file.lastModified)
            ? 'METADATA_UNCHANGED'
            : 'METADATA_CHANGED';
    } catch (error) {
      if (error instanceof Refusal && error.code === 'RETRIES_EXHAUSTED') continue;
      if (!(error instanceof Stop)) throw error;
      stopped = error.code;
      break;
    }
  }
  if (!stopped) ledger.append({ type: 'SPENT', code: 'COMPLETE' });
  const all = Object.values(results);
  return {
    overall: all.every((result) => result === 'METADATA_UNCHANGED') ? 'UNCHANGED' : 'NOT_UNCHANGED',
    stopped,
    results,
  };
}
