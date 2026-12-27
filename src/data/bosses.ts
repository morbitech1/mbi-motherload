import { pick } from '../util';

/** The bosses come in this order, and then again from the start. */
export const BOSS_KINDS = ['keeper'] as const;
export type BossKind = (typeof BOSS_KINDS)[number];

export interface BossInfo {
  /** Comes after "the" in every text. */
  readonly name: string;
  /** What the driver sees and hears after a win, one page each. */
  readonly story: readonly string[];
}

export const BOSSES: Readonly<Record<BossKind, BossInfo>> = {
  keeper: {
    name: 'Keeper',
    story: [
      'The heartstone cracks, and the thing that called itself the Keeper settles onto the chamber floor. Under nine years of crystal is a mining rig with the same model plate as yours.',
      'The hatch opens. Quill climbs out, thin and blinking, and asks what year it is.',
      'Behind you the heart of the moon keeps beating. You could cut it out and sell it. Quill shakes their head, and you find you agree. You file the claim as empty.',
      'Tallow & Finch pays out nine years of back wages and takes the rig back. Quill buys a chair, a desk, and a radio. "I will be on the band," they say. "Your next claim hums too."',
    ],
  },
};

/** Echoes for the first boss a driver beats, for the second, and for every one after that. */
const REWARDS = [500, 750, 1_000] as const;

/** A run gets the boss with the number of bosses that the driver has beaten before it. So the first boss is number 0. */
export const bossKind = (number: number): BossKind => pick(BOSS_KINDS, number % BOSS_KINDS.length);
export const bossInfo = (number: number): BossInfo => BOSSES[bossKind(number)];
export const bossReward = (number: number): number => pick(REWARDS, number);
