import { CUT, RIG, WORLD } from '../config';
import { drillNeed } from '../data/rocks';
import { approach, clamp } from '../util';
import { isInArena, tooHigh } from './arena';
import { canCutDown, cutTiles, cutWait, FAR } from './augments/cut';
import { canMove, stateOf } from './augments/level';
import { bossPlatforms, chargeBoss, isOverGlass, makeNoise } from './boss';
import { fuelToTurnBack } from './home';
import { isOutpostCell } from './outposts';
import { digFuel, finishDig, landing } from './rig';
import { endFall, waitForDig, type Controls, type Game, type Pull, type RigAction } from './state';
import { isDiggable, tileOf, type Tile } from './tiles';
import { getCell, isSolid } from './world';

const { halfWidth: HW, halfHeight: HH } = RIG;
/** A rig that touches a wall is not in it yet. */
const SKIN = 0.001;

/** Whether the driver has the move and is where it works. That is not yet whether it is ready. */
export const canCut = (g: Game): boolean => canMove(g, 'cut') && g.status.kind === 'active' && g.rig.y > 0;

const cutFuel = (g: Game, row: number, tile: Tile): number => digFuel(g, row, tile) * CUT.fuel;

const stopped = (g: Game, why: string): void => { g.events.push({ kind: 'cutStopped', why }); };

/** What keeps a charge in this direction out of this cell, in words for the driver, or null. */
function wallAt(g: Game, dir: Charging['dir'], x: number, row: number): string | null {
  const end = dir === 0 ? tooHigh(g, row) : null;
  if (end) return end;
  if (x < 0 || x >= WORLD.width) return 'The claim ends here';
  const tile = tileOf(getCell(g.world, x, row));
  if (tile.kind === 'empty') return null;
  if (!isDiggable(tile, g.upgrades.drill)) return tile.kind === 'rock' ? drillNeed(tile.rock) : 'This ground does not break';
  return g.rig.fuel > cutFuel(g, row, tile) ? null : 'Not enough fuel to cut it';
}

type Charging = Extract<RigAction, { kind: 'charging' }>;

/** Whether a charge goes on through the ground until it comes into a cave, and ore on the way makes the next one ready at once. */
const isEndless = (g: Game): boolean => cutTiles(g) > FAR;

/** The column that the front of a rig is in, on its way to a side. */
const columnAhead = (x: number, dir: -1 | 1): number => Math.floor(x + dir * (HW - SKIN));
/** The row that its feet are in. */
const rowAhead = (y: number, pull: Pull): number => Math.floor(y + pull * (HH - SKIN));
/** Where the middle of a rig is that stands in this row. */
const standIn = (row: number, pull: Pull): number => (pull > 0 ? row + 1 - HH : row + HH);

/** The driver has gone far enough. The charge ends in the tile that its front is in. A press in the first tiles is only a double press. */
function stopCut(g: Game, action: Charging): void {
  const { rig, flip: { pull } } = g;
  if (!isEndless(g) || action.elapsed * CUT.speed < FAR) return;
  const { dir } = action;
  action.left = Math.max(0, dir === 0 ? pull * (standIn(rowAhead(rig.y, pull), pull) - rig.y) : dir * (columnAhead(rig.x, dir) + 0.5 - rig.x));
}

/** The driver presses the key. The charge begins with the next step, after a dig, or after a wait that is about to end. */
export function askCut(g: Game): void {
  const { cut, rig, flip: { pull } } = g;
  if (!canCut(g)) return;
  if (rig.action.kind === 'charging') { stopCut(g, rig.action); return; }
  if (cut.wait > CUT.remember) stopped(g, `Ready in ${Math.ceil(cut.wait)} s`);
  // This is also the press that comes back at the end of a dig, so it keeps the way that the driver meant.
  else if (!waitForDig(g, 'cut')) cut.asked = CUT.remember;
  // The driver has mostly let go of Down when the dig ends, but still means it.
  else if (canCutDown(g)) stateOf(g, 'cut').down = rig.action.kind === 'digging' && (rig.action.dir === 'down' || rig.action.dir === 'up') ? pull : 0;
}

