import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    // The first run may need to download a MongoDB binary.
    hookTimeout: 600_000,
  },
});
