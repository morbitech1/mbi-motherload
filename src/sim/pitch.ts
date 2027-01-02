import { WORLD } from '../config';
import { ORES } from '../data/ores';
import { pick } from '../util';
import { canMove, levelOf, stateOf } from './augments/level';
import { lightOf, sightAt } from './sight';
import type { Game } from './state';
import { CELL, tileOf, type Tile } from './tiles';
import { getCell, oreShareAt, oreValueAt, type World } from './world';

/** Perfect pitch: a splinter of the last bell on the dashboard, which turns to things worth digging for. */
export const PITCH = {
  /** Seconds from one time to the next, and how long it shows. */
  every: 20,
  shows: 3,
  /** How far away something can be, in tiles. */
  reach: 15,
  /** With nothing to show, it tries again after this many seconds. */
  retry: 1,
  /** A place is rich with this many times the usual ore in the 5 by 5 cells around it. With less, the way there costs more than it brings. */
  rich: 1.75,
  /** An echo is worth the same way as this many ores of the usual value for its depth. */
  echo: 10,
  /** Something in sight is worth its own way up to this many tiles for each usual ore in it. An echo counts for a few there. */
  worthTiles: 3,
  echoInSight: 3,
  /** Once it is always on, it leaves a find for one that costs at most this share of it. With more, it would swing back and forth. */
  leaves: 0.5,
  /** Once it is always on, it turns to something that the driver has seen only this many seconds after its last turn. In known tunnels, everything that was left behind is in the dark again, and the rig passes something every second or two. */
  calm: 6,
  /** It marks gas this many tiles away, which is as far as magma glows. */
  gasReach: 5,
  /** A sound and a brighter mark come when gas is among so many tiles that the drill gets to next. */
  gasAhead: 3,
} as const;

/** How far the square around an ore goes to each side. */
const AROUND = 2;
/** Every way costs at least this many tiles, because a rich place is never dug up in one go. */
const LEAST_WAY = 4;

/** All that it can point to. A save with something else in it is damaged. */
export const FIND_KINDS = ['relic', 'echo', 'ore'] as const;
export type FindKind = (typeof FIND_KINDS)[number];

/** The cell that it points to. */
export interface Find { readonly what: FindKind; readonly x: number; readonly y: number }

export interface Pitch {
  /** Seconds until it looks again. */
  wait: number;
  /** Seconds left in which it shows the find. */
  left: number;
  /** The last find. The next one is something else, if there is anything else. */
  find: Find | null;
}

/** The first find comes soon after the first tile. */
export const newPitch = (): Pitch => ({ wait: 4, left: 0, find: null });

/** Whether an ore is worth at least as much as usual for its depth. */
export const isWorthwhile = (index: number, row: number): boolean => pick(ORES, index).value >= oreValueAt(row);

/** What is worth a hint in this cell, or null. Ore that is worth less than usual for its depth never is. */
function kindOf(tile: Tile, row: number): FindKind | null {
  switch (tile.kind) {
    case 'relic':
    case 'echo': return tile.kind;
    case 'ore': return isWorthwhile(tile.index, row) ? 'ore' : null;
    default: return null;
  }
}

/** What all the ore around a cell is worth, as far as it counts. */
function oreAround(world: World, x: number, y: number, counts: (x: number, y: number) => boolean): number {
  let sum = 0;
  for (let row = Math.max(0, y - AROUND); row <= Math.min(WORLD.soilRows - 1, y + AROUND); row++) {
    for (let column = Math.max(0, x - AROUND); column <= Math.min(WORLD.width - 1, x + AROUND); column++) {
      const tile = tileOf(getCell(world, column, row));
      if (tile.kind === 'ore' && counts(column, row)) sum += pick(ORES, tile.index).value;
    }
  }
  return sum;
}

/** What makes a place rich at this depth. */
const richFrom = (row: number): number => PITCH.rich * (2 * AROUND + 1) ** 2 * oreShareAt(row) * oreValueAt(row);

/** Whether an ore is a good one with a lot more around it than usual. */
export const isRich = (world: World, x: number, y: number): boolean =>
  kindOf(tileOf(getCell(world, x, y)), y) === 'ore' && oreAround(world, x, y, () => true) >= richFrom(y);

/** How many ores of the usual value something in sight is worth. */
function worthInSight(tile: Tile, usual: number): number {
  switch (tile.kind) {
    case 'relic': return Infinity;
    case 'echo': return PITCH.echoInSight;
    case 'ore': return pick(ORES, tile.index).value / usual;
    default: return 0;
  }
}

type Cell = Pick<Find, 'x' | 'y'>;
const isSame = (a: Cell, b: Cell | null): boolean => a.x === b?.x && a.y === b.y;

