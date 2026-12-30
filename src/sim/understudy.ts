import { RIG, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { approach, clamp } from '../util';
import { blastGap, CEILING, fallSeconds, FLOOR, hasLeft, isInArena, touches, type BlastHit, type Body, type BossState, type Danger, type Platform } from './arena';
import { climbSpeed, driveSpeed } from './rig';
import { endFall, hitRig, loadRatio, partValue, win, type Charge, type Game, type Pull } from './state';

/**
 * The rig of this driver, in stone. It is always on the other side: while the rig stands on the floor, it hangs from
 * the ceiling right above, and when the rig turns over, so does it. On its feet, nothing hurts it. The driver has to
 * knock it onto its back.
 */
export const UNDERSTUDY = {
  hp: 1_500,
  halfWidth: 1.4,
  halfHeight: 1,
  /** On its back, it is lower. */
  lyingHeight: 1.3,
  /** It hangs still while a driver reads what comes over the radio. Later in the run it only takes a moment. */
  wakeSeconds: 9,
  againSeconds: 3,
  /** Turning over needs less of a wait here than anywhere else, or the fight would be slow. */
  flipWait: 8,

  /** It stands where the rig was this many seconds ago, and is no faster than so many tiles a second. */
  lag: 0.35,
  speed: 6.5,
  restSeconds: [0.5, 1.1],
  /** It attacks from over the rig, not from farther than this. It waits so long to get there. */
  overTiles: 3,
  overSeconds: 1.5,

  /**
   * They fall toward each other, and meet so many seconds after the rig turned over. What it does shows early in that
   * time. It slides aside by so many tiles, with claws as with a plate, so only its feet tell the driver to go there or to
   * keep away. Sometimes it comes straight at the rig with its plate, or to stay in place would be safe.
   */
  meetSeconds: [1.05, 1.2],
  showSeconds: [0.06, 0.16],
  /** Nothing of it touches the rig before this. */
  harmless: 0.75,
  /** After a turn from less than this many tiles over the side to which the rig falls then, there is no room to meet in the air. */
  liftTiles: 5,
  slideTiles: [3, 4],
  straightChance: 0.33,
  plateShare: 0.45,
  /**
   * A driver who slams and does not hit its claws did not look at its feet. Until they do, it brings the plate this often,
   * and lands so many tiles beside where they stood, so it does not fall for a charge there. Where it slides stays a
   * surprise, or the driver could count on that instead.
   */
  carelessShare: 0.7,
  besideTiles: 4,
  /** With a rig this close to a wall, it can only slide to one side. So it slides farther, or a corner would be the best place to wait. */
  cornerTiles: 4,
  cornerSlide: [4.2, 5.2],
  slideSpeed: 5.5,
  /** So long after they met, it steers to where the rig stood, fast enough to land on a charge there from a corner too. */
  passSeconds: 0.12,
  backSpeed: 9,
  /** Then it puts its own weight down, and the driver was too slow. */
  lateSeconds: [0.9, 1.02],
  duelDamage: 30,
  /** A slam onto its plate throws the weight of the rig back, and a leap onto the rig has all of its own. */
  weightDamage: 50,
  /** Its body hurts less than its weight. */
  bumpDamage: 20,

  /**
   * It lies on its back for so long, and rattles for the last part of that. Then it throws off whatever is on it. Its roof
   * is easier to hit than its claws, so that brings less.
   */
  downSeconds: { duel: 4.3, roof: 2.8 },
  rattleSeconds: 0.9,
  throwDamage: 44,
  /** After a charge it lies longer, because it lies on the other side, and the driver has to come over first. */
  mineSeconds: 6.8,
  drillDamagePerSecond: 9.6,
  /**
   * Each time that it falls for a charge, it gets up sooner after the next one. After about three, nobody comes over in
   * time. A driver can bring ten of each kind, and charges alone should not win. After a slam it lies as long as ever,
   * because an item must never make a fight harder.
   */
  fooledShare: 0.55,
  leastDown: 1.8,
  /** It lands on what is this close to its middle. */
  mineReach: 1.6,

  /** Signs before its attacks. The dust under the rocks comes on top. That of a dash depends on the rig, see `dashSign`. */
  signSeconds: { rocks: 0.9, bombs: 0.8 },
  /** From the end of the sign until the last thing has fallen. */
  trickSeconds: { rocks: 2.2, bombs: 1.6, dash: 2.45 },
  rockDust: 0.55,
  rockRadius: 0.42,
  rockSpacing: 1.35,
  /** The free place between two rocks, from middle to middle. */
  rockGap: 2.9,
  /** One of the gaps is this far from the rig. */
  gapTiles: [1.5, 4.5],
  gapEvery: 7,
  rockDamage: 38,
  bombEvery: 0.55,
  /** It throws them this fast. If they only fell, a driver who never looks at them would often be away by then by chance. */
  bombSpeed: 8,
  bombLies: 0.9,
  bombReach: 2.4,
  bombDamage: 49,
  dashSpeed: 14,
  /** It rolls back so far during the sign, and then shoots over the rig. Only behind it nothing falls. */
  dashRunUp: 4,
  dashTiles: [15, 20],
  dashRock: 1.3,
  /** What it tears loose on the way falls this fast from the start, so it is too late to wait for that. */
  dashFall: 13,
  dashDamage: 44,

  /** From this share of its health on, it turns over by itself. */
  halfShare: 0.5,
  /** It also rests less then. */
  hastyShare: 0.35,
  whirlSeconds: [0.95, 1.25],
  /** How often it only pretends to. */
  falseChance: 0.3,
  /** How often it does so right after the last time. After any other attack it always does, and never three times in a row. */
  againChance: 0.5,
  /** On the side of the rig it revs up, and shoots along the ground through where the rig is. */
  revSeconds: 1,
  chargeSpeed: 15,
  /** So many tiles past the rig. */
  chargePast: [4, 8],
  chargeDamage: 30,
  /** Then it is out of breath, and does not guard its roof. */
  spentSeconds: 2,
} as const;

/** What it shows toward the rig. Claws give way to the weight of the rig, and a plate does not. */
export type Guard = 'claws' | 'plate';
/** What it does from its own side. */
export type Trick = 'rocks' | 'bombs' | 'dash';

export type Act =
  | { kind: 'wake'; left: number }
  /** It stands on its side and does what the rig does. Below 0, it only wants to get over the rig. */
  | { kind: 'mirror'; left: number }
  | { kind: 'sign'; readonly trick: Trick; left: number; readonly dir: -1 | 1 }
  /** Bombs that it still has in its hands. */
  | { kind: 'bombs'; count: number; next: number }
  /** It shoots along its own side, and rocks come loose behind it. */
  | { kind: 'dash'; left: number; readonly dir: -1 | 1; toRock: number }
  /** The rig turned over, and they fall toward each other. */
  | {
      kind: 'cross';
      age: number;
      readonly guard: Guard;
      readonly shows: number; readonly meets: number;
      /** With claws, its weight comes down at this time. */
      readonly late: number;
      /** It slides to this column. Without one, it comes straight at the rig. */
      readonly slideTo: number | null;
      /** Where the rig stood when it turned over. It lands there, or as close to it as the wall lets it, so a charge that the driver leaves behind is in its way. */
      readonly goal: number;
      /** It has let go of its side. */
      falls: boolean;
      /** The weight of the rig came down first. */
      outdone: boolean;
    }
  /** It is about to turn over by itself, or pretends to. */
  | { kind: 'whirl'; left: number; readonly isFalse: boolean }
  /** It wants nothing more from the rig, because it has hit it, or because it only goes home. */
  | { kind: 'leap'; isDone: boolean }
  /** On the side of the rig. */
  | { kind: 'rev'; left: number; readonly dir: -1 | 1 }
  | { kind: 'charge'; left: number; readonly dir: -1 | 1 }
  | { kind: 'spent'; left: number }
  /** Something knocked it over, and it flies to where it will lie. */
  | { kind: 'flung' }
  | { kind: 'down'; left: number };

/** A rock that comes loose where the dust falls, while `dust` is not over. */
export interface Rock { readonly x: number; y: number; vy: number; dust: number; /** The dash tore it loose, and it falls fast and hits hard. */ readonly isTorn: boolean }
/** A charge of its own. Its fuse burns from when it lies on something. */
export interface Bomb { readonly x: number; y: number; vy: number; on: Pull | null; fuse: number }

/** What it did the last time, and how often in a row. */
export interface Habit<T> { readonly what: T | null; readonly times: number }

export interface Understudy extends BossState {
  readonly kind: 'understudy';
  hp: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  /** Which way it falls. Its feet are on that side. */
  way: Pull;
  /** Which way the rig fell in the last step. */
  rigWay: Pull;
  act: Act;
  rocks: Rock[];
  bombs: Bomb[];
  /** Attacks since it last turned over or pretended to. Below 0, it did that twice in a row. */
  since: number;
  /** How often it fell for a charge in this fight. */
  fooled: number;
  /** So long after a turn, its body does not hurt on its own side. A rig that turns over next to it has to get away first. */
  calm: number;
  /** The last slam of the driver in the air did not hit its claws. */
  careless: boolean;
  /**
   * It landed on a charge after its feet had shown claws. A driver can leave one there without a look at its feet, for example
   * from a corner, where it slides away. So that works once. After that, it looks where it lands each time they pass in the
   * air, whatever its feet show, until a slam hits its claws. If they had shown the plate, it learns nothing: to leave a
   * charge and keep away is right then.
   */
  wary: boolean;
  trick: Habit<Trick>;
  guard: Habit<Guard>;
  whirl: Habit<'real' | 'false'>;
}

const U = UNDERSTUDY;

export const understudyHealth = (bossNumber: number, bossKinds?: number): number => U.hp * bossStrength(bossNumber, bossKinds).health;

/** Where its middle is while it stands on a side. */
export const standsAt = (way: Pull): number => (way > 0 ? FLOOR - U.halfHeight : CEILING + U.halfHeight);
/** The columns where its middle can be. It is wider than the rig, so it does not get as close to a wall. */
const [FIRST, LAST] = [U.halfWidth + 0.1, WORLD.width - U.halfWidth - 0.1];
const within = (x: number): number => clamp(x, FIRST, LAST);
const never = { what: null, times: 0 } as const;

export function createUnderstudy(bossNumber: number, bossKinds?: number): Understudy {
  return {
    kind: 'understudy', mode: 'asleep', saidHalf: false, hurtFlash: 0, braced: 0, blasted: 0,
    hp: understudyHealth(bossNumber, bossKinds), x: WORLD.spawnX + 7, y: standsAt(-1), vx: 0, vy: 0, facing: -1, way: -1, rigWay: 1,
    act: { kind: 'wake', left: U.wakeSeconds }, rocks: [], bombs: [], since: 0, fooled: 0, calm: 0, careless: false, wary: false, trick: never, guard: never, whirl: never,
  };
}

export const isHalved = (g: Game, u: Understudy): boolean => u.hp <= understudyHealth(g.bossNumber, g.bossKinds) * U.halfShare;

const pace = (g: Game): number => bossStrength(g.bossNumber, g.bossKinds).pace;
const between = (g: Game, [from, to]: readonly [number, number]): number => from + g.rng() * (to - from);

/** Chooses one, but never the same for the third time in a row. */
function choose<T extends string>(g: Game, habit: Habit<T>, all: readonly { readonly what: T; readonly share: number }[]): Habit<T> {
  const free = all.filter(({ what }) => habit.times < 2 || what !== habit.what);
  let left = g.rng() * free.reduce((sum, { share }) => sum + share, 0);
  const what = free.find(({ share }) => (left -= share) < 0)?.what ?? free[0]?.what ?? null;
  return { what, times: what === habit.what ? habit.times + 1 : 1 };
}

// ---- What can touch what -----------------------------------------------------

export const isLying = ({ act }: Understudy): boolean => act.kind === 'down';

/** All of it, from the side. */
export function understudyBody(u: Understudy): Body {
  const { x, y, way } = u;
  if (isLying(u)) {
    const ground = way > 0 ? FLOOR : CEILING;
    return { left: x - U.halfWidth, right: x + U.halfWidth, top: Math.min(ground, ground - way * U.lyingHeight), bottom: Math.max(ground, ground - way * U.lyingHeight) };
  }
  return { left: x - U.halfWidth, right: x + U.halfWidth, top: y - U.halfHeight, bottom: y + U.halfHeight };
}

/** The rig stands only on its belly, while it lies on the side to which the rig falls. */
export function understudyPlatforms(u: Understudy, pull: Pull): readonly Platform[] {
  if (!isLying(u) || u.way !== pull) return [];
  const { left, right, top, bottom } = understudyBody(u);
  return [{ left: left - RIG.halfWidth * 0.6, right: right + RIG.halfWidth * 0.6, top: pull > 0 ? top : bottom }];
}

const isTouching = ({ rig }: Game, u: Understudy): boolean =>
  Math.abs(rig.x - u.x) < U.halfWidth + RIG.halfWidth - 0.1 && Math.abs(rig.y - u.y) < U.halfHeight + RIG.halfHeight;

/** What it shows on the side where the rig would hit it with its weight. Null means that nothing is there yet. */
export function guardOf(u: Understudy): Guard | null {
  const { act } = u;
  switch (act.kind) {
    case 'cross':
      if (act.age < act.shows) return null;
      return act.guard === 'plate' || (!act.outdone && act.age >= act.late) ? 'plate' : 'claws';
    case 'leap': case 'rev': case 'charge': return 'plate';
    case 'spent': return 'claws';
    default: return null;
  }
}

/** A charge that lies on the other side waits until it lands there. */
export const isMine = (u: Understudy, { on }: Charge): boolean =>
  u.mode === 'fighting' && on !== null && (u.way !== on || !isOnGround(u));

const isOnGround = (u: Understudy): boolean => isLying(u) || Math.abs(u.y - standsAt(u.way)) < 0.01;

/** What a blast here does to it, or null. */
export function understudyBlast(g: Game, u: Understudy, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const body = understudyBody(u);
  if (blastGap(x, y, body) > radius + 1) return null;
  if (!isLying(u)) {
    g.events.push({ kind: 'hitWasted', why: 'Nothing hurts it while it is on its feet' });
    return null;
  }
  return {
    top: body.top,
    strike: () => {
      g.events.push({ kind: 'bossHurt', x: clamp(x, body.left, body.right), y: clamp(y, body.top, body.bottom) });
      hurtUnderstudy(g, u, damage);
    },
  };
}

export function hurtUnderstudy(g: Game, u: Understudy, amount: number): void {
  // A rig that was lost in this same step has not won.
  if (u.mode !== 'fighting' || g.status.kind !== 'active') return;
  u.hp = Math.max(0, u.hp - amount);
  u.hurtFlash = 0.12;
  if (u.hp > 0) return;
  Object.assign(u, { mode: 'fallen', rocks: [], bombs: [] });
  win(g, u.x, u.y);
}

// ---- Knocked over ------------------------------------------------------------

/** What knocked it over: the weight of the rig in the air or on its roof, a charge of the driver, or one of its own. */
export type Knock = 'duel' | 'roof' | 'mine' | 'own';

function lieDown(u: Understudy, by: 'charge' | 'duel' | 'roof'): void {
  const seconds = by === 'charge' ? Math.max(U.leastDown, U.mineSeconds * U.fooledShare ** u.fooled) : U.downSeconds[by];
  Object.assign(u, { y: standsAt(u.way), vx: 0, vy: 0, act: { kind: 'down', left: seconds } });
}

function knock(g: Game, u: Understudy, how: Knock): void {
  g.events.push({ kind: 'knockedOver', x: u.x, y: u.y, how });
  // Its charges go out, and its rocks fall to dust, so the driver has it to themselves for a moment.
  Object.assign(u, { rocks: [], bombs: [] });
  if (how === 'mine' || how === 'own') {
    lieDown(u, 'charge');
    u.fooled += 1;
    return;
  }
  const { rig, flip } = g;
  endFall(rig);
  rig.vy = -flip.pull * 3;
  if (how === 'roof') { lieDown(u, 'roof'); return; }
  Object.assign(u, { careless: false, wary: false });
  // It flies ahead of the rig, to where the rig falls.
  Object.assign(u, { way: flip.pull, vx: 0, vy: flip.pull * RIG.terminalFall, act: { kind: 'flung' } });
}

// ---- The meeting in the air --------------------------------------------------

function startCross(g: Game, u: Understudy): void {
  const plates = u.careless ? U.carelessShare : U.plateShare;
  u.guard = choose(g, u.guard, [{ what: 'claws', share: 1 - plates }, { what: 'plate', share: plates }]);
  // Each plate is a new chance to get out of its way without a slam.
  if (u.guard.what === 'plate') u.careless = false;
  const slide = between(g, isCornered(g) ? U.cornerSlide : U.slideTiles);
  const dir = u.x - slide < FIRST ? 1 : u.x + slide > LAST ? -1 : g.rng() < 0.5 ? -1 : 1;
  const isStraight = u.guard.what === 'plate' && g.rng() < U.straightChance;
  u.act = {
    kind: 'cross', age: 0, guard: u.guard.what ?? 'claws', shows: between(g, U.showSeconds), meets: between(g, U.meetSeconds),
    late: between(g, U.lateSeconds), slideTo: isStraight ? null : u.x + dir * slide, goal: g.rig.x, falls: false, outdone: false,
  };
}

/** Seconds until they touch, if both fall from now on. */
function untilMeeting({ rig, flip: { pull } }: Game, u: Understudy): number {
  const gap = (u.y - rig.y) * pull - U.halfHeight - RIG.halfHeight;
  return fallSeconds(gap, Math.max(0, rig.vy * pull), RIG.gravity * 2);
}

function stepCross(g: Game, u: Understudy, act: Extract<Act, { kind: 'cross' }>, dt: number): void {
  const { rig } = g;
  const before = guardOf(u);
  act.age += dt;
  if (rig.slamming && act.guard === 'claws' && act.age < act.late) act.outdone = true;
  if (rig.slamming) u.careless = true;
  const now = guardOf(u);
  if (now && now !== before) g.events.push({ kind: 'bossWindup', attack: now });

  if (act.age > act.meets + U.passSeconds) {
    const x = within(landing(g, u, act.goal));
    // It is faster if it would not get there in time. A charge can lie on the way.
    u.vx = steer(u, x, Math.max(U.backSpeed, Math.abs(x - u.x) / Math.max(dt, landsIn(u))), dt);
  } else if (now && act.slideTo !== null) u.vx = steer(u, act.slideTo, U.slideSpeed, dt);
  else if (!act.falls) u.vx = chase(g, u);
  else u.vx = approach(u.vx, 0, RIG.airDrag * dt);
  walk(u, dt);

  if (!act.falls && act.age + untilMeeting(g, u) >= act.meets) {
    act.falls = true;
    Object.assign(u, { way: -u.way, vy: 0 });
  }
  if (act.falls && fall(u, dt)) {
    // It stops there. After a long way back it is fast, and it would slide on.
    u.vx = 0;
    touchDown(g, u);
    return;
  }
  // A rig that already flew toward it gets there before anybody could read its feet. Until it lets go, only a slam counts.
  if (act.age >= U.harmless && (act.falls || rig.slamming) && isTouching(g, u)) meet(g, u, U.duelDamage);
}

/** The charges that it lands on in this column. */
const chargesAt = <T extends { readonly x: number; readonly on: Pull | null }>(charges: readonly T[], x: number, way: Pull): readonly T[] =>
  charges.filter((charge) => charge.on === way && Math.abs(charge.x - x) < U.mineReach);

/** Whether a charge lies where it lands if it wants to go there, whether the driver left it or it threw it itself. */
const isMined = (g: Game, u: Understudy, x: number): boolean => chargesAt<Charge | Bomb>([...g.charges, ...u.bombs], within(x), u.way).length > 0;

/** Where it lands: where the rig stood, or beside that if it is careless. A wary one takes the closest place to that without a charge. */
function landing(g: Game, u: Understudy, goal: number): number {
  const x = u.careless ? beside(u, goal) : goal;
  for (let far = 0; u.wary && far < WORLD.width; far += 0.1) {
    const free = [x + far, x - far].find((at) => !isMined(g, u, at));
    if (free !== undefined) return free;
  }
  return x;
}

/** A place away from there. If it is too close, it goes toward the middle of the chamber, because there is room. */
function beside(u: Understudy, goal: number): number {
  const off = u.x - goal;
  const dir = Math.abs(off) > U.mineReach ? Math.sign(off) : goal < WORLD.width / 2 ? 1 : -1;
  return goal + dir * U.besideTiles;
}

/** Seconds until it lands. */
const landsIn = (u: Understudy): number => fallSeconds((standsAt(u.way) - u.y) * u.way, u.vy * u.way, RIG.gravity);

/** The speed that takes it to a column in the air, and stops it right there. */
const steer = (u: Understudy, x: number, speed: number, dt: number): number => clamp((x - u.x) / dt, -speed, speed);

/** They touch. The weight of the rig wins against claws, and against nothing else. */
function meet(g: Game, u: Understudy, damage: number): void {
  const { rig, flip: { pull } } = g;
  const isAhead = (u.y - rig.y) * pull > 0;
  if (rig.slamming && isAhead && guardOf(u) === 'claws') {
    knock(g, u, u.act.kind === 'spent' ? 'roof' : 'duel');
    return;
  }
  // On its way home, it has no eyes for the rig. A leap at the rig stays one, also if the driver turns over against it.
  const isHomeward = (u.act.kind === 'whirl' && u.way === pull) || (u.act.kind === 'leap' && u.act.isDone);
  // A rig that falls away from the other side was just there with it.
  const isLeaving = isAtHome(u) && u.way !== pull && rig.vy * pull >= 0;
  const isCalm = isHomeward || isLeaving || (isAtHome(u) && u.calm > 0) || u.act.kind === 'spent' || (u.act.kind === 'rev' && !rig.slamming);
  if (isCalm) return;
  const isOnPlate = rig.slamming && isAhead && u.act.kind === 'cross' && u.act.guard === 'plate';
  const isHit = hitRig(g, 'understudy', isOnPlate ? U.weightDamage : damage, (Math.sign(rig.x - u.x) || 1) * 7, -pull * 4);
  if (isHit && u.act.kind === 'leap') u.act.isDone = true;
}

/** It stands on its side, and does something from there. */
const isAtHome = ({ act: { kind } }: Understudy): boolean => kind === 'mirror' || kind === 'sign' || kind === 'bombs' || kind === 'dash' || kind === 'whirl';

// ---- How it moves ------------------------------------------------------------

/** The speed that takes it to where the rig was a moment ago. */
const chase = ({ rig }: Game, u: Understudy): number => clamp((rig.x - u.x) / U.lag, -U.speed, U.speed);

function walk(u: Understudy, dt: number): void {
  u.x = within(u.x + u.vx * dt);
}

/** Falls the way of its feet, and says whether it has landed. */
function fall(u: Understudy, dt: number): boolean {
  const { way } = u;
  u.vy = clamp(u.vy + way * RIG.gravity * dt, -RIG.terminalFall, RIG.terminalFall);
  u.y += u.vy * dt;
  const [ground, roof] = [standsAt(way), standsAt(way > 0 ? -1 : 1)];
  // It still flies the other way for a moment if gravity turns over under it.
  if ((u.y - roof) * way < 0) Object.assign(u, { y: roof, vy: 0 });
  if ((ground - u.y) * way > 0) return false;
  Object.assign(u, { y: ground, vy: 0 });
  return true;
}

/** What a landing sets off, and what comes after it. */
function touchDown(g: Game, u: Understudy): void {
  g.events.push({ kind: 'understudyLanded', x: u.x, y: u.way > 0 ? FLOOR : CEILING });
  const mines = chargesAt(g.charges, u.x, u.way);
  const own = chargesAt(u.bombs, u.x, u.way);
  if (mines.length > 0 || own.length > 0) {
    if (u.act.kind === 'cross' && u.act.guard === 'claws') u.wary = true;
    for (const charge of mines) charge.fuse = 0;
    for (const bomb of own) bomb.fuse = 0;
    knock(g, u, mines.length > 0 ? 'mine' : 'own');
    return;
  }
  // It would have landed on that otherwise.
  if (u.act.kind === 'cross' && isMined(g, u, u.act.goal)) g.events.push({ kind: 'hitWasted', why: 'It saw the charge. Slam into its claws first' });
  if (u.way !== g.flip.pull) { rest(g, u); return; }
  // It got what it came for, or it never wanted to come here and the driver turned back under it. Its roof is only there
  // for a driver who got out of the way of its own leap. Otherwise, to turn over and back would be the best way to win.
  if (u.act.kind !== 'leap' || u.act.isDone) { goHome(g, u); return; }
  // It is on the side of the rig now.
  const dir = g.rig.x < u.x ? -1 : 1;
  Object.assign(u, { facing: dir, vx: 0, act: { kind: 'rev', left: revSeconds(g), dir } });
  g.events.push({ kind: 'bossWindup', attack: 'rev' });
}

const rest = (g: Game, u: Understudy): void => { u.act = { kind: 'mirror', left: between(g, U.restSeconds) * pace(g) * (isHalved(g, u) ? U.hastyShare : 1) }; };

/** Seconds that the rig needs to fly up over it. */
function hopSeconds(g: Game): number {
  const accel = RIG.climbAccel * (1 - 0.7 * loadRatio(g));
  const speed = climbSpeed(g);
  const [rows, start] = [U.halfHeight * 2 + 0.4, speed / accel];
  const inStart = (accel * start ** 2) / 2;
  return inStart >= rows ? Math.sqrt((2 * rows) / accel) : start + (rows - inStart) / speed;
}

/** How many tiles the rig is over the side to which it falls. */
const tilesUp = ({ rig: { y }, flip: { pull } }: Game): number => ((pull > 0 ? FLOOR : CEILING) - y) * pull - RIG.halfHeight;

/** A rig that falls fast cannot stop in the air, so it has to land before it can fly up. */
const landSeconds = (g: Game): number => {
  const fall = g.rig.vy * g.flip.pull;
  return fall > 0 ? fallSeconds(tilesUp(g), fall, RIG.gravity) : 0;
};

const revSeconds = (g: Game): number => Math.max(U.revSeconds, 0.45 + landSeconds(g) + hopSeconds(g));

// ---- What it does from its own side ------------------------------------------

const TRICKS = ['rocks', 'bombs', 'dash'] as const satisfies readonly Trick[];

const isOver = ({ rig }: Game, u: Understudy): boolean => Math.abs(rig.x - u.x) < U.overTiles;
const isCornered = ({ rig }: Game): boolean => Math.min(rig.x, WORLD.width - rig.x) < U.cornerTiles;

function startTrick(g: Game, u: Understudy): void {
  if (isHalved(g, u) && turnLeft(g) > 4 && (u.since > 0 || (u.since === 0 && g.rng() < U.againChance))) { startWhirl(g, u); return; }
  // It starts nothing that the end of a turn would cut short.
  const signs = { ...U.signSeconds, dash: dashSign(g) + untilDown(g, u) } as const satisfies Record<Trick, number>;
  const tricks = TRICKS.filter((what) => signs[what] + U.trickSeconds[what] < turnLeft(g) && (what === 'rocks' || isOver(g, u)))
    .map((what) => ({ what, share: 1 }));
  // From farther away it only shakes rocks loose, and not for the third time in a row either.
  const isBarred = tricks.every(({ what }) => what === u.trick.what) && u.trick.times >= 2;
  if (tricks.length === 0 || isBarred) { rest(g, u); return; }
  u.trick = choose(g, u.trick, tricks);
  const trick = u.trick.what ?? 'rocks';
  u.since = Math.max(0, u.since) + 1;
  // Close to a wall it dashes into the corner, because there has to be room behind it.
  const room = U.dashRunUp + U.halfWidth + 2;
  const dir = u.x < room ? -1 : u.x > WORLD.width - room ? 1 : g.rng() < 0.5 ? -1 : 1;
  if (trick === 'dash') u.facing = dir;
  u.act = { kind: 'sign', trick, left: signs[trick], dir };
  g.events.push({ kind: 'bossWindup', attack: trick });
}

/** Seconds until the last loose rock is down. Nobody can keep away from those and get behind it at the same time. */
const untilDown = ({ flip: { pull } }: Game, u: Understudy): number =>
  Math.max(0, ...u.rocks.map(({ y, vy, dust }) => dust + fallSeconds(((pull > 0 ? FLOOR : CEILING) - y) * pull, Math.max(0, vy * pull), RIG.gravity)));

/** This rig needs so long to get behind it, with some time to see the sign. */
const dashSign = (g: Game): number => 0.25 + (U.dashRunUp + 1) / driveSpeed(g) + driveSpeed(g) / (2 * RIG.airAccel);

/** Rocks come loose over the whole width, except for some gaps. One rock is right over the rig, and one gap is close to it. */
function shakeLoose(g: Game, u: Understudy): void {
  const { rig, flip: { pull } } = g;
  const y = pull > 0 ? CEILING + 0.3 : FLOOR - 0.3;
  const near = rig.x + (g.rng() < 0.5 ? -1 : 1) * between(g, U.gapTiles);
  const gap = near < 1.5 || near > WORLD.width - 1.5 ? 2 * rig.x - near : near;
  const isFree = (x: number): boolean => {
    const off = Math.abs(((x - gap) % U.gapEvery + U.gapEvery) % U.gapEvery);
    return Math.min(off, U.gapEvery - off) < U.rockGap / 2;
  };
  for (let k = -Math.floor((rig.x - 0.4) / U.rockSpacing); rig.x + k * U.rockSpacing < WORLD.width - 0.4; k++) {
    const at = rig.x + k * U.rockSpacing + (k === 0 ? 0 : (g.rng() - 0.5) * 0.2);
    if (!isFree(at)) u.rocks.push({ x: at, y, vy: 0, dust: U.rockDust + g.rng() * 0.3, isTorn: false });
  }
}

function startWhirl(g: Game, u: Understudy): void {
  u.whirl = choose(g, u.whirl, [{ what: 'real', share: 1 - U.falseChance }, { what: 'false', share: U.falseChance }]);
  u.since = u.since > 0 ? 0 : -1;
  u.act = { kind: 'whirl', left: between(g, U.whirlSeconds), isFalse: u.whirl.what === 'false' };
  g.events.push({ kind: 'bossWindup', attack: 'whirl' });
}

/** How long the rig still falls the way it does now, as far as that is known. */
const turnLeft = ({ flip }: Game): number => (flip.pull < 0 ? flip.left : Infinity);

function doTrick(g: Game, u: Understudy, { trick, dir }: Extract<Act, { kind: 'sign' }>): void {
  switch (trick) {
    case 'rocks':
      g.events.push({ kind: 'understudyLanded', x: u.x, y: u.way > 0 ? FLOOR : CEILING });
      shakeLoose(g, u);
      rest(g, u);
      return;
    case 'bombs': u.act = { kind: 'bombs', count: isHalved(g, u) ? 3 : 2, next: 0 }; return;
    case 'dash': u.act = { kind: 'dash', left: between(g, U.dashTiles), dir, toRock: 0.4 }; return;
    default: {
      const _exhaustive: never = trick;
      return _exhaustive;
    }
  }
}

/** The end of being on its back, or of a visit. */
function goHome(g: Game, u: Understudy): void {
  if (u.way !== g.flip.pull) { rest(g, u); return; }
  u.act = { kind: 'whirl', left: U.whirlSeconds[0] * 0.8, isFalse: false };
  g.events.push({ kind: 'bossWindup', attack: 'whirl' });
}

function stepAct(g: Game, u: Understudy, dt: number): void {
  const { act } = u;
  const { rig } = g;
  switch (act.kind) {
    case 'wake':
      act.left -= dt;
      follow(g, u, dt);
      if (act.left <= 0) rest(g, u);
      return;
    case 'mirror':
      follow(g, u, dt);
      act.left = Math.max(-U.overSeconds, act.left - dt);
      if (act.left <= 0 && isInArena(g) && (isOver(g, u) || act.left === -U.overSeconds)) startTrick(g, u);
      return;
    case 'sign':
      if (act.trick === 'dash') rollBack(g, u, act, dt);
      else follow(g, u, dt);
      act.left -= dt;
      if (act.left <= 0) doTrick(g, u, act);
      return;
    case 'bombs':
      follow(g, u, dt);
      act.next -= dt;
      if (act.next > 0) return;
      if (act.count === 0) { rest(g, u); return; }
      u.bombs.push({ x: u.x, y: u.y - u.way * U.halfHeight, vy: -u.way * U.bombSpeed, on: null, fuse: U.bombLies });
      Object.assign(act, { count: act.count - 1, next: U.bombEvery });
      return;
    case 'dash': {
      const way = Math.min(act.left, U.dashSpeed * dt);
      u.vx = act.dir * U.dashSpeed;
      const from = u.x;
      walk(u, dt);
      act.left -= way;
      act.toRock -= way;
      if (act.toRock <= 0) {
        act.toRock = U.dashRock;
        tearLoose(u, u.x);
      }
      const isAtWall = u.x === from;
      // It hits the wall, and the corner comes down.
      if (isAtWall) for (const far of [0.1, 1.1]) tearLoose(u, u.x + act.dir * far);
      if (act.left <= 0 || isAtWall) rest(g, u);
      return;
    }
    case 'cross': stepCross(g, u, act, dt); return;
    case 'whirl':
      act.left -= dt;
      // On the side of the rig, it only wants to get back.
      if (u.way !== g.flip.pull) follow(g, u, dt);
      if (act.left > 0) return;
      if (act.isFalse) { doTrick(g, u, { kind: 'sign', trick: 'rocks', left: 0, dir: 1 }); return; }
      Object.assign(u, { way: -u.way, vy: 0, act: { kind: 'leap', isDone: u.way === g.flip.pull } });
      return;
    case 'leap':
      u.vx = approach(u.vx, 0, RIG.airDrag * dt);
      walk(u, dt);
      if (fall(u, dt)) touchDown(g, u);
      else if (isTouching(g, u)) meet(g, u, U.weightDamage);
      return;
    case 'rev':
      act.left -= dt;
      if (act.left > 0) return;
      u.act = { kind: 'charge', left: Math.max(0, (rig.x - u.x) * act.dir) + between(g, U.chargePast), dir: act.dir };
      return;
    case 'charge': {
      const from = u.x;
      u.vx = act.dir * U.chargeSpeed;
      walk(u, dt);
      act.left -= U.chargeSpeed * dt;
      if (act.left <= 0 || u.x === from) Object.assign(u, { vx: 0, act: { kind: 'spent', left: U.spentSeconds * pace(g) } });
      return;
    }
    case 'spent':
      act.left -= dt;
      if (act.left <= 0) goHome(g, u);
      return;
    case 'flung':
      if (fall(u, dt)) lieDown(u, 'duel');
      return;
    case 'down':
      act.left -= dt;
      if (act.left > 0) return;
      if (rig.onBoss) hitRig(g, 'understudy', U.throwDamage, (rig.x < u.x ? -1 : 1) * 8, -g.flip.pull * 7);
      goHome(g, u);
      return;
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
}

/** Where a dash will start from, once it has rolled back. Nothing falls behind this. */
export const dashStart = (g: Game, { x }: Understudy, { left, dir }: Extract<Act, { kind: 'sign' }>): number =>
  within(x - dir * U.dashRunUp * Math.min(1, left / dashSign(g)));

/** Backs up before a dash, but not before the last loose rock is down. */
function rollBack(g: Game, u: Understudy, { left, dir }: Extract<Act, { kind: 'sign' }>, dt: number): void {
  u.vx = left > dashSign(g) ? 0 : (-dir * U.dashRunUp) / dashSign(g);
  walk(u, dt);
}

const tearLoose = (u: Understudy, x: number): void => { u.rocks.push({ x, y: u.y - u.way * U.halfHeight, vy: -u.way * U.dashFall, dust: 0, isTorn: true }); };

/** Follows the rig on its own side. It keeps away from the way out. */
function follow(g: Game, u: Understudy, dt: number): void {
  const goal = isInArena(g) ? chase(g, u) : clamp((g.rig.x + (u.x < g.rig.x ? -5 : 5) - u.x) / U.lag, -U.speed, U.speed);
  u.vx = approach(u.vx, goal, 40 * dt);
  walk(u, dt);
  if (Math.abs(u.vx) > 0.4) u.facing = u.vx < 0 ? -1 : 1;
}

/** The rig has turned over since the last step. */
function noticeTurn(g: Game, u: Understudy): void {
  const { pull } = g.flip;
  if (pull === u.rigWay) return;
  u.rigWay = pull;
  u.calm = U.harmless;
  // What has not come loose yet lies on the ground now.
  u.rocks = u.rocks.filter(({ dust }) => dust <= 0);
  switch (u.act.kind) {
    case 'wake': case 'mirror': case 'sign': case 'bombs': case 'dash': case 'whirl':
      // Outside of the chamber, it does not matter to it.
      if (u.way === pull) {
        if (!isInArena(g)) return;
        // The rig is still close to this side, for example after a turn back at once. It would only run through the rig here.
        if (tilesUp(g) < U.liftTiles) goHome(g, u); else startCross(g, u);
      }
      // It wanted to go home, and it is there now.
      else if (u.act.kind === 'whirl') rest(g, u);
      return;
    case 'cross':
      // The driver turned back at once. It stays where it is, if it still can.
      if (!u.act.falls) rest(g, u);
      return;
    case 'leap':
      // If it was on its way home, home is the other side now.
      if (u.act.isDone && u.way === pull) u.way = pull > 0 ? -1 : 1;
      return;
    default: return;
  }
}

// ---- What flies --------------------------------------------------------------

/** Falls as the rig does. What still flies up when gravity turns over stops at the glass. */
function drop(thing: { y: number; vy: number }, pull: Pull, dt: number): void {
  thing.vy = clamp(thing.vy + pull * RIG.gravity * dt, -RIG.terminalFall, RIG.terminalFall);
  thing.y += thing.vy * dt;
  const roof = pull > 0 ? CEILING + 0.3 : FLOOR - 0.3;
  if ((thing.y - roof) * pull < 0) Object.assign(thing, { y: roof, vy: 0 });
}

function stepRocks(g: Game, u: Understudy, dt: number): void {
  const { pull } = g.flip;
  u.rocks = u.rocks.filter((rock) => {
    if (rock.dust > 0) { rock.dust = Math.max(0, rock.dust - dt); return true; }
    drop(rock, pull, dt);
    if (touches(g, rock.x, rock.y, U.rockRadius - 0.06)) {
      hitRig(g, rock.isTorn ? 'dash' : 'rocks', rock.isTorn ? U.dashDamage : U.rockDamage, (Math.sign(g.rig.x - rock.x) || 1) * 3, pull * 2);
      return false;
    }
    return pull > 0 ? rock.y < FLOOR - 0.2 : rock.y > CEILING + 0.2;
  });
}

/** Whether the blast of one of its charges reaches the rig here. */
const isInBlast = ({ rig }: Game, { x, y }: Bomb): boolean => Math.max(Math.abs(rig.x - x) - RIG.halfWidth, Math.abs(rig.y - y) - RIG.halfHeight) < U.bombReach;

function stepBombs(g: Game, u: Understudy, dt: number): void {
  const { pull } = g.flip;
  u.bombs = u.bombs.filter((bomb) => {
    if (bomb.on === null) {
      drop(bomb, pull, dt);
      const ground = pull > 0 ? FLOOR - RIG.halfHeight : CEILING + RIG.halfHeight;
      if ((ground - bomb.y) * pull <= 0) Object.assign(bomb, { y: ground, vy: 0, on: pull });
      return true;
    }
    // Under it, while it falls back to its side, it waits like a charge of the driver. So a driver who turns over beside one can trick it.
    if (u.act.kind === 'cross' && bomb.on !== pull) return true;
    bomb.fuse -= dt;
    if (bomb.fuse > 0) return true;
    g.events.push({ kind: 'bombBurst', x: bomb.x, y: bomb.y });
    if (isInBlast(g, bomb)) hitRig(g, 'bomb', U.bombDamage, (Math.sign(g.rig.x - bomb.x) || 1) * 6, -pull * 4);
    return false;
  });
}

export function stepUnderstudy(g: Game, u: Understudy, drilling: boolean, dt: number): void {
  if (u.mode === 'asleep') {
    if (!isInArena(g)) return;
    Object.assign(u, { mode: 'fighting', rigWay: g.flip.pull });
    if (u.act.kind === 'wake' && g.radioLog.includes('wake')) u.act.left = Math.min(u.act.left, U.againSeconds);
    // The driver may have turned over right before this, where that costs a longer wait.
    g.flip.wait = Math.min(g.flip.wait, U.flipWait);
    return;
  }
  if (hasLeft(g)) {
    Object.assign(u, { ...createUnderstudy(g.bossNumber, g.bossKinds), saidHalf: u.saidHalf });
    return;
  }
  u.calm = Math.max(0, u.calm - dt);
  noticeTurn(g, u);
  stepAct(g, u, dt);
  stepRocks(g, u, dt);
  stepBombs(g, u, dt);
  const { act } = u;
  if (isAtHome(u) && isTouching(g, u)) meet(g, u, U.bumpDamage);
  else if ((act.kind === 'rev' || act.kind === 'charge' || act.kind === 'spent') && isTouching(g, u)) meet(g, u, U.chargeDamage);
  if (!drilling || !g.rig.onBoss || !isLying(u)) return;
  hurtUnderstudy(g, u, U.drillDamagePerSecond * partValue(g, 'drill') * dt);
  if (g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: g.rig.x, y: g.rig.y + g.flip.pull * RIG.halfHeight });
}

// ---- For the red arrow -------------------------------------------------------

/** What of it can still hit the rig. */
export function understudyDangers(g: Game, u: Understudy): readonly Danger[] {
  const { rig, flip: { pull } } = g;
  const { act } = u;
  const dangers: Danger[] = [];
  const add = (soon: number, past: number, what: object, x = u.x, y = u.y): void => {
    // What it cannot reach in time cannot hit it.
    if (past <= 6 * Math.max(soon, 0.2)) dangers.push({ x, y, soon: soon + Math.max(0, past) / 2, what });
  };
  for (const rock of u.rocks) {
    const rows = (rig.y - rock.y) * pull;
    if (rows < -0.7) continue;
    add(Math.max(0, rock.dust) + fallSeconds(rows, Math.max(0, rock.vy * pull), RIG.gravity), Math.abs(rock.x - rig.x) - RIG.halfWidth - U.rockRadius, rock, rock.x, rock.y);
  }
  for (const bomb of u.bombs) {
    const ground = pull > 0 ? FLOOR : CEILING;
    const soon = bomb.fuse + (bomb.on === null ? fallSeconds((ground - bomb.y) * pull, Math.max(0, bomb.vy * pull), RIG.gravity) : 0);
    add(soon, Math.abs(rig.x - bomb.x) - RIG.halfWidth - U.bombReach, bomb, bomb.x, bomb.y);
  }
  const aside = Math.abs(rig.x - u.x) - RIG.halfWidth - U.halfWidth;
  switch (act.kind) {
    case 'sign': case 'bombs': add(act.kind === 'sign' ? act.left + 1 : 1, 0, u); break;
    case 'dash': add(1, 0, u); break;
    case 'cross': if (guardOf(u) === 'plate') add(Math.max(0, act.meets - act.age), aside, u); break;
    // The arrow never falls for a false one.
    case 'whirl': if (!act.isFalse && u.way !== pull) add(act.left + 1, aside, u); break;
    case 'leap': {
      const rows = (rig.y - u.y) * u.way;
      if (!act.isDone && rows > -1) add(fallSeconds(rows, Math.abs(u.vy), RIG.gravity), aside, u);
      break;
    }
    case 'rev': add(act.left + Math.max(0, aside) / U.chargeSpeed, 0, u); break;
    case 'charge': if ((rig.x - u.x) * act.dir > -1) add(Math.max(0, aside) / U.chargeSpeed, 0, u); break;
    case 'down': if (rig.onBoss && act.left < U.rattleSeconds) add(act.left, 0, u); break;
    default: break;
  }
  return dangers;
}
