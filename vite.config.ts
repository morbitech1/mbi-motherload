import { defineConfig } from 'vitest/config';
import { Spread } from './tests/spread.ts';

// Goes into index.html, for the reports that players send. GitHub gives the commit when it builds the game.
process.env['VITE_COMMIT'] ??= 'local';

export default defineConfig({
  base: './',
  server: { port: 5178, strictPort: true },
  test: {
    // Some tests play whole trips. They take about a second, but far longer while the computer is busy.
    testTimeout: 30_000,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    sequence: { sequencer: Spread },
  },
});
