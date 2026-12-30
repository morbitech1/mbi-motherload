import { basename } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * How many seconds the slowest test files take on GitHub. The log of a run says it for each file. A number that is not
 * right only makes the checks take longer, because every file runs on one of the machines anyway.
 */
export const SECONDS: Readonly<Record<string, number>> = {
  'listener-tricks': 138, 'listener-fair': 105, keeper: 84, 'understudy-fair': 74, arrows: 65, steer: 58,
  listener: 57, 'vise-fair': 56, moving: 53, levels: 37, understudy: 27, feedback: 27, 'slam-page': 24,
  saving: 23, resume: 21, gear: 21, town: 21, 'flip-page': 20, touch: 18, 'test-save': 18, vise: 17,
  'shield-page': 14, 'achievement-board': 14, charges: 13, winning: 13, choir: 13, 'understudy-page': 13,
  transfer: 12, board: 12, shield: 11, warnings: 11,
};
/** For all the others. */
const USUAL = 3;

const nameOf = (path: string): string => basename(path, '.test.ts');
export const secondsOf = (path: string): number => SECONDS[nameOf(path)] ?? USUAL;

/** The slowest first. Files that take as long go by name, so every machine comes to the same order. */
export const slowestFirst = (a: string, b: string): number => secondsOf(b) - secondsOf(a) || (nameOf(a) < nameOf(b) ? -1 : 1);

/** Divides the files over the machines, so that these take about as long as each other. Each file goes where the least is so far. */
export function spread(paths: readonly string[], count: number): string[][] {
  const machines = Array.from({ length: count }, () => ({ seconds: 0, paths: new Array<string>() }));
  for (const path of [...paths].sort(slowestFirst)) {
    const next = machines.reduce((least, machine) => (machine.seconds < least.seconds ? machine : least));
    next.seconds += secondsOf(path);
    next.paths.push(path);
  }
  return machines.map((machine) => machine.paths);
}

/** Vitest gives each machine the same number of files, and starts with the longest text. Both leave some machines waiting for the others. */
export class Spread extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config;
    if (!shard) return files;
    const mine = new Set(spread(files.map(({ moduleId }) => moduleId), shard.count)[shard.index - 1]);
    return files.filter(({ moduleId }) => mine.has(moduleId));
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) => slowestFirst(a.moduleId, b.moduleId));
  }
}