/** With 0, the charge goes straight to where the feet are. */
function begin(g: Game, dir: Charging['dir']): void {
  const { rig, flip: { pull } } = g;
  const [column, row] = [Math.floor(rig.x), Math.floor(rig.y)];
  const [dx, dy] = dir === 0 ? [0, pull] : [dir, 0];
  if (dir !== 0) rig.facing = dir;
  // Without this, a press beside hard rock would stop a fall for free.
  const wall = wallAt(g, dir, column + dx, row + dy);
  if (wall) { stopped(g, wall); return; }
  // An outpost is a place to stop at, because the driver can travel from there.
  const most = Math.min(cutTiles(g), FAR);
  const tiles = Array.from({ length: most }, (_, i) => i + 1).find((i) => isOutpostCell(g, column + dx * i, row + dy * i)) ?? most;
  const left = dir === 0 ? Math.abs(standIn(row + pull * tiles, pull) - rig.y) : Math.abs(column + dir * tiles + 0.5 - rig.x);
  rig.action = { kind: 'charging', dir, left, elapsed: 0, counts: false };
  Object.assign(rig, { grounded: false, onBoss: false });
  endFall(rig);
  if (isEndless(g)) stateOf(g, 'cut').ore = false;
  g.events.push({ kind: 'cut', x: rig.x, y: rig.y, dir });
  if (dir === 0) g.events.push({ kind: 'augment', id: 'cut', cue: { kind: 'down', x: rig.x, y: rig.y, pull } });
}

/** Lets the wait run out, and begins the charge that the driver has asked for. */
export function readyCut(g: Game, { left, right, down }: Controls, dt: number): void {
  const { cut, rig, flip: { pull } } = g;
  if (cut.wait > 0) {
    cut.wait = Math.max(0, cut.wait - dt);
    if (cut.wait === 0 && canCut(g)) g.events.push({ kind: 'cutReady' });
  }
  const state = canCutDown(g) ? stateOf(g, 'cut') : null;
  if (cut.asked <= 0) {
    if (state && rig.action.kind !== 'digging') state.down = 0;
    return;
  }
  cut.asked = Math.max(0, cut.asked - dt);
  // While the press waits, Down can start a dig, and the press goes on into it. The last way that the driver holds counts.
  if (state && left !== right) state.down = 0;
  else if (state && down) state.down = pull;
  if (cut.wait > 0 || rig.action.kind !== 'free' || !canCut(g)) return;
  cut.asked = 0;
  // A side comes first, so a driver who has pressed during a dig can still turn to it. If gravity has turned since the press,
  // the driver did not mean what is down now.
  if (left !== right) begin(g, left ? -1 : 1);
  else begin(g, state?.down === pull ? 0 : rig.facing);
}

/** From now on this charge costs the wait. Each step makes it full again, so nothing that ends a charge early makes the next one come sooner. Only ore does. */
function count(g: Game, action: Charging): void {
  action.counts = true;
  g.cut.wait = isEndless(g) && stateOf(g, 'cut').ore ? 0 : cutWait(g);
}

/** The charge has cut ore, and that makes the next one ready. It says so once. */
function foundOre(g: Game, x: number, row: number): void {
  const state = stateOf(g, 'cut');
  g.cut.wait = 0;
  if (state.ore) return;
  state.ore = true;
  g.events.push({ kind: 'augment', id: 'cut', cue: { kind: 'ready', x: x + 0.5, y: row + 0.5 } });
}

/**
 * Whether this fuel is for the way home. One press can cut a hundred tiles, and the driver does not see how many. So after the
 * tiles that every charge of tier 5 goes, it keeps that fuel, unless it goes up and makes the way shorter.
 */
const isForHome = (g: Game, { dir, elapsed }: Charging, liters: number): boolean =>
  isEndless(g) && elapsed * CUT.speed >= FAR && !(dir === 0 && g.flip.pull < 0) && g.rig.fuel - liters < fuelToTurnBack(g);

/** Cuts the tile in front of the rig as the drill would, but at once. Returns whether the rig can go on. */
function cutTile(g: Game, action: Charging, x: number, row: number): boolean {
  const { rig } = g;
  const wall = wallAt(g, action.dir, x, row);
  if (wall) { stopped(g, wall); return false; }
  const tile = tileOf(getCell(g.world, x, row));
  if (tile.kind === 'empty') return true;
  const liters = cutFuel(g, row, tile);
  if (isForHome(g, action, liters)) { stopped(g, 'The rest of the fuel is for the way home'); return false; }
  count(g, action);
  rig.fuel -= liters;
  finishDig(g, x, row);
  makeNoise(g, 'drill', x + 0.5, row + 1, action.elapsed);
  if (tile.kind === 'ore' && isEndless(g)) foundOre(g, x, row);
  return tile.kind !== 'magma' && tile.kind !== 'gas';
}

