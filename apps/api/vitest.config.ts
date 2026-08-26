import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/helpers/setup-env.ts'],
    globalSetup: ['tests/helpers/global-setup.ts'],
    /**
     * Integration tests share one Postgres database, so test files must not run
     * against it at the same time.
     *
     * Vitest 4 removed `poolOptions`; `fileParallelism` is the top-level
     * replacement and says the intent directly rather than through a worker
     * count.
     */
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/openapi/**', 'src/server.ts'],
    },
  },
});
