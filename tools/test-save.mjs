import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

// Vite loads the game's own modules, so this needs no build and no copy of any rule.
const { module } = await runnerImport(fileURLToPath(new URL('./makeTestSave.ts', import.meta.url)), { configFile: false, logLevel: 'error' });
process.exitCode = await module.main(process.argv.slice(2));
