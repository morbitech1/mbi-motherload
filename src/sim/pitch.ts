import { WORLD } from '../config';
import { hasMove } from '../data/moves';
import { lightOf, sightAt } from './sight';
import type { Game } from './state';
import { tileOf } from './tiles';
import { bestOreAt, getCell } from './world';

/** Perfect pitch: a splinter of the last bell on the dashboard, which turns to things worth digging for. */
export const PITCH = {
  /** Seconds from one time to the next, and how long it shows. */
  every: 20,
  shows: 3,
  /** How far away something can be, in tiles. */
  reach: 15,
  /** With nothing in reach, it tries again after this many seconds. */
  retry: 1,
} as const;

export type FindKind = 'relic' | 'echo' | 'ore';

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

/** What is worth a hint in this cell, or null. */
function findAt(g: Game, x: number, y: number): Find | null {
  const tile = tileOf(getCell(g.world, x, y));
  switch (tile.kind) {
    case 'relic': return { what: 'relic', x, y };
    case 'echo': return { what: 'echo', x, y };
    case 'ore': return tile.index >= bestOreAt(y) ? { what: 'ore', x, y } : null;
    default: return null;
  }
}

const isSame = (a: Find, b: Find | null): boolean => a.x === b?.x && a.y === b.y;

/** The nearest relic, or else the nearest echo or good ore. What the driver has seen already does not count. */
export function nextFind(g: Game): Find | null {
  const { rig: { x, y }, pitch } = g;
  const light = lightOf(g);
  const finds: { readonly find: Find; readonly far: number }[] = [];
  for (let row = Math.max(0, Math.floor(y - PITCH.reach - 0.5)); row <= Math.min(WORLD.soilRows - 1, y + PITCH.reach + 0.5); row++) {
    for (let column = Math.max(0, Math.floor(x - PITCH.reach - 0.5)); column <= Math.min(WORLD.width - 1, x + PITCH.reach + 0.5); column++) {
      const far = Math.hypot(column + 0.5 - x, row + 0.5 - y);
      // The half tile is the rig's own.
      const find = far <= PITCH.reach + 0.5 ? findAt(g, column, row) : null;
      if (find && sightAt(g, column, row, light) === 'unseen') finds.push({ find, far: far - (find.what === 'relic' ? PITCH.reach : 0) });
    }
  }
  finds.sort((a, b) => a.far - b.far);
  return (finds.find(({ find }) => !isSame(find, pitch.find)) ?? finds[0])?.find ?? null;
}

/** Whether what it points to is still there, and still in the dark. */
const isHidden = (g: Game, { x, y }: Find): boolean => findAt(g, x, y) !== null && sightAt(g, x, y) === 'unseen';

/** Its time only runs below ground. In a fight it has something else to do, see `dangerAt`. */
export function stepPitch(g: Game, dt: number): void {
  const { pitch, rig } = g;
  if (!hasMove(g.bossesBeaten, 'pitch') || g.boss.mode === 'fighting' || rig.y <= 0) { pitch.left = 0; return; }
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
