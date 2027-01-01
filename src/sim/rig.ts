import { BURN, DIG, FLIP, RIG, TOWN_RESERVE, WORLD } from '../config';
import { betterEchoes, echoesAt } from '../data/echoes';
import { MAGMA_SHARE } from '../data/gear';
import { PARTS, type Tier } from '../data/parts';
import { perkValue } from '../data/perks';
import { ROCK_SLOWDOWN, type Rock } from '../data/rocks';
import { approach, clamp, lerp, pick } from '../util';
import { noteDrilled, noteMined } from './jobs';
import { CEILING, type Mouth, type Platform } from './arena';
import { canPass, onDug, onLanding, onMined, onStep } from './augments';
import { bossMouth, bossPlatforms, hasGlass, isOverGlass } from './boss';
import { askCut, readyCut, stepCut } from './cut';
import { askFlip, isOwnTurn, stepFlip, turnBack } from './flip';
import { armSlam, slam, steadied, watchPress } from './slam';
import {
  damageRig, damageTaken, endFall, forgetPresses, hasRoom, KEY_MOVES, loadRatio, partValue, pastShield, waitForDig, wreck,
  type Controls, type DigDirection, type Game, type Pull,
} from './state';
import { CELL, isDiggable, tileOf, type Tile } from './tiles';
import { startTrip } from './trip';
import { getCell, isSolid, setCell } from './world';

const { halfWidth: HW, halfHeight: HH } = RIG;
const SKIN = 0.001;
const TOUCH = 0.04;

export const digSeconds = (row: number, drill: number): number =>
  Math.max(DIG.minSeconds, (DIG.baseSeconds * (1 + Math.max(0, row) / DIG.rowsPerHardness)) / drill);

/** Whether this cell stops the rig, or something else that falls. */
const stops = (g: Game, x: number, y: number, isRig: boolean): boolean => isSolid(g.world, x, y) && !(isRig && canPass(g, x, y));

function columnHit(g: Game, x: number, y: number, isRig: boolean): boolean {
  const top = Math.floor(y - HH + SKIN);
  const bottom = Math.floor(y + HH - SKIN);
  for (let cy = top; cy <= bottom; cy++) if (stops(g, x, cy, isRig)) return true;
  return false;
}

/** Whether a rig at this place would overlap ground that stops it, which play never lets happen. Something else that is as large has no augments. */
export const isInGround = (g: Game, x: number, y: number, isRig = true): boolean =>
  columnHit(g, Math.floor(x - HW + SKIN), y, isRig) || columnHit(g, Math.floor(x + HW - SKIN), y, isRig);

function rowHit(g: Game, x: number, y: number, isRig: boolean): boolean {
  const left = Math.floor(x - HW + SKIN);
  const right = Math.floor(x + HW - SKIN);
  for (let cx = left; cx <= right; cx++) if (stops(g, cx, y, isRig)) return true;
  return false;
}

function moveX(g: Game, dx: number): void {
  const { rig } = g;
  rig.x += dx;
  if (dx > 0) {
    const cell = Math.floor(rig.x + HW);
    if (columnHit(g, cell, rig.y, true)) { rig.x = cell - HW; rig.vx = 0; }
  } else if (dx < 0) {
    const cell = Math.floor(rig.x - HW);
    if (columnHit(g, cell, rig.y, true)) { rig.x = cell + 1 + HW; rig.vx = 0; }
  }
}

/** Where a fall ended. `row` is the edge under the feet, and not a cell. */
export interface Landing { readonly row: number; readonly onBoss: boolean }

/** What stops a fall, for something as wide as the rig: a boss, or the ground. Null while it is in the air. */
export function landing(g: Game, x: number, feetBefore: number, feet: number, platforms: readonly Platform[], pull: Pull, isRig = false): Landing | null {
  const back = platforms.find(({ left, right, top }) => x > left && x < right && feetBefore * pull <= top * pull + 0.3 && feet * pull >= top * pull);
  if (back) return { row: back.top, onBoss: true };
  // Glass also closes the shaft over the chamber, for whatever falls up.
  if (pull < 0 && hasGlass(g) && feetBefore >= CEILING - 0.3 && feet <= CEILING) return { row: CEILING, onBoss: false };
  const cell = Math.floor(feet);
  return rowHit(g, x, cell, isRig) ? { row: pull > 0 ? cell : cell + 1, onBoss: false } : null;
}