/**
 * Whether a charge of the highest level goes on behind this cell, which it has just come into. It does behind ground, so after
 * its first tiles it ends in the first open cell. A hole of a single tile is no cave, and there are many of them.
 */
function goesOn(g: Game, dir: Charging['dir'], x: number, row: number, wasGround: boolean): boolean {
  if (!isEndless(g) || isOutpostCell(g, x, row)) return false;
  const [dx, dy] = dir === 0 ? [0, g.flip.pull] : [dir, 0];
  return wasGround || ([[dx, dy], [dy, dx], [-dy, -dx]] as const).every(([ax, ay]) => isSolid(g.world, x + ax, row + ay));
}

/** Shoots the rig straight to where its feet are. One that comes into the chamber of a boss from above ends there. */
function stepDown(g: Game, action: Charging, dt: number): void {
  const { rig, flip: { pull } } = g;
  const end = (): void => { rig.action = { kind: 'free' }; };
  const column = Math.floor(rig.x);
  if (rig.x !== column + 0.5) { rig.x = approach(rig.x, column + 0.5, CUT.speed * dt); return; }

  const y = rig.y + pull * Math.min(action.left, CUT.speed * dt);
  // A boss holds it as it holds a rig that falls, and so does the glass of the Understudy.
  const held = landing(g, rig.x, rig.y + pull * HH, y + pull * HH, bossPlatforms(g.boss, false, pull), pull, true);
  if (held && (held.onBoss || isOverGlass(g))) {
    rig.y = held.row - pull * HH;
    end();
    return;
  }
  const wasInside = isInArena(g);
  const cell = rowAhead(y, pull);
  if (cell !== rowAhead(rig.y, pull)) {
    const wasGround = isSolid(g.world, column, cell);
    if (!cutTile(g, action, column, cell)) {
      rig.y = standIn(cell - pull, pull);
      end();
      return;
    }
    if (goesOn(g, 0, column, cell, wasGround)) action.left = Math.max(action.left, pull * (standIn(cell + pull, pull) - rig.y));
  }
  rig.y = y;
  action.left -= CUT.speed * dt;
  if (rig.y <= 0 || (isInArena(g) && !wasInside)) { end(); return; }
  if (action.left > 0) return;
  rig.y = standIn(Math.floor(rig.y), pull);
  end();
}

/** Shoots the rig sideways, or straight down. It does not fall, a hit does not push it, and the ground opens in front of it. */
export function stepCut(g: Game, dt: number): void {
  const { rig } = g;
  const { action } = rig;
  if (action.kind !== 'charging') return;
  const { dir } = action;
  const end = (): void => { rig.action = { kind: 'free' }; };
  Object.assign(rig, { vx: 0, vy: 0 });
  action.elapsed += dt;
  if (action.counts || action.elapsed * CUT.speed >= 1) count(g, action);
  if (dir === 0) { stepDown(g, action, dt); return; }

  const row = Math.floor(rig.y);
  const level = clamp(rig.y, row + HH, row + 1 - HH);
  if (rig.y !== level) { rig.y = approach(rig.y, level, CUT.speed * dt); return; }

  const x = rig.x + dir * Math.min(action.left, CUT.speed * dt);
  const met = chargeBoss(g, x, rig.y, dir);
  if (rig.action !== action) return; // The boss has put the rig somewhere else.
  if (met === 'stop') { end(); return; }
  const cell = columnAhead(x, dir);
  if (met === null && cell !== columnAhead(rig.x, dir)) {
    const wasGround = isSolid(g.world, cell, row);
    if (!cutTile(g, action, cell, row)) {
      rig.x = (dir > 0 ? cell : cell + 1) - dir * HW;
      end();
      return;
    }
    if (goesOn(g, dir, cell, row, wasGround)) action.left = Math.max(action.left, dir * (cell + dir + 0.5 - rig.x));
  }
  rig.x = x;
  action.left -= CUT.speed * dt;
  if (action.left > 0) return;
  rig.x = Math.floor(rig.x) + 0.5;
  end();
}
