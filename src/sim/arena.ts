import { RIG, WORLD } from '../config';
import type { Game } from './state';

/** The rows between which every boss lives. The bosses build their own numbers on these while the files load, so this file must not import code that needs a boss. */
export const CEILING = WORLD.soilRows;
export const FLOOR = WORLD.soilRows + WORLD.chamberRows;

/** Seconds after a blast in which more blasts do nothing. Without it, ten charges end a fight at once. */
export const BRACE_SECONDS = 3;
/** A boss heals and goes back to sleep if the rig gets this many rows above the chamber. */
const LEASH_ROWS = 12;

export type BossMode = 'asleep' | 'fighting' | 'fallen';

/** What every boss has, whatever it looks like. */
export interface BossState {
  mode: BossMode;
  /** The message for a fight that is half won went out. It comes once in a run. */
  saidHalf: boolean;
  hurtFlash: number;
  /** Seconds left in which blasts do nothing. */
  braced: number;
}

/** A place on a boss where the rig can stand and drill. */
export interface Platform { readonly left: number; readonly right: number; readonly top: number }

export const isInArena = (g: Game): boolean => g.rig.y > CEILING + 0.2;
export const hasLeft = (g: Game): boolean => g.rig.y < CEILING - LEASH_ROWS;

/** The part of a boss that a blast reaches. */
export interface BlastHit {
  readonly top: number;
  /** What the blast does to it. */
  readonly strike: () => void;
}

/** Where the next hit of a boss comes from, while a sign of it shows. */
export interface Danger { readonly x: number; readonly y: number }

/** How far a blast is outside of something this large, by the longer side of the way. */
export function blastGap(x: number, y: number, at: Platform & { readonly bottom: number }): number {
  const dx = Math.max(0, at.left - x, x - at.right);
  const dy = Math.max(0, at.top - y, y - at.bottom);
  return Math.max(dx, dy);
}

export const touches = (g: Game, x: number, y: number, r: number): boolean =>
  Math.abs(g.rig.x - x) < RIG.halfWidth + r && Math.abs(g.rig.y - y) < RIG.halfHeight + r;
