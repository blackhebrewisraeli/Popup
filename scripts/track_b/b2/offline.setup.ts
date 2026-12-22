import { Socket } from 'node:net';
import { afterEach, beforeEach, vi } from 'vitest';

// B2 tests run offline: any test that reaches the global fetch or opens a socket fails.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('B2 tests are offline: the global fetch is disabled.');
    }),
  );
  vi.spyOn(Socket.prototype, 'connect').mockImplementation(() => {
    throw new Error('B2 tests are offline: sockets are disabled.');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
