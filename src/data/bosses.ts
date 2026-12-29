import { pick } from '../util';

/** The bosses come in this order, and then again from the start. A new one goes at the end. */
export const BOSS_KINDS = ['keeper', 'choir', 'listener'] as const;
export type BossKind = (typeof BOSS_KINDS)[number];

/** Comes after "the" in every text. */
export const BOSS_NAMES: Readonly<Record<BossKind, string>> = { keeper: 'Keeper', choir: 'Choir', listener: 'Listener' };

/** Echoes for the first boss a driver beats, for the second, and for every one after that. */
const REWARDS = [500, 750, 1_000] as const;

/** Each time around, a boss has this much more health and is this much faster, up to the last round. */
const ROUND = { health: 0.25, pace: 0.07 } as const;
/** The bosses get no stronger after this many times around, counted with the first. */
export const ROUNDS = 4;

/**
 * How many bosses there were before runs and profiles said so. A run keeps the bosses that it began with, so the
 * functions below take the number of kinds of that run. Without it, they mean the bosses of today.
 */
export const OLD_BOSS_KINDS = 2;
/** How many there were when each driver could choose a map for the first time. Until then, the bosses came in turn. */
export const KINDS_BEFORE_MAPS = 3;
const NOW: number = BOSS_KINDS.length;

/** A run gets the boss with the number of bosses that the driver has beaten before it. So the first boss is number 0. */
export const bossKind = (number: number, kinds = NOW): BossKind => pick(BOSS_KINDS, number % kinds);
export const bossName = (number: number, kinds = NOW): string => BOSS_NAMES[bossKind(number, kinds)];
/** Whether the driver has beaten a boss of this kind before. It comes back stronger. */
export const isReturn = (number: number, kinds = NOW): boolean => number >= kinds;
export const bossReward = (number: number): number => pick(REWARDS, number);

/** How often the driver beat the boss at this place in the order, by a count of wins from when the bosses came in turn, over and over. */
export const winsInTurn = (wins: number, kinds: number, place: number): number =>
  (place < kinds ? Math.max(0, Math.ceil((wins - place) / kinds)) : 0);

/**
 * How many bosses a driver has beaten by today's count, who has beaten so many when there were `kinds` of them.
 * Wins after the last kind were over bosses that came back. So a boss that is new since then is the next one.
 */
export const winsToday = (wins: number, kinds: number): number => (kinds === NOW ? wins : Math.min(wins, kinds, NOW));

/** Whether this version has the boss with this number. A run or a win from a newer one may have another. */
export const isKnownBoss = (number: number, kinds: number): boolean => number % kinds < NOW;

export interface Strength {
  /** The health is multiplied by this. */
  readonly health: number;
  /** The time between two attacks is multiplied by this. The signs before an attack never get too short, see the files of the bosses. */
  readonly pace: number;
}

/** How strong the boss with this number is, from 0 up to the last of `ROUNDS`. */
export const strengthOf = (number: number, kinds = NOW): number => Math.min(Math.floor(number / kinds), ROUNDS - 1);

export function bossStrength(number: number, kinds = NOW): Strength {
  const round = strengthOf(number, kinds);
  return { health: 1 + round * ROUND.health, pace: 1 - round * ROUND.pace };
}
