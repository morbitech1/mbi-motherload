import { readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BaseSequencer, type TestSpecification, type Vitest } from 'vitest/node';
import config from '../vite.config';
import { SECONDS, secondsOf, Spread, spread } from './spread';
import { pull, push, runJob, source, workflow } from './workflow';

const paths = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.test.ts')).map((name) => `/game/tests/${name.replaceAll('\\', '/')}`);
const secondsIn = (part: readonly string[]): number => part.reduce((sum, path) => sum + secondsOf(path), 0);

/** What Vitest asks for on one machine. It gives the files as objects, and only these parts of it count here. */
function vitestOn(shard?: { readonly index: number; readonly count: number }): { shard(files: readonly string[]): Promise<string[]>; sort(files: readonly string[]): Promise<string[]> } {
  const spreads = new Spread({ config: { shard } } as unknown as Vitest);
  const ask = async (what: 'shard' | 'sort', files: readonly string[]): Promise<string[]> =>
    (await spreads[what](files.map((moduleId) => ({ moduleId }) as TestSpecification))).map(({ moduleId }) => moduleId);
  return { shard: (files) => ask('shard', files), sort: (files) => ask('sort', files) };
}

describe('the tests on several machines', () => {
  // If a file ran on no machine, each of them would still pass, and so would the last check.
  it('all run, each on one of them', async () => {
    for (const count of [1, 2, 3, 4, 7]) {
      const parts = await Promise.all(Array.from({ length: count }, (_, i) => vitestOn({ index: i + 1, count }).shard(paths)));
      expect(parts.flat().sort()).toEqual([...paths].sort());
      expect(parts.map((part) => part.length > 0)).not.toContain(false);
    }
    expect(await vitestOn().shard(paths)).toEqual(paths);
  });

  it('go to the same machines whatever order the files come in, because each machine works that out on its own', () => {
    const twice = [...paths, '/game/tests/bosses/keeper.test.ts', '/game/tests/ui/menu.test.ts'];
    expect(spread([...twice].reverse(), 4)).toEqual(spread(twice, 4));
  });

  it('take about as long on each of the four, and no file alone takes longer than its share', () => {
    const times = spread(paths, 4).map(secondsIn);
    expect(Math.max(...times)).toBeLessThan(Math.min(...times) * 1.05);
    // A machine has two processors, so a file with more than half of the time of its part would keep one of them waiting.
    expect(Math.max(...paths.map(secondsOf))).toBeLessThan(Math.min(...times) / 2);
  });

  it('start with the slowest file, so none of these comes last and alone, and leave none out', async () => {
    const sorted = await vitestOn({ index: 1, count: 4 }).sort(paths);
    expect([...sorted].sort()).toEqual([...paths].sort());
    expect(sorted.map(secondsOf)).toEqual(paths.map(secondsOf).sort((a, b) => b - a));
    expect(secondsOf(sorted[0]!)).toBe(Math.max(...Object.values(SECONDS)));
  });

  it('keep the order of Vitest on a computer that runs all of them, which starts with what failed last', async () => {
    const own = vi.spyOn(BaseSequencer.prototype, 'sort').mockImplementation(async (files) => [...files].reverse());
    expect(await vitestOn().sort(paths)).toEqual([...paths].reverse());
    own.mockRestore();
  });

  it('have a time only for files that exist', () => {
    const names = paths.map((path) => path.replace(/^.*\/(.*)\.test\.ts$/, '$1'));
    expect(Object.keys(SECONDS).filter((name) => !names.includes(name))).toEqual([]);
  });

  it('are divided by these rules, also on GitHub', () => {
    expect(config).toMatchObject({ test: { sequence: { sequencer: Spread } } });
    const parts = workflow.jobs['tests']?.strategy?.matrix['part'] ?? [];
    expect(parts).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`));
    // One failure does not stop the others.
    expect(workflow.jobs['tests']?.strategy).toEqual({ 'fail-fast': 'false', matrix: { part: ['1/4', '2/4', '3/4', '4/4'] } });
    for (const part of parts) {
      for (const github of [push('a'), pull(16, 'opened'), pull(16, 'synchronize')]) {
        const { ok, log } = runJob('tests', github, 'npm() { echo "npm $*"; }', 'token', { matrix: { part } });
        expect([ok, log]).toEqual([true, `npm ci\nnpm test -- --maxWorkers=100% --shard=${part}\n`]);
      }
    }
  });

  it('fail their machine if one of them fails, and nothing hides that', () => {
    expect(runJob('tests', push('a'), 'npm() { [ "$1" != test ]; }', 'token', { matrix: { part: '1/4' } }).ok).toBe(false);
    expect(source).not.toContain('continue-on-error');
  });

  // Without this, a mistake that leaves out files could leave out this one too, and every check would pass.
  it('are counted where nothing is divided', () => {
    for (const github of [push('a'), pull(16, 'opened')]) {
      const build = (npm: string): ReturnType<typeof runJob> => runJob('build', github, `npm() { ${npm}; }; npx() { :; }`);
      expect(build('echo "npm $*"').log.split('\n').slice(0, 3)).toEqual(['npm ci', 'npm test -- checks', 'npm run build']);
      expect(build('[ "$1" != test ]').ok).toBe(false);
    }
  });
});

describe('the last check', () => {
  const passes = (build: string, tests: string): boolean =>
    runJob('checks', push('a'), '', 'token', { needs: { build: { result: build }, tests: { result: tests } }, always: () => true }).ok;

  it('passes only if the build and all tests did', () => {
    expect(passes('success', 'success')).toBe(true);
    for (const other of ['failure', 'cancelled', 'skipped', '']) {
      expect(passes('success', other), other).toBe(false);
      expect(passes(other, 'success'), other).toBe(false);
    }
  });

  it('waits for both, and also runs after a failure, because GitHub takes a skipped check for a passed one', () => {
    const { needs, if: condition } = workflow.jobs['checks'] ?? {};
    expect(needs).toEqual(['build', 'tests']);
    expect(condition).toContain('always()');
  });

  it('comes before everything that goes online', () => {
    for (const job of ['publish', 'preview']) {
      expect(workflow.jobs[job]?.needs).toBe('checks');
      // With one of these, the job would also run after a failed check.
      expect(workflow.jobs[job]?.if).not.toMatch(/always|failure|cancelled/);
    }
  });
});
