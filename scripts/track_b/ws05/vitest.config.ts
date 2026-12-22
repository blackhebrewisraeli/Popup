import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: '.ws05-cache',
  test: {
    environment: 'node',
    include: ['scripts/track_b/ws05/*.test.ts'],
  },
});
