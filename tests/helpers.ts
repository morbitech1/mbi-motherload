import { RIG, WORLD } from '../src/config';
import { PART_OF, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import type { PartId } from '../src/data/parts';
import { newAugments } from '../src/sim/augments';
import type { Choir } from '../src/sim/choir';
import { step } from '../src/sim/game';
import type { Job } from '../src/sim/jobs';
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

/** A game whose ground is plain soil, so tests control every special cell. */
export function plainGame(seed = 1, bossNumber = 0): Game {
  const g = createGame(seed, undefined, bossNumber);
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

/** Takes a job and does everything it asks for, without the work. */
export function finishJob(g: Game, job: Job): void {
  job.accepted = true;
  switch (job.kind) {
    case 'delivery':
      for (const load of job.second ? [job, job.second] : [job]) g.cargo[load.ore] = (g.cargo[load.ore] ?? 0) + load.units;
      job.place?.found.splice(0, 2, job.units, job.second?.units ?? 0);
      return;
    case 'survey':
      for (const marker of job.markers) marker.reached = true;
      return;
    case 'gallery':
      job.dug = job.tiles;
      job.columns.push(...Array(job.width).keys());
      return;
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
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

/** Finishes the open equipment job of a part, without the work. */
export function finishGear(g: Game, id: PartId): void {
  Object.assign(g.gear[id], { count: 1e9, ready: true });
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
