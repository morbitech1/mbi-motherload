import { CUT, RIG, WORLD } from '../config';
import { drillNeed } from '../data/rocks';
import { approach, clamp } from '../util';
import { cutTiles, cutWait } from './augments/cut';
import { canMove } from './augments/level';
import { chargeBoss, makeNoise } from './boss';
import { isOutpostCell } from './outposts';
import { digFuel, finishDig } from './rig';
import { endFall, waitForDig, type Controls, type Game, type RigAction } from './state';
import { isDiggable, tileOf, type Tile } from './tiles';
import { getCell } from './world';

const { halfWidth: HW, halfHeight: HH } = RIG;
/** A rig that touches a wall is not in it yet. */
const SKIN = 0.001;

/** Whether the driver has the move and is where it works. That is not yet whether it is ready. */
export const canCut = (g: Game): boolean => canMove(g, 'cut') && g.status.kind === 'active' && g.rig.y > 0;

const cutFuel = (g: Game, row: number, tile: Tile): number => digFuel(g, row, tile) * CUT.fuel;

const stopped = (g: Game, why: string): void => { g.events.push({ kind: 'cutStopped', why }); };

/** What keeps a charge out of this cell, in words for the driver, or null. */
function wallAt(g: Game, x: number, row: number): string | null {
  if (x < 0 || x >= WORLD.width) return 'The claim ends here';
  const tile = tileOf(getCell(g.world, x, row));
  if (tile.kind === 'empty') return null;
  if (!isDiggable(tile, g.upgrades.drill)) return tile.kind === 'rock' ? drillNeed(tile.rock) : 'This ground does not break';
  return g.rig.fuel > cutFuel(g, row, tile) ? null : 'Not enough fuel to cut it';
}

/** The driver presses the key. The charge begins with the next step, after a dig, or after a wait that is about to end. */
export function askCut(g: Game): void {
  const { cut, rig } = g;
  if (!canCut(g) || rig.action.kind === 'charging') return;
  if (cut.wait > CUT.remember) stopped(g, `Ready in ${Math.ceil(cut.wait)} s`);
  else if (!waitForDig(g, 'cut')) cut.asked = CUT.remember;
}

function begin(g: Game, dir: -1 | 1): void {
  const { rig } = g;
  const [column, row] = [Math.floor(rig.x), Math.floor(rig.y)];
  rig.facing = dir;
  // Without this, a press beside hard rock would stop a fall for free.
  const wall = wallAt(g, column + dir, row);
  if (wall) { stopped(g, wall); return; }
  // An outpost is a place to stop at, because the driver can travel from there.
  const most = cutTiles(g);
  const outpost = Array.from({ length: most }, (_, i) => column + dir * (i + 1)).find((x) => isOutpostCell(g, x, row));
  const end = outpost ?? column + dir * most;
  rig.action = { kind: 'charging', dir, left: Math.abs(end + 0.5 - rig.x), elapsed: 0, counts: false };
  Object.assign(rig, { grounded: false, onBoss: false });
  endFall(rig);
  g.events.push({ kind: 'cut', x: rig.x, y: rig.y, dir });
}

/** Lets the wait run out, and begins the charge that the driver has asked for. */
export function readyCut(g: Game, { left, right }: Controls, dt: number): void {
  const { cut, rig } = g;
  if (cut.wait > 0) {
    cut.wait = Math.max(0, cut.wait - dt);
    if (cut.wait === 0 && canCut(g)) g.events.push({ kind: 'cutReady' });
  }
  if (cut.asked <= 0) return;
  cut.asked = Math.max(0, cut.asked - dt);
  if (cut.wait > 0 || rig.action.kind !== 'free' || !canCut(g)) return;
  cut.asked = 0;
  begin(g, left === right ? rig.facing : left ? -1 : 1);
}

type Charging = Extract<RigAction, { kind: 'charging' }>;

/** From now on this charge costs the wait. Each step makes it full again, so nothing that ends a charge early makes the next one come sooner. */
function count(g: Game, action: Charging): void {
  action.counts = true;
  g.cut.wait = cutWait(g);
}

/** Cuts the tile in front of the rig as the drill would, but at once. Returns whether the rig can go on. */
function cutTile(g: Game, action: Charging, x: number, row: number): boolean {
  const { rig } = g;
  const wall = wallAt(g, x, row);
  if (wall) { stopped(g, wall); return false; }
  const tile = tileOf(getCell(g.world, x, row));
  if (tile.kind === 'empty') return true;
  count(g, action);
  rig.fuel -= cutFuel(g, row, tile);
  finishDig(g, x, row);
  makeNoise(g, 'drill', x + 0.5, row + 1, action.elapsed);
  return tile.kind !== 'magma' && tile.kind !== 'gas';
}

/** Shoots the rig sideways. It does not fall, a hit does not push it, and the ground opens in front of it. */
export function stepCut(g: Game, dt: number): void {
  const { rig } = g;
  const { action } = rig;
  if (action.kind !== 'charging') return;
  const { dir } = action;
  const end = (): void => { rig.action = { kind: 'free' }; };
  Object.assign(rig, { vx: 0, vy: 0 });
  action.elapsed += dt;
  if (action.counts || action.elapsed * CUT.speed >= 1) count(g, action);

  const row = Math.floor(rig.y);
  const level = clamp(rig.y, row + HH, row + 1 - HH);
  if (rig.y !== level) { rig.y = approach(rig.y, level, CUT.speed * dt); return; }

  const x = rig.x + dir * Math.min(action.left, CUT.speed * dt);
  // No level of Short cut goes straight down so far. Then the rig would only wait here.
  const met = dir === 0 ? null : chargeBoss(g, x, rig.y, dir);
  if (rig.action !== action) return; // The boss has put the rig somewhere else.
  if (met === 'stop') { end(); return; }
  const cell = Math.floor(x + dir * (HW - SKIN));
  if (met === null && cell !== Math.floor(rig.x + dir * (HW - SKIN)) && !cutTile(g, action, cell, row)) {
    rig.x = (dir > 0 ? cell : cell + 1) - dir * HW;
    end();
    return;
  }
  rig.x = x;
  action.left -= CUT.speed * dt;
  if (action.left > 0) return;
  rig.x = Math.floor(rig.x) + 0.5;
  end();
}
