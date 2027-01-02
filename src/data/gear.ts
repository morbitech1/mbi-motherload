import type { ItemId } from './items';
import type { PartId } from './parts';

/**
 * What a job for a part of the rig asks for. Nothing counts before the driver takes the job.
 *
 * The work itself is what needs the part: no goal below looks at the tier of a part, apart from the one shield that has
 * nothing to show above the magma. So the numbers have to lie between what two tiers can do.
 */
export type GearGoal =
  /** Tiles that the drill digs out. */
  | { readonly kind: 'tiles'; readonly count: number }
  /** Tiles that the drill digs out within some seconds, from one row to another. Ground gets slower to dig with depth. */
  | { readonly kind: 'speed'; readonly count: number; readonly seconds: number; readonly fromRow: number; readonly toRow: number }
  /** `rock` is a position in ROCKS. Only the drill counts, not a blast. */
  | { readonly kind: 'rock'; readonly rock: number; readonly count: number }
  /** What the hull lacks, in this row or deeper. */
  | { readonly kind: 'damage'; readonly amount: number; readonly row: number }
  /** Rows straight up within some seconds, with so much weight in the bay. Only the engine counts. */
  | { readonly kind: 'climb'; readonly rows: number; readonly seconds: number; readonly weight: number }
  /** What the tank lacks. */
  | { readonly kind: 'fuel'; readonly liters: number }
  /** `tier` is a position in PARTS. Without it, every shield will do. */
  | { readonly kind: 'depth'; readonly row: number; readonly tier?: number }
  /** Tiles of magma that each cost no more than `most` of the hull. */
  | { readonly kind: 'magma'; readonly count: number; readonly most: number }
  /** Units of ore in the bay. */
  | { readonly kind: 'units'; readonly count: number }
  /** New tiles that the lamp lights at least `away` tiles to the side. */
  | { readonly kind: 'light'; readonly count: number; readonly away: number };

export interface GearStep {
  readonly goal: GearGoal;
  readonly item?: ItemId;
}

/**
 * The job of each part for each tier of the board. It is open to every rig, and only one with the part of that tier can
 * do it. What the tier before gets to is in the comments. A rig that has just the part and is a tier behind with
 * everything else can do all of them too.
 */
export const GEAR: Readonly<Record<PartId, readonly GearStep[]>> = {
  drill: [
    { goal: { kind: 'tiles', count: 25 }, item: 'cap' },
    // No rock is that high up. The first drill takes at least 12 seconds. The second one takes up to 9.5, and further down it gets too slow as well.
    { goal: { kind: 'speed', count: 12, seconds: 11, fromRow: 20, toRow: 40 } },
    { goal: { kind: 'rock', rock: 0, count: 12 } },
    { goal: { kind: 'rock', rock: 1, count: 20 } },
    { goal: { kind: 'rock', rock: 2, count: 30 } },
    { goal: { kind: 'rock', rock: 3, count: 40 } },
  ],
  // More than the whole hull of the tier before.
  hull: [
    { goal: { kind: 'damage', amount: 6, row: 10 }, item: 'foam' },
    { goal: { kind: 'damage', amount: 24, row: 30 }, item: 'foam' },
    { goal: { kind: 'damage', amount: 40, row: 80 } },
    { goal: { kind: 'damage', amount: 66, row: 150 } },
    { goal: { kind: 'damage', amount: 110, row: 265 } },
    { goal: { kind: 'damage', amount: 175, row: 390 } },
  ],
  // About what the engine of the tier before can just carry, which makes that one take about a quarter longer than it may.
  engine: [
    { goal: { kind: 'climb', rows: 10, seconds: 5, weight: 5 }, item: 'jerrycan' },
    { goal: { kind: 'climb', rows: 20, seconds: 5.5, weight: 8 }, item: 'slingshot' },
    { goal: { kind: 'climb', rows: 30, seconds: 7, weight: 15 } },
    { goal: { kind: 'climb', rows: 40, seconds: 8, weight: 28 } },
    { goal: { kind: 'climb', rows: 50, seconds: 9.5, weight: 50 } },
    { goal: { kind: 'climb', rows: 60, seconds: 11, weight: 90 } },
  ],
  // More than the whole tank of the tier before.
  tank: [
    { goal: { kind: 'fuel', liters: 7 }, item: 'jerrycan' },
    { goal: { kind: 'fuel', liters: 13 }, item: 'jerrycan' },
    { goal: { kind: 'fuel', liters: 22 } },
    { goal: { kind: 'fuel', liters: 37 } },
    { goal: { kind: 'fuel', liters: 60 } },
    { goal: { kind: 'fuel', liters: 98 } },
  ],
  // `most` is between what the shield of the tier and the one before let through. With the right one, a hull of the tier before outlasts all of it.
  cooling: [
    { goal: { kind: 'depth', row: 20 }, item: 'foam' },
    { goal: { kind: 'depth', row: 60, tier: 1 } },
    { goal: { kind: 'magma', count: 1, most: 36 } },
    { goal: { kind: 'magma', count: 2, most: 28 } },
    { goal: { kind: 'magma', count: 4, most: 20 } },
    { goal: { kind: 'magma', count: 8, most: 12 } },
  ],
  // More than the whole bay of the tier before.
  bay: [
    { goal: { kind: 'units', count: 7 } },
    { goal: { kind: 'units', count: 12 } },
    { goal: { kind: 'units', count: 20 } },
    { goal: { kind: 'units', count: 32 } },
    { goal: { kind: 'units', count: 50 } },
    { goal: { kind: 'units', count: 75 } },
  ],
  // `away` is half a tile past the reach of the lamp of the tier before, where that is bright.
  lamp: [
    { goal: { kind: 'light', count: 300, away: 0 }, item: 'cap' },
    { goal: { kind: 'light', count: 120, away: 7 } },
    { goal: { kind: 'light', count: 160, away: 9 } },
    { goal: { kind: 'light', count: 220, away: 11 } },
    { goal: { kind: 'light', count: 280, away: 14 } },
    { goal: { kind: 'light', count: 360, away: 17 } },
  ],
};