/** The cell that begins at this edge, for something that falls onto it. */
export const cellAt = (row: number, pull: Pull): number => (pull > 0 ? row : row - 1);

/** Where the middle of something as large as the rig stops if it flies against the ground over its head. Null if nothing is there. */
export function bump(g: Game, x: number, y: number, pull: Pull, isRig = false): number | null {
  const cell = Math.floor(y - pull * HH);
  return rowHit(g, x, cell, isRig) ? (pull > 0 ? cell + 1 + HH : cell - HH) : null;
}

/** What a landing at this speed costs, before the permanent upgrades. */
export const fallDamage = (speed: number): number => Math.max(0, speed - RIG.safeLanding) * RIG.landingDamagePerSpeed;

export function land(g: Game, speed: number, onHead = false): void {
  if (speed <= 2) return; // It stands, or it has only rolled down a bit.
  g.events.push({ kind: 'landed', speed, pull: g.flip.pull, onHead });
  if (!isOverGlass(g) && (onHead || !onLanding(g, speed))) damageRig(g, fallDamage(speed), 'fall');
}

function moveY(g: Game, dy: number): void {
  const { rig, flip: { pull } } = g;
  const feetBefore = rig.y + pull * HH;
  rig.y += dy;
  rig.grounded = false;
  rig.onBoss = false;
  const speed = Math.abs(rig.vy);
  if (dy * pull >= 0) {
    const end = landing(g, rig.x, feetBefore, rig.y + pull * HH, bossPlatforms(g.boss, rig.slamming, pull), pull, true);
    if (!end) return;
    rig.y = end.row - pull * HH;
    rig.vy = 0;
    rig.grounded = true;
    rig.onBoss = end.onBoss;
    if (rig.slamming) slam(g, end, speed);
    else if (!end.onBoss) land(g, speed);
  } else {
    const y = bump(g, rig.x, rig.y, pull, true);
    if (y !== null) {
      Object.assign(rig, { y, vy: 0 });
      // Only a fall is that fast. Without this, turning over just before the ground would save the rig.
      if (speed > Math.max(climbSpeed(g), RIG.safeLanding)) land(g, speed, true);
    }
    if (rig.y < -WORLD.skyCeiling) { rig.y = -WORLD.skyCeiling; rig.vy = 0; }
  }
}

const nearTown = (g: Game): boolean => g.rig.y <= TOWN_RESERVE.rows;

/** Liters per second for this work, on top of what the rig always burns. */
const burnRate = (g: Game, work: number): number => (BURN.idle + work) * (1 - perkValue(g.perks, 'fuel'));

/** How long the drill takes for a tile. Rock that is too hard for it counts like soil, because only the weight breaks that. */
function tileSeconds(g: Game, row: number, tile: Tile): number {
  if (tile.kind === 'loose') return soilSeconds(g, row) * DIG.looseShare;
  return soilSeconds(g, row) * (tile.kind === 'rock' && isDiggable(tile, g.upgrades.drill) ? pick(ROCK_SLOWDOWN, g.upgrades.drill - tile.rock.minDrill) : 1);
}
/** Liters that go into digging a tile, or into breaking it with the weight or a charge. */
export const digFuel = (g: Game, row: number, tile: Tile): number => burnRate(g, BURN.dig) * tileSeconds(g, row, tile);

