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
  /** What all charges that hurt it in this fight would have done as the first one. */
  blasted: number;
}

/** A place on a boss where the rig can stand and drill. `top` is the row under its feet, so for a rig that falls up it is the lower side of the boss. */
export interface Platform { readonly left: number; readonly right: number; readonly top: number }
/** All of something solid, seen from the side. */
export interface Body extends Platform { readonly bottom: number }

/** The open throat of a boss next to the rig. With Down held, the rig goes into it and does not dig, but not while it closes. */
export interface Mouth { readonly x: number; readonly half: number; readonly top: number; readonly isClosing: boolean }

export const isInArena = (g: Game): boolean => g.rig.y > CEILING + 0.2;
export const hasLeft = (g: Game): boolean => g.rig.y < CEILING - LEASH_ROWS;
/** Why a slam or a charge does not go up into this row in a fight, in words for the driver, or null. It ends before the boss heals. The driver can still drill there. */
export const tooHigh = (g: Game, row: number): string | null =>
  (g.flip.pull < 0 && g.boss.mode === 'fighting' && row < CEILING - LEASH_ROWS + 2 ? 'The boss heals if you go higher' : null);

/** The part of a boss that a blast reaches. */
export interface BlastHit {
  readonly top: number;
  /** What the blast does to it. */
  readonly strike: () => void;
}

/** Something of a boss that can still hit the rig, from the first sign of it until it has passed. */
export interface Danger {
  readonly x: number;
  readonly y: number;
  /** About how many seconds until it can. What only comes close is later than what comes right at the rig. */
  readonly soon: number;
  /** The thing itself, so that an arrow knows it again. */
  readonly what: object;
}

/** Tiles a second that a rig gets aside. What it cannot reach in time cannot hit it. */
const ASIDE = 6;
/** What goes by at this many tiles counts as a second later than what comes right at the rig, because it hits only a rig that moves there. */
const BESIDE = 2;

/** Something that flies in a straight line, or null once it has passed the rig, or if it goes by too far away. */
export function flying({ rig }: Game, what: { readonly x: number; readonly y: number; readonly vx: number; readonly vy: number }): Danger | null {
  const { x, y, vx, vy } = what;
  const speed = Math.hypot(vx, vy) || 1;
  const [dx, dy] = [rig.x - x, rig.y - y];
  const ahead = (dx * vx + dy * vy) / speed;
  // A bit more than the size of the rig and of the thing.
  const past = Math.max(0, Math.abs(dx * vy - dy * vx) / speed - 0.7);
  const soon = Math.max(0, ahead) / speed;
  return ahead < -0.7 || past > ASIDE * soon ? null : { x, y, soon: soon + past / BESIDE, what };
}

/** Seconds that a fall of so many rows takes. */
export const fallSeconds = (rows: number, vy: number, gravity: number): number =>
  rows <= 0 ? 0 : (Math.sqrt(vy ** 2 + 2 * gravity * rows) - vy) / gravity;

/** Seconds until a rig with its engine off is so many rows further down. One that falls up has to fall back first. */
export const sinkSeconds = ({ rig, flip }: Game, rows: number): number =>
  (flip.pull > 0 ? fallSeconds(rows, rig.vy, RIG.gravity) : rows <= 0 ? 0 : flip.left + fallSeconds(rows, 0, RIG.gravity));

/** How far a blast is outside of something this large, by the longer side of the way. */
export function blastGap(x: number, y: number, at: Body): number {
  const dx = Math.max(0, at.left - x, x - at.right);
  const dy = Math.max(0, at.top - y, y - at.bottom);
  return Math.max(dx, dy);
}

export const touches = (g: Game, x: number, y: number, r: number): boolean =>
  Math.abs(g.rig.x - x) < RIG.halfWidth + r && Math.abs(g.rig.y - y) < RIG.halfHeight + r;
