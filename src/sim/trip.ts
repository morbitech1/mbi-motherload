import { depthMeters, type Game } from './state';

/** A rig that has not dug and is not this deep may have slipped into a shaft in town. */
const START_METERS = 20;

/**
 * Whether the rig is on a trip. That starts with the first tile that it digs or when it gets to START_METERS, and ends
 * when it stands in town again. A ride from an outpost to town ends a trip, and the ride back starts the next.
 */
export interface Trip { away: boolean }

export const standsInTown = (g: Game): boolean => g.rig.grounded && g.rig.y < 0;

export function startTrip(g: Game): void {
  g.trip.away = true;
}

/** Follows the rig, after each of its steps. */
export function stepTrip(g: Game): void {
  if (standsInTown(g)) g.trip.away = false;
  else if (depthMeters(g) >= START_METERS) startTrip(g);
}
