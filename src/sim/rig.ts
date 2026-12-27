import { BURN, DIG, RIG, TOWN_RESERVE, WORLD } from '../config';
import { betterEchoes, echoesAt } from '../data/echoes';
import { perkValue } from '../data/perks';
import { ROCK_SLOWDOWN, type Rock } from '../data/rocks';
import { approach, clamp, lerp, pick } from '../util';
import { noteDrilled } from './jobs';
import { keeperPlatform } from './keeper';
import {
  baySize, cargoUnits, damageRig, loadRatio, partValue, wreck,
  type Controls, type DigDirection, type Game,
} from './state';
import { CELL, isDiggable, tileOf, type Tile } from './tiles';
import { getCell, isSolid, setCell } from './world';

const { halfWidth: HW, halfHeight: HH } = RIG;
const SKIN = 0.001;
const TOUCH = 0.04;

export const digSeconds = (row: number, drill: number): number =>
  Math.max(DIG.minSeconds, (DIG.baseSeconds * (1 + Math.max(0, row) / DIG.rowsPerHardness)) / drill);

function columnHit(g: Game, x: number, y: number): boolean {
  const top = Math.floor(y - HH + SKIN);
  const bottom = Math.floor(y + HH - SKIN);
  for (let cy = top; cy <= bottom; cy++) if (isSolid(g.world, x, cy)) return true;
  return false;
}

/** Whether a rig at this place would overlap ground, which play never lets happen. */
export const isInGround = (g: Game, x: number, y: number): boolean =>
  columnHit(g, Math.floor(x - HW + SKIN), y) || columnHit(g, Math.floor(x + HW - SKIN), y);

function rowHit(g: Game, x: number, y: number): boolean {
  const left = Math.floor(x - HW + SKIN);
  const right = Math.floor(x + HW - SKIN);
  for (let cx = left; cx <= right; cx++) if (isSolid(g.world, cx, y)) return true;
  return false;
}

function moveX(g: Game, dx: number): void {
  const { rig } = g;
  rig.x += dx;
  if (dx > 0) {
    const cell = Math.floor(rig.x + HW);
    if (columnHit(g, cell, rig.y)) { rig.x = cell - HW; rig.vx = 0; }
  } else if (dx < 0) {
    const cell = Math.floor(rig.x - HW);
    if (columnHit(g, cell, rig.y)) { rig.x = cell + 1 + HW; rig.vx = 0; }
  }
}

function land(g: Game, speed: number): void {
  if (speed > 2) g.events.push({ kind: 'landed', speed });
  if (speed > RIG.safeLanding) damageRig(g, (speed - RIG.safeLanding) * RIG.landingDamagePerSpeed, 'fall');
}

function moveY(g: Game, dy: number): void {
  const { rig } = g;
  const feetBefore = rig.y + HH;
  rig.y += dy;
  rig.grounded = false;
  rig.onKeeper = false;
  if (dy >= 0) {
    const back = keeperPlatform(g.keeper);
    if (back && rig.x > back.left && rig.x < back.right && feetBefore <= back.top + 0.3 && rig.y + HH >= back.top) {
      rig.y = back.top - HH;
      rig.vy = 0;
      rig.grounded = true;
      rig.onKeeper = true;
      return;
    }
    const cell = Math.floor(rig.y + HH);
    if (rowHit(g, rig.x, cell)) {
      const speed = rig.vy;
      rig.y = cell - HH;
      rig.vy = 0;
      rig.grounded = true;
      land(g, speed);
    }
  } else {
    const cell = Math.floor(rig.y - HH);
    if (rowHit(g, rig.x, cell)) { rig.y = cell + 1 + HH; rig.vy = 0; }
    if (rig.y < -WORLD.skyCeiling) { rig.y = -WORLD.skyCeiling; rig.vy = 0; }
  }
}

