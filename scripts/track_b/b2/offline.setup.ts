import dgram from 'node:dgram';
import dns from 'node:dns';
import { Socket } from 'node:net';
import { afterEach, beforeEach, vi } from 'vitest';

// Application-level network guard for every B2 test. In-process stubs make the global fetch and
// WebSocket, DNS lookups, UDP sends and TCP/TLS connects throw, so JavaScript in this process that
// tries to reach the network fails its test. It is not OS-level isolation: native code, a child
// process or a module that captured these functions before this file ran could still reach the
// network. The OS-level check is a separate sandboxed run, documented in
// docs/track-b/b2-public-rest-transport.md.
// A function, not an arrow, so that `new WebSocket(...)` reaches the throw too.
const blocked = (what: string) =>
  function blockedNetwork(): never {
    throw new Error(`B2 tests are offline: ${what} is disabled.`);
  };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(blocked('the global fetch')));
  vi.stubGlobal('WebSocket', vi.fn(blocked('WebSocket')));
  vi.spyOn(Socket.prototype, 'connect').mockImplementation(blocked('TCP and TLS connect'));
  vi.spyOn(dns, 'lookup').mockImplementation(blocked('DNS lookup'));
  vi.spyOn(dns.promises, 'lookup').mockImplementation(blocked('DNS lookup'));
  vi.spyOn(dgram.Socket.prototype, 'send').mockImplementation(blocked('UDP'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
