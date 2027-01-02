import { RIG, WORLD } from '../src/config';
import { PART_OF, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import { BOARD, fieldRows, type FieldKind, type JobId } from '../src/data/jobs';
import type { PartId } from '../src/data/parts';
import { newAugments } from '../src/sim/augments';
import { acceptJob, collectJob, jobsPaid } from '../src/sim/board';
import type { Choir } from '../src/sim/choir';
import { step } from '../src/sim/game';
import type { GearJob } from '../src/sim/gear';
import { findJob, idOf, loadsOf, type Job } from '../src/sim/jobs';
import { hurtKeeper as hurt, type Keeper } from '../src/sim/keeper';
import type { Listener } from '../src/sim/listener';
import type { SaveStore } from '../src/sim/save';
import { createGame, NO_INPUT, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import type { Understudy } from '../src/sim/understudy';
import type { Vise } from '../src/sim/vise';
import { setCell } from '../src/sim/world';

export const DT = 1 / 120;

/** The number of a boss when it comes for the first time, or for a later time. */
export const bossAt = (kind: BossKind, round = 0): number => round * BOSS_KINDS.length + BOSS_KINDS.indexOf(kind);

/** Runs the game and returns every event it produced. */
export function run(g: Game, seconds: number, input: Partial<Controls> = {}): GameEvent[] {
  const controls = { ...NO_INPUT, ...input };
  const seen: GameEvent[] = [];
  for (let t = 0; t < seconds; t += DT) {
    step(g, controls, DT);
    seen.push(...g.events.splice(0));
  }
  return seen;
}

/** Steps until something is so, and says how long that took. A rule that broke fails the test, and does not hang it. */
export function until(g: Game, isSo: () => boolean, input: Partial<Controls> = {}, limit = 60): number {
  let t = 0;
  while (!isSo()) {
    if (t > limit) throw new Error('it never came to that');
    step(g, { ...NO_INPUT, ...input }, DT);
    t += DT;
  }
  return t;
}

/**
 * Rolls the dice of a new run as far as its first board once did. That one made ten rolls, and now it makes one. So the bosses
 * in these tests go on with the fights that the tests were written for.
 */
export function rollOn(g: Game): Game {
  for (let i = 1; i < 10; i++) g.rng();
  return g;
}

/** A game whose ground is plain soil, so tests control every special cell. */
export function plainGame(seed = 1, bossNumber = 0): Game {
  const g = rollOn(createGame(seed, undefined, bossNumber));
  for (let y = 0; y < g.world.soilRows; y++) {
    for (let x = 0; x < g.world.width; x++) setCell(g.world, x, y, CELL.soil);
  }
  return g;
}

/** Opens one cell and stands the rig in it. */
export function putInCell(g: Game, x: number, y: number): void {
  setCell(g.world, x, y, CELL.empty);
  Object.assign(g.rig, { x: x + 0.5, y: y + 1 - RIG.halfHeight, vx: 0, vy: 0, grounded: true });
}

export interface TestStore extends SaveStore { readonly data: Map<string, string>; full: boolean }
/** Stands in for localStorage. Set `full` to make it refuse everything. */
export function makeStore(): TestStore {
  const data = new Map<string, string>();
  return {
    data, full: false,
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) { if (this.full) throw new Error('storage is full'); data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

type JobOf<K extends Job['kind']> = Extract<Job, { kind: K }>;
const TAKEN = { pay: 100, accepted: true, paid: false } as const;

/** A job that the driver has taken. */
export const deliveryJob = (job: Partial<JobOf<'delivery'>> = {}): JobOf<'delivery'> =>
  ({ ...TAKEN, kind: 'delivery', ore: 0, units: 5, second: null, place: null, found: [0, 0], ...job });
export const surveyJob = (at: readonly (readonly [x: number, row: number])[], job: Partial<JobOf<'survey'>> = {}): JobOf<'survey'> =>
  ({ ...TAKEN, kind: 'survey', shape: 'line', markers: at.map(([x, row]) => ({ x, row, reached: false })), ...job });
export const galleryJob = (fromRow: number, job: Partial<JobOf<'gallery'>> = {}): JobOf<'gallery'> =>
  ({ ...TAKEN, kind: 'gallery', fromRow, tiles: 9, dug: 0, width: 9, columns: [], ...job });
export const gearJob = (part: PartId, job: Partial<GearJob> = {}): GearJob =>
  ({ ...TAKEN, kind: 'gear', part, count: 0, ready: false, times: [], from: 0, ...job });

/** Puts these jobs on the board, and nothing else. */
export function setJobs(g: Game, ...jobs: readonly Job[]): void { g.jobs.splice(0, g.jobs.length, ...jobs); }

/** A job for a part, for a test that wants to know what counts for it. The other jobs stay. */
export function counterFor(g: Game, part: PartId, tier: number): GearJob {
  g.jobTier = tier;
  const job = gearJob(part);
  g.jobs.push(job);
  return job;
}

/** The offer of some kind, or for some part of the rig. Without one, it takes the place of an offer that nobody has taken. */
export function offerOf<K extends FieldKind>(g: Game, id: K): JobOf<K>;
export function offerOf(g: Game, id: PartId): GearJob;
export function offerOf(g: Game, id: JobId): Job;
export function offerOf(g: Game, id: JobId): Job {
  const job = findJob(g, id);
  if (job) return job;
  const open = { accepted: false };
  const row = fieldRows(g.jobTier)[0];
  const made = id === 'delivery' ? deliveryJob({ ...open, units: 2 }) : id === 'survey' ? surveyJob([[4, row], [14, row], [30, row]], open)
    : id === 'gallery' ? galleryJob(row, { ...open, tiles: 16, width: 8 }) : gearJob(id, open);
  const at = g.jobs.findIndex((one) => !one.accepted && !one.paid);
  if (at < 0) g.jobs.push(made);
  else g.jobs[at] = made;
  return made;
}

/** Takes an offer, as the board does. */
export function takeJob<K extends FieldKind>(g: Game, id: K): JobOf<K>;
export function takeJob(g: Game, id: PartId): GearJob;
export function takeJob(g: Game, id: JobId): Job;
export function takeJob(g: Game, id: JobId): Job {
  const job = offerOf(g, id);
  if (!acceptJob(g, id)) throw new Error(`the board does not give out ${id}`);
  return job;
}

/** Takes a job and does everything it asks for, without the work. */
export function finishJob(g: Game, job: Job): void {
  job.accepted = true;
  switch (job.kind) {
    case 'delivery':
      for (const load of loadsOf(job)) g.cargo[load.ore] = (g.cargo[load.ore] ?? 0) + load.units;
      job.found.splice(0, 2, job.units, job.second?.units ?? 0);
      return;
    case 'survey':
      for (const marker of job.markers) marker.reached = true;
      return;
    case 'gallery':
      job.dug = job.tiles;
      job.columns.push(...Array(job.width).keys());
      return;
    case 'gear':
      job.ready = true;
      return;
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

/** Finishes three jobs of this tier and collects the pay, so the board goes up to the next one. */
export function finishTier(g: Game): void {
  for (const job of g.jobs.filter((one) => !one.paid).slice(0, BOARD.most - jobsPaid(g))) {
    finishJob(g, job);
    collectJob(g, idOf(job));
  }
}

/** Turns a run into one from when a win did not end it: the Keeper has fallen, and the ending is still to come. */
export function oldWin(g: Game): Game {
  g.boss.mode = 'fallen';
  g.radioLog.push('wake', 'half', 'fall');
  g.endingDue = true;
  return g;
}

/** Puts the rig on the ground in town, and lets the game notice it. */
export function comeHome(g: Game): GameEvent[] {
  Object.assign(g.rig, { x: WORLD.spawnX, y: -RIG.halfHeight, vx: 0, vy: 0, grounded: true, action: { kind: 'free' } });
  return run(g, DT / 2);
}

export function keeperOf({ boss }: Game): Keeper {
  if (boss.kind !== 'keeper') throw new Error('this run has another boss');
  return boss;
}

export function choirOf({ boss }: Game): Choir {
  if (boss.kind !== 'choir') throw new Error('this run has another boss');
  return boss;
}

export function listenerOf({ boss }: Game): Listener {
  if (boss.kind !== 'listener') throw new Error('this run has another boss');
  return boss;
}

export function viseOf({ boss }: Game): Vise {
  if (boss.kind !== 'vise') throw new Error('this run has another boss');
  return boss;
}

export function understudyOf({ boss }: Game): Understudy {
  if (boss.kind !== 'understudy') throw new Error('this run has another boss');
  return boss;
}

export const hurtKeeper = (g: Game, amount: number): void => hurt(g, keeperOf(g), amount);

/** Puts an augment on its part, which gets this tier, counted from 1 as on the screen. The run has augments from then on. */
export function withAugment(g: Game, id: AugmentId, tier: number): Game {
  g.augments ??= newAugments();
  g.augments.fitted[PART_OF[id]] = id;
  g.upgrades[PART_OF[id]] = tier - 1;
  return g;
}
