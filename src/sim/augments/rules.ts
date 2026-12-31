import type { ActiveLevel, AugmentLevel } from '../../data/augments';
import type { Controls, DigDirection, Game, WreckCause } from '../state';

/** A tile that the drill has just taken out. */
export interface Dig { readonly dir: DigDirection; readonly tx: number; readonly ty: number }
/** What a hit has cost, after the shield and the permanent upgrades. */
export interface Hurt { readonly amount: number; readonly cause: WreckCause }

/**
 * The moments of play at which an augment can do something. The game asks only the ones that the rig has. `level` is how
 * strong it is now, which is 1 in the chamber of a boss. An augment that needs none of these can still be asked for with `levelOf`.
 */
export interface AugmentHooks {
  /** Every step of a run that goes on, before the rig moves, also while it digs or stands in town. */
  step?(g: Game, level: ActiveLevel, input: Controls, dt: number): void;
  /** The drill has taken out a tile, with all that came of it. Short cut, slams, and blasts do not count. */
  dug?(g: Game, level: ActiveLevel, dig: Dig): void;
  /** One unit of ore from this cell went into the bay. */
  mined?(g: Game, level: ActiveLevel, tx: number, ty: number): void;
  /** The rig falls on the ground at this speed, and not on a boss or on its head. A slam that breaks nothing counts, and so does a step down from one tile, so look at the speed. True if this takes the place of the damage. */
  landed?(g: Game, level: ActiveLevel, speed: number): boolean;
  /** A hit has cost hull, and the rig still runs. If this opens magma or gas, that hits the rig too and comes back here before it ends. */
  hurt?(g: Game, level: ActiveLevel, hurt: Hurt): void;
  /** The rig is about to be lost, but not because the driver blew it up. True if it goes on. Then this has to put hull or fuel back, whichever is empty. */
  wrecked?(g: Game, level: ActiveLevel, cause: WreckCause): boolean;
  /** Whether the rig passes through this solid cell. It does not dig it then. Charges and bosses do not pass. */
  passes?(g: Game, level: ActiveLevel, x: number, y: number): boolean;
  /** How heavy the load feels. `ratio` is the weight as a share of what the engine carries, and can be more than 1. Without this, 1 is the most, and with it `RIG.mostLoad`. */
  load?(g: Game, level: ActiveLevel, ratio: number): number;
}

/** `State` is what it remembers in a run, as plain data, because it goes into the save. */
export interface AugmentRules<State> extends AugmentHooks {
  readonly name: string;
  /** One sentence for the Works. */
  readonly blurb: string;
  /** What each level does, for the rows of the tiers in the Works. */
  readonly levels: readonly [string, string, string];
  /** How many of its levels the game has. The Works offers none with 0. */
  readonly built: AugmentLevel;
  start(): State;
  /** Reads what `start` made from a save. If it throws, the augment starts anew, and the run goes on. */
  read(value: unknown): State;
}

/** For an augment that remembers nothing. */
export const NO_STATE = { start: () => null, read: () => null } as const;
