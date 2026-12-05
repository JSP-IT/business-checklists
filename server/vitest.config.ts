import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    // Dates and times follow the server time zone; fix it so results do not depend on the machine.
    env: { TZ: 'Europe/Helsinki' },
  },
});
