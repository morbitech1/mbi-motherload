import { OUTPOST } from './outposts';

export const ITEM_IDS = ['jerrycan', 'foam', 'cap', 'breach', 'slingshot', 'recall', 'outpost', 'fork'] as const;
export type ItemId = (typeof ITEM_IDS)[number];

export type ItemEffect =
  | { readonly kind: 'refuel'; readonly liters: number }
  | { readonly kind: 'repair'; readonly points: number }
  | { readonly kind: 'blast'; readonly radius: 1 | 2; readonly bossDamage: number; readonly maxRock: number }
  | { readonly kind: 'fling' }
  | { readonly kind: 'recall' }
  | { readonly kind: 'outpost' }
  | { readonly kind: 'fork' };

/** What each takes off the Keeper as the first charge of a fight. */
export const CAP_DAMAGE = 50;
export const BREACH_DAMAGE = 140;

export interface Item {
  readonly name: string;
  /** Outpost kits get dearer with each one. See OUTPOST.prices. */
  readonly price: number;
  readonly blurb: string;
  readonly effect: ItemEffect;
}

/** Hotbar order follows ITEM_IDS: keys 1 to 8. */
export const ITEMS: Readonly<Record<ItemId, Item>> = {
  jerrycan: { name: 'Jerrycan', price: 500, blurb: 'Adds 25 L of fuel anywhere.', effect: { kind: 'refuel', liters: 25 } },
  foam: { name: 'Weld foam', price: 800, blurb: 'Restores 30 hull anywhere.', effect: { kind: 'repair', points: 30 } },
  cap: { name: 'Blast cap', price: 1_400, blurb: 'Falls up to 3 tiles, goes off after 0.7 seconds, and clears the 3x3 around it and a tile more below, ore included. Breaks boulders and ironstone.', effect: { kind: 'blast', radius: 1, bossDamage: CAP_DAMAGE, maxRock: 1 } },
  breach: { name: 'Breaching charge', price: 4_500, blurb: 'Falls up to 3 tiles, goes off after 0.7 seconds, and clears the 5x5 around it and a tile more below, ore included. Breaks every kind of rock.', effect: { kind: 'blast', radius: 2, bossDamage: BREACH_DAMAGE, maxRock: 3 } },
  slingshot: { name: 'Slingshot', price: 1_800, blurb: 'Hurls you above the surface. Be ready to brake.', effect: { kind: 'fling' } },
  recall: { name: 'Recall line', price: 9_000, blurb: 'Sets you down on the surface, unharmed.', effect: { kind: 'recall' } },
  outpost: { name: 'Outpost kit', price: OUTPOST.prices[0], blurb: 'Sets up a permanent way to and from town, 55\u00a0m down or deeper. It cannot be moved, and each kit costs more than the last.', effect: { kind: 'outpost' } },
  fork: { name: 'Tuning fork', price: 2_500, blurb: 'Calls down the nearest bell of the Choir. It stays down longer, and the others keep quiet.', effect: { kind: 'fork' } },
};
