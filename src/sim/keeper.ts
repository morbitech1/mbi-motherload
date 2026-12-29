import { RIG, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { signId } from '../data/radio';
import { approach, clamp, pick } from '../util';
import { blastGap, CEILING, fallSeconds, FLOOR, flying, hasLeft, isInArena, touches, type BlastHit, type Body, type BossState, type Danger, type Platform } from './arena';
import { hitRig, partValue, win, type Game, type Rig } from './state';

export const KEEPER = {
  halfWidth: 2.4,
  halfHeight: 1.6,
  maxHp: 1800,
  drillDamagePerSecond: 9,
} as const;

/** The left or the right half of its back. */
export type Side = -1 | 1;
/** Rocks fall on two of the three lanes of its back: left, middle, and right. */
export type Lane = -1 | 0 | 1;

export type Attack =
  | { kind: 'stalk'; left: number }
  | { kind: 'windup'; next: 'shards' | 'slam' | 'rockfall' | 'leap'; left: number }
  /** Without a side, the spines come out of the whole back. */
  | { kind: 'windup'; next: 'spines'; left: number; side?: Side }
  | { kind: 'windup'; next: 'rubble'; left: number; free: Lane }
  | { kind: 'slam'; vy: number }
  /** `ridden` says that the rig stood on it when it jumped, so it carries the rig up. Anything else that it meets on the way gets hit. */
  | { kind: 'leap'; vy: number; ridden: boolean }
  | { kind: 'spines'; left: number; side?: Side };

/** What it does to a rig on its back or right above it. */
export const BACK_MOVES = ['spines', 'half', 'leap', 'rubble'] as const;
export type BackMove = (typeof BACK_MOVES)[number];
export type AttackKind = 'shards' | 'slam' | 'rockfall' | BackMove;

type Windup = Extract<Attack, { kind: 'windup' }>;
/** What an attack looks like before it comes. */
export const signOf = (attack: Windup): AttackKind => (attack.next === 'spines' && attack.side ? 'half' : attack.next);

export interface Shard { x: number; y: number; vx: number; vy: number; left: number }
export interface Wave { x: number; dir: -1 | 1; left: number }
/** `dusty` ones fall on its own back, and dust falls before them. */
export interface Rock { x: number; y: number; vy: number; warn: number; dusty?: true }

export interface Keeper extends BossState {
  readonly kind: 'keeper';
  x: number;
  y: number;
  hp: number;
  facing: -1 | 1;
  attack: Attack;
  attacksMade: number;
  /** The last thing it did to a rig on its back, and how often in a row. Null until the first one in this fight. */
  lastMove: BackMove | null;
  repeats: number;
  /** The next attack comes right after the last one, and is the second of the two. */
  paired: boolean;
  /** Quill talks about this attack for the first time in this run. On its back, more rest follows it. */
  isNew: boolean;
  /** Seconds that a driver still needs to read what Quill just said. Nothing new comes until then. */
  reading: number;
  shards: Shard[];
  waves: Wave[];
  rocks: Rock[];
}

const REST_Y = FLOOR - KEEPER.halfHeight;
/** Columns a second. */
const WAVE_SPEED = 9;
/** How deep it crouches before a leap, and how high it gets: a rig on its back just fits under the ceiling. */
const CROUCH = 0.5;
const CROUCH_SPEED = 2.5;
const LEAP_ROWS = WORLD.chamberRows - 2 * KEEPER.halfHeight - 2 * RIG.halfHeight - 0.1;
const JUMP_GRAVITY = 26;
const LEAP_SPEED = Math.sqrt(2 * JUMP_GRAVITY * (LEAP_ROWS + CROUCH));
/** The middle of each lane is this far from the next one. A rock on its back reaches half of it to each side. */
export const LANE = 1.55;
/** Half the size of a rock that falls on its back. The outer lanes go on to the edge, so nobody can stand beside them. */
const DUSTY_ROCK = LANE / 2 - RIG.halfWidth;
const LANES: readonly Lane[] = [-1, 0, 1];
/** Rocks also fall right beside its back, always. Counted in lanes from the middle. */
const COLUMNS = [-2, ...LANES, 2] as const;
/** A rig this close to the middle of a lane with dust is in its way, or nearly. */
const DUSTY = 0.85;
const ROCK_GRAVITY = 18;
/** The spines close to the middle belong to both halves, so half a back is a bit more than half of it. */
export const PAST_MIDDLE = 0.78;
/** Spines reach a rig that stands with any part of itself over them. */
const HALF_REACH = PAST_MIDDLE + RIG.halfWidth;
/** On half its back they are this long, so a hop is no way out. On all of it they are short. */
export const LONG_SPINES = 1.9;
/** The ones at the edges of its back stick out: this far past it, and up to this high above it. So a step over the edge is no way out either. */
export const SIDE_OUT = 1.5;
export const SIDE_UP = 1.2;
/** It comes no closer to a wall than this, or a rig in the corner would stand beside its outer lane. */
const WALL = KEEPER.halfWidth + 0.6;
/** The body itself is a danger to a rig within this many columns of its side. */
const CLOSE_BY = 1.2;

/** Where it can be while it does this, for a save that says something else. It only leaves the floor to jump. */
export const keeperRow = (attack: Attack, y: number): number =>
  (attack.kind === 'slam' || attack.kind === 'leap' || (attack.kind === 'windup' && attack.next === 'leap') ? clamp(y, REST_Y - LEAP_ROWS, REST_Y + CROUCH) : REST_Y);

export const keeperHealth = (bossNumber: number, bossKinds?: number): number => KEEPER.maxHp * bossStrength(bossNumber, bossKinds).health;

export function createKeeper(bossNumber: number, bossKinds?: number): Keeper {
  return {
    kind: 'keeper', mode: 'asleep', x: WORLD.width / 2, y: REST_Y, hp: keeperHealth(bossNumber, bossKinds), facing: -1,
    attack: { kind: 'stalk', left: 2.5 }, attacksMade: 0, lastMove: null, repeats: 0, paired: false, isNew: false, reading: 0, saidHalf: false, hurtFlash: 0, braced: 0, blasted: 0,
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
    k.y = Math.min(k.y, REST_Y);
    // Or its sign would go on until the ending is over. A jump still has to come down.
    if (k.attack.kind !== 'slam' && k.attack.kind !== 'leap') k.attack = { kind: 'stalk', left: 0 };
    k.shards = [];
    k.waves = [];
    k.rocks = [];
    win(g, k.x, k.y);
  }
}

export const keeperBody = ({ x, y }: Keeper): Body =>
  ({ left: x - KEEPER.halfWidth, right: x + KEEPER.halfWidth, top: y - KEEPER.halfHeight, bottom: y + KEEPER.halfHeight });

/** A Keeper that was beaten in the air falls to the floor. */
export function dropKeeper(k: Keeper, dt: number): void {
  if (k.y >= REST_Y) return;
  const { attack } = k;
  if (attack.kind !== 'slam' && attack.kind !== 'leap') { k.y = REST_Y; return; }
  attack.vy = Math.max(0, attack.vy) + JUMP_GRAVITY * dt;
  k.y = Math.min(REST_Y, k.y + attack.vy * dt);
}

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

/** Whether the rig is on its back or somewhere right above it, or above and no further than this beside it. */
function isOverBack({ rig }: Game, k: Keeper, beside = 0): boolean {
  return rig.onBoss || (Math.abs(rig.x - k.x) < KEEPER.halfWidth + beside && rig.y + RIG.halfHeight <= k.y - KEEPER.halfHeight + 0.35);
}

/** Whether this column is past the edge of its back. */
const isBeside = (k: Keeper, x: number): boolean => Math.abs(x - k.x) >= KEEPER.halfWidth;

/** Whether the rig is over these spines, at any height. The ones on its whole back stick out to the sides. */
const isOverSpines = (g: Game, k: Keeper, side: Side | undefined): boolean => isOverBack(g, k, side === undefined ? SIDE_OUT : 0) && (side === undefined || (g.rig.x - k.x) * side > -HALF_REACH);
/** How far the rig is above the tips of these spines. The ones on its whole back are short, except at the edges. */
function aboveSpines({ rig }: Game, k: Keeper, side: Side | undefined): number {
  return k.y - KEEPER.halfHeight - rig.y - RIG.halfHeight - (side ? LONG_SPINES : isBeside(k, rig.x) ? SIDE_UP : 0);
}

/** The lane of its back that is under this column, or the nearest one. */
const laneAt = (k: Keeper, x: number): Lane => (x < k.x - LANE / 2 ? -1 : x > k.x + LANE / 2 ? 1 : 0);
/** The columns where rocks fall on its back. */
export const rubbleAt = (k: Keeper, free: Lane): readonly number[] => COLUMNS.filter((lane) => lane !== free).map((lane) => k.x + lane * LANE);

/** Everything of the Keeper that can still hit the rig: its next attack, what the last ones left behind, and the Keeper itself. */
export function keeperDangers(g: Game, k: Keeper): readonly Danger[] {
  const { rig } = g;
  const { attack, x, y } = k;
  const back = y - KEEPER.halfHeight;
  const beside = Math.abs(rig.x - x) - KEEPER.halfWidth;
  const isOver = isOverBack(g, k);
  const dangers: Danger[] = [];
  /** The rig may still come down on them. */
  const spines = (side: Side | undefined, left: number): void => {
    if (!isOverSpines(g, k, side)) return;
    const above = aboveSpines(g, k, side);
    const fall = rig.onBoss || above <= 0 ? 0 : fallSeconds(above, rig.vy, RIG.gravity);
    dangers.push({ x: rig.x, y: back, soon: Math.max(left, fall), what: attack });
  };
  /** It carries a rig on its back, and hits one above it on the way up. The wave comes when it is down again. */
  const leapDanger = (wait: number, speed: number): void => {
    if (rig.onBoss) return;
    if (isOver) { if (speed > 0) dangers.push({ x, y: back, soon: wait + Math.max(0, back - rig.y - RIG.halfHeight) / speed, what: attack }); return; }
    const isUnder = wait === 0 && beside < CLOSE_BY;
    dangers.push({ x, y: isUnder ? y : FLOOR, soon: wait + fallSeconds(REST_Y - y, -speed, JUMP_GRAVITY) + Math.max(0, beside) / WAVE_SPEED, what: attack });
  };
  switch (attack.kind) {
    case 'stalk': break;
    case 'windup': {
      const { next, left } = attack;
      if (next === 'spines') spines(attack.side, left);
      else if (next === 'leap') leapDanger(left, LEAP_SPEED);
      else if (next === 'rubble') {
        for (const column of rubbleAt(k, attack.free)) {
          const wait = left + (isBeside(k, column) ? SIDE_ROCK : 0);
          if (Math.abs(rig.x - column) < DUSTY) dangers.push({ x: column, y: CEILING, soon: wait + fallSeconds(rig.y - CEILING, 0, ROCK_GRAVITY), what: attack });
        }
      }
      else if (next === 'rockfall') dangers.push({ x: rig.x, y: CEILING, soon: left + 0.7, what: attack });
      // Shards come from its middle. After a slam, a wave runs out from under it.
      else dangers.push({ x, y, soon: left + (next === 'slam' ? 0.85 : 0) + Math.max(0, beside) / 8, what: attack });
      break;
    }
    case 'slam':
      // Its body hits a rig that is under it or close beside it. Further away, only the wave from the floor does.
      dangers.push({ x, y: beside < CLOSE_BY ? y : FLOOR, soon: fallSeconds(REST_Y - y, attack.vy, JUMP_GRAVITY) + Math.max(0, beside) / WAVE_SPEED, what: attack });
      break;
    case 'leap': leapDanger(0, -attack.vy); break;
    case 'spines': spines(attack.side, 0); break;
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
    if (Math.abs(rock.x - rig.x) > (rock.dusty ? DUSTY : 1.5) || rock.y > rig.y + 0.75) continue;
    dangers.push({ x: rock.x, y: rock.y, soon: Math.max(0, rock.warn) + fallSeconds(rig.y - rock.y, rock.vy, ROCK_GRAVITY), what: rock });
  }
  // It walks slowly, so this only counts for a rig right beside it.
  if (!isOver && beside < CLOSE_BY && isLevel(rig, k)) dangers.push({ x, y, soon: Math.max(0, beside - 0.2) / 2, what: k });
  return dangers;
}

/** Seconds until the next attack. A Keeper that comes back is faster. */
const rest = (g: Game, seconds: number): Attack => ({ kind: 'stalk', left: seconds * bossStrength(g.bossNumber, g.bossKinds).pace });

/**
 * Seconds that each of these shows before it can hit. A driver with parts of shop tier 4 who sees it after 0.3 seconds
 * gets away from each of them, wherever they are.
 */
const SIGN: Readonly<Record<BackMove, number>> = { spines: 0.75, half: 0.75, leap: 0.85, rubble: 0.75 };
/** What the driver meets for the first time in this run shows this long, and so do the first spines of each fight. */
const NEW_SIGN = 1.7;
/** Quill's line about a sign goes when the next one starts, so there is this much more time to read it. */
const NEW_REST = 1.2;
/** Seconds to read what Quill says when it wakes up, about a new sign, and at half of its health. */
const READ = { wake: 4, sign: 3 } as const;
export const READ_HALF = 5;
/** Seconds until its first attack, if the driver has not met it in this run. Quill has something to say first. */
const FIRST_WAIT = 3.5;
/** Attacks on its back come in twos, with this many seconds between them. */
const PAIR_PAUSE = 0.05;
/** Seconds of rest after two of them, calm and below half health. It varies by this share, so nobody can count it. */
const REST = [1, 0.4] as const;
const REST_VARIES = 0.4;
/** The next sign can come while the last rocks still fall. The lane without dust is safe from both of them, on the back or in the air. */
const RUBBLE_PAUSE = 0.8;
/** The second rock of a lane falls this long after the first one. After a hit, nothing hurts the rig for 0.9 seconds. */
const SECOND_ROCK = 1;
/** Beside its back only one falls, and it waits this long, so there is time to get out under it. */
const SIDE_ROCK = 0.2;
const SPINES_OUT = 0.4;

/** How often it does each of these to a rig on its back or right above it, and to one close beside that. */
const ODDS: Readonly<Record<BackMove, number>> = { spines: 8, half: 9, leap: 1, rubble: 8 };
const ODDS_BESIDE: Readonly<Record<BackMove, number>> = { spines: 8, half: 2, leap: 1, rubble: 6 };

/** Whether Quill has something to say about this attack, because it has not come in this run yet. */
const isUnheard = (g: Game, move: BackMove | 'slam'): boolean => move !== 'spines' && !g.radioLog.includes(signId(move));

function sayNew(g: Game, k: Keeper, move: BackMove | 'slam'): void {
  k.isNew = isUnheard(g, move);
  if (k.isNew) k.reading = READ.sign;
}

/** Whether the last rocks leave a rig room for this attack. New rocks could take its lane, and spines on either half reach the middle one. */
function isRoomFor(k: Keeper, move: BackMove): boolean {
  if (k.rocks.length === 0) return true;
  return move !== 'rubble' && (move !== 'half' || k.rocks.some(({ x }) => Math.abs(x - k.x) < LANE / 2));
}

/** Whether it goes for a rig on its back. One step over the edge is not away, or that would be a way around all of these. */
const isAtBack = (g: Game, k: Keeper): boolean => g.rig.onBoss || (k.lastMove !== null && isOverBack(g, k, CLOSE_BY));

/**
 * The first one in a fight is the lesson. After that it is any of them, but never the same three times in a row. The
 * second of two is of another kind, except that spines on half its back can come twice. While the driver reads, it is
 * nothing new, and that can leave none.
 */
function backMoves(g: Game, k: Keeper): readonly BackMove[] {
  if (k.lastMove === null) return ['spines'];
  return BACK_MOVES.filter((move) => isRoomFor(k, move) && (move !== k.lastMove || (k.repeats < 2 && (!k.paired || move === 'half'))) && (k.reading === 0 || !isUnheard(g, move)));
}

function chooseBackMove(g: Game, k: Keeper): BackMove {
  const moves = backMoves(g, k);
  const odds = isOverBack(g, k) ? ODDS : ODDS_BESIDE;
  let roll = g.rng() * moves.reduce((sum, move) => sum + odds[move], 0);
  return moves.find((move) => (roll -= odds[move]) < 0) ?? 'spines';
}

function chooseBackAttack(g: Game, k: Keeper): Attack {
  const { rig } = g;
  const isFirst = k.lastMove === null;
  const move = chooseBackMove(g, k);
  k.repeats = move === k.lastMove ? k.repeats + 1 : 1;
  k.lastMove = move;
  // What the driver has not seen in this run shows longer, so there is time to read what Quill says about it.
  sayNew(g, k, move);
  const left = isFirst || k.isNew ? NEW_SIGN : SIGN[move];
  switch (move) {
    case 'spines':
    case 'leap': return { kind: 'windup', next: move, left };
    // Always the half under the rig, so nobody can sit out the spines at one edge.
    case 'half': return { kind: 'windup', next: 'spines', left, side: rig.x < k.x ? -1 : 1 };
    case 'rubble': {
      const free = LANES.filter((lane) => lane !== laneAt(k, rig.x));
      return { kind: 'windup', next: 'rubble', left, free: pick(free, Math.floor(g.rng() * free.length)) };
    }
    default: {
      const _exhaustive: never = move;
      return _exhaustive;
    }
  }
}

function restAfter(g: Game, k: Keeper, move: BackMove): Attack {
  const more = (move === 'rubble' ? RUBBLE_PAUSE : 0) + (k.isNew ? NEW_REST : 0);
  k.isNew = false;
  k.paired = !k.paired;
  if (k.paired) return { kind: 'stalk', left: more + PAIR_PAUSE };
  return rest(g, more + REST[isEnraged(g, k) ? 1 : 0] * (1 - REST_VARIES + 2 * REST_VARIES * g.rng()));
}

/** Every attack shows for 0.7 seconds or more before it can hit. A slam and shards also take a while to arrive. */
function chooseAttack(g: Game, k: Keeper): Attack {
  const enraged = isEnraged(g, k);
  const pace = enraged ? 0.75 : 1;
  k.attacksMade += 1;
  if (isAtBack(g, k)) return chooseBackAttack(g, k);
  k.paired = false;
  k.isNew = false;
  const roll = g.rng();
  if (enraged && roll < 0.3) return { kind: 'windup', next: 'rockfall', left: 0.7 };
  if (roll < 0.65) return { kind: 'windup', next: 'shards', left: 0.8 * pace };
  // The slam comes at any time, but its line waits for the next one if Quill still talks.
  if (k.reading === 0) sayNew(g, k, 'slam');
  return { kind: 'windup', next: 'slam', left: 0.7 * pace };
}

function release(g: Game, k: Keeper, attack: Windup): Attack {
  const { rig } = g;
  const enraged = isEnraged(g, k);
  const pause = rest(g, enraged ? 1.1 : 1.7);
  switch (attack.next) {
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
    case 'leap': {
      // A rig that is about to touch down counts as one that stands there.
      const gap = k.y - KEEPER.halfHeight - rig.y - RIG.halfHeight;
      return { kind: 'leap', vy: -LEAP_SPEED, ridden: rig.onBoss || (isOverBack(g, k) && gap < 0.4 && rig.vy >= 0) };
    }
    case 'spines':
      return { kind: 'spines', left: SPINES_OUT, ...(attack.side && { side: attack.side }) };
    case 'rubble':
      for (const x of rubbleAt(k, attack.free)) {
        for (const warn of isBeside(k, x) ? [SIDE_ROCK] : [0, SECOND_ROCK]) k.rocks.push({ x, y: CEILING + 0.4, vy: 0, warn, dusty: true });
      }
      return restAfter(g, k, 'rubble');
    case 'rockfall':
      for (let i = 0; i < 7; i++) {
        const near = i < 3 ? rig.x + (i - 1) * 2.4 : g.rng() * WORLD.width;
        k.rocks.push({ x: clamp(near, 1, WORLD.width - 1), y: CEILING + 0.4, vy: 0, warn: 0.7 + g.rng() * 0.8 });
      }
      return pause;
    default: {
      const _exhaustive: never = attack;
      return _exhaustive;
    }
  }
}

/** Moves the body up or down, with the rig that stands on it. A charge over its back ends when it jumps, or it would jump into the rig. */
function lift(g: Game, k: Keeper, y: number): void {
  const { rig } = g;
  const isOnBack = Math.abs(rig.x - k.x) < KEEPER.halfWidth && Math.abs(k.y - KEEPER.halfHeight - rig.y - RIG.halfHeight) < 0.35;
  if (rig.action.kind === 'charging' && y < k.y && isOnBack) {
    g.events.push({ kind: 'cutStopped', why: 'The Keeper jumped' });
    Object.assign(rig, { action: { kind: 'free' }, y: k.y - KEEPER.halfHeight - RIG.halfHeight, grounded: true, onBoss: true });
  }
  if (rig.onBoss) rig.y += y - k.y;
  k.y = y;
}

/** It lands on the floor, and a shock runs out to both sides. */
function touchDown(g: Game, k: Keeper): void {
  k.waves.push({ x: k.x - KEEPER.halfWidth, dir: -1, left: 3 }, { x: k.x + KEEPER.halfWidth, dir: 1, left: 3 });
  g.events.push({ kind: 'keeperSlam', x: k.x, y: FLOOR });
}

/** On the way up, its back carries the rig that stood there and hits any other one. `from` is where its back was a step ago. */
function meetRig(g: Game, k: Keeper, ridden: boolean, from: number): void {
  const { rig } = g;
  const back = k.y - KEEPER.halfHeight;
  const feet = rig.y + RIG.halfHeight;
  if (Math.abs(rig.x - k.x) >= KEEPER.halfWidth || feet < back || feet > from + 0.35) return;
  if (ridden) Object.assign(rig, { y: back - RIG.halfHeight, vy: Math.min(0, rig.vy), grounded: true, onBoss: true });
  else hitRig(g, 'keeper', 25, (rig.x < k.x ? -1 : 1) * 8, -9);
}

function stepAttack(g: Game, k: Keeper, dt: number): void {
  const { rig, events } = g;
  const { attack } = k;
  switch (attack.kind) {
    case 'stalk': {
      attack.left -= dt;
      const gap = rig.x - k.x;
      // It stands still under falling rocks, so they come down where the dust showed them, seen from its back too.
      if (Math.abs(gap) > 0.6 && !rig.onBoss && !k.rocks.some(({ dusty }) => dusty)) {
        k.facing = gap > 0 ? 1 : -1;
        const dx = k.facing * (isEnraged(g, k) ? 2.4 : 1.6) * dt / bossStrength(g.bossNumber, g.bossKinds).pace;
        k.x = clamp(k.x + dx, Math.min(k.x, WALL), Math.max(k.x, WORLD.width - WALL));
      }
      if (attack.left > 0 || (isAtBack(g, k) && backMoves(g, k).length === 0)) return;
      const next = chooseAttack(g, k);
      k.attack = next;
      if (next.kind === 'windup') events.push({ kind: 'bossWindup', attack: signOf(next) });
      return;
    }
    case 'windup':
      attack.left -= dt;
      if (attack.next === 'leap') lift(g, k, approach(k.y, REST_Y + CROUCH, CROUCH_SPEED * dt));
      if (attack.left <= 0) k.attack = release(g, k, attack);
      return;
    case 'slam':
      attack.vy += JUMP_GRAVITY * dt;
      lift(g, k, Math.min(REST_Y, k.y + attack.vy * dt));
      if (k.y >= REST_Y) {
        touchDown(g, k);
        k.attack = rest(g, isEnraged(g, k) ? 1 : 1.6);
      }
      return;
    case 'leap': {
      const from = k.y - KEEPER.halfHeight;
      attack.vy += JUMP_GRAVITY * dt;
      const y = k.y + attack.vy * dt;
      lift(g, k, attack.vy > 0 ? Math.min(REST_Y, y) : y);
      if (attack.vy <= 0) { meetRig(g, k, attack.ridden, from); return; }
      if (k.y < REST_Y) return;
      touchDown(g, k);
      k.attack = restAfter(g, k, 'leap');
      return;
    }
    case 'spines':
      attack.left -= dt;
      if (isOverSpines(g, k, attack.side) && (rig.onBoss || aboveSpines(g, k, attack.side) < 0)) hitRig(g, 'keeper', 30, (rig.x < k.x ? -1 : 1) * 4, -8);
      if (attack.left <= 0) k.attack = restAfter(g, k, attack.side ? 'half' : 'spines');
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
    r.vy = Math.min(13, r.vy + ROCK_GRAVITY * dt);
    r.y += r.vy * dt;
    if (touches(g, r.x, r.y, r.dusty ? DUSTY_ROCK : 0.35)) { hitRig(g, 'keeper', 26, 0, 4); r.y = FLOOR + 1; }
    else if (r.dusty && shellAt(k, r.x).some(({ left, right, top }) => r.x > left && r.x < right && r.y > top)) {
      g.events.push({ kind: 'rubble', x: r.x, y: r.y });
      r.y = FLOOR + 1;
    }
  }
  k.rocks = k.rocks.filter((r) => r.y < FLOOR - 0.2);
}

export function stepKeeper(g: Game, k: Keeper, drilling: boolean, dt: number): void {
  const { rig } = g;
  if (k.mode === 'asleep') {
    if (!isInArena(g)) return;
    k.mode = 'fighting';
    if (!g.radioLog.includes('wake')) Object.assign(k, { attack: { kind: 'stalk', left: FIRST_WAIT }, reading: READ.wake });
    return;
  }
  if (hasLeft(g)) { Object.assign(k, { ...createKeeper(g.bossNumber, g.bossKinds), saidHalf: k.saidHalf }); return; }

  k.reading = Math.max(0, k.reading - dt);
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
