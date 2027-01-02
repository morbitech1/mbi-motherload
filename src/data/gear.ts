import type { ItemId } from './items';
import type { PartId } from './parts';

/**
 * What an equipment job asks for. Rock and light count over the whole run. Everything else counts in one
 * trip, and only once the rig is back in town. A job with `fromRow` counts what happens in that row or deeper.
 */
export type GearGoal =
  /** `oneTank` rules out a jerrycan and every ride, also the one down to an outpost. */
  | { readonly kind: 'tiles'; readonly count: number; readonly oneTank: boolean }
  | { readonly kind: 'depth'; readonly row: number; readonly oneTank: boolean }
  /** `rock` is a position in ROCKS. Only the drill counts, not a blast. */
  | { readonly kind: 'rock'; readonly rock: number; readonly count: number }
  | { readonly kind: 'damage'; readonly amount: number; readonly fromRow: number }
  /** Cargo that the rig flies up by itself. */
  | { readonly kind: 'lift'; readonly units: number; readonly fromRow: number }
  /** Tiles of magma that the rig drills into. Gas does not count, because it hurts more the deeper it is. */
  | { readonly kind: 'heat'; readonly count: number }
  | { readonly kind: 'units'; readonly count: number }
  /** Kinds of ore, with at least this many units of each. */
  | { readonly kind: 'kinds'; readonly count: number; readonly units: number }
  | { readonly kind: 'worth'; readonly cash: number }
  /** Cells the lamp has lit. */
  | { readonly kind: 'light'; readonly count: number; readonly fromRow: number };

export interface GearStep {
  readonly goal: GearGoal;
  readonly cash: number;
  readonly item?: ItemId;
}

/** The magma for a job takes at most this part of a full hull. The job stays closed until the driver has such a hull. */
export const MAGMA_SHARE = 0.7;

/**
 * One line of jobs for each part of the rig. A step opens when the driver has the tier at the same position
 * in PARTS and has done the step before it. So the first ones are open in a new game.
 *
 * The cash is a part of what the next tier costs, and the last steps pay about as much as the ones before
 * them. Damage and magma can cost the rig, so those steps pay more. The damage is at most half of a hull of the
 * same tier.
 */
export const GEAR: Readonly<Record<PartId, readonly GearStep[]>> = {
  drill: [
    { goal: { kind: 'tiles', count: 25, oneTank: false }, cash: 80, item: 'cap' },
    { goal: { kind: 'tiles', count: 60, oneTank: false }, cash: 600 },
    { goal: { kind: 'rock', rock: 0, count: 15 }, cash: 3_000 },
    { goal: { kind: 'rock', rock: 1, count: 25 }, cash: 13_000 },
    { goal: { kind: 'rock', rock: 2, count: 40 }, cash: 90_000 },
    { goal: { kind: 'rock', rock: 3, count: 60 }, cash: 120_000 },
  ],
  hull: [
    { goal: { kind: 'damage', amount: 6, fromRow: 10 }, cash: 100, item: 'foam' },
    { goal: { kind: 'damage', amount: 14, fromRow: 30 }, cash: 700, item: 'foam' },
    { goal: { kind: 'damage', amount: 26, fromRow: 80 }, cash: 3_500 },
    { goal: { kind: 'damage', amount: 45, fromRow: 160 }, cash: 16_000 },
    { goal: { kind: 'damage', amount: 80, fromRow: 260 }, cash: 110_000 },
    { goal: { kind: 'damage', amount: 120, fromRow: 380 }, cash: 150_000 },
  ],
  engine: [
    { goal: { kind: 'lift', units: 6, fromRow: 10 }, cash: 80, item: 'jerrycan' },
    { goal: { kind: 'lift', units: 11, fromRow: 30 }, cash: 600, item: 'slingshot' },
    { goal: { kind: 'lift', units: 18, fromRow: 80 }, cash: 3_000 },
    { goal: { kind: 'lift', units: 28, fromRow: 150 }, cash: 13_000 },
    { goal: { kind: 'lift', units: 45, fromRow: 240 }, cash: 90_000 },
    { goal: { kind: 'lift', units: 65, fromRow: 380 }, cash: 120_000 },
  ],
  tank: [
    { goal: { kind: 'depth', row: 15, oneTank: true }, cash: 80, item: 'jerrycan' },
    { goal: { kind: 'tiles', count: 50, oneTank: true }, cash: 500, item: 'jerrycan' },
    { goal: { kind: 'depth', row: 80, oneTank: true }, cash: 2_500 },
    { goal: { kind: 'tiles', count: 140, oneTank: true }, cash: 12_000 },
    { goal: { kind: 'depth', row: 260, oneTank: true }, cash: 80_000 },
    { goal: { kind: 'depth', row: 420, oneTank: true }, cash: 110_000 },
  ],
  cooling: [
    { goal: { kind: 'depth', row: 20, oneTank: false }, cash: 80, item: 'foam' },
    { goal: { kind: 'depth', row: 90, oneTank: false }, cash: 800 },
    { goal: { kind: 'heat', count: 1 }, cash: 4_500 },
    { goal: { kind: 'heat', count: 3 }, cash: 18_000 },
    { goal: { kind: 'heat', count: 5 }, cash: 110_000 },
    { goal: { kind: 'heat', count: 8 }, cash: 150_000 },
  ],
  bay: [
    { goal: { kind: 'units', count: 7 }, cash: 120 },
    { goal: { kind: 'units', count: 13 }, cash: 600 },
    { goal: { kind: 'kinds', count: 3, units: 5 }, cash: 3_000 },
    { goal: { kind: 'worth', cash: 9_000 }, cash: 13_000 },
    { goal: { kind: 'kinds', count: 4, units: 9 }, cash: 90_000 },
    { goal: { kind: 'worth', cash: 500_000 }, cash: 120_000 },
  ],
  lamp: [
    { goal: { kind: 'light', count: 300, fromRow: 10 }, cash: 80, item: 'cap' },
    { goal: { kind: 'light', count: 700, fromRow: 30 }, cash: 500 },
    { goal: { kind: 'light', count: 1_200, fromRow: 80 }, cash: 2_500 },
    { goal: { kind: 'light', count: 1_800, fromRow: 160 }, cash: 12_000 },
    { goal: { kind: 'light', count: 2_600, fromRow: 260 }, cash: 80_000 },
    { goal: { kind: 'light', count: 3_400, fromRow: 380 }, cash: 110_000 },
  ],
};
