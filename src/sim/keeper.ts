import { RIG, WORLD } from '../config';
import { approach, clamp } from '../util';
import type { Game } from './state';
import { damageRig, partValue, win } from './state';

export const KEEPER = {
  halfWidth: 2.4,
  halfHeight: 1.6,
  maxHp: 1300,
  drillDamagePerSecond: 9,
  /** Seconds after a blast in which more blasts do nothing. Without it, ten charges end the fight at once. */
  braceSeconds: 3,
  /** The Keeper heals and goes back to sleep if the rig gets this many rows above the chamber. */
  leashRows: 12,
} as const;

export type Attack =
  | { kind: 'stalk'; left: number }
  | { kind: 'windup'; next: 'shards' | 'slam' | 'spines' | 'rockfall'; left: number }
  | { kind: 'slam'; vy: number }
  | { kind: 'spines'; left: number };

export interface Shard { x: number; y: number; vx: number; vy: number; left: number }
export interface Wave { x: number; dir: -1 | 1; left: number }
export interface Rock { x: number; y: number; vy: number; warn: number }

export interface Keeper {
  mode: 'asleep' | 'fighting' | 'fallen';
  x: number;
  y: number;
  hp: number;
  facing: -1 | 1;
  attack: Attack;
  attacksMade: number;
  saidHalf: boolean;
  hurtFlash: number;
  /** Seconds left in which blasts do nothing. */
  braced: number;
  shards: Shard[];
  waves: Wave[];
  rocks: Rock[];
}

const FLOOR = WORLD.soilRows + WORLD.chamberRows;
const CEILING = WORLD.soilRows;
const REST_Y = FLOOR - KEEPER.halfHeight;

export function createKeeper(): Keeper {
  return {
    mode: 'asleep', x: WORLD.width / 2, y: REST_Y, hp: KEEPER.maxHp, facing: -1,
    attack: { kind: 'stalk', left: 2.5 }, attacksMade: 0, saidHalf: false, hurtFlash: 0, braced: 0,
    shards: [], waves: [], rocks: [],
  };
}

function resetFight(k: Keeper): void {
  Object.assign(k, { ...createKeeper(), saidHalf: k.saidHalf });
}

/** The Keeper's back, which the rig can stand on. */
export function keeperPlatform(k: Keeper): { left: number; right: number; top: number } | null {
  if (k.mode === 'fallen') return null;
  return { left: k.x - KEEPER.halfWidth, right: k.x + KEEPER.halfWidth, top: k.y - KEEPER.halfHeight };
}

export function hurtKeeper(g: Game, amount: number): void {
  const k = g.boss;
  // A rig that was lost in this same step has not won.
  if (k.mode !== 'fighting' || g.status.kind !== 'active') return;
  k.hp = Math.max(0, k.hp - amount);
  k.hurtFlash = 0.12;
  if (k.hp <= 0) {
    k.mode = 'fallen';
    k.y = REST_Y;
    k.shards = [];
    k.waves = [];
    k.rocks = [];
    win(g, k.x, k.y);
  }
}

/** Whether a charge set now would do nothing to the Keeper. Its health bar is gray then. */
export const wouldWasteCharge = (g: Game): boolean =>
  g.boss.mode === 'fighting' && (g.boss.braced > 0 || g.charges.length > 0);

/** Blast damage falls to zero one tile outside the blast square. */
export function blastKeeper(g: Game, x: number, y: number, radius: number, damage: number): void {
  const k = g.boss;
  if (k.mode !== 'fighting' || k.braced > 0) return;
  const dx = Math.max(0, Math.abs(x - k.x) - KEEPER.halfWidth);
  const dy = Math.max(0, Math.abs(y - k.y) - KEEPER.halfHeight);
  if (Math.max(dx, dy) > radius + 1) return;
  k.braced = KEEPER.braceSeconds;
  hurtKeeper(g, damage);
  g.events.push({ kind: 'bossHurt', x: clamp(x, k.x - KEEPER.halfWidth, k.x + KEEPER.halfWidth), y: k.y - KEEPER.halfHeight });
}

function hitRig(g: Game, damage: number, pushX: number, pushY: number): void {
  const { rig } = g;
  if (rig.mercy > 0) return;
  rig.mercy = 0.9;
  rig.vx = pushX;
  rig.vy = pushY;
  damageRig(g, damage, 'keeper');
}

const enraged = (k: Keeper): boolean => k.hp < KEEPER.maxHp / 2;

function chooseAttack(g: Game): Attack {
  const k = g.boss;
  const pace = enraged(k) ? 0.75 : 1;
  k.attacksMade += 1;
  if (g.rig.onBoss) return { kind: 'windup', next: 'spines', left: 1.0 * pace };
  const roll = g.rng();
  if (enraged(k) && roll < 0.3) return { kind: 'windup', next: 'rockfall', left: 0.7 };
  if (roll < 0.65) return { kind: 'windup', next: 'shards', left: 0.8 * pace };
  return { kind: 'windup', next: 'slam', left: 0.7 * pace };
}

