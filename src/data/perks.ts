export const PERK_IDS = ['jobs', 'dig', 'fuel', 'armor', 'price', 'kit'] as const;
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

/**
 * Permanent upgrades. A run uses the levels the driver owned when it started. The first levels are cheap,
 * so the first run you end already helps. The last two cost far more, because a long run that ends with a win brings about 1,200 to 1,900.
 */
export const PERKS: Readonly<Record<PerkId, Perk>> = {
  jobs: {
    name: 'Good references',
    describe: (v) => `Jobs pay ${percent(v)} more`,
    levels: [
      { price: 5, value: 0.2 }, { price: 14, value: 0.4 }, { price: 40, value: 0.6 },
      { price: 250, value: 0.8 }, { price: 750, value: 1 },
    ],
  },
  dig: {
    name: 'Practiced hands',
    describe: (v) => `Dig ${percent(v)} faster`,
    levels: [
      { price: 6, value: 0.1 }, { price: 16, value: 0.2 }, { price: 45, value: 0.3 },
      { price: 275, value: 0.4 }, { price: 825, value: 0.5 },
    ],
  },
  fuel: {
    name: 'Light touch',
    describe: (v) => `Burn ${percent(v)} less fuel`,
    levels: [
      { price: 4, value: 0.07 }, { price: 11, value: 0.14 }, { price: 30, value: 0.21 },
      { price: 190, value: 0.28 }, { price: 560, value: 0.35 },
    ],
  },
  armor: {
    name: 'Steady nerves',
    describe: (v) => `Take ${percent(v)} less damage`,
    levels: [
      { price: 4, value: 0.08 }, { price: 11, value: 0.16 }, { price: 30, value: 0.24 },
      { price: 190, value: 0.32 }, { price: 560, value: 0.4 },
    ],
  },
  price: {
    name: 'Good name',
    describe: (v) => `Sell ore for ${percent(v)} more`,
    levels: [
      { price: 6, value: 0.08 }, { price: 16, value: 0.16 }, { price: 45, value: 0.24 },
      { price: 275, value: 0.32 }, { price: 825, value: 0.4 },
    ],
  },
  kit: {
    name: 'Old friend at Odds & Ends',
    describe: () => 'Start with an outpost kit',
    levels: [{ price: 25, value: 1 }],
  },
};

export type PerkLevels = Readonly<Record<PerkId, number>>;
export const NO_PERKS: PerkLevels = { jobs: 0, dig: 0, fuel: 0, armor: 0, price: 0, kit: 0 };

/** What a perk is worth at a level. Level 0 is worth nothing. */
export const perkValue = (levels: PerkLevels, id: PerkId): number => PERKS[id].levels[levels[id] - 1]?.value ?? 0;
