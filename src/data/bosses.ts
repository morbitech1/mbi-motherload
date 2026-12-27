import { pick } from '../util';

/** The bosses come in this order, and then again from the start. */
export const BOSS_KINDS = ['keeper', 'choir'] as const;
export type BossKind = (typeof BOSS_KINDS)[number];

/** Comes after "the" in every text. */
export const BOSS_NAMES: Readonly<Record<BossKind, string>> = { keeper: 'Keeper', choir: 'Choir' };

/** Echoes for the first boss a driver beats, for the second, and for every one after that. */
const REWARDS = [500, 750, 1_000] as const;

/** Each time around, a boss has this much more health and is this much faster, up to the last round. */
const ROUND = { health: 0.25, pace: 0.07 } as const;
/** The bosses get no stronger after this many times around, counted with the first. */
export const ROUNDS = 4;

/** A run gets the boss with the number of bosses that the driver has beaten before it. So the first boss is number 0. */
export const bossKind = (number: number): BossKind => pick(BOSS_KINDS, number % BOSS_KINDS.length);
export const bossName = (number: number): string => BOSS_NAMES[bossKind(number)];
/** Whether the driver has beaten a boss of this kind before. It comes back stronger. */
export const isReturn = (number: number): boolean => number >= BOSS_KINDS.length;
export const bossReward = (number: number): number => pick(REWARDS, number);

export interface Strength {
  /** The health is multiplied by this. */
  readonly health: number;
  /** The time between two attacks is multiplied by this. The signs before an attack never get too short, see `Keeper` and `Choir`. */
  readonly pace: number;
}

export function bossStrength(number: number): Strength {
  const round = Math.min(Math.floor(number / BOSS_KINDS.length), ROUNDS - 1);
  return { health: 1 + round * ROUND.health, pace: 1 - round * ROUND.pace };
}
