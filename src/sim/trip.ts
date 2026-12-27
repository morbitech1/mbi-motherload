import { ORES } from '../data/ores';
import { WORLD } from '../config';
import { cargoUnits, rigRow, type Game } from './state';

/** Rows in a band. Damage and cargo are kept for each band. */
export const BAND = 10;
const BANDS = Math.ceil((WORLD.soilRows + WORLD.chamberRows) / BAND) + 1;
export const bandOf = (row: number): number => Math.max(0, Math.floor(row / BAND));

/**
 * What happened since the rig left town. A trip starts when the rig goes below the ground and ends when it
 * stands in town again. A hop over the roofs does not start one. A ride from an outpost to town ends a
 * trip, and the ride back starts the next. In town the numbers of the last trip stay.
 */
export interface Trip {
  away: boolean;
  deepest: number;
  /** Tiles that the drill dug out. */
  tiles: number;
  /** How many of them were magma or gas. */
  heat: number;
  /** Used a jerrycan. */
  jerrycan: boolean;
  /** Used a slingshot, a recall line, or an outpost. */
  ride: boolean;
  /** Units dug up and put in the bay, indexed like ORES. */
  readonly mined: number[];
  /** Damage taken in each band. */
  readonly damage: number[];
  /** Units in the bay when the rig was last in this band or deeper. */
  readonly carried: number[];
}

export const newTrip = (away = false, ride = false): Trip => ({
  away, deepest: 0, tiles: 0, heat: 0, jerrycan: false, ride,
  mined: ORES.map(() => 0), damage: Array<number>(BANDS).fill(0), carried: Array<number>(BANDS).fill(0),
});

export const standsInTown = (g: Game): boolean => g.rig.grounded && g.rig.y < 0;

/** Follows the rig. Returns true in the step in which it comes home. */
export function stepTrip(g: Game): boolean {
  if (!g.trip.away && g.rig.y > 0) g.trip = newTrip(true);
  const { trip } = g;
  if (!trip.away) return false;
  const row = rigRow(g);
  trip.deepest = Math.max(trip.deepest, row);
  const units = cargoUnits(g);
  for (let band = bandOf(row); band >= 0; band--) trip.carried[band] = units;
  if (!standsInTown(g)) return false;
  trip.away = false;
  return true;
}
