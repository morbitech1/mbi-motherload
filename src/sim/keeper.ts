import { RIG, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { approach, clamp } from '../util';
import { blastGap, CEILING, fallSeconds, FLOOR, flying, hasLeft, isInArena, touches, type BlastHit, type Body, type BossState, type Danger, type Platform } from './arena';
import { hitRig, partValue, win, type Game, type Rig } from './state';

export const KEEPER = {
  halfWidth: 2.4,
  halfHeight: 1.6,
  maxHp: 1300,
  drillDamagePerSecond: 9,
} as const;

export type Attack =
  | { kind: 'stalk'; left: number }
  | { kind: 'windup'; next: 'shards' | 'slam' | 'spines' | 'rockfall'; left: number }
  | { kind: 'slam'; vy: number }
  | { kind: 'spines'; left: number };

export type AttackKind = Extract<Attack, { kind: 'windup' }>['next'];

export interface Shard { x: number; y: number; vx: number; vy: number; left: number }
export interface Wave { x: number; dir: -1 | 1; left: number }
export interface Rock { x: number; y: number; vy: number; warn: number }

export interface Keeper extends BossState {
  readonly kind: 'keeper';
  x: number;
  y: number;
  hp: number;
  facing: -1 | 1;
  attack: Attack;
  attacksMade: number;
  shards: Shard[];
  waves: Wave[];
  rocks: Rock[];
}

const REST_Y = FLOOR - KEEPER.halfHeight;
/** Columns a second. */
const WAVE_SPEED = 9;
/** The body itself is a danger to a rig within this many columns of its side. */
const CLOSE_BY = 1.2;

export const keeperHealth = (bossNumber: number, bossKinds?: number): number => KEEPER.maxHp * bossStrength(bossNumber, bossKinds).health;

export function createKeeper(bossNumber: number, bossKinds?: number): Keeper {
  return {
    kind: 'keeper', mode: 'asleep', x: WORLD.width / 2, y: REST_Y, hp: keeperHealth(bossNumber, bossKinds), facing: -1,
    attack: { kind: 'stalk', left: 2.5 }, attacksMade: 0, saidHalf: false, hurtFlash: 0, braced: 0,
    shards: [], waves: [], rocks: [],
  };
}

/** The Keeper's back, which the rig can stand on. */
export function keeperPlatforms(k: Keeper): readonly Platform[] {
  if (k.mode === 'fallen') return [];
  return [{ left: k.x - KEEPER.halfWidth, right: k.x + KEEPER.halfWidth, top: k.y - KEEPER.halfHeight }];
}

/** Half the width of the shell, which is a bit less than what the drill and a blast reach. */
const SHELL_HALF = 2.26;

/** The shell as it is drawn: half an ellipse. A charge lies on it at this column. */
export function shellAt(k: Keeper, x: number): readonly Platform[] {
  const lower = 1 - Math.sqrt(Math.max(0, 1 - ((x - k.x) / SHELL_HALF) ** 2));
  return keeperPlatforms(k).map(({ top }) => ({ left: k.x - SHELL_HALF, right: k.x + SHELL_HALF, top: top + lower * KEEPER.halfHeight }));
}

export function hurtKeeper(g: Game, k: Keeper, amount: number): void {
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

export const keeperBody = ({ x, y }: Keeper): Body =>
  ({ left: x - KEEPER.halfWidth, right: x + KEEPER.halfWidth, top: y - KEEPER.halfHeight, bottom: y + KEEPER.halfHeight });

/** What a blast here does to the Keeper. Null if it does not reach it, which is one tile outside the blast square. */
export function keeperBlast(g: Game, k: Keeper, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const body = keeperBody(k);
  if (blastGap(x, y, body) > radius + 1) return null;
  return {
    top: body.top,
    strike: () => {
      hurtKeeper(g, k, damage);
      g.events.push({ kind: 'bossHurt', x: clamp(x, body.left, body.right), y: body.top });
    },
  };
}

export const isEnraged = (g: Game, k: Keeper): boolean => k.hp < keeperHealth(g.bossNumber, g.bossKinds) / 2;

/** Whether the rig is as high as the body of the Keeper, so that it bumps into it from the side. */
const isLevel = (rig: Rig, { y }: Keeper): boolean => rig.y + RIG.halfHeight > y - KEEPER.halfHeight + 0.35 && rig.y - RIG.halfHeight < y + KEEPER.halfHeight;

/** Everything of the Keeper that can still hit the rig: its next attack, what the last ones left behind, and the Keeper itself. */
export function keeperDangers(g: Game, k: Keeper): readonly Danger[] {
  const { rig } = g;
  const { attack, x, y } = k;
  const back = y - KEEPER.halfHeight;
  const beside = Math.abs(rig.x - x) - KEEPER.halfWidth;
  const isOver = rig.onBoss || (beside < 0 && rig.y + RIG.halfHeight <= back + 0.35);
  const dangers: Danger[] = [];
  const spines = (soon: number): void => { if (isOver) dangers.push({ x: rig.x, y: back, soon, what: attack }); };
  switch (attack.kind) {
    case 'stalk': break;
    case 'windup': {
      const { next, left } = attack;
      if (next === 'spines') spines(left);
      else if (next === 'rockfall') dangers.push({ x: rig.x, y: CEILING, soon: left + 0.7, what: attack });
      // Shards come from its middle. After a slam, a wave runs out from under it.
      else dangers.push({ x, y, soon: left + (next === 'slam' ? 0.85 : 0) + Math.max(0, beside) / 8, what: attack });
      break;
    }
    case 'slam':
      // Its body hits a rig that is under it or close beside it. Further away, only the wave from the floor does.
      dangers.push({ x, y: beside < CLOSE_BY ? y : FLOOR, soon: fallSeconds(REST_Y - y, attack.vy, 26) + Math.max(0, beside) / WAVE_SPEED, what: attack });
      break;
    case 'spines': spines(rig.onBoss ? 0 : fallSeconds(back - rig.y - RIG.halfHeight, rig.vy, RIG.gravity)); break;
    default: {
      const _exhaustive: never = attack;
      return _exhaustive;
    }
  }
  dangers.push(...k.shards.flatMap((shard) => flying(g, shard) ?? []));
  for (const wave of k.waves) {
    const ahead = (rig.x - wave.x) * wave.dir;
    const soon = Math.max(0, ahead) / WAVE_SPEED;
    // It only hits a rig that is down there by then.
    const isDown = fallSeconds(FLOOR - 0.65 - rig.y - RIG.halfHeight, rig.vy, RIG.gravity) <= soon + 0.2;
    if (ahead > -0.7 && soon <= wave.left && isDown) dangers.push({ x: wave.x, y: FLOOR - 0.35, soon, what: wave });
  }
  for (const rock of k.rocks) {
    if (Math.abs(rock.x - rig.x) > 1.5 || rock.y > rig.y + 0.75) continue;
    dangers.push({ x: rock.x, y: rock.y, soon: Math.max(0, rock.warn) + fallSeconds(rig.y - rock.y, rock.vy, 18), what: rock });
  }
  // It walks slowly, so this only counts for a rig right beside it.
  if (!isOver && beside < CLOSE_BY && isLevel(rig, k)) dangers.push({ x, y, soon: Math.max(0, beside - 0.2) / 2, what: k });
  return dangers;
}

/** Seconds until the next attack. A Keeper that comes back is faster. */
const rest = (g: Game, seconds: number): Attack => ({ kind: 'stalk', left: seconds * bossStrength(g.bossNumber, g.bossKinds).pace });

/** Every attack shows for 0.7 seconds or more before it can hit. A slam and shards also take a while to arrive. */
function chooseAttack(g: Game, k: Keeper): Attack {
  const enraged = isEnraged(g, k);
  const pace = enraged ? 0.75 : 1;
  k.attacksMade += 1;
  if (g.rig.onBoss) return { kind: 'windup', next: 'spines', left: 1.0 * pace };
  const roll = g.rng();
  if (enraged && roll < 0.3) return { kind: 'windup', next: 'rockfall', left: 0.7 };
  if (roll < 0.65) return { kind: 'windup', next: 'shards', left: 0.8 * pace };
  return { kind: 'windup', next: 'slam', left: 0.7 * pace };
}

function release(g: Game, k: Keeper, next: 'shards' | 'slam' | 'spines' | 'rockfall'): Attack {
  const { rig } = g;
  const enraged = isEnraged(g, k);
  const pause = rest(g, enraged ? 1.1 : 1.7);
  switch (next) {
    case 'shards': {
      const count = enraged ? 7 : 5;
      const aim = Math.atan2(rig.y - (k.y - 0.6), rig.x - k.x);
      for (let i = 0; i < count; i++) {
        const angle = aim + (i - (count - 1) / 2) * 0.2;
        k.shards.push({ x: k.x, y: k.y - 0.6, vx: Math.cos(angle) * 7.5, vy: Math.sin(angle) * 7.5, left: 4 });
      }
      return pause;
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
      return pause;
    default: {
      const _exhaustive: never = next;
      return _exhaustive;
    }
  }
}

function stepAttack(g: Game, k: Keeper, dt: number): void {
  const { rig, events } = g;
  const { attack } = k;
  switch (attack.kind) {
    case 'stalk': {
      attack.left -= dt;
      const gap = rig.x - k.x;
      if (Math.abs(gap) > 0.6 && !rig.onBoss) {
        k.facing = gap > 0 ? 1 : -1;
        const dx = k.facing * (isEnraged(g, k) ? 2.4 : 1.6) * dt / bossStrength(g.bossNumber, g.bossKinds).pace;
        k.x = clamp(k.x + dx, KEEPER.halfWidth + 0.2, WORLD.width - KEEPER.halfWidth - 0.2);
      }
      if (attack.left <= 0) {
        k.attack = chooseAttack(g, k);
        if (k.attack.kind === 'windup') events.push({ kind: 'bossWindup', attack: k.attack.next });
      }
      return;
    }
    case 'windup':
      attack.left -= dt;
      if (attack.left <= 0) k.attack = release(g, k, attack.next);
      return;
    case 'slam': {
      attack.vy += 26 * dt;
      const before = k.y;
      k.y += attack.vy * dt;
      if (k.y >= REST_Y) {
        k.y = REST_Y;
        k.waves.push({ x: k.x - KEEPER.halfWidth, dir: -1, left: 3 }, { x: k.x + KEEPER.halfWidth, dir: 1, left: 3 });
        events.push({ kind: 'keeperSlam', x: k.x, y: FLOOR });
        k.attack = rest(g, isEnraged(g, k) ? 1 : 1.6);
      }
      if (rig.onBoss) rig.y += k.y - before;
      return;
    }
    case 'spines':
      attack.left -= dt;
      if (rig.onBoss) hitRig(g, 'keeper', 30, (rig.x < k.x ? -1 : 1) * 4, -8);
      if (attack.left <= 0) k.attack = rest(g, isEnraged(g, k) ? 1.6 : 2.4);
      return;
    default: {
      const _exhaustive: never = attack;
      return _exhaustive;
    }
  }
}

function stepHazards(g: Game, k: Keeper, dt: number): void {
  for (const s of k.shards) {
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.left -= dt;
    if (touches(g, s.x, s.y, 0.16)) { hitRig(g, 'keeper', 18, s.vx * 0.4, -3); s.left = 0; }
    if (s.y > FLOOR || s.y < CEILING || s.x < 0 || s.x > WORLD.width) s.left = 0;
  }
  k.shards = k.shards.filter((s) => s.left > 0);

  for (const w of k.waves) {
    w.x += w.dir * WAVE_SPEED * dt;
    w.left -= dt;
    if (touches(g, w.x, FLOOR - 0.35, 0.3)) hitRig(g, 'keeper', 25, w.dir * 5, -7);
  }
  k.waves = k.waves.filter((w) => w.left > 0 && w.x > 0 && w.x < WORLD.width);

  for (const r of k.rocks) {
    if (r.warn > 0) { r.warn -= dt; continue; }
    r.vy = Math.min(13, r.vy + 18 * dt);
    r.y += r.vy * dt;
    if (touches(g, r.x, r.y, 0.35)) { hitRig(g, 'keeper', 26, 0, 4); r.y = FLOOR + 1; }
  }
  k.rocks = k.rocks.filter((r) => r.y < FLOOR - 0.2);
}

export function stepKeeper(g: Game, k: Keeper, drilling: boolean, dt: number): void {
  const { rig } = g;
  if (k.mode === 'asleep') {
    if (isInArena(g)) k.mode = 'fighting';
    return;
  }
  if (hasLeft(g)) { Object.assign(k, { ...createKeeper(g.bossNumber, g.bossKinds), saidHalf: k.saidHalf }); return; }

  stepAttack(g, k, dt);
  stepHazards(g, k, dt);

  if (rig.onBoss) {
    rig.x = approach(rig.x, clamp(rig.x, k.x - KEEPER.halfWidth + 0.4, k.x + KEEPER.halfWidth - 0.4), 3 * dt);
    if (drilling) {
      hurtKeeper(g, k, KEEPER.drillDamagePerSecond * partValue(g, 'drill') * dt);
      if (g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: rig.x, y: rig.y + RIG.halfHeight });
    }
    return;
  }
  const insideX = Math.abs(rig.x - k.x) < KEEPER.halfWidth + RIG.halfWidth * 0.6;
  if (insideX && isLevel(rig, k)) hitRig(g, 'keeper', 12, (rig.x < k.x ? -1 : 1) * 7, -5);
}
