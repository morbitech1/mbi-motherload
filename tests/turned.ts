import { FLIP, RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { bossPlatforms } from '../src/sim/boss';
import { askFlip, isOwnTurn } from '../src/sim/flip';
import type { Act, Side, Spot } from '../src/sim/listener';
import { loadRatio, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { isSolid } from '../src/sim/world';

/** When a simulated driver turns gravity over: whenever it is ready, at each sign, or only where it helps. */
export type Turns = 'ready' | 'signs' | 'helps';

const TWICE_THE_MIDDLE = CEILING + FLOOR;
const over = (y: number): number => TWICE_THE_MIDDLE - y;

/** Rows of the chamber the other way around. What is above it is out of reach then, because it is under the floor. */
function rows<T extends Uint8Array>(cells: T, outside: number): T {
  const turned = cells.slice() as T;
  for (let i = 0; i < WORLD.chamberRows; i++) {
    const from = (FLOOR - 1 - i) * WORLD.width;
    turned.set(cells.subarray(from, from + WORLD.width), (CEILING + i) * WORLD.width);
  }
  turned.fill(outside, 0, CEILING * WORLD.width);
  return turned;
}

export const sideOver = (side: Side): Side => (side === 'below' ? 'above' : side === 'above' ? 'below' : side);
const spotOver = (spot: Spot): Spot => ({ ...spot, side: sideOver(spot.side), floor: over(spot.top), top: over(spot.floor) });
export function actOver(act: Act): Act {
  switch (act.kind) {
    case 'feint': return { ...act, spot: spotOver(act.spot), lie: spotOver(act.lie) };
    case 'rise':
    case 'burst':
    case 'gape':
    case 'sink': return { ...act, spot: spotOver(act.spot) };
    default: return act;
  }
}

/**
 * The chamber upside down, as a driver sees it who falls up. What they plan in there works with the same keys, because
 * Down is toward the feet of the rig. Nothing in here goes back into the game.
 */
export function asSeenTurned(g: Game): Game {
  const { action } = g.rig;
  return {
    ...g, world: { ...g.world, cells: rows(g.world.cells, CELL.bedrock) }, seen: rows(g.seen, 1), flip: { ...g.flip, pull: 1 },
    rig: { ...g.rig, y: over(g.rig.y), vy: -g.rig.vy, action: action.kind === 'digging' ? { ...action, dir: action.dir === 'up' ? 'down' : action.dir, ty: over(action.ty) - 1, fromY: over(action.fromY) } : action },
    boss: g.boss.kind === 'listener' ? { ...g.boss, act: actOver(g.boss.act) } : g.boss,
  };
}

/** The driver has the move from here on. */
export const giveFlip = (g: Game): void => { g.bossesBeaten = Math.max(g.bossesBeaten, 4); };

/** Presses the key if the move is ready, and the rig falls down now. */
export function turnOver(g: Game): boolean {
  if (g.flip.pull < 0 || g.flip.wait > 0 || g.rig.y < CEILING) return false;
  askFlip(g);
  return g.flip.asked === FLIP.remember;
}
/** The way to the ground or to a boss that the rig falls toward. */
function room(g: Game): number {
  const { rig, world, flip: { pull } } = g;
  const columns = [Math.floor(rig.x - RIG.halfWidth), Math.floor(rig.x + RIG.halfWidth)];
  const feet = rig.y + pull * RIG.halfHeight;
  let row = Math.floor(feet - (pull < 0 ? 0.01 : -0.01));
  while (row >= 0 && row < world.height && !columns.some((x) => isSolid(world, x, row))) row += pull;
  const ground = ((pull > 0 ? row : row + 1) - feet) * pull;
  return Math.min(ground, ...bossPlatforms(g.boss, false, pull).filter(({ left, right, top }) => rig.x > left && rig.x < right && (top - feet) * pull > -0.1).map(({ top }) => (top - feet) * pull));
}

/** The same keys, but with the engine on in time for a landing that does not hurt. A driver who turns over has to do that twice. */
export function landSoftly(g: Game, keys: Partial<Controls>): Partial<Controls> {
  const sinks = g.rig.vy * g.flip.pull;
  const brake = RIG.climbAccel * (1 - 0.7 * loadRatio(g)) + RIG.gravity * 0.6;
  if (g.rig.action.kind !== 'free' || sinks < RIG.safeLanding - 1) return keys;
  return room(g) < (sinks ** 2 - (RIG.safeLanding - 1) ** 2) / (2 * brake) + sinks * 0.07 ? { ...keys, up: true, down: false } : keys;
}

/** Ends a turn early. */
export const fallBack = (g: Game): void => { if (isOwnTurn(g) && g.flip.asked === 0) askFlip(g); };