/** Something hidden, and the way there for what it is worth. For a relic, it is only the way. */
interface Offer { readonly find: Find; readonly cost: number }

/** All relics that are hidden around the rig, and then the echoes and the rich places, each with the best one first. `isBusy` is whether something good is in sight nearby. */
function hiddenAround(g: Game): { readonly relics: readonly Offer[]; readonly others: readonly Offer[]; readonly isBusy: boolean } {
  const { world, rig: { x, y } } = g;
  const light = lightOf(g);
  const usual = oreValueAt(Math.max(1, Math.floor(y)));
  const isDark = (column: number, row: number): boolean => sightAt(g, column, row, light) !== 'lit';
  const relics: Offer[] = [];
  const others: Offer[] = [];
  let isBusy = false;
  for (let row = Math.max(0, Math.floor(y - PITCH.reach - 0.5)); row <= Math.min(WORLD.soilRows - 1, y + PITCH.reach + 0.5); row++) {
    for (let column = Math.max(0, Math.floor(x - PITCH.reach - 0.5)); column <= Math.min(WORLD.width - 1, x + PITCH.reach + 0.5); column++) {
      const [across, down] = [Math.abs(column + 0.5 - x), row + 0.5 - y];
      const far = Math.hypot(across, down);
      // The half tile is the rig's own.
      if (far > PITCH.reach + 0.5) continue;
      const tile = tileOf(getCell(world, column, row));
      const what = kindOf(tile, row);
      // The drill does not dig upward, except in a turn, and nobody should need one for this.
      const isAbove = down < -1;
      if (!isDark(column, row)) {
        if (!isAbove && across + Math.max(0, down) < PITCH.worthTiles * worthInSight(tile, usual)) isBusy = true;
      } else if (what === 'relic') relics.push({ find: { what, x: column, y: row }, cost: far });
      else if (what && !isAbove) {
        const worth = what === 'echo' ? PITCH.echo * usual : oreAround(world, column, row, isDark);
        if (what === 'ore' && worth < richFrom(row)) continue;
        // The rig is on its way down anyway, so the way down counts half.
        others.push({ find: { what, x: column, y: row }, cost: (LEAST_WAY + across + Math.max(0, down) / 2) / worth });
      }
    }
  }
  const byCost = (a: Offer, b: Offer): number => a.cost - b.cost;
  return { relics: relics.sort(byCost), others: others.sort(byCost), isBusy };
}

/**
 * The nearest relic, or else the echo or the rich place that is worth the most for the way there. What has light does not
 * count, and what is dark again does, because the screen does not show it. A driver who leaves good things in sight for it
 * would lose more than they find, so then it only shows a relic.
 */
export function nextFind(g: Game): Find | null {
  const { relics, others, isBusy } = hiddenAround(g);
  const finds = [...relics, ...(isBusy ? [] : others)].map(({ find }) => find);
  return finds.find((find) => !isSame(find, g.pitch.find)) ?? finds[0] ?? null;
}

/**
 * What it points to while it is always on. It stays on a find for as long as that counts, but not if a relic comes in
 * reach or something much better does. It also points while good things are in sight, and the driver compares them.
 * Soon after a turn, only something new gets it to turn again.
 */
export function steadyFind(g: Game): Find | null {
  const { relics, others } = hiddenAround(g);
  const light = lightOf(g);
  const isCalm = stateOf(g, 'pitch').calm > 0;
  const counts = ({ find }: Offer): boolean => !isCalm || isSame(find, g.pitch.find) || sightAt(g, find.x, find.y, light) === 'unseen';
  const relicsNow = relics.filter(counts);
  const offers = relicsNow.length > 0 ? relicsNow : others.filter(counts);
  const [best] = offers;
  if (!best) return null;
  const now = offers.find(({ find }) => isSame(find, g.pitch.find));
  return now && best.cost > now.cost * PITCH.leaves ? now.find : best.find;
}

/** Whether what it points to is still there, and still in the dark. */
const isHidden = (g: Game, { what, x, y }: Find): boolean => kindOf(tileOf(getCell(g.world, x, y)), y) === what && sightAt(g, x, y) !== 'lit';

/** Whether it does what the higher levels add: from 2 on, it is always on and marks gas, and at 3, finds glow. In a fight, the red arrow takes the place of all that, also in the shaft over the chamber, and after a win nothing counts. */
const isAtLeast = (g: Game, level: 2 | 3): boolean => g.boss.mode === 'asleep' && g.status.kind === 'active' && g.rig.y > 0 && levelOf(g, 'pitch') >= level;

/** Whether ore, relics, echoes, and caves glow through the ground. */
export const showsGlow = (g: Game): boolean => isAtLeast(g, 3);

