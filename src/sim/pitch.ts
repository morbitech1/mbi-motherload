import { WORLD } from '../config';
import { ORES } from '../data/ores';
import { pick } from '../util';
import { canMove } from './augments/level';
import { lightOf, sightAt } from './sight';
import type { Game } from './state';
import { tileOf, type Tile } from './tiles';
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

/** What is worth a hint in this cell, or null. Ore that is worth less than usual for its depth never is. */
function kindOf(tile: Tile, row: number): FindKind | null {
  switch (tile.kind) {
    case 'relic':
    case 'echo': return tile.kind;
    case 'ore': return pick(ORES, tile.index).value >= oreValueAt(row) ? 'ore' : null;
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

const isSame = (a: Find, b: Find | null): boolean => a.x === b?.x && a.y === b.y;

/**
 * The nearest relic, or else the echo or the rich place that is worth the most for the way there. What the driver has
 * seen already does not count. A driver who leaves good things in sight for it would lose more than they find, so then
 * it only shows a relic.
 */
export function nextFind(g: Game): Find | null {
  const { world, rig: { x, y }, pitch } = g;
  const light = lightOf(g);
  const usual = oreValueAt(Math.max(1, Math.floor(y)));
  const isUnseen = (column: number, row: number): boolean => sightAt(g, column, row, light) === 'unseen';
  const relics: { readonly find: Find; readonly cost: number }[] = [];
  const others: typeof relics = [];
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
      if (!isUnseen(column, row)) {
        if (!isAbove && across + Math.max(0, down) < PITCH.worthTiles * worthInSight(tile, usual)) isBusy = true;
      } else if (what === 'relic') relics.push({ find: { what, x: column, y: row }, cost: far });
      else if (what && !isAbove) {
        const worth = what === 'echo' ? PITCH.echo * usual : oreAround(world, column, row, isUnseen);
        if (what === 'ore' && worth < richFrom(row)) continue;
        // The rig is on its way down anyway, so the way down counts half.
        others.push({ find: { what, x: column, y: row }, cost: (LEAST_WAY + across + Math.max(0, down) / 2) / worth });
      }
    }
  }
  const byCost = (a: { readonly cost: number }, b: { readonly cost: number }): number => a.cost - b.cost;
  const finds = [...relics.sort(byCost), ...(isBusy ? [] : others.sort(byCost))].map(({ find }) => find);
  return finds.find((find) => !isSame(find, pitch.find)) ?? finds[0] ?? null;
}

/** Whether what it points to is still there, and still in the dark. */
const isHidden = (g: Game, { what, x, y }: Find): boolean => kindOf(tileOf(getCell(g.world, x, y)), y) === what && sightAt(g, x, y) === 'unseen';

/** Its time only runs below ground. In a fight it has something else to do, see `dangerAt`. */
export function stepPitch(g: Game, dt: number): void {
  const { pitch, rig } = g;
  if (!canMove(g, 'pitch') || g.boss.mode === 'fighting' || rig.y <= 0) { pitch.left = 0; return; }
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
