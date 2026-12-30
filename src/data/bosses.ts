import { pick } from '../util';

/** The maps of the bosses open in this order. A new one goes at the end. */
export const BOSS_KINDS = ['keeper', 'choir', 'listener', 'vise', 'understudy'] as const;
export type BossKind = (typeof BOSS_KINDS)[number];

/** Comes after "the" in every text. */
export const BOSS_NAMES: Readonly<Record<BossKind, string>> = { keeper: 'Keeper', choir: 'Choir', listener: 'Listener', vise: 'Vise', understudy: 'Understudy' };

/** Echoes for a win over each boss at the first strength. */
const PAY: Readonly<Record<BossKind, number>> = { keeper: 500, choir: 750, listener: 1_000, vise: 1_250, understudy: 1_500 };
/** Each strength above the first pays this much more of that. */
const PAY_STEP = 0.25;
/** The same from when the bosses came in turn: for the first win, for the second, and for every one after that. */
const PAY_IN_TURN = [500, 750, 1_000] as const;

/** Each strength of a boss above the first has this much more health and is this much faster. */
const ROUND = { health: 0.25, pace: 0.07 } as const;
/** How many strengths a boss has. The driver chooses one for a run, and beats them one after the other. */
export const ROUNDS = 4;

/**
 * How many bosses there were before runs and profiles said so. A run keeps the bosses that it began with, so the
 * functions below take the number of kinds of that run. Without it, they mean the bosses of today.
 */
export const OLD_BOSS_KINDS = 2;
/** How many there were when each driver could choose a map for the first time. Until then, the bosses came in turn. */
export const KINDS_BEFORE_MAPS = 3;
const NOW: number = BOSS_KINDS.length;

/**
 * A number stands for a boss and its strength. The bosses with the first strength come first, then all of them with
 * the second. Before the driver could choose, this was the number of bosses beaten so far.
 */
export const bossKind = (number: number, kinds = NOW): BossKind => pick(BOSS_KINDS, number % kinds);
export const bossName = (number: number, kinds = NOW): string => BOSS_NAMES[bossKind(number, kinds)];
export const numberOf = (kind: BossKind, strength: number): number => strength * NOW + BOSS_KINDS.indexOf(kind);

/** The echoes for a win. They come in fives. */
export const bossPay = (kind: BossKind, strength: number): number => Math.ceil(PAY[kind] * (1 + strength * PAY_STEP) / 5) * 5;

/** What a run knows of its driver and promises them. Nothing changes it once the run has begun. */
export interface Terms {
  /** How many bosses had fallen before. They fall in the order of the maps, so this also says which. */
  readonly beatenBefore: number;
  /** The echoes for the boss of this run. */
  readonly bossPay: number;
}

/** How many bosses must have fallen before a driver can choose this one at this strength. */
export const fallenBefore = (kind: BossKind, strength: number): number => BOSS_KINDS.indexOf(kind) + Math.min(strength, 1);

/** Whether the boss of a run had fallen before. Then the driver knows it, and has its move already. */
export const isReturn = (number: number, kinds = NOW, beatenBefore = winsToday(number, kinds)): boolean =>
  BOSS_KINDS.indexOf(bossKind(number, kinds)) < beatenBefore;

/** How often the driver beat the boss at this place in the order, by a count of wins from when the bosses came in turn, over and over. */
export const winsInTurn = (wins: number, kinds: number, place: number): number =>
  (place < kinds ? Math.max(0, Math.ceil((wins - place) / kinds)) : 0);

/**
 * How many bosses a driver has beaten by today's count, who has beaten so many when there were `kinds` of them.
 * Wins after the last kind were over bosses that came back. So a boss that is new since then is the next one.
 */
export const winsToday = (wins: number, kinds = NOW): number => Math.min(wins, kinds, NOW);

/** What a win paid when the bosses came in turn. */
export const payInTurn = (number: number): number => pick(PAY_IN_TURN, number);

/** For a run from when the bosses came in turn. It pays what it promised, or what the same win pays now if that is more. */
export const termsInTurn = (number: number, kinds = NOW): Terms => ({
  beatenBefore: winsToday(number, kinds),
  bossPay: Math.max(payInTurn(number), bossPay(bossKind(number, kinds), strengthOf(number, kinds))),
});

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

/** For players, the strengths count from 1. The first one goes without saying. */
export const atStrength = (strength: number): string => (strength === 0 ? '' : ` at strength ${strength + 1}`);
/** The boss with this number after "the", as in "the Keeper at strength 2". */
export const bossTitle = (number: number, kinds = NOW): string => bossName(number, kinds) + atStrength(strengthOf(number, kinds));
/** What a strength changes. */
export const strengthText = (strength: number): string =>
  (strength === 0 ? 'the usual health and speed' : `${Math.round(strength * ROUND.health * 100)}% more health, attacks ${Math.round(strength * ROUND.pace * 100)}% faster`);

export function bossStrength(number: number, kinds = NOW): Strength {
  const round = strengthOf(number, kinds);
  return { health: 1 + round * ROUND.health, pace: 1 - round * ROUND.pace };
}
