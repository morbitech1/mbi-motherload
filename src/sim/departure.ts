import { stepGear } from './gear';
import { reopen, runOf } from './save';
import { parked, type Departure, type Game } from './state';
import { standsInTown, type Trip } from './trip';
import { radioOf } from '../data/radio';

/**
 * The run as it is now, but with the rig on the landing pad. `trip` is the last one that it came home from. Something is left of
 * the hull, also if this is a lost rig. The rig did not come home from anywhere, so no achievement may take it for one that did.
 */
export function depart(g: Game, trip: Trip = g.trip): Departure {
  const run: Record<string, unknown> = JSON.parse(JSON.stringify({
    ...runOf(g), trip, rig: { ...g.rig, ...parked(), hull: Math.max(1, g.rig.hull) }, flip: { ...g.flip, pull: 1, left: 0, due: null },
    feats: { ...g.feats, deepest: 0, leftEdge: 0, rightEdge: 0, flung: false },
  }));
  return { run, cells: g.world.cells.slice(), seen: g.seen.slice() };
}

/**
 * Ends the trip of a rig that touches the ground of the town and goes on through it in the same step. Returns how the run is
 * in between, because a loss on the next trip goes back to that.
 */
export function comeHome(g: Game): Departure {
  stepGear(g);
  return depart(g);
}

/**
 * Call this after each step of the rig. It keeps the run as it was when the rig left town, for as long as the rig is away.
 * A rig that is away without that, such as one from a save that is older than this, keeps the run as it is now. `trip` is
 * the one from before the step, and `wasInTown` says whether the rig stood in town then.
 */
export function followDeparture(g: Game, trip: Trip, wasInTown: boolean): void {
  // A lost rig still needs it, also one that broke on the ground of the town.
  if (g.status.kind !== 'active') return;
  // A rig can land and start to dig in the same step. It came home all the same, and the next step counts as the start of a new trip.
  if (standsInTown(g) && (!wasInTown || g.rig.action.kind === 'free')) g.departure = null;
  else g.departure ??= depart(g, trip);
}

/**
 * The run after its rig was lost. The rig is back in town, and all that it dug, saw, found, used, and did for jobs since it last
 * left is undone. The driver does not have to hear the radio twice. But a message that came with money comes again, because that
 * money is gone too.
 */
export function respawn(lost: Game): Game {
  const g = (lost.departure && reopen(lost.departure)) ?? reopen(depart(lost));
  if (!g) throw new Error('the run cannot go back to town');
  const paid = new Set(radioOf(g).filter(({ bonus }) => bonus !== undefined).map(({ id }) => id));
  g.radioLog.push(...lost.radioLog.filter((id) => !g.radioLog.includes(id) && !paid.has(id)));
  // The clock never goes back, or a copy of the run on another device would seem to be further than this one.
  g.playTime = lost.playTime;
  return g;
}
