import { defineConfig } from 'tsup';

/**
 * The API is bundled rather than emitted file-by-file so the workspace
 * `@sfs/contracts` package can stay source-only: one build step, no
 * cross-package build ordering, and a `dist/` that runs with `node dist/server.js`.
 */
export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  splitting: false,
  // Prisma's client resolves its query engine relative to node_modules at
  // runtime, so it must stay external.
  external: ['@prisma/client', '.prisma/client'],

  /**
   * Workspace packages must be inlined.
   *
   * tsup externalises everything listed under `dependencies` by default, which
   * is right for published packages and wrong for `@sfs/contracts` — it ships
   * TypeScript source, so an external import would leave `node dist/server.js`
   * trying to load a `.ts` file at runtime. Found by running the production
   * image rather than by reading the config.
   */
  noExternal: [/^@sfs\//],
});
