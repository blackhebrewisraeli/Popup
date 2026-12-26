import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: '.b3-cache',
  test: {
    environment: 'node',
    include: ['scripts/track_b/b3/*.test.ts'],
    // The same application-level network guard as B2.
    setupFiles: ['scripts/track_b/b2/offline.setup.ts'],
  },
});
