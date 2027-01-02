import { RIG, SLAM } from '../config';
import { drillNeed, ROCKS, SHELF_ROWS } from '../data/rocks';
import { canMove, levelOf, stateOf } from './augments/level';
import { atRest, canSmash, firstRows, isCrusher, slamRows } from './augments/slam';
import { CEILING, FLOOR, isInArena, tooHigh } from './arena';
import { isOverGlass, makeNoise, slamBoss } from './boss';
import { comeHome } from './departure';
import { fuelToTurnBack } from './home';
import { cellAt, digFuel, fallDamage, finishDig, land, openHeat, type Landing } from './rig';
import { damageRig, endFall, type Controls, type Game } from './state';
import { CELL, isDiggable, tileOf, type Tile } from './tiles';
import { standsInTown } from './trip';
import { getCell, isSolid, setCell } from './world';

/** A fall from one floor to another is a whole number of tiles, and the sum of its steps misses that by a hair. */
const ABOUT = 0.01;

/** How many tiles the rig has fallen freely. Standing, flying up, and braking all start this anew. */
export const fallen = ({ rig: { y, fallFrom }, flip: { pull } }: Pick<Game, 'rig' | 'flip'>): number => (y - fallFrom) * pull + ABOUT;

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
  input.byScreen && input.up && (input.left || input.right) && (g.rig.slamming || g.rig.press === 'new') && isOverGlass(g) ? { ...input, up: false } : input;

/** Whether one more push on the screen lets the weight down now. */
export const needsAgain = (g: Pick<Game, 'rig' | 'flip'>): boolean =>
  g.flip.pull < 0 && !g.rig.slamming && g.rig.again > SLAM.tooLate && fallen(g) >= SLAM.minFall;

