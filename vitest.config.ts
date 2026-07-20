// Vitest config: unit tests for /shared pure logic + headless WS integration tests.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'shared/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
    minWorkers: 1,
    maxWorkers: 4,
  },
});
