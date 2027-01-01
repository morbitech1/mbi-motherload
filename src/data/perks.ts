import { list, pick } from '../util';
import type { ItemId } from './items';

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

/** What a driver has from the start, one thing more with each level of this upgrade. None of it is fuel, which would take a new rig down to the echoes. */
const KIT: readonly { readonly item: ItemId; readonly text: string }[] = [
  { item: 'outpost', text: 'an outpost kit' }, { item: 'slingshot', text: 'a slingshot' }, { item: 'recall', text: 'a recall line' },
];

/** The prices of eight levels. */
const COMMON = [12, 35, 100, 280, 650, 1_100, 1_550, 1_900] as const;
/** For the two that only help a driver to stay alive. */
const LOWER = [8, 25, 75, 220, 500, 850, 1_250, 1_550] as const;
const levels = (prices: readonly number[], values: readonly number[]): readonly PerkLevel[] =>
  prices.map((price, i) => ({ price, value: pick(values, i) }));

/**
 * Permanent upgrades. A run uses the levels the driver owned when it started. The first levels are cheap, so the first
 * run you end already helps. All of them, with the augments for echoes, cost about what 17 of the 20 wins in the game
 * bring to a driver who finds 700 more in each of these runs.
 */
export const PERKS: Readonly<Record<PerkId, Perk>> = {
  jobs: { name: 'Good references', describe: (v) => `Jobs pay ${percent(v)} more`, levels: levels(COMMON, [0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6]) },
  dig: { name: 'Practiced hands', describe: (v) => `Dig ${percent(v)} faster`, levels: levels(COMMON, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) },
  fuel: { name: 'Light touch', describe: (v) => `Burn ${percent(v)} less fuel`, levels: levels(LOWER, [0.07, 0.14, 0.21, 0.28, 0.35, 0.38, 0.42, 0.45]) },
  armor: { name: 'Steady nerves', describe: (v) => `Take ${percent(v)} less damage`, levels: levels(LOWER, [0.08, 0.16, 0.24, 0.32, 0.4, 0.45, 0.5, 0.55]) },
  price: { name: 'Good name', describe: (v) => `Sell ore for ${percent(v)} more`, levels: levels(COMMON, [0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 0.6, 0.7]) },
  kit: {
    name: 'Old friend at Odds & Ends',
    describe: (v) => `Start with ${list(KIT.slice(0, v).map(({ text }) => text))}`,
    levels: levels([40, 300, 900], [1, 2, 3]),
  },
};

export type PerkLevels = Readonly<Record<PerkId, number>>;
export const NO_PERKS: PerkLevels = { jobs: 0, dig: 0, fuel: 0, armor: 0, price: 0, kit: 0 };

/** What a perk is worth at a level. Level 0 is worth nothing. */
export const perkValue = (levels: PerkLevels, id: PerkId): number => PERKS[id].levels[levels[id] - 1]?.value ?? 0;

/** How many of an item a driver with these levels has when a run starts. */
export const inKit = (levels: PerkLevels, id: ItemId): 0 | 1 => (KIT.slice(0, perkValue(levels, 'kit')).some(({ item }) => item === id) ? 1 : 0);