/** Lets the weight down once the rig has fallen far enough. Then only the thrusters or a hit call the slam off. */
export function armSlam(g: Game): void {
  const { rig, flip: { pull } } = g;
  if (rig.grounded) endFall(rig);
  else if (rig.vy * pull <= 0) rig.fallFrom = rig.y;
  if (rig.slamming || rig.press !== 'new' || rig.blink > 0 || fallen(g) < SLAM.minFall || g.status.kind !== 'active' || !canMove(g, 'slam')) return;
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

/** The first kind of rock that this drill does not cut, as an index. -1 if it cuts all of them. */
const nextRockFor = (drill: number): number => ROCKS.findIndex(({ minDrill }) => minDrill > drill);

/** The slam of tier 3. `edge` is the row under the feet of the rig. All counts below go on from there in the direction of the fall. */
function slamGround(g: Game, edge: number, speed: number): void {
  const { rig, world, flip: { pull }, upgrades: { drill } } = g;
  const first = cellAt(edge, pull);
  const x = columnUnder(g, first);
  const tiles = fallen(g);
  const most = firstRows(tiles);
  const nextRock = nextRockFor(drill);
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
    const row = first + pull * rows;
    const end = tooHigh(g, row) ?? (breakTile(g, x, row, tile) ? null : 'Not enough fuel to break it');
    if (end) { why = end; return false; }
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
    else if (tiles < SLAM.smashFall) why = `Fall ${SLAM.smashFall} tiles to smash it`;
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

/**
 * The slam of the higher tiers, which breaks one row each time it is called. The weight stays down meanwhile, so the rig falls
 * on through holes and caves and hits the next row. What the ground held goes into the bay. Returns whether it goes on.
 */
function slamOn(g: Game, edge: number, speed: number): boolean {
  const { rig, world, flip: { pull }, upgrades: { drill } } = g;
  const state = stateOf(g, 'slam');
  const isFirst = state.left === 0;
  if (isFirst) {
    const tiles = fallen(g);
    Object.assign(state, { ...atRest(), left: slamRows(g, tiles), smashes: canSmash(g, tiles) });
  }
  const row = cellAt(edge, pull);
  const next = row + pull;
  const x = columnUnder(g, row);
  const tile = tileOf(getCell(world, x, row));
  const liters = digFuel(g, row, tile);
  const isTooHard = !isDiggable(tile, drill);
  /** Whether it smashes this rock, which is too hard for the drill. At tier 5 that is one shelf in each slam, as at tier 3. */
  const canBreak = (at: Tile): boolean =>
    at.kind === 'rock' && state.smashes && (isCrusher(g) || (at.index === nextRockFor(drill) && state.smashed < SHELF_ROWS));
  /** Why this tile holds the weight, or null. */
  const held = (): string | null => {
    if (!isTooHard) return null;
    if (tile.kind !== 'rock') return 'This ground does not break';
    if (canBreak(tile)) return null;
    return !state.smashes && tile.index === nextRockFor(drill) ? `Fall ${SLAM.smashFall} tiles to smash it` : drillNeed(tile.rock);
  };
  /**
   * Why the tank does not pay for it, or null. One press can break a hundred rows, and the driver does not see how many. So
   * after the rows that tier 3 breaks too, it keeps the fuel for the way home, unless it goes up and makes that shorter. At
   * tier 5 it still finishes a shelf that it has begun, because that has cost hull. At tier 6 all rock is like soil.
   */
  const unpaid = (): string | null => {
    if (rig.fuel <= liters) return 'Not enough fuel to break it';
    const isInShelf = isTooHard && !isCrusher(g) && state.smashed > 0;
    return pull > 0 && !isInShelf && state.broken >= SLAM.maxRows && rig.fuel - liters < fuelToTurnBack(g) ? 'The rest of the fuel is for the way home' : null;
  };

  if (isFirst) makeNoise(g, 'slam', x + 0.5, edge);
  const isHeld = held() !== null;
  const why = held() ?? tooHigh(g, row) ?? unpaid();
  if (why) {
    Object.assign(state, atRest());
    if (isFirst || isHeld) land(g, speed);
    g.events.push({ kind: 'hitWasted', why });
    return false;
  }

  rig.fuel -= liters;
  state.left -= 1;
  state.broken += 1;
  const costsHull = isTooHard && !isCrusher(g) && state.smashed === 0;
  if (isTooHard) {
    state.smashed += 1;
    // It goes through the whole shelf, or the rig would stand in the middle of it.
    if (state.left === 0 && !isCrusher(g) && canBreak(tileOf(getCell(world, x, next)))) state.left = 1;
  }
  const heat = tile.kind === 'magma' || tile.kind === 'gas' ? tile.kind : null;
  // It ends in the last row over a chamber, and in the last one over its floor. At full speed, that floor would cost hull.
  const isOver = state.left === 0 || heat !== null || (pull > 0 && (next === CEILING || next === FLOOR)) || next < 0;
  Object.assign(rig, { x: x + 0.5, vx: 0, vy: pull * (isOver ? SLAM.sinkSpeed : speed), grounded: false });
  // A row that costs hull is a slam of its own. The game takes damage without one for a bad landing, and gives advice on that.
  if (isFirst || costsHull) g.events.push({ kind: 'slam', x: x + 0.5, y: edge, pull, rows: 1, smashed: isTooHard });
  else g.events.push({ kind: 'augment', id: 'slam', cue: { x: x + 0.5, y: row + 0.5, pull, isHard: isTooHard, broken: state.broken } });
  if (isOver) Object.assign(state, atRest());
  // What goes into the bay counts like a dig. What the weight only breaks is no work of the drill, as at tier 3.
  if (treasure(tile)) finishDig(g, x, row, true);
  else setCell(world, x, row, CELL.empty);
  if (heat) openHeat(g, heat, x, row);
  if (costsHull) damageRig(g, fallDamage(speed), 'fall');
  return !isOver;
}

/** Does what the weight does to what is at this place. Returns whether it is still down after that. */
function hit(g: Game, at: Landing, speed: number): boolean {
  if (at.onBoss) slamBoss(g, at.row);
  else if (isOverGlass(g)) land(g, speed);
  else if (levelOf(g, 'slam') <= 1) slamGround(g, at.row, speed);
  else return slamOn(g, at.row, speed);
  return false;
}

/** Hits the ground or a boss with the weight down. */
export function slam(g: Game, at: Landing, speed: number): void {
  // The weight can break the ground of the town before the rig stands on it. The rig came home all the same, with that ground whole.
  const home = g.status.kind === 'active' && standsInTown(g) ? comeHome(g) : null;
  const isDown = hit(g, at, speed);
  if (home && !g.rig.grounded) g.departure = home;
  if (!isDown) endFall(g.rig);
}
