import { ORES } from '../data/ores';
import type { PartId } from '../data/parts';
import { WORLD } from '../config';
import { cargoUnits, depthMeters, rigRow, type Game } from './state';

/** Rows in a band. Damage and cargo are kept for each band. */
export const BAND = 10;
const BANDS = Math.ceil((WORLD.soilRows + WORLD.chamberRows) / BAND) + 1;
export const bandOf = (row: number): number => Math.max(0, Math.floor(row / BAND));

/** A rig that has not dug and is not this deep may have slipped into a shaft in town. */
const START_METERS = 20;

/**
 * What happened since the rig left town. A trip starts with the first tile that the rig digs or when it gets
 * to START_METERS, and ends when it stands in town again. A ride from an outpost to town ends a trip, and the
 * ride back starts the next. In town the numbers of the last trip stay.
 */
export interface Trip {
  away: boolean;
  deepest: number;
  /** Tiles that the drill dug out. */
  tiles: number;
  /** How many of them were magma. */
  heat: number;
  /** Used a jerrycan. */
  jerrycan: boolean;
  /** Used a slingshot, a recall line, or an outpost. */
  ride: boolean;
  /** Units dug up and put in the bay, indexed like ORES. */
  readonly mined: number[];
  /** Damage taken in each band. */
  readonly damage: number[];
  /** Units in the bay when the rig was last in this band. It flies up through all of them. */
  readonly carried: number[];
  /** Parts whose job said that it only needs the way home. */
  readonly told: PartId[];
}

export const newTrip = (away = false, ride = false): Trip => ({
  away, deepest: 0, tiles: 0, heat: 0, jerrycan: false, ride,
  mined: ORES.map(() => 0), damage: Array<number>(BANDS).fill(0), carried: Array<number>(BANDS).fill(0), told: [],
});

export const standsInTown = (g: Game): boolean => g.rig.grounded && g.rig.y < 0;

export function startTrip(g: Game): void {
  if (!g.trip.away) g.trip = newTrip(true);
}

/** Follows the rig. Returns true in the step in which it comes home. */
export function stepTrip(g: Game): boolean {
  if (depthMeters(g) >= START_METERS) startTrip(g);
  const { trip } = g;
  if (!trip.away) return false;
  const row = rigRow(g);
  trip.deepest = Math.max(trip.deepest, row);
  trip.carried[bandOf(row)] = cargoUnits(g);
  if (!standsInTown(g)) return false;
  trip.away = false;
  return true;
}
