import { RIG, SLAM, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { approach, clamp, lerp, pick } from '../util';
import { blastGap, CEILING, fallSeconds, FLOOR, flying, hasLeft, isInArena, touches, type BlastHit, type Body, type BossState, type Danger, type Platform } from './arena';
import { hitRig, partValue, win, type Game } from './state';

/**
 * Three crystal bells. They hang out of reach and hum. One at a time drops onto the place where the rig is and
 * sticks in the floor for a while, and only there the drill gets to it. When the hum stops, a shock comes
 * through the floor.
 */
export const CHOIR = {
  bells: 3,
  bellHp: 190,
  drillDamagePerSecond: 9,
  /** From the middle of a bell to its side, and from its mouth to its crown. */
  halfWidth: 1.15,
  height: 2.3,
  /** Row of the mouth of a bell that hangs. A phone held sideways shows this row while the rig stands on the floor. */
  hangY: CEILING + 9.4,
  /** Row of the mouth of a bell that sticks in the floor. */
  stuckY: FLOOR + 0.3,
  /** Columns between two bells. A phone held upright shows less than ten. */
  spacing: 3.5,
  /** Seconds that a bell stands still over the place where it will land. */
  shakeSeconds: 0.9,
  stuckSeconds: 4.6,
  /** A bell that a fork or a blast shook loose hangs still for this long. */
  looseSeconds: 0.7,
  /** A bell that a fork brought down, or one whose song the rig broke. */
  forkedSeconds: 6.5,
  /** After a fork, or a slam on one that hangs, the bells ring for this long. Neither calls down another one then. */
  ringSeconds: 16,
  /** A blast does this share of its damage to a bell, because a bell is much smaller than the Keeper. */
  blastShare: 0.6,
  /** Seconds of silence before the shock, and how long the floor stays hot. */
  hushSeconds: 1.3,
  shockSeconds: 0.55,
  /** A bell is white for this long before its notes come. A rig above it needs most of that to fall onto its crown. */
  singSeconds: 1.4,
  minSing: 1.2,
  /** The bell that answers a broken song is faster. The rig is on another one, and has no way to this one. */
  answerSeconds: 0.75,
  /** A slam takes this share of the full health of a bell in the floor. */
  slamShare: 1 / 3,
  /** Every sign of an attack lasts at least this long, however fast the fight gets. */
  minSign: 0.7,
} as const;

export type BellPlace =
  | { kind: 'hang' }
  /** Slides over the rig. */
  | { kind: 'aim'; left: number }
  /** Hangs still over the place where it will land. A forked bell stays down longer, and the others are quiet. */
  | { kind: 'shake'; left: number; readonly forked: boolean }
  /** The rig broke the song of a `ridden` bell, and drops with it. That one stays down longer too. */
  | { kind: 'fall'; vy: number; readonly forked: boolean; readonly ridden: boolean }
  /** A slam hurts it once while it is down. The one that broke its song counts. */
  | { kind: 'stuck'; left: number; readonly forked: boolean; slammed: boolean }
  | { kind: 'rise' };

export interface Bell {
  /** Middle of the bell, and the row of its mouth. */
  x: number;
  y: number;
  /** 0 is broken, and gone. */
  hp: number;
  place: BellPlace;
}

export type Turn =
  | { kind: 'rest'; left: number }
  | { kind: 'sing'; readonly bell: number; left: number }
  /** The bells are silent and dark, and the floor lights up. */
  | { kind: 'hush'; left: number }
  /** The shock is in the floor. */
  | { kind: 'shock'; left: number };

export interface Note { x: number; y: number; vx: number; vy: number }

export interface Choir extends BossState {
  readonly kind: 'choir';
  /** Middle of the row in which the bells hang. It follows the rig. */
  center: number;
  readonly bells: Bell[];
  turn: Turn;
  attacksMade: number;
  /** How many bells drop before the next hush. */
  dropsLeft: number;
  /** Seconds until the bells answer a fork again. */
  ringing: number;
  notes: Note[];
}

export const bellHealth = (bossNumber: number, bossKinds?: number): number => CHOIR.bellHp * bossStrength(bossNumber, bossKinds).health;
const isWhole = (bell: Bell): boolean => bell.hp > 0;
export const wholeBells = (c: Choir): readonly Bell[] => c.bells.filter(isWhole);
/** The bell that is not up in its place, or on its way there. There is at most one. */
const looseBell = (c: Choir): Bell | undefined => c.bells.find((bell) => isWhole(bell) && bell.place.kind !== 'hang' && bell.place.kind !== 'rise');
/** The bells that hang in their place, the nearest one first. */
const hangingBells = (c: Choir, x: number): readonly Bell[] =>
  c.bells.filter((bell) => isWhole(bell) && bell.place.kind === 'hang').sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
/** During the hush and the shock no bell hums, and all of them are dark. */
export const isQuiet = (c: Choir): boolean => c.turn.kind === 'hush' || c.turn.kind === 'shock';
const isDown = (bell: Bell): boolean => isWhole(bell) && (bell.place.kind === 'fall' || bell.place.kind === 'stuck');

const HALF = (CHOIR.bells - 1) / 2;

export function createChoir(bossNumber: number, bossKinds?: number): Choir {
  const center = WORLD.width / 2;
  return {
    kind: 'choir', mode: 'asleep', saidHalf: false, hurtFlash: 0, braced: 0, blasted: 0,
    center, turn: { kind: 'rest', left: 2.2 }, attacksMade: 0, dropsLeft: 2, ringing: 0, notes: [],
    bells: Array.from({ length: CHOIR.bells }, (_, i): Bell => (
      { x: center + (i - HALF) * CHOIR.spacing, y: CHOIR.hangY, hp: bellHealth(bossNumber, bossKinds), place: { kind: 'hang' } })),
  };
}

export const bellBody = (bell: Bell): Body =>
  ({ left: bell.x - CHOIR.halfWidth, right: bell.x + CHOIR.halfWidth, top: bell.y - CHOIR.height, bottom: bell.y });

/** The outline of a bell, from the middle of the crown to the lip. The mouth is at y 0. */
export const BELL_SIDE: readonly (readonly [number, number])[] = [
  [0, -CHOIR.height], [0.3, -CHOIR.height], [0.62, -CHOIR.height * 0.86], [0.7, -CHOIR.height * 0.42], [CHOIR.halfWidth * 0.86, -CHOIR.height * 0.14], [CHOIR.halfWidth, 0],
];

/** The outline of every whole bell at this column, also of one that hangs. A charge lies on it there. */
export const outlinesAt = (c: Choir, x: number): readonly Platform[] =>
  wholeBells(c).filter((bell) => Math.abs(x - bell.x) < CHOIR.halfWidth).map((bell) => {
    const far = Math.abs(x - bell.x);
    const next = BELL_SIDE.findIndex(([out]) => out > far);
    const [x0, y0] = pick(BELL_SIDE, next - 1);
    const [x1, y1] = pick(BELL_SIDE, next);
    return { ...bellBody(bell), top: bell.y + lerp(y0, y1, (far - x0) / (x1 - x0)) };
  });

/** The crowns that the rig can stand on. A slam hits the crown of a bell that hangs too, and only the drill needs one in the floor. */
export const choirPlatforms = (c: Choir, isSlamming: boolean): readonly Platform[] =>
  wholeBells(c).filter(({ place }) => (place.kind === 'fall' ? place.ridden : place.kind === 'stuck' || isSlamming)).map(bellBody);

/** Everything of the Choir that can still hit the rig: the bell over it, the floor, the bell that is about to sing, and its notes. */
export function choirDangers(g: Game, c: Choir): readonly Danger[] {
  const { rig } = g;
  const dangers = c.notes.flatMap((note) => flying(g, note) ?? []);
  const middle = (bell: Bell): Pick<Danger, 'x' | 'y'> => ({ x: bell.x, y: bell.y - CHOIR.height / 2 });
  for (const bell of wholeBells(c)) {
    const { place } = bell;
    if (place.kind !== 'aim' && place.kind !== 'shake' && place.kind !== 'fall') continue;
    if (place.kind === 'fall' && place.ridden) continue;
    // It follows the rig only while it takes aim. After that, a rig that has moved away is safe.
    if (place.kind !== 'aim' && Math.abs(bell.x - rig.x) > CHOIR.halfWidth + 1.5) continue;
    const wait = place.kind === 'fall' ? 0 : place.left + (place.kind === 'aim' ? CHOIR.shakeSeconds : 0);
    dangers.push({ ...middle(bell), soon: wait + fallSeconds(rig.y - bell.y, place.kind === 'fall' ? place.vy : 0, 60), what: bell });
  }
  if (isQuiet(c)) dangers.push({ x: rig.x, y: FLOOR, soon: c.turn.kind === 'hush' ? c.turn.left : 0, what: c.turn });
  const singer = c.turn.kind === 'sing' ? c.bells[c.turn.bell] : undefined;
  if (singer) dangers.push({ ...middle(singer), soon: c.turn.left + Math.hypot(rig.x - singer.x, rig.y - singer.y) / 5, what: c.turn });
  return dangers;
}

/** 1 with every bell, and less with each one that is broken and each time the Choir comes back. */
function pace(g: Game, c: Choir): number {
  return pick([0.66, 0.82, 1], wholeBells(c).length - 1) * bossStrength(g.bossNumber, g.bossKinds).pace;
}

/** How long a sign of an attack lasts now. */
const sign = (g: Game, c: Choir, seconds: number, least: number = CHOIR.minSign): number => Math.max(least, seconds * pace(g, c));

export function hurtBell(g: Game, c: Choir, bell: Bell, amount: number): void {
  // A rig that was lost in this same step has not won.
  if (c.mode !== 'fighting' || g.status.kind !== 'active' || !isWhole(bell)) return;
  bell.hp = Math.max(0, bell.hp - amount);
  c.hurtFlash = 0.12;
  if (isWhole(bell)) return;
  bell.place = { kind: 'hang' };
  g.events.push({ kind: 'bellBroke', x: bell.x, y: bell.y - CHOIR.height / 2 });
  c.turn = { kind: 'rest', left: 1.6 };
  if (wholeBells(c).length > 0) return;
  c.mode = 'fallen';
  c.notes = [];
  win(g, bell.x, bell.y - CHOIR.height / 2);
}

/** Lets a bell go that hangs near this place. It falls straight down. */
function shakeLoose(g: Game, bell: Bell, forked: boolean): void {
  bell.place = { kind: 'shake', left: CHOIR.looseSeconds, forked };
  g.events.push({ kind: 'bossWindup', attack: 'drop' });
}

const ONE_LOOSE = 'One bell is loose already';
const ON_ITS_WAY_UP = 'Wait until the bell is back up';
/** Why neither a fork nor a slam calls down a bell now, or null. */
const whyFast = (c: Choir): string | null => looseBell(c) ? ONE_LOOSE : c.ringing > 0 ? 'The bells still ring from the last hit' : null;

/** What a blast here does to the Choir, or null. It breaks into a bell that is down. One that hangs only comes loose, so nobody can win from below. */
export function choirBlast(g: Game, c: Choir, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const isNear = (bell: Bell): boolean => blastGap(x, y, bellBody(bell)) <= radius + 1;
  const down = c.bells.find((bell) => isDown(bell) && isNear(bell));
  const first = hangingBells(c, x).find(isNear);
  if (down) {
    const { left, right, top } = bellBody(down);
    return {
      // One that drops counts as in the floor already. Otherwise a charge could go off beside it up here, set from where nothing hits the driver.
      top: CHOIR.stuckY - CHOIR.height,
      strike: () => {
        g.events.push({ kind: 'bossHurt', x: clamp(x, left, right), y: top });
        hurtBell(g, c, down, damage * CHOIR.blastShare);
      },
    };
  }
  if (!first) return null;
  if (looseBell(c)) { g.events.push({ kind: 'hitWasted', why: ONE_LOOSE }); return null; }
  return { top: bellBody(first).top, strike: () => shakeLoose(g, first, false) };
}

/** Whether the bell is white, because its notes are about to come. */
const isSinging = (c: Choir, bell: Bell): boolean =>
  c.turn.kind === 'sing' && c.bells[c.turn.bell] === bell && bell.place.kind === 'hang';

/** The rig hits the crown at this row with its weight. */
export function slamBell(g: Game, c: Choir, crown: number): void {
  const { rig } = g;
  const bell = wholeBells(c).find((b) => Math.abs(b.x - rig.x) < CHOIR.halfWidth && Math.abs(b.y - CHOIR.height - crown) < 0.01);
  if (!bell) return;
  const { place } = bell;
  if (place.kind === 'stuck') {
    if (place.slammed) { g.events.push({ kind: 'hitWasted', why: 'It takes one slam while it is down' }); return; }
    place.slammed = true;
    g.events.push({ kind: 'bossHurt', x: rig.x, y: crown });
    hurtBell(g, c, bell, bellHealth(g.bossNumber, g.bossKinds) * CHOIR.slamShare);
    return;
  }
  if (isSinging(c, bell)) {
    // Only one bell is loose at a time, so another one that is down goes back up.
    const loose = looseBell(c);
    if (loose) loose.place = { kind: 'rise' };
    bell.place = { kind: 'fall', vy: 0, forked: false, ridden: true };
    // Another one sings at once. Or nothing could hit a rig that comes down the shaft, breaks a song, leaves a charge, and goes back up.
    c.turn = { kind: 'rest', left: 0 };
    g.events.push({ kind: 'songBroken', x: bell.x, y: crown });
    return;
  }
  const why = whyFast(c);
  if (why) g.events.push({ kind: 'hitWasted', why });
  else if (place.kind === 'hang') {
    c.ringing = CHOIR.ringSeconds;
    shakeLoose(g, bell, false);
  } else g.events.push({ kind: 'hitWasted', why: ON_ITS_WAY_UP });
  // The rig comes back up, so it is not under the bell when it falls.
  Object.assign(rig, { vy: -SLAM.bounce, grounded: false, onBoss: false });
}

/** Why a tuning fork would do nothing now, or null if a bell answers it. */
export function forkProblem(g: Game): string | null {
  const c = g.boss;
  if (c.kind !== 'choir' || c.mode !== 'fighting' || !isInArena(g)) return 'Nothing here answers a tuning fork';
  return whyFast(c) ?? (hangingBells(c, g.rig.x).length > 0 ? null : ON_ITS_WAY_UP);
}

/** Strikes the tuning fork, and the nearest bell cracks loose. */
export function strikeFork(g: Game): void {
  const c = g.boss;
  if (c.kind !== 'choir') return;
  const [nearest] = hangingBells(c, g.rig.x);
  if (!nearest) return;
  c.ringing = CHOIR.ringSeconds;
  shakeLoose(g, nearest, true);
}

/** Sends out a fan of notes toward the rig. One of them is missing close to the middle, and that is the gap to fly to. */
function sing(g: Game, c: Choir, bell: Bell): void {
  const { rig } = g;
  const from = { x: bell.x, y: bell.y - 0.3 };
  const aim = Math.atan2(rig.y - from.y, rig.x - from.x);
  const speed = 5 + (CHOIR.bells - wholeBells(c).length) * 0.4;
  const gap = g.rng() < 0.5 ? -1 : 1;
  for (let i = -3; i <= 3; i++) {
    if (i === gap) continue;
    const angle = aim + i * 0.28;
    c.notes.push({ ...from, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed });
  }
}

function hush(g: Game, c: Choir): Turn {
  c.attacksMade += 1;
  g.events.push({ kind: 'bossWindup', attack: 'hush' });
  return { kind: 'hush', left: Math.max(1, CHOIR.hushSeconds * pace(g, c)) };
}

/** What the bells do next. One of them drops a few times, and then comes a hush. While one is down, another one sings. */
function chooseTurn(g: Game, c: Choir): Turn {
  const loose = looseBell(c);
  const hanging = hangingBells(c, g.rig.x);
  const [nearest] = hanging;
  const wait: Turn = { kind: 'rest', left: 0.3 };
  // A rig in the shaft above is out of reach.
  if (!isInArena(g)) return wait;
  // A forked bell drowns out the others.
  if (loose && 'forked' in loose.place && loose.place.forked) return wait;
  // Nobody is left to sing while the last bell is down. So half of the time a hush drives the rig off it.
  if (loose?.place.kind === 'stuck' && !nearest) return g.rng() < 0.5 ? hush(g, c) : { kind: 'rest', left: loose.place.left };
  if (!nearest) return wait;
  // A bell cannot drop onto a rig above it. So the bell below the rig sings, and the driver has to get to it first.
  const isAbove = g.rig.y < nearest.y - CHOIR.height;
  if (loose || isAbove || c.attacksMade === 0 || g.rng() < 0.25) {
    c.attacksMade += 1;
    const singer = isAbove ? nearest : pick(hanging, Math.floor(g.rng() * hanging.length));
    g.events.push({ kind: 'bossWindup', attack: 'sing' });
    const isAnswer = loose?.place.kind === 'fall' && loose.place.ridden;
    return { kind: 'sing', bell: c.bells.indexOf(singer), left: isAnswer ? sign(g, c, CHOIR.answerSeconds) : sign(g, c, CHOIR.singSeconds, CHOIR.minSing) };
  }
  if (hanging.length < wholeBells(c).length) return wait;
  if (c.dropsLeft > 0) {
    c.dropsLeft -= 1;
    c.attacksMade += 1;
    nearest.place = { kind: 'aim', left: 0.6 * pace(g, c) };
    g.events.push({ kind: 'bossWindup', attack: 'drop' });
    return { kind: 'rest', left: 2.9 * pace(g, c) };
  }
  c.dropsLeft = 1 + Math.floor(g.rng() * 3);
  return hush(g, c);
}

function stepTurn(g: Game, c: Choir, dt: number): void {
  const { rig } = g;
  const { turn } = c;
  turn.left -= dt;
  // A bell in the floor carries the shock too, so only a rig in the air is safe.
  if (turn.kind === 'shock' && (rig.onBoss || rig.y + RIG.halfHeight > FLOOR - 0.35)) {
    if (hitRig(g, 'choir', 28, 0, -7)) g.events.push({ kind: 'shocked' });
  }
  if (turn.left > 0) return;
  switch (turn.kind) {
    case 'rest': c.turn = chooseTurn(g, c); return;
    case 'sing': {
      const bell = c.bells[turn.bell];
      if (bell && isWhole(bell) && bell.place.kind === 'hang') sing(g, c, bell);
      // One song for each bell that is down leaves time to land on it.
      c.turn = { kind: 'rest', left: (looseBell(c) ? 3 : 1.5) * pace(g, c) };
      return;
    }
    case 'hush':
      c.turn = { kind: 'shock', left: CHOIR.shockSeconds };
      g.events.push({ kind: 'shock' });
      return;
    case 'shock': c.turn = { kind: 'rest', left: 1.1 * pace(g, c) }; return;
    default: {
      const _exhaustive: never = turn;
      return _exhaustive;
    }
  }
}

/** Where a bell hangs when nothing else happens. The ones that are left close the row. */
function homeOf(c: Choir, bell: Bell): number {
  const whole = wholeBells(c);
  return c.center + (whole.indexOf(bell) - (whole.length - 1) / 2) * CHOIR.spacing;
}

function stepBell(g: Game, c: Choir, bell: Bell, dt: number): void {
  const { rig } = g;
  const { place } = bell;
  switch (place.kind) {
    case 'hang':
      // The bells follow the rig. While a charge falls, or a driver has pressed for a slam onto one of them, they wait. Or it would miss the bell right below it.
      if (g.charges.length === 0 && (rig.press !== 'new' || g.flip.pull < 0)) bell.x = approach(bell.x, homeOf(c, bell), 5 * dt);
      return;
    case 'aim': {
      place.left -= dt;
      bell.x = approach(bell.x, clamp(rig.x, CHOIR.halfWidth, WORLD.width - CHOIR.halfWidth), 11 * dt);
      if (place.left <= 0) bell.place = { kind: 'shake', left: sign(g, c, CHOIR.shakeSeconds), forked: false };
      return;
    }
    case 'shake':
      place.left -= dt;
      if (place.left <= 0) bell.place = { kind: 'fall', vy: 0, forked: place.forked, ridden: false };
      return;
    case 'fall': {
      place.vy = Math.min(24, place.vy + 60 * dt);
      bell.y += place.vy * dt;
      const { left, right, top } = bellBody(bell);
      const isUnder = rig.x + RIG.halfWidth * 0.6 > left && rig.x - RIG.halfWidth * 0.6 < right;
      if (isUnder && rig.y + RIG.halfHeight > top + 0.5 && rig.y - RIG.halfHeight < bell.y) {
        hitRig(g, 'choir', 32, (rig.x < bell.x ? -1 : 1) * 7, -4);
      }
      const hasLanded = bell.y >= CHOIR.stuckY;
      if (hasLanded) bell.y = CHOIR.stuckY;
      if (place.ridden && rig.onBoss) rig.y = bell.y - CHOIR.height - RIG.halfHeight;
      if (!hasLanded) return;
      bell.place = { kind: 'stuck', left: place.forked || place.ridden ? CHOIR.forkedSeconds : CHOIR.stuckSeconds, forked: place.forked, slammed: place.ridden };
      g.events.push({ kind: 'bellLanded', x: bell.x, y: FLOOR });
      return;
    }
    case 'stuck':
      place.left -= dt;
      if (place.left <= 0) bell.place = { kind: 'rise' };
      return;
    case 'rise':
      bell.y = Math.max(CHOIR.hangY, bell.y - 7 * dt);
      if (bell.y <= CHOIR.hangY) bell.place = { kind: 'hang' };
      return;
    default: {
      const _exhaustive: never = place;
      return _exhaustive;
    }
  }
}

function stepNotes(g: Game, c: Choir, dt: number): void {
  c.notes = c.notes.filter((note) => {
    note.x += note.vx * dt;
    note.y += note.vy * dt;
    if (touches(g, note.x, note.y, 0.16)) {
      hitRig(g, 'choir', 14, note.vx * 0.5, -3);
      return false;
    }
    return note.y > CEILING && note.y < FLOOR && note.x > 0 && note.x < WORLD.width;
  });
}

/** The bell that the rig stands on. */
export const bellUnder = (g: Game, c: Choir): Bell | undefined =>
  (g.rig.onBoss ? c.bells.find((bell) => isWhole(bell) && bell.place.kind === 'stuck' && Math.abs(bell.x - g.rig.x) <= CHOIR.halfWidth) : undefined);

export function stepChoir(g: Game, c: Choir, drilling: boolean, dt: number): void {
  const { rig } = g;
  if (c.mode === 'asleep') {
    if (isInArena(g)) c.mode = 'fighting';
    return;
  }
  if (hasLeft(g)) { Object.assign(c, { ...createChoir(g.bossNumber, g.bossKinds), saidHalf: c.saidHalf }); return; }

  c.ringing = Math.max(0, c.ringing - dt);
  const edge = CHOIR.spacing * HALF + CHOIR.halfWidth;
  c.center = approach(c.center, clamp(rig.x, edge, WORLD.width - edge), 3 * dt / pace(g, c));
  for (const bell of c.bells) if (isWhole(bell)) stepBell(g, c, bell, dt);
  stepTurn(g, c, dt);
  stepNotes(g, c, dt);

  const under = bellUnder(g, c);
  if (!under || !drilling) return;
  hurtBell(g, c, under, CHOIR.drillDamagePerSecond * partValue(g, 'drill') * dt);
  if (g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: rig.x, y: rig.y + RIG.halfHeight });
}
