import { applyTestEnv } from './test-env.js';

// Runs before any test module is imported, which is what lets `src/config/env.ts`
// validate against the test configuration instead of the development one.
applyTestEnv();
