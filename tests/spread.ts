import { basename } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * How many seconds the slowest test files take on GitHub. The log of a run says it for each file, but some machines there
 * are nearly twice as fast as others. A number that is not right only makes the checks take longer, because every file
 * runs on one of the machines anyway.
 */
export const SECONDS: Readonly<Record<string, number>> = {
  'listener-tricks': 141, 'listener-fair': 98, keeper: 89, 'understudy-fair': 77, arrows: 66, steer: 58,
  'vise-fair': 56, moving: 52, levels: 36, listener: 34, feedback: 27, understudy: 27, 'slam-page': 23,
  saving: 21, gear: 21, town: 20, resume: 20, 'flip-page': 20, touch: 18, vise: 17, 'test-save': 17,
  charges: 14, 'shield-page': 14, 'achievement-board': 14, winning: 13, choir: 13, 'flip-bosses': 13, pitch: 13, transfer: 12,
  'understudy-page': 12, shield: 11, board: 11,
};
/** For all the others. */
const USUAL = 3;

export const secondsOf = (path: string): number => SECONDS[basename(path, '.test.ts')] ?? USUAL;

/** The slowest first. Files that take as long go by path, which no two share. So every machine comes to the same order. */
const slowestFirst = (a: string, b: string): number => secondsOf(b) - secondsOf(a) || (a < b ? -1 : 1);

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

  /** On a developer's computer, Vitest knows better: it starts with what failed last, and has its own times. */
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    if (!this.ctx.config.shard) return super.sort(files);
    return [...files].sort((a, b) => slowestFirst(a.moduleId, b.moduleId));
  }
}
