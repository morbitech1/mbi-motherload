import { pick } from '../util';
import { PARTS } from './parts';

export interface Rock {
  readonly name: string;
  readonly plural: string;
  /** Lowest drill tier that cuts it, counted from 0 like PARTS.drill.tiers. */
  readonly minDrill: number;
  readonly firstRow: number;
}

/** Order matters: world cells and blast strength refer to rocks by index, from weakest to hardest. */
export const ROCKS: readonly Rock[] = [
  { name: 'Boulder', plural: 'boulders', minDrill: 2, firstRow: 45 },
  { name: 'Ironstone', plural: 'ironstone', minDrill: 3, firstRow: 150 },
  { name: 'Obsidian', plural: 'obsidian', minDrill: 4, firstRow: 270 },
  { name: 'Crownrock', plural: 'crownrock', minDrill: 5, firstRow: 390 },
];

/** What a driver reads who cannot cut a rock. */
export const drillNeed = ({ name, minDrill }: Rock): string => `${name} needs ${pick(PARTS.drill.tiers, minDrill).name}`;

/**
 * How much longer rock takes than soil, by how many tiers the drill is above the minimum. Cutting a
 * shelf costs as much as digging about 8, 4, or 1 tiles sideways, so a gap that close is quicker.
 */
export const ROCK_SLOWDOWN: readonly number[] = [5, 3, 1.6];

/** How many rows thick a shelf of rock is. */
export const SHELF_ROWS = 2;
