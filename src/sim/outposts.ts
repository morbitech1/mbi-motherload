import { RIG, WORLD } from '../config';
import { OUTPOST } from '../data/outposts';
import { inKit } from '../data/perks';
import { depart } from './departure';
import { placeRig, rideHome } from './rig';
import type { Game } from './state';
import { CELL, tileOf } from './tiles';
import { newTrip } from './trip';
import { canDigOnFrom, getCell, setCell } from './world';

/** The cell an outpost stands in. The cell under it can never be dug. */
export interface Outpost {
  readonly x: number;
  readonly row: number;
}

const kits = (g: Game): number => g.outposts.length + g.items.outpost;

/** Price of the next kit, or null after the last one. A kit from the permanent upgrades does not raise it. */
export const kitPrice = (g: Game): number | null => OUTPOST.prices[Math.max(0, kits(g) - inKit(g.perks, 'outpost'))] ?? null;

export const outpostMeters = (o: Outpost): number => (o.row + 1) * WORLD.metersPerRow;

/** Where an outpost lies, seen from the landing pad. */
export function outpostSide(o: Outpost): string {
  const meters = Math.round((o.x + 0.5 - WORLD.spawnX) * WORLD.metersPerRow);
  return meters === 0 ? 'straight down' : `${Math.abs(meters)}\u00a0m ${meters < 0 ? 'left' : 'right'}`;
}

/** Why an outpost cannot stand where the rig is, or null if it can. */
export function outpostProblem(g: Game): string | null {
  const { rig, world, flip } = g;
  const x = Math.floor(rig.x);
  const row = Math.floor(rig.y);
  if (row < OUTPOST.minRow) return `Outposts work from ${(OUTPOST.minRow + 1) * WORLD.metersPerRow} m down`;
  if (row > OUTPOST.maxRow) return 'Too close to the chamber';
  if (!rig.grounded || rig.onBoss || rig.action.kind !== 'free') return 'Stand still on the ground first';
  if (flip.pull < 0) return 'Not on the ceiling. It would fall';
  if (g.outposts.some((o) => Math.hypot(o.x - x, o.row - row) < OUTPOST.spacing)) return 'Too close to another outpost';
  // The floor gets sealed. That would close the shaft next to a ledge, or bury what is there for good.
  const below = tileOf(getCell(world, x, row + 1)).kind;
  if (below === 'empty') return 'Move away from the edge first';
  if (below === 'ore' || below === 'relic' || below === 'echo') return 'Dig out what is right below first';
  if (!canDigOnFrom(world, x, row, g.upgrades.drill, OUTPOST.wayDown)) return 'An outpost here would block the way down. Try higher up';
  return null;
}

export function buildOutpost(g: Game): void {
  const outpost = { x: Math.floor(g.rig.x), row: Math.floor(g.rig.y) };
  setCell(g.world, outpost.x, outpost.row + 1, CELL.foundation);
  g.outposts.push(outpost);
}

export const isOutpostCell = (g: Game, x: number, y: number): boolean => g.outposts.some((o) => o.x === x && o.row === y);

/** A place where the rig can travel: the landing pad, once there is an outpost, or an outpost. */
export type Gate = { readonly kind: 'pad' } | { readonly kind: 'outpost'; readonly outpost: Outpost };

export function gateAt(g: Game): Gate | null {
  const { rig, flip } = g;
  if (!rig.grounded || flip.pull < 0 || rig.action.kind !== 'free' || g.outposts.length === 0) return null;
  if (rig.y < 0) return Math.abs(rig.x - WORLD.spawnX) <= WORLD.padWidth / 2 ? { kind: 'pad' } : null;
  const outpost = g.outposts.find((o) => o.x === Math.floor(rig.x) && o.row === Math.floor(rig.y));
  return outpost ? { kind: 'outpost', outpost } : null;
}

/** Travels between the landing pad and an outpost. The rig must stand at one of the two ends. */
export function travel(g: Game, outpost: Outpost): boolean {
  const gate = gateAt(g);
  if (!gate || !g.outposts.includes(outpost)) return false;
  if (gate.kind === 'pad') {
    g.departure = depart(g); // The next step would be too late for the numbers of the last trip.
    placeRig(g, outpost.x + 0.5, outpost.row + 1 - RIG.halfHeight - 0.02);
    g.trip = newTrip(true, true);
  } else {
    rideHome(g);
  }
  g.events.push({ kind: 'traveled' });
  return true;
}