function startDig(g: Game, dir: DigDirection, tx: number, ty: number, tile: Tile): void {
  const { rig } = g;
  const slowdown = tile.kind === 'rock' ? pick(ROCK_SLOWDOWN, g.upgrades.drill - tile.rock.minDrill) : 1;
  rig.vx = 0;
  rig.vy = 0;
  rig.action = {
    kind: 'digging', dir, tx, ty, fromX: rig.x, fromY: rig.y, elapsed: 0,
    duration: digSeconds(ty, partValue(g, 'drill') * (1 + perkValue(g.perks, 'dig'))) * slowdown,
  };
  g.events.push({ kind: 'digStart', x: tx + 0.5, y: ty + 0.5 });
}

const rockOf = (tile: Tile): Rock | null => (tile.kind === 'rock' ? tile.rock : null);

/** Starts a dig if the controls ask for one and the ground allows it. */
function tryDig(g: Game, input: Controls): void {
  const { rig, world } = g;
  if (!rig.grounded || rig.onKeeper || input.up) return;
  const cx = Math.floor(rig.x);
  const cy = Math.floor(rig.y);

  if (input.down) {
    const ty = Math.floor(rig.y + HH + SKIN);
    const tile = tileOf(getCell(world, cx, ty));
    if (tile.kind === 'empty') {
      // Balanced on a ledge: slide over the gap so the rig drops in.
      rig.vx = clamp((cx + 0.5 - rig.x) * 8, -3, 3);
    } else if (isDiggable(tile, g.upgrades.drill)) {
      startDig(g, 'down', cx, ty, tile);
    } else {
      g.events.push({ kind: 'blocked', x: cx + 0.5, y: ty, rock: rockOf(tile) });
    }
    return;
  }
  if (input.left === input.right) return;
  const dir = input.left ? -1 : 1;
  const wall = input.left ? Math.floor(rig.x - HW - TOUCH) : Math.floor(rig.x + HW + TOUCH);
  if (wall !== cx + dir) return;
  const tile = tileOf(getCell(world, wall, cy));
  if (tile.kind === 'empty') return;
  if (isDiggable(tile, g.upgrades.drill)) startDig(g, input.left ? 'left' : 'right', wall, cy, tile);
  else g.events.push({ kind: 'blocked', x: input.left ? wall + 1 : wall, y: cy + 0.5, rock: rockOf(tile) });
}

function heatDamage(g: Game, base: number): number {
  return base * (1 - partValue(g, 'cooling'));
}

function finishDig(g: Game, tx: number, ty: number): void {
  const tile = tileOf(getCell(g.world, tx, ty));
  setCell(g.world, tx, ty, CELL.empty);
  g.stats.tilesDug += 1;
  noteDrilled(g, ty);
  const at = { x: tx + 0.5, y: ty + 0.5 };
  g.events.push({ kind: 'dug', ...at });
  switch (tile.kind) {
    case 'ore':
      if (cargoUnits(g) >= baySize(g)) {
        g.events.push({ kind: 'bayFull', ...at });
      } else {
        g.cargo[tile.index] = (g.cargo[tile.index] ?? 0) + 1;
        g.events.push({ kind: 'ore', index: tile.index, ...at });
      }
      return;
    case 'relic':
      g.relics[tile.index] = (g.relics[tile.index] ?? 0) + 1;
      g.events.push({ kind: 'relic', relic: tile.relic, ...at });
      return;
    case 'echo': {
      const amount = echoesAt(ty, g.upgrades.drill);
      g.echoes += amount;
      g.events.push({ kind: 'echo', amount, better: betterEchoes(ty, g.upgrades.drill), ...at });
      return;
    }
    case 'magma':
      g.events.push({ kind: 'magma', ...at });
      damageRig(g, heatDamage(g, 46), 'magma');
      return;
    case 'gas':
      g.events.push({ kind: 'gas', ...at });
      damageRig(g, heatDamage(g, 30 + ty * 0.16), 'gas');
      return;
    case 'soil':
    case 'empty':
    case 'rock':
    case 'foundation':
    case 'bedrock':
      return;
    default: {
      const _exhaustive: never = tile;
      return _exhaustive;
    }
  }
}

