import { RIG, SLAM } from '../config';
import { hasMove } from '../data/moves';
import { drillNeed, ROCKS, SHELF_ROWS } from '../data/rocks';
import { clamp } from '../util';
import { isInArena } from './arena';
import { isOverGlass, makeNoise, slamBoss } from './boss';
import { cellAt, digFuel, fallDamage, land, openHeat, type Landing } from './rig';
import { damageRig, endFall, type Controls, type Game } from './state';
import { CELL, isDiggable, tileOf, type Tile } from './tiles';
import { getCell, isSolid, setCell } from './world';

/** A fall from one floor to another is a whole number of tiles, and the sum of its steps misses that by a hair. */
const ABOUT = 0.01;

/** How many tiles the rig has fallen freely. Standing, flying up, and braking all start this anew. */
export const fallen = ({ rig: { y, fallFrom }, flip: { pull } }: Pick<Game, 'rig' | 'flip'>): number => (y - fallFrom) * pull + ABOUT;
/** How many rows a slam breaks after a fall of so many tiles. */
export const slamRows = (tiles: number): number => clamp(Math.floor(tiles / SLAM.tilesPerRow), 1, SLAM.maxRows);
/** Whether it also smashes a shelf that is one kind too hard for the drill. */
export const canSmash = (tiles: number): boolean => tiles >= SLAM.smashFall;

/**
 * Follows the key before each step. A press counts until the rig stands or flies up, so a short tap in the air is
 * enough. Many players hold Down while they drop into their shaft. That press ended on the ground, so it is no slam.
 * While the rig falls up, a thumb that pushes the joypad up mostly wants to go up faster, and a slam would destroy the ore
 * above. So the driver has to push up, let go, and push up again soon. A thumb that slides away from up and back has not
 * let go, and one that begins in another direction only steers. A key has no such second meaning, so one press is enough.
 * In a chamber the driver fights, and one quick push has to do.
 */
export function watchPress(g: Game, { left, right, up, down, byScreen = false }: Controls, dt: number): void {
  const { rig, flip: { pull } } = g;
  const [isAimed, isMine] = [byScreen && pull < 0, !isInArena(g)];
  // The arrow asks for the second push after a fall of 3 tiles. A push before that is still the first one.
  const isAsked = rig.again > 0 && fallen(g) >= SLAM.minFall;
  if (isAsked) {
    rig.blink = Math.max(0, rig.blink - dt);
    if (rig.press !== 'aimed') rig.again = Math.max(0, rig.again - dt);
  }
  if (isAimed && (rig.press === 'old' || rig.press === 'aimed') && (down || isMine)) {
    rig.press = 'aimed'; // It is still the same push, also from before the turn.
  } else if (isAimed && isMine && rig.press === 'none' && (down ? !isAsked : left || right || up)) {
    Object.assign(rig, { press: 'aimed', again: down ? SLAM.twice : 0, blink: SLAM.blink });
  } else if (!down) {
    if (rig.press !== 'new') rig.press = 'none';
  } else if (rig.press === 'none' || rig.press === 'aimed') {
    rig.press = 'new';
    if (!isAimed) rig.blink = 0; // A key counts at once.
  }
  if (up) endFall(rig);
}

/**
 * By touch, a push to the side mostly also points a bit up or down. In the fight with the Understudy, only a push straight
 * away from it brakes a slam that has begun.
 */
export const steadied = (g: Game, input: Controls): Controls =>
  input.byScreen && input.up && (input.left || input.right) && !g.rig.grounded && (g.rig.slamming || g.rig.press === 'new') && isOverGlass(g) ? { ...input, up: false } : input;

/** Whether one more push on the screen lets the weight down now. */
export const needsAgain = (g: Pick<Game, 'rig' | 'flip'>): boolean =>
  g.flip.pull < 0 && !g.rig.slamming && g.rig.again > SLAM.tooLate && fallen(g) >= SLAM.minFall;