const isGas = (g: Game, x: number, y: number): boolean => getCell(g.world, x, y) === CELL.gas;

/** The gas that the drill opens next: on the way that it digs now, or right beside a rig that stands. */
function gasNext(g: Game): Cell | null {
  const { rig: { action, grounded, x, y }, flip: { pull } } = g;
  if (action.kind === 'digging') {
    const [dx, dy] = action.dir === 'left' ? [-1, 0] : action.dir === 'right' ? [1, 0] : [0, pull];
    for (let i = 0; i <= PITCH.gasAhead; i++) if (isGas(g, action.tx + dx * i, action.ty + dy * i)) return { x: action.tx + dx * i, y: action.ty + dy * i };
    return null;
  }
  if (!grounded) return null;
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const beside = [[0, pull], [-1, 0], [1, 0]].map(([dx = 0, dy = 0]) => ({ x: column + dx, y: row + dy }));
  return beside.find((cell) => isGas(g, cell.x, cell.y)) ?? null;
}

/** A pocket of gas near the rig. `isNext` is whether the drill opens it soon. */
export interface Gas extends Cell { readonly isNext: boolean }

/** The gas that it warns of. It shows in the light of the lamp too, because the bubbles there are easy to miss. */
export function gasAround(g: Game): readonly Gas[] {
  if (!isAtLeast(g, 2)) return [];
  const { x, y } = g.rig;
  const next = gasNext(g);
  const found: Gas[] = [];
  for (let row = Math.floor(y - PITCH.gasReach); row <= y + PITCH.gasReach; row++) {
    for (let column = Math.floor(x - PITCH.gasReach); column <= x + PITCH.gasReach; column++) {
      if (isGas(g, column, row) && Math.hypot(column + 0.5 - x, row + 0.5 - y) <= PITCH.gasReach) found.push({ x: column, y: row, isNext: isSame({ x: column, y: row }, next) });
    }
  }
  return found;
}

/** Says once for each pocket that the drill is on its way into it. */
function warnOfGas(g: Game): void {
  const state = stateOf(g, 'pitch');
  if (g.rig.action.kind !== 'digging') return;
  const next = gasNext(g);
  if (!next || isSame(next, state.gas)) return;
  state.gas = next;
  g.events.push({ kind: 'augment', id: 'pitch', cue: 'gas' });
}

/** The pointer is always there, for as long as there is something to point to. */
function stepSteady(g: Game, dt: number): void {
  const { pitch } = g;
  const state = stateOf(g, 'pitch');
  state.quiet = Math.max(0, state.quiet - dt);
  state.calm = Math.max(0, state.calm - dt);
  // At tier 3, a wait is longer than here.
  pitch.wait = Math.min(pitch.wait, PITCH.retry) - dt;
  if (pitch.left > 0) pitch.left = pitch.find && isHidden(g, pitch.find) ? Math.max(PITCH.shows / 2, pitch.left - dt) : 0;
  const isGone = pitch.left === 0 && pitch.find !== null;
  if (pitch.wait > 0 && !isGone) return;
  pitch.wait = PITCH.retry;
  const find = steadyFind(g);
  if (find && pitch.left > 0 && isSame(find, pitch.find)) return;
  Object.assign(pitch, { find, left: find ? PITCH.shows : 0 });
  if (!find) return;
  state.calm = PITCH.calm;
  // Deep down, a drill meets something new every few seconds, so only a relic always has its sound. One that the driver has
  // seen is a find again each time that the light leaves it, and has to wait like the others.
  const isNewRelic = find.what === 'relic' && sightAt(g, find.x, find.y) === 'unseen';
  if (!isNewRelic && state.quiet > 0) return;
  state.quiet = PITCH.every;
  g.events.push({ kind: 'pitch' });
}

/** Its time only runs below ground. In a fight it has something else to do, see `dangerAt`. */
export function stepPitch(g: Game, dt: number): void {
  const { pitch, rig } = g;
  if (!canMove(g, 'pitch') || g.boss.mode === 'fighting' || rig.y <= 0) { pitch.left = 0; return; }
  if (isAtLeast(g, 2)) { warnOfGas(g); stepSteady(g, dt); return; }
  pitch.wait -= dt;
  if (pitch.left > 0) {
    pitch.left = Math.max(0, pitch.left - dt);
    if (!pitch.find || !isHidden(g, pitch.find)) pitch.left = 0;
  }
  if (pitch.wait > 0) return;
  const find = nextFind(g);
  pitch.wait = find ? PITCH.every : PITCH.retry;
  if (!find) return;
  Object.assign(pitch, { find, left: PITCH.shows });
  g.events.push({ kind: 'pitch' });
}