function startDig(g: Game, dir: DigDirection, tx: number, ty: number, tile: Tile, dt: number): void {
  const { rig } = g;
  const duration = tileSeconds(g, ty, tile);
  // A dig cannot stop halfway, and a rig that slips into a shaft in town often still has a key down. The step
  // that starts a dig burns fuel too.
  if (nearTown(g) && rig.fuel <= burnRate(g, BURN.dig) * (duration + dt)) {
    g.events.push({ kind: 'digRefused' });
    return;
  }
  rig.vx = 0;
  rig.vy = 0;
  rig.action = { kind: 'digging', dir, tx, ty, fromX: rig.x, fromY: rig.y, elapsed: 0, duration };
  // A press that still waits for the end of a wait can run out during this dig.
  for (const move of KEY_MOVES) {
    if (g[move].asked <= 0) continue;
    g[move].asked = 0;
    waitForDig(g, move);
  }
  g.events.push({ kind: 'digStart', x: tx + 0.5, y: ty + 0.5 });
}

const rockOf = (tile: Tile): Rock | null => (tile.kind === 'rock' ? tile.rock : null);

/** How fast an open throat takes the rig in, in tiles a second. */
const TAKES_IN = 6;

/** Whether the controls bring the rig into this throat. A driver who holds Down and steers away wants to get away. */
function wantsIn({ rig }: Game, { x, isClosing }: Mouth, { down, up, left, right }: Controls): boolean {
  const steer = Number(right) - Number(left);
  return down && !up && !isClosing && (steer === 0 || steer === Math.sign(x - rig.x));
}

/** Takes the rig into an open throat, from beside it or from a hole in front of it. In the throat, it stands on its own. */
function goIn(g: Game, input: Controls, dt: number): boolean {
  const { rig } = g;
  const mouth = g.status.kind === 'active' && g.flip.pull > 0 ? bossMouth(g) : null;
  if (!mouth || !wantsIn(g, mouth, input)) return false;
  const low = rig.y + HH - mouth.top;
  const isOver = Math.abs(rig.x - mouth.x) < mouth.half;
  if (low < -SKIN || (isOver && low < SKIN)) return false;
  if (low > SKIN) {
    const y = rig.y - Math.min(low, TAKES_IN * dt);
    // It hangs over an edge. Then it slides off that first.
    if (isInGround(g, rig.x, y)) return false;
    rig.y = y;
  } else moveX(g, clamp(mouth.x - rig.x, -TAKES_IN * dt, TAKES_IN * dt));
  Object.assign(rig, { vx: 0, vy: 0, grounded: true, onBoss: false, thrusting: false, driving: false });
  return true;
}

/** Starts a dig if the controls ask for one and the ground allows it. */
function tryDig(g: Game, input: Controls, dt: number): void {
  const { rig, world, flip: { pull } } = g;
  if (!rig.grounded || rig.onBoss || input.up || g.status.kind !== 'active') return;
  const cx = Math.floor(rig.x);
  const cy = Math.floor(rig.y);

  if (input.down) {
    const mouth = pull > 0 ? bossMouth(g) : null;
    if (mouth) {
      // From a ledge, the rig slides over and drops in.
      if (wantsIn(g, mouth, input)) rig.vx = clamp((mouth.x - rig.x) * 8, -TAKES_IN, TAKES_IN);
      return;
    }
    const ty = Math.floor(rig.y + pull * (HH + SKIN));
    const tile = tileOf(getCell(world, cx, ty));
    if (isOverGlass(g)) {
      g.events.push({ kind: 'blocked', x: cx + 0.5, y: pull > 0 ? ty : ty + 1, rock: null });
    } else if (tile.kind === 'empty' || canPass(g, cx, ty)) {
      // Balanced on a ledge: slide over the gap so the rig drops in.
      rig.vx = clamp((cx + 0.5 - rig.x) * 8, -3, 3);
    } else if (isDiggable(tile, g.upgrades.drill)) {
      startDig(g, pull > 0 ? 'down' : 'up', cx, ty, tile, dt);
    } else {
      g.events.push({ kind: 'blocked', x: cx + 0.5, y: pull > 0 ? ty : ty + 1, rock: rockOf(tile) });
    }
    return;
  }
  if (input.left === input.right) return;
  const dir = input.left ? -1 : 1;
  const wall = input.left ? Math.floor(rig.x - HW - TOUCH) : Math.floor(rig.x + HW + TOUCH);
  if (wall !== cx + dir) return;
  const tile = tileOf(getCell(world, wall, cy));
  if (tile.kind === 'empty' || canPass(g, wall, cy)) return;
  if (isDiggable(tile, g.upgrades.drill)) startDig(g, input.left ? 'left' : 'right', wall, cy, tile, dt);
  else g.events.push({ kind: 'blocked', x: input.left ? wall + 1 : wall, y: cy + 0.5, rock: rockOf(tile) });
}

