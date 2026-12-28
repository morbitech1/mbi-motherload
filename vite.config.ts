import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: { port: 5178, strictPort: true },
  test: {
    // Some tests play whole trips. They take about a second, but far longer while the computer is busy.
    testTimeout: 30_000,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
