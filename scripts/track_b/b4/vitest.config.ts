import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: '.b4-cache',
  test: {
    environment: 'node',
    include: ['scripts/track_b/b4/*.test.ts'],
    // The same application-level network guard as B2.
    setupFiles: ['scripts/track_b/b2/offline.setup.ts'],
    testTimeout: 60_000,
  },
});
