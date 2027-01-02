import type { ActiveLevel } from '../../data/augments';
import { GEAR } from '../../data/gear';
import { ORES } from '../../data/ores';
import { pick } from '../../util';
import { columnsOf, heldForDelivery, noteMined, noteThrown, takenJobs } from '../jobs';
import { hasRoom, type Controls, type Game } from '../state';
import { CELL, oreCell, tileOf } from '../tiles';
import { startTrip } from '../trip';
import { getCell, setCell, type World } from '../world';
import { onMined } from './index';
import { levelOf } from './level';
import { NO_STATE, type AugmentRules } from './rules';

/** From how many tiles away each level pulls ore. */
export const REACH = { 1: 2, 2: 4, 3: 8 } as const satisfies Readonly<Record<ActiveLevel, number>>;
/** Seconds between two pulls. One at a time, so the driver sees and hears each of them. */
const EVERY = { 1: 0.3, 2: 0.18, 3: 0.1 } as const satisfies Readonly<Record<ActiveLevel, number>>;

/** How many units of ore it pulls in a second at most, which is 0 for a rig without it. */
export function pullsPerSecond(g: Game): number {
  const level = levelOf(g, 'magnet');
  return level === 0 ? 0 : 1 / EVERY[level];
}

/** Ore that came out of this cell, and the ore that went back into it from a full bay. Both are positions in ORES. */
export interface MagnetCue { readonly x: number; readonly y: number; readonly ore: number; readonly out: number | null }
export type MagnetState = null;

const valueOf = (ore: number): number => pick(ORES, ore).value;

/** Units of an ore that stay in the bay, because a delivery needs them or because they finish the job for the bay. */
function kept(g: Game, ore: number): number {
  const { step, count, ready } = g.gear.bay;
  const goal = GEAR.bay[step]?.goal;
  const forBay = goal?.kind === 'kinds' && !ready && count >= goal.count ? goal.units : 0;
  return Math.max(heldForDelivery(g, ore), forBay);
}

/** The ores in the bay that no job needs, the cheapest one first. */
const spareIn = (g: Game): readonly number[] =>
  [...g.cargo.keys()].filter((ore) => (g.cargo[ore] ?? 0) > kept(g, ore)).sort((a, b) => valueOf(a) - valueOf(b));

/** Whether a delivery that the driver has taken still needs this ore, and counts it from this place. */
const isWanted = (g: Game, ore: number, x: number, y: number): boolean => takenJobs(g).some((job) => {
  if (job.kind !== 'delivery') return false;
  const load = [job, job.second].find((one) => one?.ore === ore);
  const [first, last] = columnsOf(job.place?.side ?? null);
  return load !== undefined && heldForDelivery(g, ore) < load.units && y >= (job.place?.fromRow ?? 0) && x >= first && x <= last;
});

/**
 * The best ore in reach, and what a full bay gives for it. What a delivery needs is better than all other ore. If two are
 * worth the same, it is the closer one. Ore that a delivery counts from this place never goes out here, or ore from
 * elsewhere would come back in as if it were from here.
 */
function bestInReach(g: Game, reach: number): MagnetCue | null {
  const { rig, world } = g;
  const [middleX, middleY] = [Math.floor(rig.x), Math.floor(rig.y)];
  const spare = hasRoom(g) ? null : spareIn(g);
  let best: MagnetCue | null = null;
  let [value, away] = [0, Infinity];
  for (let y = middleY - reach; y <= middleY + reach; y++) {
    for (let x = middleX - reach; x <= middleX + reach; x++) {
      const tile = tileOf(getCell(world, x, y));
      const far = Math.hypot(x - middleX, y - middleY);
      if (tile.kind !== 'ore' || far > reach + 0.5) continue;
      const own = isWanted(g, tile.index, x, y) ? Infinity : tile.ore.value;
      if (own < value || (own === value && far >= away)) continue;
      const out = spare?.find((one) => !isWanted(g, one, x, y)) ?? null;
      if (spare && (out === null || valueOf(out) >= own)) continue;
      best = { x, y, ore: tile.index, out };
      [value, away] = [own, far];
    }
  }
  return best;
}

/**
 * The best ore in reach of a tile, and the closest one if two are the same, or null. This leaves out the jobs. The fuel for the
 * way home asks for it hundreds of times in one look, so it only compares the codes of the cells. Better ore has a higher one.
 */
export function bestOreFrom({ cells, width, height }: World, level: ActiveLevel, fromX: number, fromY: number): Pick<MagnetCue, 'x' | 'y' | 'ore'> | null {
  const reach = REACH[level];
  const end = oreCell(ORES.length);
  let [best, away, at] = [oreCell(0), Infinity, -1];
  for (let y = Math.max(0, fromY - reach); y <= Math.min(height - 1, fromY + reach); y++) {
    const side = Math.floor(Math.sqrt((reach + 0.5) ** 2 - (y - fromY) ** 2));
    const last = y * width + Math.min(width - 1, fromX + side);
    for (let i = y * width + Math.max(0, fromX - side); i <= last; i++) {
      const code = cells[i] ?? 0;
      if (code < best || code >= end) continue;
      const far = (i - y * width - fromX) ** 2 + (y - fromY) ** 2;
      if (code > best || far < away) [best, away, at] = [code, far, i];
    }
  }
  return at < 0 ? null : { x: at % width, y: Math.floor(at / width), ore: best - oreCell(0) };
}

/**
 * Pulls one unit through the ground. The drill has not dug there, so soil closes the gap, no tile counts as dug, and the rig
 * never loses the ground under it. A full bay gives its cheapest unit for a better one, and that unit goes where the better one was.
 */
function pull(g: Game, level: ActiveLevel, _: Controls, dt: number): void {
  // In town it would fill the bay again while the driver sells.
  if (g.rig.y < 0) return;
  const beat = (time: number): number => Math.floor(time / EVERY[level]);
  if (beat(g.playTime) === beat(g.playTime - dt)) return;
  const find = bestInReach(g, REACH[level]);
  if (!find) return;
  const { x, y, ore, out } = find;
  if (out !== null) {
    g.cargo[out] = (g.cargo[out] ?? 0) - 1;
    noteThrown(g, out);
  }
  setCell(g.world, x, y, out === null ? CELL.soil : oreCell(out));
  startTrip(g);
  g.cargo[ore] = (g.cargo[ore] ?? 0) + 1;
  g.trip.mined[ore] = (g.trip.mined[ore] ?? 0) + 1;
  noteMined(g, ore, x, y);
  g.events.push({ kind: 'ore', index: ore, x: x + 0.5, y: y + 0.5 }, { kind: 'augment', id: 'magnet', cue: { x, y, ore, out } });
  onMined(g, x, y);
}

export const MAGNET_RULES: AugmentRules<MagnetState> = {
  ...NO_STATE,
  name: 'Magnet',
  blurb: 'Pulls ore through the ground, first what a delivery needs, then the best. When the bay is full, it swaps your cheapest ore for better ore.',
  levels: ['Pulls ore from 2 tiles away', 'Pulls ore from 4 tiles away', 'Pulls ore from 8 tiles away'],
  built: 3,
  step: pull,
};
