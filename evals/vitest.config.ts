import { defineConfig } from 'vitest/config';

// Separate config so `npm test` never calls the real model; `npm run evals` does.
export default defineConfig({
  test: { include: ['evals/**/*.eval.ts'], testTimeout: 15 * 60_000 },
});
