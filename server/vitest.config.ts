import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Each test signs users in with real scrypt hashing, which can be slow on a busy machine or CI runner.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // Dates and times follow the server time zone; fix it so results do not depend on the machine.
    env: { TZ: 'Europe/Helsinki' },
  },
});
