import { formatCash } from '../util';

export const PERK_IDS = ['savings', 'dig', 'fuel', 'armor', 'price', 'kit'] as const;
export type PerkId = (typeof PERK_IDS)[number];

export interface PerkLevel {
  /** Echoes. */
  readonly price: number;
  readonly value: number;
}

export interface Perk {
  readonly name: string;
  readonly describe: (value: number) => string;
  readonly levels: readonly PerkLevel[];
}

const percent = (v: number): string => `${Math.round(v * 100)}%`;

/** Permanent upgrades. A run uses the levels the driver owned when it started. */
export const PERKS: Readonly<Record<PerkId, Perk>> = {
  savings: {
    name: 'Savings account',
    describe: (v) => `Start with ${formatCash(v)} more`,
    levels: [
      { price: 6, value: 500 }, { price: 14, value: 1_500 }, { price: 30, value: 5_000 },
      { price: 65, value: 15_000 }, { price: 130, value: 50_000 },
    ],
  },
  dig: {
    name: 'Practiced hands',
    describe: (v) => `Dig ${percent(v)} faster`,
    levels: [
      { price: 8, value: 0.08 }, { price: 18, value: 0.16 }, { price: 40, value: 0.24 },
      { price: 80, value: 0.32 }, { price: 150, value: 0.4 },
    ],
  },
  fuel: {
    name: 'Light touch',
    describe: (v) => `Burn ${percent(v)} less fuel`,
    levels: [
      { price: 6, value: 0.06 }, { price: 14, value: 0.12 }, { price: 32, value: 0.18 },
      { price: 65, value: 0.24 }, { price: 120, value: 0.3 },
    ],
  },
  armor: {
    name: 'Steady nerves',
    describe: (v) => `Take ${percent(v)} less damage`,
    levels: [
      { price: 6, value: 0.08 }, { price: 14, value: 0.16 }, { price: 32, value: 0.24 },
      { price: 65, value: 0.32 }, { price: 120, value: 0.4 },
    ],
  },
  price: {
    name: 'Good name',
    describe: (v) => `Sell ore for ${percent(v)} more`,
    levels: [
      { price: 10, value: 0.06 }, { price: 22, value: 0.12 }, { price: 50, value: 0.18 },
      { price: 95, value: 0.24 }, { price: 170, value: 0.3 },
    ],
  },
  kit: {
    name: 'Old friend at Odds & Ends',
    describe: () => 'Start with an outpost kit',
    levels: [{ price: 40, value: 1 }],
  },
};

export type PerkLevels = Readonly<Record<PerkId, number>>;
export const NO_PERKS: PerkLevels = { savings: 0, dig: 0, fuel: 0, armor: 0, price: 0, kit: 0 };

/** What a perk is worth at a level. Level 0 is worth nothing. */
export const perkValue = (levels: PerkLevels, id: PerkId): number => PERKS[id].levels[levels[id] - 1]?.value ?? 0;
