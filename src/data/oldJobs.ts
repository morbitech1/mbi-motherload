import type { ItemId } from './items';
import type { PartId } from './parts';

/**
 * What the jobs for the equipment paid before they were offers on the board. Each part had a line of them, and a run from
 * back then can have some that are done and not paid. Nothing else uses these.
 */
export const OLD_GEAR_PAY: Readonly<Record<PartId, readonly number[]>> = {
  drill: [80, 600, 3_000, 13_000, 90_000, 120_000],
  hull: [100, 700, 3_500, 16_000, 110_000, 150_000],
  engine: [80, 600, 3_000, 13_000, 90_000, 120_000],
  tank: [80, 500, 2_500, 12_000, 80_000, 110_000],
  cooling: [80, 800, 4_500, 18_000, 110_000, 150_000],
  bay: [120, 600, 3_000, 13_000, 90_000, 120_000],
  lamp: [80, 500, 2_500, 12_000, 80_000, 110_000],
};

/** The items that the first of them brought along, in the same order. */
export const OLD_GEAR_ITEMS: Readonly<Record<PartId, readonly ItemId[]>> = {
  drill: ['cap'],
  hull: ['foam', 'foam'],
  engine: ['jerrycan', 'slingshot'],
  tank: ['jerrycan', 'jerrycan'],
  cooling: ['foam'],
  bay: [],
  lamp: ['cap'],
};
