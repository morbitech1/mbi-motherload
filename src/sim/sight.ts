import { SIGHT, WORLD } from '../config';
import { clamp } from '../util';
import { partValue, type Game } from './state';

/** What the driver knows about a cell of ground. A remembered cell shows what is in it, but nothing that moves. */
export type Sight = 'unseen' | 'remembered' | 'lit';

/** How far the lamp reaches from the middle of the rig. The lit area is an ellipse. */
export function lampReach(g: Pick<Game, 'upgrades'>): { readonly across: number; readonly upDown: number } {
  const tiles = partValue(g, 'lamp');
  // The half tile is the rig's own.
  return { across: tiles + 0.5, upDown: Math.max(SIGHT.minUpDown, 5 + tiles / 4) };
}

/** The Keeper's chamber is one open room, so a rig in it sees all of it. */
export const inChamber = (g: Game): boolean => g.rig.y > WORLD.soilRows;

/** Where a point lies in the lamp's light: 0 is the rig, and 1 is the edge. */
export function lampDistance(g: Game, x: number, y: number): number {
  const { across, upDown } = lampReach(g);
  return Math.hypot((x - g.rig.x) / across, (y - g.rig.y) / upDown);
}

/** Whether a cell has light of its own: the top of the ground, the chamber around the rig, and the outposts. */
export const litWithoutLamp = (g: Game, x: number, y: number): boolean =>
  y < SIGHT.openRows
  || (y >= WORLD.soilRows && inChamber(g))
  || g.outposts.some((o) => Math.hypot(o.x - x, o.row - y) <= SIGHT.outpostRadius);

/** Rock beyond the map counts as seen where the edge of the map next to it is. */
export function sightAt(g: Game, x: number, y: number): Sight {
  if (litWithoutLamp(g, x, y) || lampDistance(g, x + 0.5, y + 0.5) <= 1) return 'lit';
  const column = clamp(x, 0, g.world.width - 1);
  const row = clamp(y, 0, g.world.height - 1);
  return g.seen[row * g.world.width + column] === 1 ? 'remembered' : 'unseen';
}

/** Remembers everything in the light of the lamp. This runs in every step, so it fills whole rows at once. */
export function look(g: Game): void {
  const { rig, seen } = g;
  const { across, upDown } = lampReach(g);
  if (inChamber(g)) seen.fill(1, WORLD.soilRows * WORLD.width);
  const last = Math.min(WORLD.soilRows + WORLD.chamberRows - 1, Math.floor(rig.y + upDown - 0.5));
  for (let y = Math.max(0, Math.ceil(rig.y - upDown - 0.5)); y <= last; y++) {
    const half = across * Math.sqrt(1 - ((y + 0.5 - rig.y) / upDown) ** 2);
    const from = Math.max(0, Math.ceil(rig.x - half - 0.5));
    const to = Math.min(WORLD.width - 1, Math.floor(rig.x + half - 0.5));
    seen.fill(1, y * WORLD.width + from, y * WORLD.width + to + 1);
  }
}
