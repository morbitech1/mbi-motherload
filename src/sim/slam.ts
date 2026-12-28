import { RIG, SLAM } from '../config';
import { hasMove } from '../data/moves';
import { ROCKS, SHELF_ROWS } from '../data/rocks';
import { clamp } from '../util';
import { slamBoss } from './boss';
import { digFuel, fallDamage, land, openHeat } from './rig';
import { damageRig, endFall, type Controls, type Game, type Rig } from './state';
import { CELL, isDiggable, tileOf, type Tile } from './tiles';
import { getCell, isSolid, setCell } from './world';

/** A fall from one floor to another is a whole number of tiles, and the sum of its steps misses that by a hair. */
const ABOUT = 0.01;

/** How many tiles the rig has fallen freely. Standing, flying up, and braking all start this anew. */
export const fallen = ({ y, fallFrom }: Rig): number => y - fallFrom + ABOUT;
/** How many rows a slam breaks after a fall of so many tiles. */
export const slamRows = (tiles: number): number => clamp(Math.floor(tiles / SLAM.tilesPerRow), 1, SLAM.maxRows);
/** Whether it also smashes a shelf that is one kind too hard for the drill. */
export const canSmash = (tiles: number): boolean => tiles >= SLAM.smashFall;

/**
 * Follows the key before each step. A press counts until the rig stands or flies up, so a short tap in the air is
 * enough. Many players hold Down while they drop into their shaft. That press ended on the ground, so it is no slam.
 */
export function watchPress(rig: Rig, { down, up }: Controls): void {
  if (down && rig.press === 'none') rig.press = 'new';
  else if (!down && rig.press === 'old') rig.press = 'none';
  if (up) endFall(rig);
}

/** Lets the weight down once the rig has fallen far enough. Then only the thrusters or a hit call the slam off. */
export function armSlam(g: Game): void {
  const { rig } = g;
  if (rig.grounded) endFall(rig);
  else if (rig.vy <= 0) Object.assign(rig, { fallFrom: rig.y, slamming: false });
  if (rig.slamming || rig.press !== 'new' || fallen(rig) < SLAM.minFall || g.status.kind !== 'active' || !hasMove(g.bossNumber, 'slam')) return;
  rig.slamming = true;
  g.events.push({ kind: 'slamReady' });
}

/** The column under the middle of the rig, or the one that holds up its side. */
function columnUnder({ rig: { x }, world }: Game, row: number): number {
  const middle = Math.floor(x);
  return isSolid(world, middle, row) ? middle : Math.floor(x - middle < 0.5 ? x - RIG.halfWidth : x + RIG.halfWidth);
}

/** What a driver would miss from this tile, or null. */
function treasure(tile: Tile): string | null {
  switch (tile.kind) {
    case 'ore': return tile.ore.name;
    case 'relic': return tile.relic.name;
    case 'echo': return 'Echo';
    default: return null;
  }
}

/** Breaks one tile, if the tank has the fuel that drilling it would take. What it held is lost, as in a blast. */
function breakTile(g: Game, x: number, row: number, tile: Tile): boolean {
  const liters = digFuel(g, row, tile);
  if (g.rig.fuel <= liters) return false;
  g.rig.fuel -= liters;
  setCell(g.world, x, row, CELL.empty);
  const what = treasure(tile);
  if (what) g.events.push({ kind: 'lost', what, x: x + 0.5, y: row + 0.5 });
  return true;
}

function slamGround(g: Game, row: number, speed: number): void {
  const { rig, world, upgrades: { drill } } = g;
  const x = columnUnder(g, row);
  const tiles = fallen(rig);
  const end = row + slamRows(tiles);
  const nextRock = ROCKS.findIndex(({ minDrill }) => minDrill > drill);
  const sink = (rows: number, smashed: boolean): void => {
    // Ground on top of a shelf makes a hole of one row more. The rig starts that much lower, or the drop would hurt too.
    Object.assign(rig, { x: x + 0.5, y: rig.y + Math.max(0, rows - SLAM.maxRows), vx: 0, vy: SLAM.sinkSpeed, grounded: false });
    g.events.push({ kind: 'slam', x: x + 0.5, y: row, rows, smashed });
  };

  let y = row;
  let tile = tileOf(getCell(world, x, y));
  /** Why the weight broke less than the arrows showed. */
  let why = '';
  const breakNext = (): boolean => {
    if (!breakTile(g, x, y, tile)) { why = 'Not enough fuel to break it'; return false; }
    y += 1;
    tile = tileOf(getCell(world, x, y));
    return true;
  };
  while (y < end && isDiggable(tile, drill)) {
    const { kind } = tile;
    if (!breakNext()) break;
    if (kind !== 'magma' && kind !== 'gas') continue;
    sink(y - row, false);
    openHeat(g, kind, x, y - 1);
    return;
  }
  const top = y;
  const isTooHard = y < end && tile.kind !== 'empty' && !isDiggable(tile, drill);
  if (isTooHard) {
    if (tile.kind !== 'rock') why = 'This ground does not break';
    else if (tile.index !== nextRock) g.events.push({ kind: 'blocked', x: x + 0.5, y, rock: tile.rock });
    else if (!canSmash(tiles)) why = `Fall ${SLAM.smashFall} tiles to smash it`;
    else while (y < top + SHELF_ROWS && tile.kind === 'rock' && tile.index === nextRock && breakNext());
  }
  if (y === row) land(g, speed);
  else {
    sink(y - row, y > top);
    if (isTooHard) damageRig(g, fallDamage(speed), 'fall');
  }
  if (why) g.events.push({ kind: 'hitWasted', why });
}

/** Hits the ground or a boss with the weight down. */
export function slam(g: Game, at: { readonly row: number; readonly onBoss: boolean }, speed: number): void {
  if (at.onBoss) slamBoss(g, at.row);
  else slamGround(g, at.row, speed);
  endFall(g.rig);
}