/** Lets the weight down once the rig has fallen far enough. Then only the thrusters or a hit call the slam off. */
export function armSlam(g: Game): void {
  const { rig, flip: { pull } } = g;
  if (rig.grounded) endFall(rig);
  else if (rig.vy * pull <= 0) rig.fallFrom = rig.y;
  if (rig.slamming || rig.press !== 'new' || rig.blink > 0 || fallen(g) < SLAM.minFall || g.status.kind !== 'active' || !hasMove(g.bossesBeaten, 'slam')) return;
  rig.slamming = true;
  g.events.push({ kind: 'slamReady' });
}

/** The column under the middle of the rig, or the one that holds up its side. A row is a cell here. */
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

/** Breaks one tile, if that does not take the last fuel. What it held is lost, as in a blast. */
function breakTile(g: Game, x: number, row: number, tile: Tile): boolean {
  const liters = digFuel(g, row, tile);
  if (g.rig.fuel <= liters) return false;
  g.rig.fuel -= liters;
  setCell(g.world, x, row, CELL.empty);
  const what = treasure(tile);
  if (what) g.events.push({ kind: 'lost', what, x: x + 0.5, y: row + 0.5 });
  return true;
}

/** `edge` is the row under the feet of the rig. All counts below go on from there in the direction of the fall. */
function slamGround(g: Game, edge: number, speed: number): void {
  const { rig, world, flip: { pull }, upgrades: { drill } } = g;
  const first = cellAt(edge, pull);
  const x = columnUnder(g, first);
  const tiles = fallen(g);
  const most = slamRows(tiles);
  const nextRock = ROCKS.findIndex(({ minDrill }) => minDrill > drill);
  const sink = (rows: number, smashed: boolean): void => {
    // Ground on top of a shelf makes a hole of one row more. The rig starts that much lower, or the drop would hurt too.
    Object.assign(rig, { x: x + 0.5, y: rig.y + pull * Math.max(0, rows - SLAM.maxRows), vx: 0, vy: pull * SLAM.sinkSpeed, grounded: false });
    g.events.push({ kind: 'slam', x: x + 0.5, y: edge, pull, rows, smashed });
  };

  /** Rows that are broken. */
  let rows = 0;
  let tile = tileOf(getCell(world, x, first));
  /** Why the weight broke less than the arrows showed. */
  let why = '';
  const breakNext = (): boolean => {
    if (!breakTile(g, x, first + pull * rows, tile)) { why = 'Not enough fuel to break it'; return false; }
    rows += 1;
    tile = tileOf(getCell(world, x, first + pull * rows));
    return true;
  };
  while (rows < most && isDiggable(tile, drill)) {
    const { kind } = tile;
    if (!breakNext()) break;
    if (kind !== 'magma' && kind !== 'gas') continue;
    sink(rows, false);
    openHeat(g, kind, x, first + pull * (rows - 1));
    return;
  }
  const cut = rows;
  const isTooHard = rows < most && tile.kind !== 'empty' && !isDiggable(tile, drill);
  if (isTooHard) {
    if (tile.kind !== 'rock') why = 'This ground does not break';
    else if (tile.index !== nextRock) why = drillNeed(tile.rock);
    else if (!canSmash(tiles)) why = `Fall ${SLAM.smashFall} tiles to smash it`;
    else while (rows < cut + SHELF_ROWS && tile.kind === 'rock' && tile.index === nextRock && breakNext());
  }
  if (rows === 0) land(g, speed);
  else {
    sink(rows, rows > cut);
    if (isTooHard) damageRig(g, fallDamage(speed), 'fall');
  }
  if (why) g.events.push({ kind: 'hitWasted', why });
  makeNoise(g, 'slam', x + 0.5, edge);
}

/** Hits the ground or a boss with the weight down. */
export function slam(g: Game, at: Landing, speed: number): void {
  if (at.onBoss) slamBoss(g, at.row);
  else if (isOverGlass(g)) land(g, speed);
  else slamGround(g, at.row, speed);
  endFall(g.rig);
}