function stepDig(g: Game, dt: number): void {
  const { rig } = g;
  const { action } = rig;
  if (action.kind !== 'digging') return;
  action.elapsed += dt;
  const t = clamp(action.elapsed / action.duration, 0, 1);
  rig.x = lerp(action.fromX, action.tx + 0.5, action.dir === 'down' ? Math.min(1, t * 3) : t);
  rig.y = lerp(action.fromY, action.ty + 1 - HH, t);
  if (t >= 1) {
    rig.action = { kind: 'free' };
    finishDig(g, action.tx, action.ty);
  }
}

/** Rows per second straight up. A heavy load makes the rig slower. */
const climbSpeed = (g: Game): number =>
  (RIG.baseClimb + g.upgrades.engine * RIG.climbPerEngineTier) * (1 - 0.6 * loadRatio(g));

/** Liters that flying straight to the surface or to the nearest outpost would take right now. */
export function fuelHome(g: Game): number {
  const rows = Math.min(Math.max(0, g.rig.y), ...g.outposts.map((o) => Math.abs(o.row - g.rig.y)));
  return (rows / climbSpeed(g)) * (BURN.idle + BURN.thrust) * (1 - perkValue(g.perks, 'fuel'));
}

function stepFlight(g: Game, input: Controls, dt: number): void {
  const { rig } = g;
  const load = loadRatio(g);
  const engineTier = g.upgrades.engine;
  const steer = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const topSpeed = (RIG.baseDrive + engineTier * RIG.drivePerEngineTier) * (1 - 0.25 * load);

  rig.driving = steer !== 0;
  rig.thrusting = input.up;
  if (steer !== 0) {
    rig.facing = steer > 0 ? 1 : -1;
    rig.vx = approach(rig.vx, steer * topSpeed, (rig.grounded ? RIG.groundAccel : RIG.airAccel) * dt);
  } else {
    rig.vx = approach(rig.vx, 0, (rig.grounded ? RIG.friction : RIG.airDrag) * dt);
  }

  if (rig.thrusting) {
    const climb = climbSpeed(g);
    const accel = RIG.climbAccel * (1 - 0.7 * load) + (rig.vy > 0 ? RIG.gravity * 0.6 : 0);
    if (rig.vy > -climb) rig.vy = Math.max(-climb, rig.vy - accel * dt);
    else rig.vy = Math.min(-climb, rig.vy + RIG.gravity * dt);
  } else {
    rig.vy = Math.min(RIG.terminalFall, rig.vy + RIG.gravity * dt);
  }

  moveX(g, rig.vx * dt);
  moveY(g, rig.vy * dt);
  tryDig(g, input);
}

function burnFuel(g: Game, dt: number): void {
  const { rig } = g;
  // A rig that made it home always gets to the depot. So driving there is free, and hopping over a shaft on
  // the way leaves something in the tank.
  const inTown = rig.y <= 0 && rig.action.kind === 'free';
  if (inTown && rig.grounded && !rig.thrusting) return;
  let rate: number = BURN.idle;
  if (rig.action.kind === 'digging') rate += BURN.dig;
  else {
    if (rig.thrusting) rate += BURN.thrust;
    if (rig.driving) rate += BURN.drive;
  }
  const least = inTown ? Math.min(rig.fuel, TOWN_RESERVE) : 0;
  rig.fuel = Math.max(least, rig.fuel - rate * (1 - perkValue(g.perks, 'fuel')) * dt);
  if (rig.fuel <= 0 && !inTown) wreck(g, 'fuel');
}

export function stepRig(g: Game, input: Controls, dt: number): void {
  if (g.rig.action.kind === 'digging') {
    g.rig.thrusting = false;
    g.rig.driving = false;
    stepDig(g, dt);
  } else {
    stepFlight(g, input, dt);
  }
  burnFuel(g, dt);
}

/** Puts the rig somewhere new and stops whatever it was doing. */
export function placeRig(g: Game, x: number, y: number, vx = 0, vy = 0): void {
  Object.assign(g.rig, { x, y, vx, vy, action: { kind: 'free' }, grounded: false, onKeeper: false });
}
