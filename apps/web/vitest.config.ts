import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * Tests for the two pieces of client logic that are genuinely intricate: the
 * API client's token handling and the upload manager's state machine.
 *
 * Deliberately not component tests. Rendering assertions on a layout that is
 * still being designed cost more to maintain than they catch, and the layout is
 * verified in a browser. What is worth testing here is the behaviour that is
 * invisible until it goes wrong in production — a refresh storm logging a user
 * out, or a cancelled upload that carries on regardless.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts'],
  },
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname) },
  },
});
