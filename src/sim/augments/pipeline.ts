import type { ActiveLevel } from '../../data/augments';
import { noteGiven } from '../gear';
import { maxFuel, type Game } from '../state';
import { levelOf, stateOf } from './level';
import type { AugmentRules } from './rules';

export const PIPELINE = {
  /** How many tiles from its end the line reaches. At tier 6 it also reaches everything above the deepest outpost. */
  tiles: { 1: 10, 2: 25, 3: 25 },
  /** The share of the tank that it fills in a second. */
  fill: 0.25,
  /** The line lets go this much further away than where it takes hold, or a rig at the edge would hear it again and again. */
  slack: 0.4,
  /** The player hears that the tank is full again if it had less than this share. */
  low: 0.9,
} as const;

export type PipelineCue =
  /** The line has the rig now. */
  | { readonly kind: 'linked' }
  /** The rig has left it. */
  | { readonly kind: 'left' }
  /** The tank is full again. */
  | { readonly kind: 'full' };

export interface PipelineState {
  isLinked: boolean;
  /** Whether the tank was low since it was full the last time. */
  wasLow: boolean;
}

/** How far the middle of the rig can be from the end of the line. A rig in the last tile stands a bit lower than the middle of it. */
export const reachOf = (level: ActiveLevel): number => PIPELINE.tiles[level] + 0.5;

/** Where a line begins: at an outpost, or in town, which is as wide as the map. */
export interface LineEnd { readonly x: number; readonly y: number; readonly isTown: boolean }

/** Town, and the middle of each outpost. */
export const lineEnds = (g: Game): readonly LineEnd[] =>
  [{ x: g.rig.x, y: 0, isTown: true }, ...g.outposts.map((o) => ({ x: o.x + 0.5, y: o.row + 0.5, isTown: false }))];

/** The row of the lowest outpost, or of the town if there is none. */
export const lowestEnd = (g: Game): LineEnd => lineEnds(g).reduce((lowest, end) => (end.y > lowest.y ? end : lowest));

const tilesTo = (x: number, y: number, end: LineEnd): number => (end.isTown ? Math.max(0, y) : Math.hypot(x - end.x, y - end.y));

/** The end that is closest to the rig. */
export function closestEnd(g: Game): LineEnd {
  const { x, y } = g.rig;
  return lineEnds(g).reduce((best, end) => (tilesTo(x, y, end) < tilesTo(x, y, best) ? end : best));
}

/** Says for any place how many tiles it is outside of what the line reaches. Inside, that is 0. */
function tilesOutside(g: Game, level: ActiveLevel): (x: number, y: number) => number {
  const [ends, lowest] = [lineEnds(g), lowestEnd(g)];
  return (x, y) => {
    const outside = Math.max(0, Math.min(...ends.map((end) => tilesTo(x, y, end))) - reachOf(level));
    // The rig can stand on the floor of the outpost, a bit lower than the middle of it.
    return level === 3 ? Math.min(outside, Math.max(0, y - lowest.y - 0.5)) : outside;
  };
}

export interface Line {
  /** How many tiles from its end it reaches. */
  readonly tiles: number;
  /** Whether it fills the tank on the whole way from its deepest end up to town. */
  readonly isToTown: boolean;
  /** Whether it fills the tank in this place. */
  fills(x: number, y: number): boolean;
}

/** The line as it is now, or null for a rig without one. */
export function lineOf(g: Game): Line | null {
  const level = levelOf(g, 'pipeline');
  if (level === 0) return null;
  const outside = tilesOutside(g, level);
  return { tiles: PIPELINE.tiles[level], isToTown: level === 3, fills: (x, y) => outside(x, y) === 0 };
}

function step(g: Game, level: ActiveLevel, _input: unknown, dt: number): void {
  const { rig } = g;
  const s = stateOf(g, 'pipeline');
  const isLinked = tilesOutside(g, level)(rig.x, rig.y) <= (s.isLinked ? PIPELINE.slack : 0);
  if (isLinked !== s.isLinked) {
    s.isLinked = isLinked;
    g.events.push({ kind: 'augment', id: 'pipeline', cue: { kind: isLinked ? 'linked' : 'left' } });
  }
  const full = maxFuel(g);
  if (rig.fuel < full * PIPELINE.low) s.wasLow = true;
  if (!isLinked) return;
  const liters = Math.min(full - rig.fuel, full * PIPELINE.fill * dt);
  rig.fuel += liters;
  noteGiven(g, 'tank', liters);
  if (rig.fuel < full || !s.wasLow) return;
  s.wasLow = false;
  g.events.push({ kind: 'augment', id: 'pipeline', cue: { kind: 'full' } });
}

export const PIPELINE_RULES: AugmentRules<PipelineState> = {
  name: 'Pipeline',
  blurb: 'A line from town and from each outpost fills your tank through solid ground. The fuel is free.',
  levels: ['Within 10 tiles of an outpost or of town', 'Within 25 tiles of an outpost or of town', 'Anywhere above your deepest outpost, and within 25 tiles of it or of town'],
  built: 3,
  start: () => ({ isLinked: false, wasLow: false }),
  read(value) {
    if (typeof value !== 'object' || value === null || !('isLinked' in value) || !('wasLow' in value)) throw new Error('the line has no state');
    return { isLinked: value.isLinked === true, wasLow: value.wasLow === true };
  },
  step,
};
