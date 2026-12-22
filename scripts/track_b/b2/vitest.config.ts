import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: '.b2-cache',
  test: {
    environment: 'node',
    include: ['scripts/track_b/b2/*.test.ts'],
    setupFiles: ['scripts/track_b/b2/offline.setup.ts'],
  },
});
