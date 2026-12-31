import { RIG, WORLD } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { climbSpeed, finishDig } from '../rig';
import { baySize, cargoUnits, endFall, type Game } from '../state';
import { isDiggable, tileOf } from '../tiles';
import { getCell, isSolid } from '../world';
import { stateOf } from './level';
import type { AugmentRules } from './rules';

/** So many units break one row. */
const UNITS_PER_ROW = 10;
/** The most rows at tier 5. */
const FEW_ROWS = 2;
/** How fast the rig goes on through each row that breaks. */
const CRASH_SPEED = 7;
/** The ceiling of the chamber. It holds, so no landing starts a fight. */
const LAST_ROWS = 2;
const HAIR = 0.001;

export type BottomlessCue =
  /** The bay got heavier. `climb` is what is left of the speed of an empty rig, and `rows` is what a hard landing breaks, which `isMore` than with one unit less. */
  | { readonly kind: 'load'; readonly units: number; readonly isMore: boolean; readonly climb: number; readonly rows: number }
  /** The load has broken this tile. `left` is how many rows still can. */
  | { readonly kind: 'crash'; readonly x: number; readonly y: number; readonly left: number };
/** How many rows the hard landing that goes on now still breaks, or null while there is none. */
export interface BottomlessState { left: number | null }

/** How many rows a hard landing breaks with this load. */
export function crashRows(g: Game, level: ActiveLevel, units = cargoUnits(g)): number {
  const rows = level === 1 ? 0 : Math.floor(units / UNITS_PER_ROW);
  return level === 3 ? rows : rows < FEW_ROWS ? 0 : FEW_ROWS;
}

/** How much more than its size the bay holds, from 0 to almost 1. Twice the size is 0.5. */
export const overload = (g: Game): number => Math.max(0, 1 - baySize(g) / Math.max(1, cargoUnits(g)));

/** What is left of the speed at which an empty rig climbs, from 0 to 1. */
export const climbShare = (g: Game): number => climbSpeed(g) / climbSpeed(g, 0);

/** Up to its size, the bay feels as heavy as any other. Every unit over it adds weight, and each one adds less than the one before. */
const feel = (g: Game, _: ActiveLevel, ratio: number): number => Math.min(1, ratio) + (RIG.mostLoad - 1) * overload(g);

/** The column under the middle of the rig, or the one that holds up its side. */
function columnUnder({ rig: { x }, world }: Game, row: number): number {
  const middle = Math.floor(x);
  return isSolid(world, middle, row) ? middle : Math.floor(x - middle < 0.5 ? x - RIG.halfWidth : x + RIG.halfWidth);
}

/** Whether the load breaks this tile. The ground of the town holds, and it stops before heat, so no landing costs more than it would without it. */
function gives(g: Game, x: number, row: number): boolean {
  const tile = tileOf(getCell(g.world, x, row));
  return row > 0 && row < WORLD.soilRows - LAST_ROWS && tile.kind !== 'magma' && tile.kind !== 'gas' && isDiggable(tile, g.upgrades.drill);
}

/**
 * One row breaks at each landing, and the rig falls on to the next one, until the load has broken as many as it can. The
 * driver keeps what is in them. All of it is one hard landing, also with open tiles between the rows. So the rows count only
 * once, and the rig stands at the end of it without damage.
 */
function crash(g: Game, level: ActiveLevel, speed: number): boolean {
  const { rig, flip: { pull } } = g;
  const state = stateOf(g, 'bottomless');
  const goesOn = state.left !== null;
  const left = state.left ?? (speed > RIG.safeLanding ? crashRows(g, level) : 0);
  const row = Math.floor(rig.y + pull * (RIG.halfHeight + HAIR));
  const x = columnUnder(g, row);
  if (left === 0 || !gives(g, x, row)) {
    state.left = null;
    return goesOn;
  }
  state.left = left - 1;
  endFall(rig);
  Object.assign(rig, { x: x + 0.5, vx: 0, vy: pull * CRASH_SPEED, grounded: false });
  g.events.push({ kind: 'augment', id: 'bottomless', cue: { kind: 'crash', x, y: row, left: left - 1 } });
  finishDig(g, x, row, true);
  return true;
}

/** The thrusters end it, and so does anything else that ends the fall. A slam has its own rows. */
function follow(g: Game): void {
  const { rig: { grounded, thrusting, slamming, action, vy }, flip: { pull } } = g;
  if (grounded || thrusting || slamming || action.kind !== 'free' || vy * pull <= 0) stateOf(g, 'bottomless').left = null;
}

/** Says how heavy the bay is once it is over its size, at every ten units from there on, and whenever the load can break more. */
function weigh(g: Game, level: ActiveLevel): void {
  const [units, size, rows] = [cargoUnits(g), baySize(g), crashRows(g, level)];
  const isOver = units > size;
  const isMore = rows > crashRows(g, level, units - 1);
  if (units !== size + 1 && !isMore && !(isOver && units % UNITS_PER_ROW === 0)) return;
  g.events.push({ kind: 'augment', id: 'bottomless', cue: { kind: 'load', units, isMore, climb: climbShare(g), rows } });
}

export const BOTTOMLESS_RULES: AugmentRules<BottomlessState> = {
  start: () => ({ left: null }),
  read(value) {
    const { left }: { left?: unknown } = Object(value);
    if (left !== null && (typeof left !== 'number' || !Number.isInteger(left) || left < 0)) throw new Error('the rows to break are not a number');
    return { left };
  },
  name: 'Bottomless',
  blurb: 'The bay is never full, but a load over its size slows you down. From tier 5 on, a hard landing breaks the ground, not your hull.',
  levels: ['Never full', 'With 20 units or more, a hard landing breaks 2 rows', 'A hard landing breaks a row for every 10 units'],
  built: 3,
  load: feel,
  step: follow,
  mined: weigh,
  landed: crash,
};