function heatDamage(g: Game, base: number): number {
  return base * pastShield(g);
}

const magmaDamage = (g: Game): number => heatDamage(g, 46);

/** The first hull that some tiles of magma leave enough of, with the shield and the upgrades of the driver. */
export const hullForMagma = (g: Game, tiles: number): Tier | null =>
  PARTS.hull.tiers.find(({ value }) => value * MAGMA_SHARE >= tiles * damageTaken(g, magmaDamage(g))) ?? null;

/** Magma or gas gets to the rig, because the ground around it is open now. */
export function openHeat(g: Game, kind: 'magma' | 'gas', tx: number, ty: number): void {
  g.events.push({ kind, x: tx + 0.5, y: ty + 0.5 });
  damageRig(g, kind === 'magma' ? magmaDamage(g) : heatDamage(g, 30 + ty * 0.16), kind);
}

/** Takes a tile out of the ground, with all that comes of it. `isQuiet` leaves the dust and the sound to the augment that asks for it. */
export function finishDig(g: Game, tx: number, ty: number, isQuiet = false): void {
  const tile = tileOf(getCell(g.world, tx, ty));
  setCell(g.world, tx, ty, CELL.empty);
  g.stats.tilesDug += 1;
  startTrip(g);
  g.trip.tiles += 1;
  noteDrilled(g, tx, ty);
  const at = { x: tx + 0.5, y: ty + 0.5 };
  if (!isQuiet) g.events.push({ kind: 'dug', ...at });
  switch (tile.kind) {
    case 'ore':
      if (!hasRoom(g)) {
        // An augment can take several ores at once, and saying it once is enough.
        if (!g.events.some(({ kind }) => kind === 'bayFull')) g.events.push({ kind: 'bayFull', ...at });
      } else {
        g.cargo[tile.index] = (g.cargo[tile.index] ?? 0) + 1;
        g.trip.mined[tile.index] = (g.trip.mined[tile.index] ?? 0) + 1;
        noteMined(g, tile.index, tx, ty);
        g.events.push({ kind: 'ore', index: tile.index, ...at });
        onMined(g, tx, ty);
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
      g.trip.heat += 1;
      openHeat(g, 'magma', tx, ty);
      return;
    case 'gas':
      openHeat(g, 'gas', tx, ty);
      return;
    case 'rock':
      g.rocksCut[tile.index] = (g.rocksCut[tile.index] ?? 0) + 1;
      return;
    case 'soil':
    case 'loose':
    case 'empty':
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
  const isUpright = action.dir === 'down' || action.dir === 'up';
  rig.x = lerp(action.fromX, action.tx + 0.5, isUpright ? Math.min(1, t * 3) : t);
  rig.y = lerp(action.fromY, g.flip.pull > 0 ? action.ty + 1 - HH : action.ty + HH, t);
  if (t >= 1) {
    const { next = [] } = action;
    rig.action = { kind: 'free' };
    finishDig(g, action.tx, action.ty);
    if (g.status.kind === 'active') onDug(g, action);
    // As if the driver pressed the keys now. If a move does not work here, it says why.
    if (next.includes('flip')) askFlip(g);
    if (next.includes('cut')) askCut(g);
  }
}

/** Rows per second straight up. A heavy load makes the rig slower, and a load of 1 is all the engine can carry. */
export const climbSpeed = (g: Game, load = loadRatio(g)): number =>
  (RIG.baseClimb + g.upgrades.engine * RIG.climbPerEngineTier) * (1 - 0.6 * load);

/** How much faster the rig gets in each second of a climb, until it is up to speed. */
export const climbGain = (g: Game, load = loadRatio(g)): number => RIG.climbAccel * (1 - 0.7 * load);

/** Cells per second sideways, once the rig is up to speed. */
export const driveSpeed = (g: Game): number =>
  (RIG.baseDrive + g.upgrades.engine * RIG.drivePerEngineTier) * (1 - 0.25 * loadRatio(g));

/** How long the next soil at this row takes. */
export const soilSeconds = (g: Game, row: number): number =>
  digSeconds(row, partValue(g, 'drill') * (1 + perkValue(g.perks, 'dig')));

function stepFlight(g: Game, input: Controls, dt: number): void {
  const { rig, flip: { pull } } = g;
  const load = loadRatio(g);
  const steer = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  rig.driving = steer !== 0;
  rig.thrusting = input.up;
  if (steer !== 0) {
    rig.facing = steer > 0 ? 1 : -1;
    rig.vx = approach(rig.vx, steer * driveSpeed(g), (rig.grounded ? RIG.groundAccel : RIG.airAccel) * dt);
  } else {
    rig.vx = approach(rig.vx, 0, (rig.grounded ? RIG.friction : RIG.airDrag) * dt);
  }

  /** The speed toward the feet. */
  let fall = rig.vy * pull;
  if (rig.thrusting) {
    const climb = climbSpeed(g);
    const accel = climbGain(g, load) + (fall > 0 ? RIG.gravity * 0.6 : 0);
    if (fall > -climb) fall = Math.max(-climb, fall - accel * dt);
    else fall = Math.min(-climb, fall + RIG.gravity * dt);
  } else {
    fall = Math.min(RIG.terminalFall, fall + RIG.gravity * dt);
  }
  rig.vy = fall * pull;

  moveX(g, rig.vx * dt);
  moveY(g, rig.vy * dt);
  tryDig(g, input, dt);
}

function burnFuel(g: Game, dt: number): void {
  const { rig } = g;
  if (g.status.kind !== 'active') return;
  // A rig that made it home always gets to the depot, so in town only flying costs anything.
  if (rig.y <= 0 && rig.grounded && !rig.thrusting && rig.action.kind === 'free') return;
  const digging = rig.action.kind === 'digging';
  const safe = nearTown(g) && !digging;
  const turned = isOwnTurn(g) ? BURN.thrust * FLIP.fuel : 0;
  const work = turned + (digging ? BURN.dig : (rig.thrusting ? BURN.thrust : 0) + (rig.driving ? BURN.drive : 0));
  const least = safe ? Math.min(rig.fuel, TOWN_RESERVE.liters) : 0;
  rig.fuel = Math.max(least, rig.fuel - burnRate(g, work) * dt);
  if (rig.fuel <= 0 && !safe) wreck(g, 'fuel');
}

export function stepRig(g: Game, asked: Controls, dt: number): void {
  const { rig } = g;
  const input = steadied(g, asked);
  watchPress(g, input, dt);
  if (g.status.kind === 'active') onStep(g, input, dt);
  stepFlip(g, dt);
  readyCut(g, input, dt);
  if (rig.action.kind !== 'free') Object.assign(rig, { thrusting: false, driving: false });
  switch (rig.action.kind) {
    case 'digging': stepDig(g, dt); break;
    case 'charging': stepCut(g, dt); break;
    case 'free': if (!goIn(g, input, dt)) stepFlight(g, input, dt); break;
    default: {
      const _exhaustive: never = rig.action;
      return _exhaustive;
    }
  }
  armSlam(g);
  burnFuel(g, dt);
}

/** Puts the rig somewhere new and stops whatever it was doing. Down is down there. */
export function placeRig(g: Game, x: number, y: number, vx = 0, vy = 0): void {
  turnBack(g);
  Object.assign(g.rig, { x, y, vx, vy, action: { kind: 'free' }, grounded: false, onBoss: false });
  endFall(g.rig);
  forgetPresses(g);
}

/** Sets the rig down in town without a flight. Some equipment jobs do not allow that. */
export function rideHome(g: Game): void {
  placeRig(g, WORLD.spawnX, -RIG.halfHeight - 0.02);
  g.trip.ride = true;
}
