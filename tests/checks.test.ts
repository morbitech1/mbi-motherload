import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../vite.config';
import { SECONDS, secondsOf, slowestFirst, Spread, spread } from './spread';
import { push, runJob, workflow } from './workflow';

const paths = readdirSync(import.meta.dirname).filter((name) => name.endsWith('.test.ts')).map((name) => `C:/game/tests/${name}`);
const secondsIn = (part: readonly string[]): number => part.reduce((sum, path) => sum + secondsOf(path), 0);

describe('the tests on several machines', () => {
  it('all run, each on one of them', () => {
    for (const count of [1, 2, 3, 4, 7]) {
      const parts = spread(paths, count);
      expect(parts).toHaveLength(count);
      expect(parts.flat().sort()).toEqual([...paths].sort());
    }
  });

  it('go to the same machines whatever order the files come in, because each machine works that out on its own', () => {
    expect(spread([...paths].reverse(), 4)).toEqual(spread(paths, 4));
  });

  it('take about as long on each of the four, and no file alone takes longer than its share', () => {
    const times = spread(paths, 4).map(secondsIn);
    expect(Math.max(...times)).toBeLessThan(Math.min(...times) * 1.05);
    // A machine has two processors, so a file with more than half of the time of its part would keep one of them waiting.
    expect(Math.max(...paths.map(secondsOf))).toBeLessThan(Math.min(...times) / 2);
  });

  it('start with the slowest file, so none of these comes last and alone', () => {
    const [first, second] = [...paths].sort(slowestFirst);
    expect([first, second].map((path) => secondsOf(path!))).toEqual(Object.values(SECONDS).sort((a, b) => b - a).slice(0, 2));
  });

  it('have a time only for files that exist', () => {
    const names = paths.map((path) => path.replace(/^.*\/(.*)\.test\.ts$/, '$1'));
    expect(Object.keys(SECONDS).filter((name) => !names.includes(name))).toEqual([]);
  });

  it('are divided by these rules, also on GitHub', () => {
    expect(config).toMatchObject({ test: { sequence: { sequencer: Spread } } });
    const parts = workflow.jobs['tests']?.strategy?.matrix['part'] ?? [];
    expect(parts).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`));
    expect(parts).toHaveLength(4);
    for (const part of parts) {
      const { log } = runJob('tests', push('a'), 'npm() { echo "npm $*"; }', 'token', { matrix: { part } });
      expect(log).toContain(`npm test -- --maxWorkers=100% --shard=${part}\n`);
    }
    // One failure does not stop the others.
    expect(workflow.jobs['tests']?.strategy?.['fail-fast']).toBe('false');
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
