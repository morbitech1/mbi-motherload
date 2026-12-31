import { SLAM, WORLD } from '../../config';
import { SHELF_ROWS } from '../../data/rocks';
import { clamp } from '../../util';
import type { Game, Pull } from '../state';
import { levelOf, stateOf } from './level';
import type { AugmentRules } from './rules';

/** From tier 5 on, the weight breaks one row after the other. The first is the slam itself, and this is each row after it. */
export interface SlamCue {
  readonly x: number;
  readonly y: number;
  readonly pull: Pull;
  /** Whether the drill does not cut this tile. */
  readonly isHard: boolean;
  /** How many rows are broken now. */
  readonly broken: number;
}

/** A slam that has broken a row and is not over yet. */
export interface SlamState {
  /** Rows that it still breaks. 0 while no slam is under way. */
  left: number;
  /** Rows that it has broken. */
  broken: number;
  /** Whether it came from high enough to smash rock that is too hard for the drill. */
  smashes: boolean;
  /** Rows of such rock that it has smashed. */
  smashed: number;
}

/** At tier 5, a row breaks for every so many tiles, but never more than the most. */
const HEAVY = { tilesPerRow: 2, maxRows: 8 } as const;
/** As many rows break however little fuel is left for the way home. */
export const SURE_ROWS = HEAVY.maxRows;

// The rules and the arrows under the rig ask here. A run without augments has level 0 and the numbers of level 1.

/** Rows that a slam breaks at tier 3, and at any tier in the chamber of a boss. */
export const firstRows = (tiles: number): number => clamp(Math.floor(tiles / SLAM.tilesPerRow), 1, SLAM.maxRows);

/** What is under way, or null. */
const underWay = (g: Game): SlamState | null => {
  const state = levelOf(g, 'slam') > 1 && g.rig.slamming ? stateOf(g, 'slam') : null;
  return state && state.left > 0 ? state : null;
};

/** How many rows a slam breaks after a fall of so many tiles, or still breaks if it has begun. */
export function slamRows(g: Game, tiles: number): number {
  const now = underWay(g);
  if (now) return now.left;
  switch (levelOf(g, 'slam')) {
    case 0:
    case 1: return firstRows(tiles);
    case 2: return clamp(Math.floor(tiles / HEAVY.tilesPerRow), 1, HEAVY.maxRows);
    case 3: return clamp(Math.floor(tiles), 1, WORLD.soilRows);
  }
}

/** Whether any rock is like soil to it. */
export const isCrusher = (g: Game): boolean => levelOf(g, 'slam') > 2;

/** Whether it also smashes a shelf that is one kind too hard for the drill, or any rock at tier 6. */
export function canSmash(g: Game, tiles: number): boolean {
  const now = underWay(g);
  return isCrusher(g) || (now ? now.smashes && now.smashed < SHELF_ROWS : tiles >= SLAM.smashFall);
}

/** What it remembers while no slam is under way. */
export const atRest = (): SlamState => ({ left: 0, broken: 0, smashes: false, smashed: 0 });

function count(value: object, key: keyof SlamState): number {
  const number: unknown = Reflect.get(value, key);
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > WORLD.soilRows) throw new Error(`no ${key} of Dead weight`);
  return number;
}

/** The rest of its rules is in `src/sim/slam.ts`. */
export const SLAM_RULES: AugmentRules<SlamState> = {
  name: 'Dead weight',
  blurb: 'Press Down in a fall to break the ground you land on.',
  levels: ['Breaks up to 3 rows', 'Breaks up to 8 rows, and you keep the ore', 'Breaks a row for each tile you fall, through any rock'],
  built: 3,
  start: atRest,
  read(value) {
    if (typeof value !== 'object' || value === null) throw new Error('no state of Dead weight');
    return { left: count(value, 'left'), broken: count(value, 'broken'), smashes: Reflect.get(value, 'smashes') === true, smashed: count(value, 'smashed') };
  },
  /** The thrusters call a slam off. The ground right under the rig would hurt then, so it takes the speed out of the fall. */
  step(g, _, { up }) {
    const state = stateOf(g, 'slam');
    const { rig, flip: { pull } } = g;
    if (state.left === 0 || rig.slamming) return;
    Object.assign(state, atRest());
    if (up) rig.vy = pull * Math.min(rig.vy * pull, SLAM.sinkSpeed);
  },
};