function release(g: Game, next: 'shards' | 'slam' | 'spines' | 'rockfall'): Attack {
  const k = g.boss;
  const { rig } = g;
  const rest: Attack = { kind: 'stalk', left: enraged(k) ? 1.1 : 1.7 };
  switch (next) {
    case 'shards': {
      const count = enraged(k) ? 7 : 5;
      const aim = Math.atan2(rig.y - (k.y - 0.6), rig.x - k.x);
      for (let i = 0; i < count; i++) {
        const angle = aim + (i - (count - 1) / 2) * 0.2;
        k.shards.push({ x: k.x, y: k.y - 0.6, vx: Math.cos(angle) * 7.5, vy: Math.sin(angle) * 7.5, left: 4 });
      }
      return rest;
    }
    case 'slam':
      return { kind: 'slam', vy: -11 };
    case 'spines':
      return { kind: 'spines', left: 0.8 };
    case 'rockfall':
      for (let i = 0; i < 7; i++) {
        const near = i < 3 ? rig.x + (i - 1) * 2.4 : g.rng() * WORLD.width;
        k.rocks.push({ x: clamp(near, 1, WORLD.width - 1), y: CEILING + 0.4, vy: 0, warn: 0.7 + g.rng() * 0.8 });
      }
      return rest;
    default: {
      const _exhaustive: never = next;
      return _exhaustive;
    }
  }
}

function stepAttack(g: Game, dt: number): void {
  const k = g.boss;
  const { rig, events } = g;
  const { attack } = k;
  switch (attack.kind) {
    case 'stalk': {
      attack.left -= dt;
      const gap = rig.x - k.x;
      if (Math.abs(gap) > 0.6 && !rig.onBoss) {
        k.facing = gap > 0 ? 1 : -1;
        const dx = k.facing * (enraged(k) ? 2.4 : 1.6) * dt;
        k.x = clamp(k.x + dx, KEEPER.halfWidth + 0.2, WORLD.width - KEEPER.halfWidth - 0.2);
      }
      if (attack.left <= 0) {
        k.attack = chooseAttack(g);
        if (k.attack.kind === 'windup') events.push({ kind: 'bossWindup', attack: k.attack.next });
      }
      return;
    }
    case 'windup':
      attack.left -= dt;
      if (attack.left <= 0) k.attack = release(g, attack.next);
      return;
    case 'slam': {
      attack.vy += 26 * dt;
      const before = k.y;
      k.y += attack.vy * dt;
      if (k.y >= REST_Y) {
        k.y = REST_Y;
        k.waves.push({ x: k.x - KEEPER.halfWidth, dir: -1, left: 3 }, { x: k.x + KEEPER.halfWidth, dir: 1, left: 3 });
        events.push({ kind: 'keeperSlam', x: k.x, y: FLOOR });
        k.attack = { kind: 'stalk', left: enraged(k) ? 1 : 1.6 };
      }
      if (rig.onBoss) rig.y += k.y - before;
      return;
    }
    case 'spines':
      attack.left -= dt;
      if (rig.onBoss) hitRig(g, 30, (rig.x < k.x ? -1 : 1) * 4, -8);
      if (attack.left <= 0) k.attack = { kind: 'stalk', left: enraged(k) ? 1.6 : 2.4 };
      return;
    default: {
      const _exhaustive: never = attack;
      return _exhaustive;
    }
  }
}

const touches = (g: Game, x: number, y: number, r: number): boolean =>
  Math.abs(g.rig.x - x) < RIG.halfWidth + r && Math.abs(g.rig.y - y) < RIG.halfHeight + r;

function stepHazards(g: Game, dt: number): void {
  const k = g.boss;
  for (const s of k.shards) {
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.left -= dt;
    if (touches(g, s.x, s.y, 0.16)) { hitRig(g, 18, s.vx * 0.4, -3); s.left = 0; }
    if (s.y > FLOOR || s.y < CEILING || s.x < 0 || s.x > WORLD.width) s.left = 0;
  }
  k.shards = k.shards.filter((s) => s.left > 0);

  for (const w of k.waves) {
    w.x += w.dir * 9 * dt;
    w.left -= dt;
    if (touches(g, w.x, FLOOR - 0.35, 0.3)) hitRig(g, 25, w.dir * 5, -7);
  }
  k.waves = k.waves.filter((w) => w.left > 0 && w.x > 0 && w.x < WORLD.width);

  for (const r of k.rocks) {
    if (r.warn > 0) { r.warn -= dt; continue; }
    r.vy = Math.min(13, r.vy + 18 * dt);
    r.y += r.vy * dt;
    if (touches(g, r.x, r.y, 0.35)) { hitRig(g, 26, 0, 4); r.y = FLOOR + 1; }
  }
  k.rocks = k.rocks.filter((r) => r.y < FLOOR - 0.2);
}

export function stepKeeper(g: Game, drilling: boolean, dt: number): void {
  const k = g.boss;
  const { rig } = g;
  rig.mercy = Math.max(0, rig.mercy - dt);
  k.hurtFlash = Math.max(0, k.hurtFlash - dt);
  k.braced = Math.max(0, k.braced - dt);
  if (k.mode === 'fallen') return;

  const inChamber = rig.y > CEILING + 0.2;
  if (k.mode === 'asleep') {
    if (inChamber) k.mode = 'fighting';
    return;
  }
  if (rig.y < CEILING - KEEPER.leashRows) { resetFight(k); return; }

  stepAttack(g, dt);
  stepHazards(g, dt);

  if (rig.onBoss) {
    rig.x = approach(rig.x, clamp(rig.x, k.x - KEEPER.halfWidth + 0.4, k.x + KEEPER.halfWidth - 0.4), 3 * dt);
    if (drilling) {
      hurtKeeper(g, KEEPER.drillDamagePerSecond * partValue(g, 'drill') * dt);
      if (g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: rig.x, y: rig.y + RIG.halfHeight });
    }
    return;
  }
  const insideX = Math.abs(rig.x - k.x) < KEEPER.halfWidth + RIG.halfWidth * 0.6;
  const insideY = rig.y + RIG.halfHeight > k.y - KEEPER.halfHeight + 0.35 && rig.y - RIG.halfHeight < k.y + KEEPER.halfHeight;
  if (insideX && insideY) hitRig(g, 12, (rig.x < k.x ? -1 : 1) * 7, -5);
}
