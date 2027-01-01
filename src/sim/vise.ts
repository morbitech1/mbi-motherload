import { RIG, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { approach, clamp, pick, smoothstep } from '../util';
import { blastGap, CEILING, FLOOR, hasLeft, isInArena, touches, type BlastHit, type BossState, type Danger, type Platform } from './arena';
import { cutTiles, FAR } from './augments/cut';
import { climbSpeed } from './rig';
import { endFall, hitRig, loadRatio, partValue, win, type Game, type Pull } from './state';

/**
 * The left and the right wall of the chamber are its jaws. They close over all rows at once. One tooth is missing in
 * each, and light falls through there. One is cracked, and behind that one is the hinge, the only thing it feels.
 */
export const VISE = {
  /** The health of each jaw. */
  hp: 800,
  /** The teeth stand in slots of so many rows, and each jaw has so many of them. */
  slotRows: 2,
  slots: WORLD.chamberRows / 2,
  /** How far the teeth reach into the chamber while the jaws rest. There they do nothing. */
  rest: 1.2,
  /** How deep the gap is behind the tips of the teeth, and the room at the hinge. */
  gapDepth: 3,
  roomDepth: 2.4,
  /** It lies still while a driver reads what comes over the radio. Later in the run it only takes a moment. */
  wakeSeconds: 9,
  againSeconds: 3,
  restSeconds: [0.3, 0.8],
  /** How long the sign of a bite shows, and the least of that. It is never the same, or a charge could begin by the clock. */
  signSeconds: [1, 1.6],
  minSign: 0.8,
  /** They close crank by crank, each so many tiles far, and stop for a moment after each. A charge has to begin when they are close enough. */
  speed: 17.5,
  crankTiles: [3, 6],
  crankStop: [0.35, 0.65],
  /** The last jaw moves this much faster, and stops for this share of the time. */
  lastPace: 1.5,
  /** It does not stop at all while the rig is further away than this. */
  nonStop: 16,
  /** And its hinge is open for this share of the time, so it takes more bites to break. */
  lastOpen: 0.42,
  /** The second jaw has at least this many tiles left when the first one is there. */
  apart: 4,
  /** They meet at least this far from each wall. */
  leastWay: 16,
  shutSeconds: 0.45,
  /** Tiles a second at which they open again. */
  openSpeed: 20,
  biteDamage: 50,
  /** How fast the teeth throw a rig into the gap, in rows a second. */
  throwSpeed: 26,
  /** The hinge is open for so long, and trembles for the last part of that. */
  hingeSeconds: 8.5,
  trembleSeconds: 0.8,
  drillDamagePerSecond: 18,
  /** A blast at the hinge does this many times its damage. On their own, all the charges that a driver can bring do not break a jaw. */
  blastShare: 1.2,
  /**
   * After the first bite, a driver who only waits in one row gets into trouble in two ways. The orange light
   * comes on late, when the cracked tooth has so many tiles left to the place where the jaws meet. For a rig closer to
   * its wall, it comes on when the tooth has the smaller number of them left to the rig. It is at most so many slots from
   * the gap. And a tooth flies through one half of the row where the rig waits, in white or orange light, and shows that
   * when the cracked tooth has so many tiles left.
   */
  lateChance: 0.85,
  lateTiles: [8, 11],
  lateSlots: 2,
  /**
   * The jaws wait when that light comes on, for so long at least. They wait longer if the first of them would be there
   * too soon: a driver in the gap has `lateSeconds` to see the light and to pick a way, and then the time to fly.
   */
  lateStop: 0.4,
  lateSeconds: 1.2,
  guardChance: 0.95,
  guardTiles: [18, 24],
  /** Often a second one follows after so many tiles, through the half where the rig is by then. */
  guardAgain: 0.95,
  guardGap: [1, 3],
  /** None comes when the teeth slide within so many tiles. */
  guardFree: 5,
  /** How often no tooth is cracked. That never happens twice in a row. */
  darkChance: 0.2,
  /** A tooth that hits the rig jams Short cut for at least so long. */
  jamSeconds: 4,
  /** How often the cracked tooth is in the jaw that gets to the rig second. */
  secondChance: 0.82,
  /** How often it bites again at once after a rig was at the hinge. */
  replyChance: 0.8,
  /** A half broken jaw grinds. It stops on the way, and the teeth slide one slot up or down in the middle of this time. */
  grindSeconds: 1.25,
  grindChance: 0.9,
  /** This begins when a jaw has lost so much of its health. */
  wornShare: 0.2,
  /** It happens when the cracked tooth has so many tiles left to the rig. After that, the jaws come so far without a stop. */
  grindTiles: [5, 8],
  grindCrank: 5,
  /** The teeth of the last jaw slide once more if the rig is further away than this by then. */
  grindAgain: 10,
  /** The teeth that it spits fly along one row. The sign shows that row for so long before. */
  spitSeconds: 0.95,
  minSpit: 0.8,
  /** So many at least, and fewer than this. */
  spitCount: [6, 8],
  spitEvery: 0.45,
  /** How often a tooth flies in the row where the rig is. */
  spitAimed: 0.9,
  /** How often it flies to where the rig will be, if it goes on like that. */
  spitLeads: 0.6,
  spitSpeed: 17,
  spitDamage: 34,
  toothRadius: 0.27,
  /** A rig at the hinge gets an answer after so many seconds, and the next one so long after that. It is a tooth through the hole, or the hinge gets hot. */
  answerSeconds: [0.15, 0.45],
  answerEvery: [1.25, 1.65],
  /** How often the first answer is heat, and how often each next one is of the other kind. */
  firstHeat: 0.65,
  otherAnswer: 0.8,
  /** The hinge glows for so long, and then burns a rig that is closer than `heatReach` to it. */
  heatSign: 0.95,
  hotSeconds: 0.6,
  heatReach: 0.5,
  heatDamage: 20,
  heatPush: 13,
  /** A driver needs this long to notice the light. Gaps are never further than the rig can fly after that. */
  reaction: 0.4,
  /** And never further than this many rows, which is what the smallest screen shows. */
  farthest: 5.2,
  /** This close if the driver cannot use Short cut yet. */
  near: 2.7,
} as const;

/** 0 is the left jaw and 1 the right one. */
export type Side = 0 | 1;
export const SIDES = [0, 1] as const satisfies readonly Side[];
const otherOf = (side: Side): Side => (side === 0 ? 1 : 0);

/** The jaw that something moves toward. */
const sideOf = (dir: -1 | 1): Side => (dir < 0 ? 0 : 1);

export interface Jaw {
  hp: number;
  /** How far the tips of its teeth are from its own wall. */
  out: number;
}

export interface Bite {
  /** The jaw that moves first. */
  readonly first: Side;
  /** The column where the jaws meet. The last jaw goes on up to the wall, so for that one it is where the rig is. */
  meet: number;
  /** The slot of the missing tooth, from the top. It is the same in both jaws. */
  gap: number;
  /** Only this jaw has a cracked tooth, in this slot. The first jaw has come so far when the light through it comes on. */
  readonly cracked: Side;
  crack: number;
  shows: number;
  /** A tooth comes for the rig in its light when the first jaw has come so far. */
  guard: number | null;
  /** How many tiles the first jaw is ahead of the second one. */
  readonly lag: number;
  /** How far the first jaw has come by now, how much of this crank is left, and how long they stop. */
  way: number;
  crank: number;
  stop: number;
  /** The jaws stop when the first one has come so far, and all teeth slide by one slot. */
  grind: { at: number; readonly by: -1 | 1; left: number } | null;
  /** The teeth have the rig, or had it. One bite hurts once. */
  caught: boolean;
  /** The jaw whose cracked tooth is broken. */
  opened: Side | null;
}

/** What it does about a rig at its hinge. */
export type Answer = 'heat' | 'tooth';

export type Turn =
  /** It wakes up. */
  | { kind: 'wake'; left: number }
  | { kind: 'rest'; left: number }
  /** Teeth fly, or are about to. */
  | { kind: 'spit' }
  /** The first jaw trembles, and light falls through the gap and the crack. */
  | { kind: 'sign'; left: number; readonly bite: Bite }
  | { kind: 'close'; readonly bite: Bite }
  | { kind: 'shut'; left: number; readonly bite: Bite }
  /** The rig broke through the cracked tooth of this jaw. Both stop. */
  | {
      kind: 'hinge'; left: number; readonly side: Side; readonly bite: Bite;
      /** Seconds until it answers the drill, what it did the last time, and what is left of the glow and the heat of the hinge. */
      next: number; last: Answer | null; heat: number;
    }
  /** The jaws go back to their walls. */
  | { kind: 'part'; readonly bite: Bite };

/** What it does next. `again` is a bite without a rest, and `burst` is a volley while the jaws open. */
export type Move = 'spit' | 'bite' | 'again' | 'burst';

/** A tooth that flies along a row, or the sign of it while `warn` is not over. */
export interface Shot {
  readonly side: Side;
  readonly row: number;
  x: number;
  warn: number;
}

export interface Vise extends BossState {
  readonly kind: 'vise';
  readonly jaws: readonly [Jaw, Jaw];
  turn: Turn;
  /** What comes before the next long rest. */
  plan: Move[];
  shots: Shot[];
  /** How many teeth of this volley are still to come, and when the next one is. */
  volley: { left: number; next: number };
  /** Which jaw went first in the last bite, and how often in a row. */
  led: { readonly side: Side; readonly times: number };
  /** The last bite had no orange light. */
  wasDark: boolean;
}

export const jawHealth = (bossNumber: number, bossKinds?: number): number => VISE.hp * bossStrength(bossNumber, bossKinds).health;

export function createVise(bossNumber: number, bossKinds?: number): Vise {
  const hp = jawHealth(bossNumber, bossKinds);
  return {
    kind: 'vise', mode: 'asleep', saidHalf: false, hurtFlash: 0, braced: 0, blasted: 0,
    jaws: [{ hp, out: VISE.rest }, { hp, out: VISE.rest }],
    // The first round is always the same, so a driver sees one thing after the other.
    turn: { kind: 'wake', left: VISE.wakeSeconds }, plan: ['spit', 'bite'], shots: [], volley: { left: 0, next: 0 }, led: { side: 0, times: 0 }, wasDark: false,
  };
}

export const isWhole = (jaw: Jaw): boolean => jaw.hp > 0;
export const wholeSides = (v: Vise): readonly Side[] => SIDES.filter((side) => isWhole(v.jaws[side]));
/** From then on it grinds. */
export const isWorn = (g: Game, v: Vise): boolean => v.jaws.some((jaw) => jaw.hp < jawHealth(g.bossNumber, g.bossKinds) * (1 - VISE.wornShare));

const pace = (g: Game): number => bossStrength(g.bossNumber, g.bossKinds).pace;
/** How much faster than at first it goes about everything. */
const haste = (g: Game, v: Vise): number => (wholeSides(v).length === 1 ? VISE.lastPace : 1) / pace(g);

/** How far something is from the wall of a jaw. The same function turns that back into a column. */
export const across = (side: Side, x: number): number => (side === 0 ? x : WORLD.width - x);
export const tipsOf = (v: Vise, side: Side): number => across(side, v.jaws[side].out);

/** The bite that shows now, or null while the jaws rest at their walls. */
export const biteOf = ({ turn }: Vise): Bite | null => ('bite' in turn ? turn.bite : null);
/** Whether the jaws are away from their walls, so nothing gets through them. */
const isOut = ({ turn }: Vise): boolean => turn.kind === 'close' || turn.kind === 'shut' || turn.kind === 'hinge' || turn.kind === 'part';

/** The jaws have stopped, and the teeth slide now. */
export const isSliding = ({ grind }: Bite): boolean => grind !== null && grind.left < VISE.grindSeconds;
/** The jaws are where the teeth will slide, and stand still until the last tooth that flies is gone. */
export const isHeld = ({ shots }: Vise, bite: Bite): boolean => bite.grind !== null && bite.way >= bite.grind.at && !isSliding(bite) && shots.length > 0;
/** How many rows the teeth have slid so far in a grind. */
export const slideOf = ({ grind }: Bite): number =>
  (grind ? grind.by * VISE.slotRows * smoothstep(0.25, 0.7, 1 - grind.left / VISE.grindSeconds) : 0);
/** The row where a slot begins. */
export const slotTop = (bite: Bite, slot: number): number => CEILING + slot * VISE.slotRows + slideOf(bite);

const isInSlot = (bite: Bite, slot: number, y: number): boolean => {
  const top = slotTop(bite, slot);
  return y >= top && y <= top + VISE.slotRows;
};
export const isInGap = (bite: Bite, y: number): boolean => isInSlot(bite, bite.gap, y);
/** A charge from this far away gets to the teeth, also if they stop. From the middle of the rig to the tips, and through open air. */
export const chargeReach = (g: Game): number => Math.min(cutTiles(g), FAR) - 0.15;

export const isAtCrack = (bite: Bite, y: number): boolean => isInSlot(bite, bite.crack, y);
/** Whether light falls through the crack. Before that, the tooth looks and holds like any other. */
export const isCrackLit = ({ way, shows }: Bite): boolean => way >= shows;
/** The jaws come less far than this in one step. */
const NEW = 0.3;
/** It has just come on late, and the jaws wait. */
export const isNewLight = ({ way, shows, stop }: Bite): boolean => stop > 0 && way >= shows && way - shows < NEW;
/** Whether a charge toward this jaw breaks in at this height. */
const breaksAt = ({ turn }: Vise, side: Side, bite: Bite, y: number): boolean =>
  turn.kind === 'close' && side === bite.cracked && isCrackLit(bite) && isAtCrack(bite, y);

/** The hinge is a disc behind the room. It comes out into the room by `sticksOut`. */
export const HINGE = { radius: 0.66, sticksOut: 0.24 } as const;
/** How far the room at the hinge goes in. Right at the wall it is less, or the hinge would be outside of the claim. */
export const roomDepth = ({ out }: Jaw): number => Math.min(VISE.roomDepth, out - HINGE.radius * 2 + HINGE.sticksOut);
/** How far the back of that room is from the wall of the jaw. */
export const backOf = (jaw: Jaw): number => jaw.out - roomDepth(jaw);

/** The room in a jaw that this row leads to: its top, and how far it goes in from the tips of the teeth. */
function roomAt(v: Vise, side: Side, y: number): { readonly top: number; readonly depth: number } | null {
  const bite = biteOf(v);
  if (!bite) return null;
  if (isInGap(bite, y)) return { top: slotTop(bite, bite.gap), depth: VISE.gapDepth };
  // A rig that is only partly in front of the hole gets in too.
  const hole = slotTop(bite, bite.crack);
  if (bite.opened === side && y > hole - RIG.halfHeight && y < hole + VISE.slotRows + RIG.halfHeight) return { top: hole, depth: roomDepth(v.jaws[side]) };
  return null;
}

/** A jaw is as solid as ground. The rig can stand on it in its shaft, in the gap, and beside the hinge. One that falls up stands under the roof of the same rooms. */
export function visePlatforms(v: Vise, pull: Pull = 1): readonly Platform[] {
  const bite = biteOf(v);
  if (!bite || !isOut(v)) return [];
  return wholeSides(v).flatMap((side) => {
    const { out } = v.jaws[side];
    const from = (depth: number, top: number): Platform => {
      const [a, b] = [across(side, out - depth), across(side, out)];
      return { left: Math.min(a, b), right: Math.max(a, b), top };
    };
    const end = (slot: number): number => slotTop(bite, slot) + (pull > 0 ? VISE.slotRows : 0);
    return [
      ...(pull > 0 ? [from(out, CEILING)] : []), from(VISE.gapDepth, end(bite.gap)),
      ...(bite.opened === side ? [from(roomDepth(v.jaws[side]), end(bite.crack))] : []),
    ];
  });
}

/** The box around an open hinge. */
export function hingeOf(v: Vise): (Platform & { readonly bottom: number }) | null {
  const { turn } = v;
  if (turn.kind !== 'hinge') return null;
  const back = backOf(v.jaws[turn.side]);
  const [a, b] = [across(turn.side, back + HINGE.sticksOut - 2 * HINGE.radius), across(turn.side, back + HINGE.sticksOut)];
  const top = slotTop(turn.bite, turn.bite.crack);
  return { left: Math.min(a, b), right: Math.max(a, b), top, bottom: top + VISE.slotRows };
}

export function hurtJaw(g: Game, v: Vise, side: Side, amount: number): void {
  const jaw = v.jaws[side];
  // A rig that was lost in this same step has not won.
  if (v.mode !== 'fighting' || g.status.kind !== 'active' || !isWhole(jaw)) return;
  jaw.hp = Math.max(0, jaw.hp - amount);
  v.hurtFlash = 0.12;
  if (isWhole(jaw)) return;
  const bite = biteOf(v);
  const at = { x: tipsOf(v, side), y: bite ? slotTop(bite, bite.crack) + 1 : CEILING + WORLD.chamberRows / 2 };
  g.events.push({ kind: 'jawBroke', ...at });
  if (bite) v.turn = { kind: 'part', bite };
  // The last jaw does not bite again at once.
  v.plan = [];
  v.volley.left = 0;
  if (wholeSides(v).length > 0) return;
  v.mode = 'fallen';
  v.shots = [];
  win(g, at.x, at.y);
}

/** What a blast here does to the Vise, or null. Only a hinge feels it. */
export function viseBlast(g: Game, v: Vise, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const hinge = hingeOf(v);
  const { turn } = v;
  if (hinge && turn.kind === 'hinge' && blastGap(x, y, hinge) <= radius + 1) {
    return {
      top: hinge.top,
      strike: () => {
        g.events.push({ kind: 'bossHurt', x: clamp(x, hinge.left, hinge.right), y: clamp(y, hinge.top, hinge.bottom) });
        hurtJaw(g, v, turn.side, damage * VISE.blastShare);
      },
    };
  }
  const isAtTeeth = y > CEILING - radius && wholeSides(v).some((side) => across(side, x) - v.jaws[side].out <= radius + 1);
  if (isAtTeeth) g.events.push({ kind: 'hitWasted', why: 'Its teeth hold. Only the hinge feels a blast' });
  return null;
}

/** Whether the drill is on the hinge: beside it, with the key toward it down. */
export function isAtHinge({ rig }: Game, v: Vise): boolean {
  const { turn } = v;
  if (turn.kind !== 'hinge' || !rig.driving || rig.facing !== (turn.side === 0 ? -1 : 1) || !isAtCrack(turn.bite, rig.y)) return false;
  // The drill is on it as soon as the rig touches what is drawn.
  return !isHot(turn) && across(turn.side, rig.x) - RIG.halfWidth <= backOf(v.jaws[turn.side]) + HINGE.sticksOut;
}

type Hinge = Extract<Turn, { kind: 'hinge' }>;
/** Whether it burns now. Before that, it glows. */
export const isHot = ({ heat }: Hinge): boolean => heat > 0 && heat <= VISE.hotSeconds;
/** Whether the heat of the hinge gets to the rig. */
const isNearHinge = ({ rig }: Game, v: Vise): boolean => v.turn.kind === 'hinge' && isAtCrack(v.turn.bite, rig.y)
  && across(v.turn.side, rig.x) - RIG.halfWidth < backOf(v.jaws[v.turn.side]) + VISE.heatReach;

/** The teeth have the rig. One bite hurts once. */
function catchRig(g: Game, bite: Bite): void {
  if (bite.caught) return;
  bite.caught = true;
  if (hitRig(g, 'vise', VISE.biteDamage, 0, 0)) g.events.push({ kind: 'bitten' });
}

/** The teeth have slid by one slot. */
function slide(bite: Bite, by: -1 | 1): void {
  bite.gap += by;
  bite.crack += by;
  bite.grind = null;
}

function breakIn(g: Game, v: Vise, side: Side, bite: Bite): void {
  const { action } = g.rig;
  // A charge needs a whole row. Between two slots, the rig would hang in front of the hinge. So the teeth go on, or back, to where the rig is.
  if (bite.grind && isSliding(bite)) {
    const { by } = bite.grind;
    const isAhead = (g.rig.y - (CEILING + (bite.crack + 0.5) * VISE.slotRows)) * by > VISE.slotRows / 2;
    bite.grind = null;
    if (isAhead) slide(bite, by);
  }
  bite.opened = side;
  // It goes on until the hinge stops it.
  if (action.kind === 'charging') action.left = VISE.roomDepth + 1;
  v.turn = { kind: 'hinge', left: VISE.hingeSeconds * (wholeSides(v).length === 1 ? VISE.lastOpen : 1), side, bite, next: between(g, VISE.answerSeconds), last: null, heat: 0 };
  g.events.push({ kind: 'toothBroke', x: tipsOf(v, side), y: slotTop(bite, bite.crack) + 1 });
}

/**
 * What a rig meets that charges with its middle at this place. It breaks `through` the cracked tooth of a jaw that
 * closes. While the jaws rest, their teeth stand back in the wall, and it goes past them.
 */
export function chargeVise(g: Game, v: Vise, x: number, y: number, dir: -1 | 1): 'stop' | 'through' | null {
  const side = sideOf(dir);
  const bite = biteOf(v);
  const { out } = v.jaws[side];
  const ahead = across(side, x) - RIG.halfWidth;
  if (!bite || !isOut(v) || !isWhole(v.jaws[side]) || ahead >= out || y < CEILING) return null;
  const room = roomAt(v, side, y);
  if (room) return ahead > out - room.depth ? null : 'stop';
  if (!breaksAt(v, side, bite, y)) {
    g.events.push({ kind: 'cutStopped', why: 'These teeth hold. Only the orange one breaks' });
    // Or a driver could try every tooth.
    if (v.turn.kind === 'close') catchRig(g, bite);
    return 'stop';
  }
  breakIn(g, v, side, bite);
  return 'through';
}

// ---- What it does next -------------------------------------------------------

/** How fast the rig gets faster or slower with the key for up. */
const climbing = (g: Game): number => RIG.climbAccel * (1 - 0.7 * loadRatio(g));
const braking = (g: Game): number => climbing(g) + RIG.gravity * 0.6;

/** How many rows a rig that hangs still flies or falls in so many seconds, if it has to hang still again at the end. */
function reachBy(g: Game, seconds: number, way: 'engine' | 'fall'): number {
  const [start, stop, top] = way === 'engine' ? [climbing(g), RIG.gravity, climbSpeed(g)] : [RIG.gravity, braking(g), RIG.terminalFall];
  const left = Math.max(0, seconds);
  const fastest = Math.min(top, left / (1 / start + 1 / stop));
  return (fastest ** 2 / 2) * (1 / start + 1 / stop) + fastest * (left - fastest / start - fastest / stop);
}
/** The same for a way up or down. A rig that falls up can fall back at any time, so only the slower one counts for it. */
const reach = (g: Game, seconds: number, isUp: boolean): number =>
  (g.flip.pull < 0 ? Math.min(reachBy(g, seconds, 'engine'), reachBy(g, seconds, 'fall')) : reachBy(g, seconds, isUp ? 'engine' : 'fall'));

/** A rig that hovers goes up and down more slowly than this, in rows a second. */
const HOVER = 1.5;
/** Where the rig can hang still for the first time, and after how many seconds. It goes on as it does until its driver reacts. */
function halt(g: Game): { readonly y: number; readonly seconds: number } {
  const { y, vy } = g.rig;
  if (Math.abs(vy) <= HOVER) return { y, seconds: VISE.reaction };
  const [gains, top, slows] = vy * g.flip.pull > 0 ? [RIG.gravity, RIG.terminalFall, braking(g)] : [climbing(g), climbSpeed(g), RIG.gravity];
  const speed = Math.min(top, Math.abs(vy) + gains * VISE.reaction);
  const far = ((Math.abs(vy) + speed) / 2) * VISE.reaction + speed ** 2 / (2 * slows);
  return { y: clamp(y + Math.sign(vy) * far, CEILING + RIG.halfHeight, FLOOR - RIG.halfHeight), seconds: VISE.reaction + speed / slows };
}
const slotAt = (y: number): number => clamp(Math.floor((y - CEILING) / VISE.slotRows), 0, VISE.slots - 1);

/** About how many seconds from now the teeth of a jaw are at the rig, or null if they do not come so far. `isLeast` is for the least that this can take. */
function arrival(g: Game, v: Vise, side: Side, bite: Bite, signLeft: number, isLeast = false): number | null {
  const jaw = v.jaws[side];
  const to = across(side, g.rig.x) - RIG.halfWidth;
  if (!isWhole(jaw) || to >= goalOf(v, side, bite)) return null;
  const tiles = tilesTo(side, bite, to);
  return signLeft + tiles / (VISE.speed * haste(g, v)) + (isLeast ? 0 : stopsWithin(g, v, bite, tiles) + bite.stop);
}

/** How many tiles this jaw still has to go until it is so far out. That is by the way of the first jaw, which both of them go by. */
const tilesTo = (side: Side, { first, lag, way }: Bite, to: number): number => Math.max(0, to - VISE.rest + (side === first ? 0 : lag) - way);
const tilesToRig = (g: Game, side: Side, bite: Bite): number => tilesTo(side, bite, across(side, g.rig.x) - RIG.halfWidth);
/** About how many seconds the jaws stand still within so many tiles from now, without the stop that they are in. */
function stopsWithin(g: Game, v: Vise, { crank, way, grind }: Bite, tiles: number): number {
  const stops = tiles > crank ? Math.ceil((tiles - crank) / middleOf(VISE.crankTiles)) : 0;
  return (stops * middleOf(VISE.crankStop)) / haste(g, v) + (grind && way + tiles > grind.at ? grind.left : 0);
}

/** How long the jaws wait when the orange light comes on late. After that, a driver in the gap has had the time that `lateSeconds` says. */
function waitAtLight(g: Game, v: Vise, bite: Bite): number {
  const { crack, gap } = bite;
  // The rig is there as soon as all of it is in the slot.
  const rows = Math.abs(crack - gap) * VISE.slotRows - VISE.slotRows / 2 + RIG.halfHeight + SPARE;
  let flight = 0;
  while (reach(g, flight, crack < gap) < rows) flight += 0.05;
  // The jaw without the cracked tooth often gets there first, and it bites in the orange row too.
  const tiles = Math.min(...wholeSides(v).map((side) => tilesToRig(g, side, bite)));
  return Math.max(VISE.lateStop, VISE.lateSeconds + flight - tiles / (VISE.speed * haste(g, v)) - stopsWithin(g, v, bite, tiles));
}

const middleOf = ([least, most]: readonly [number, number]): number => (least + most) / 2;
const between = (g: Game, [least, most]: readonly [number, number]): number => least + g.rng() * (most - least);

/** The place for which everything in a bite is timed. A rig close to the wall of a jaw is behind its teeth before that. */
const placeOf = (g: Game, v: Vise, first: Side): number => {
  const far = across(first, g.rig.x);
  return across(first, wholeSides(v).length === 1 ? Math.max(VISE.leastWay, far) : clamp(far, VISE.leastWay, WORLD.width - VISE.leastWay));
};

/** How far a jaw comes. The last one goes up to the other wall, or a rig there would be safe. */
const goalOf = (v: Vise, side: Side, { meet }: Bite): number => (wholeSides(v).length === 1 ? WORLD.width : across(side, meet));

/** Picks the jaw that goes first. It is never the same one more than twice in a row. */
function leader(g: Game, v: Vise): Side {
  const whole = wholeSides(v);
  const [only] = whole;
  if (whole.length === 1 && only !== undefined) return only;
  const side: Side = v.led.times >= 2 ? otherOf(v.led.side) : g.rng() < 0.5 ? 0 : 1;
  v.led = { side, times: side === v.led.side ? v.led.times + 1 : 1 };
  return side;
}

const SLOTS: readonly number[] = Array.from({ length: VISE.slots }, (_, slot) => slot);

/** Nobody flies as exactly as `reach` says, so there are always some rows to spare. */
const SPARE = 0.15;

/** Slots that the rig can reach before the teeth are there, and no further away than this. */
function slotsNear(g: Game, comes: number, farthest: number): readonly number[] {
  const from = halt(g);
  return SLOTS.filter((slot) => {
    const middle = CEILING + (slot + 0.5) * VISE.slotRows;
    const rows = middle - from.y;
    // The teeth pull the rig in from the edge of a slot, so it only has to get a bit further than that.
    return Math.abs(middle - g.rig.y) <= farthest && Math.abs(rows) - VISE.slotRows / 2 + 0.25 + SPARE <= reach(g, comes - from.seconds, rows < 0);
  });
}

/**
 * Whether the rig can get out of the way of a tooth in this row, between this ceiling and this floor, before it flies.
 * A full bay makes the rig too slow to climb over one from the floor.
 */
function canLeave(g: Game, row: number, top: number, bottom: number): boolean {
  const { y, seconds } = halt(g);
  const clear = RIG.halfHeight + VISE.toothRadius;
  const [up, down] = [y - (row + 0.5 - clear), row + 0.5 + clear - y];
  if (up <= 0 || down <= 0) return true;
  const left = spitWarning(g) - seconds;
  return (y - up - RIG.halfHeight >= top && up + SPARE <= reach(g, left, true)) || (y + down + RIG.halfHeight <= bottom && down + SPARE <= reach(g, left, false));
}
/** Whether the rig can be in the other half of this light before the tooth flies. No jaw bites it there. */
function canChangeHalf(g: Game, row: number, top: number): boolean {
  const { y, seconds } = halt(g);
  const clear = RIG.halfHeight + VISE.toothRadius;
  const [least, most] = row === top ? [row + 0.5 + clear, top + VISE.slotRows - RIG.halfHeight] : [top + RIG.halfHeight, row + 0.5 - clear];
  const left = spitWarning(g) - seconds;
  return y < least ? least - y + SPARE <= reach(g, left, false) : y <= most || y - most + SPARE <= reach(g, left, true);
}
/** How long the row of a tooth shows before it flies. */
const spitWarning = (g: Game): number => Math.max(VISE.minSpit, VISE.spitSeconds * pace(g));

/** No jaw comes so far. */
const NEVER = WORLD.width * 2;
/** A bit further than now. */
const LATER = 0.01;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The teeth slide when the first jaw has come so far. Or null if there is no room for that. */
function grindAt(g: Game, { gap, crack }: Bite, at: number): Bite['grind'] {
  // A full rig may be too slow to go up with the teeth. From the middle of the light, it has to get up by one row at least.
  const isSlow = (by: -1 | 1): boolean => reach(g, VISE.grindSeconds - VISE.reaction, by < 0) < 1.3;
  const ways = ([-1, 1] as const).filter((by) => !isSlow(by) && [gap, crack].every((slot) => slot + by >= 0 && slot + by < VISE.slots));
  const by = ways[Math.floor(g.rng() * ways.length)];
  return by === undefined ? null : { at, by, left: VISE.grindSeconds };
}

function startBite(g: Game, v: Vise): void {
  const { rig } = g;
  const isFirstBite = v.led.times === 0;
  const first = leader(g, v);
  const isLast = wholeSides(v).length === 1;
  const meet = placeOf(g, v, first);
  const lag = isLast ? 0 : Math.max(0, across(first, meet) + VISE.apart - across(otherOf(first), meet));
  const left = Math.max(VISE.minSign, between(g, VISE.signSeconds) / haste(g, v));
  const bite: Mutable<Bite> = { first, meet, gap: 0, cracked: first, crack: 0, shows: 0, guard: null, lag, way: 0, crank: between(g, VISE.crankTiles), stop: 0, grind: null, caught: false, opened: null };

  const comesFrom = (side: Side): number => arrival(g, v, side, bite, left, true) ?? Infinity;
  const comes = Math.min(comesFrom(0), comesFrom(1));
  // The first bite shows a driver how it goes, so everything comes from one side then.
  if (!isLast && !isFirstBite) {
    // For a rig away from the middle, the closer jaw is there first, whichever one sets off first.
    const second: Side = comesFrom(0) > comesFrom(1) ? 0 : 1;
    bite.cracked = g.rng() < VISE.secondChance ? second : otherOf(second);
  }
  const { cracked } = bite;
  const isReady = g.cut.wait <= comes - VISE.reaction;
  const others = slotsNear(g, comes, isReady ? VISE.farthest : VISE.near).filter((slot) => slot !== slotAt(rig.y));
  const roll = (slots: readonly number[]): number => pick(slots, Math.floor(g.rng() * slots.length));
  // A driver who only has to stay where they are would not have to look.
  bite.gap = others.length > 0 ? roll(others) : slotAt(halt(g).y);

  // How far the first jaw has come when the cracked tooth has so many tiles left to the place where the rig is now.
  const wayAt = (tiles: number): number => across(cracked, meet) - VISE.rest + (cracked === first ? 0 : lag) - tiles;
  const isGrinding = isWorn(g, v) && g.rng() < VISE.grindChance;
  if (!isFirstBite) {
    const lit = isLast || g.rng() < VISE.lateChance ? Math.max(LATER, wayAt(between(g, VISE.lateTiles))) : 0;
    v.wasDark = !v.wasDark && g.rng() < VISE.darkChance;
    bite.shows = v.wasDark ? NEVER : lit;
    if (g.rng() < VISE.guardChance) bite.guard = Math.max(0, wayAt(between(g, VISE.guardTiles)));
  }
  // Whoever sees it late starts from the gap.
  const cracks = (bite.shows > 0 ? SLOTS.filter((slot) => Math.abs(slot - bite.gap) <= VISE.lateSlots) : slotsNear(g, comes, VISE.farthest))
    .filter((slot) => slot !== bite.gap);
  bite.crack = cracks.length > 0 ? roll(cracks) : bite.gap === 0 ? 1 : bite.gap - 1;
  if (isGrinding) bite.grind = grindAt(g, bite, Math.max(1, wayAt(between(g, VISE.grindTiles))));
  v.turn = { kind: 'sign', left, bite };
  g.events.push({ kind: 'bossWindup', attack: 'bite' });
}

/**
 * Marks the row for the next tooth. That is the row of the rig, or one close to it. Between two rows there is always
 * room for the rig. While the rig is at a hinge, a tooth flies through the hole, in the upper or the lower half of it.
 * It comes from the other jaw, or from behind the hinge of the last one.
 */
function aimTooth(g: Game, v: Vise): void {
  const { turn } = v;
  const here = clamp(Math.floor(g.rig.y), CEILING, FLOOR - 1);
  const hole = turn.kind === 'hinge' ? slotTop(turn.bite, turn.bite.crack) : null;
  const [top, bottom] = hole === null ? [CEILING, FLOOR] : [hole, hole + VISE.slotRows];
  const isFree = (row: number): boolean => v.shots.every((shot) => Math.abs(shot.row - row) >= 2) && canLeave(g, row, top, bottom);
  const free = Array.from({ length: WORLD.chamberRows }, (_, i) => CEILING + i)
    .filter((row) => row >= top && row < bottom && Math.abs(row - here) <= 4 && isFree(row));
  if (free.length === 0) return;
  // Whoever sinks or climbs all the time would never be where a tooth flies.
  const ahead = Math.floor(g.rig.y + g.rig.vy * spitWarning(g));
  const goal = hole === null && g.rng() < VISE.spitLeads ? ahead : here;
  const row = free.includes(goal) && (hole !== null || g.rng() < VISE.spitAimed) ? goal : pick(free, Math.floor(g.rng() * free.length));
  const whole = wholeSides(v);
  const side = whole.length > 1 && turn.kind === 'hinge' ? otherOf(turn.side) : pick(whole, Math.floor(g.rng() * whole.length));
  const from = turn.kind === 'hinge' && turn.side === side ? across(side, backOf(v.jaws[side])) : tipsOf(v, side);
  v.shots.push({ side, row, x: from, warn: spitWarning(g) });
  g.events.push({ kind: 'bossWindup', attack: 'spit' });
}

/** A tooth through the light that the rig is in, in the same half. The other half stays safe. A rig that is still on its way comes into that one. */
function guardLight(g: Game, v: Vise, bite: Bite): void {
  const lit = [bite.gap, ...(isCrackLit(bite) ? [bite.crack] : [])];
  const top = slotTop(bite, lit.find((slot) => isInSlot(bite, slot, g.rig.y)) ?? bite.gap);
  const isIn = g.rig.y >= top && g.rig.y <= top + VISE.slotRows;
  const half = isIn === g.rig.y < top + 1 ? 0 : 1;
  const rows = [top + half, top + 1 - half] as const;
  // A rig may drive toward the last jaw, and then the tooth is there as soon as it flies. So it waits until the driver has a way out.
  const row = wholeSides(v).length === 1 ? rows.find((at) => canChangeHalf(g, at, top)) : canLeave(g, rows[0], top, top + VISE.slotRows) ? rows[0] : rows[1];
  if (row === undefined) return;
  bite.guard = g.rng() < VISE.guardAgain ? bite.way + between(g, VISE.guardGap) : null;
  v.shots.push({ side: bite.cracked, row, x: tipsOf(v, bite.cracked), warn: spitWarning(g) });
  g.events.push({ kind: 'bossWindup', attack: 'spit' });
}

const spit = (g: Game, v: Vise): void => { v.volley = { left: Math.floor(between(g, VISE.spitCount)), next: 0 }; };

const PLANS: readonly (readonly [chance: number, plan: readonly Move[]])[] = [
  [0.25, ['spit', 'bite']], [0.1, ['bite']], [0.45, ['spit', 'bite', 'again']], [0.2, ['bite', 'burst']],
];
function makePlan(g: Game): Move[] {
  let roll = g.rng();
  for (const [chance, plan] of PLANS) {
    roll -= chance;
    if (roll < 0) return [...plan];
  }
  return ['spit', 'bite'];
}

const restFor = (g: Game, share: number): number => between(g, VISE.restSeconds) * pace(g) * share;

function nextTurn(g: Game, v: Vise): void {
  // A rig in the shaft above is out of reach.
  if (!isInArena(g)) { v.turn = { kind: 'rest', left: 0.3 }; return; }
  if (v.plan.length === 0) v.plan = makePlan(g);
  const move = v.plan.shift();
  switch (move) {
    case 'spit':
    case 'burst':
      spit(g, v);
      v.turn = { kind: 'spit' };
      return;
    case 'bite':
    case 'again':
      startBite(g, v);
      return;
    case undefined: return;
    default: {
      const _exhaustive: never = move;
      return _exhaustive;
    }
  }
}

// ---- Each step ---------------------------------------------------------------

/** Teeth that stand still are only a wall, also those of the second jaw until it sets off. */
const isMoving = (v: Vise, side: Side, bite: Bite): boolean => v.turn.kind === 'close' && v.jaws[side].out > VISE.rest && bite.stop <= 0 && !isSliding(bite) && !isHeld(v, bite);

/** Keeps the rig out of a jaw. One that closes hurts it, unless the rig is in the gap. */
function meetJaw(g: Game, v: Vise, side: Side, bite: Bite): void {
  const { rig } = g;
  const { out } = v.jaws[side];
  const to = across(side, rig.x);
  if (to - RIG.halfWidth >= out || rig.y + RIG.halfHeight <= CEILING + 0.01) return;
  // The rig hangs in its shaft with its wheels in the chamber. The jaw goes by under it.
  if (rig.y - RIG.halfHeight < CEILING - 0.01) {
    Object.assign(rig, { y: CEILING - RIG.halfHeight, vy: Math.min(0, rig.vy) });
    return;
  }
  // The teeth come at least as fast as the charge, so they can be the ones that arrive.
  const { action } = rig;
  if (action.kind === 'charging' && action.dir !== 0 && sideOf(action.dir) === side && breaksAt(v, side, bite, rig.y)) breakIn(g, v, side, bite);
  const room = roomAt(v, side, rig.y);
  if (!room) {
    if (isMoving(v, side, bite)) catchRig(g, bite);
    // A dig is not possible in here, so only a charge can go on.
    if (rig.action.kind !== 'free') rig.action = { kind: 'free' };
    // At the other wall there is no room in front of the teeth. They hold the rig there until they have thrown it into the gap.
    Object.assign(rig, { x: clamp(across(side, out + RIG.halfWidth), RIG.halfWidth, WORLD.width - RIG.halfWidth), vx: 0 });
    return;
  }
  const lowest = room.top + VISE.slotRows - RIG.halfHeight;
  const highest = room.top + RIG.halfHeight;
  if (rig.y > lowest || rig.y < highest) {
    Object.assign(rig, { y: clamp(rig.y, highest, lowest), vy: 0 });
    endFall(rig);
  }
  const back = out - room.depth + RIG.halfWidth;
  if (to < back) Object.assign(rig, { x: across(side, back), vx: 0 });
}

/** The teeth throw a rig that they caught into the gap. */
function throwRig(g: Game, bite: Bite, dt: number): void {
  const { rig } = g;
  if (!bite.caught || isInGap(bite, rig.y)) return;
  Object.assign(rig, { y: approach(rig.y, slotTop(bite, bite.gap) + VISE.slotRows / 2, VISE.throwSpeed * dt), vy: 0 });
  endFall(rig);
}

/** The last jaw comes for the rig wherever it goes, so what is still to come waits for the rig too. Or it would all be over before the jaw is at the far wall. */
function followRig(g: Game, v: Vise, bite: Bite): void {
  const meet = placeOf(g, v, bite.first);
  const further = across(bite.first, meet) - across(bite.first, bite.meet);
  bite.meet = meet;
  if (!isCrackLit(bite) && bite.shows < NEVER) bite.shows = Math.max(bite.way + LATER, bite.shows + further);
  if (bite.guard !== null) bite.guard += further;
  if (bite.grind && !isSliding(bite)) bite.grind.at += further;
}

/** The last jaw does not stop on the way until it is close, or a rig at the far wall would get much more time than any other. */
const isFar = (v: Vise, { first, meet }: Bite): boolean => wholeSides(v).length === 1 && across(first, meet) - v.jaws[first].out > VISE.nonStop;

function stepClose(g: Game, v: Vise, bite: Bite, dt: number): void {
  if (wholeSides(v).length === 1) followRig(g, v, bite);
  const { grind, guard } = bite;
  const lead = v.jaws[bite.first];
  // Not right before the teeth slide, or the rig would have to go through its row with them.
  // And one at a time, or both halves of the light could be dangerous at once. A light that has just come on is enough to look at, too.
  if (guard !== null && bite.way >= guard && v.shots.length === 0 && !isNewLight(bite)) {
    if (grind && grind.at - bite.way < VISE.guardFree) bite.guard = null;
    else guardLight(g, v, bite);
  }
  if (isHeld(v, bite)) return;
  // A light that has just come on has its time first.
  if (grind && bite.way >= grind.at && !isNewLight(bite)) {
    if (grind.left === VISE.grindSeconds) g.events.push({ kind: 'bossWindup', attack: 'grind' });
    grind.left -= dt;
    if (grind.left <= 0) {
      slide(bite, grind.by);
      Object.assign(bite, { crank: VISE.grindCrank, stop: 0 });
      // Whoever drives away from the last jaw meanwhile has all the time to see where the light is now. So the teeth slide again once they are close.
      const far = across(bite.first, bite.meet) - lead.out;
      if (wholeSides(v).length === 1 && far > VISE.grindAgain) bite.grind = grindAt(g, bite, bite.way + far - between(g, VISE.grindTiles));
    }
    return;
  }
  if (bite.stop > 0) { bite.stop = Math.max(0, bite.stop - dt); return; }
  // The last jaw shows its cracked tooth only to a rig in the white light. Without that, nobody would have to look for it.
  // And not once its teeth are at the rig, because then nobody gets there.
  const isHidden = wholeSides(v).length === 1 && !isCrackLit(bite) && (!isInGap(bite, g.rig.y) || tilesToRig(g, bite.first, bite) < 1);
  const wasLit = isCrackLit(bite);
  const step = Math.min(bite.crank, VISE.speed * haste(g, v) * dt);
  bite.way += step;
  if (isHidden) {
    // Whoever gets there too late waits for the next bite. Otherwise, it would be best to stay out of the light until the teeth are close.
    const left = tilesTo(bite.first, bite, across(bite.first, bite.meet));
    bite.shows = left < VISE.lateTiles[0] - 1 ? NEVER : Math.max(bite.shows, bite.way + LATER);
  }
  // The teeth are at a rig close to their wall long before the jaws meet, so it sees the light sooner.
  else if (bite.shows < NEVER && tilesTo(bite.cracked, bite, across(bite.cracked, g.rig.x)) <= VISE.lateTiles[0]) bite.shows = Math.min(bite.shows, bite.way);
  bite.crank -= step;
  if (bite.crank <= 0) Object.assign(bite, { crank: between(g, VISE.crankTiles), stop: isFar(v, bite) ? 0 : between(g, VISE.crankStop) / haste(g, v) });
  const outs = wholeSides(v).map((side) => {
    const goal = goalOf(v, side, bite);
    v.jaws[side].out = clamp(VISE.rest + bite.way - (side === bite.first ? 0 : bite.lag), VISE.rest, goal);
    return v.jaws[side].out >= goal;
  });
  if (!wasLit && isCrackLit(bite)) {
    // The next stop is not right behind this one, or the light would look new again.
    Object.assign(bite, { stop: waitAtLight(g, v, bite), crank: Math.max(bite.crank, 2 * NEW) });
    g.events.push({ kind: 'toothCracked', x: tipsOf(v, bite.cracked), y: slotTop(bite, bite.crack) + 1 });
  }
  if (outs.includes(false)) return;
  v.turn = { kind: 'shut', left: VISE.shutSeconds, bite };
  g.events.push({ kind: 'jawsShut', x: across(bite.first, lead.out), y: slotTop(bite, bite.gap) + 1 });
}

function openUp(g: Game, v: Vise, bite: Bite): void {
  v.turn = { kind: 'part', bite };
  if (v.plan[0] !== 'burst') return;
  v.plan.shift();
  spit(g, v);
}

function stepTurn(g: Game, v: Vise, dt: number): void {
  const { turn } = v;
  switch (turn.kind) {
    case 'wake':
    case 'rest':
      turn.left -= dt;
      if (turn.left <= 0) nextTurn(g, v);
      return;
    case 'spit':
      if (v.shots.length === 0 && v.volley.left === 0) v.turn = { kind: 'rest', left: restFor(g, 0.4) };
      return;
    case 'sign':
      turn.left -= dt;
      if (turn.left <= 0) v.turn = { kind: 'close', bite: turn.bite };
      return;
    case 'close': stepClose(g, v, turn.bite, dt); return;
    case 'shut':
      turn.left -= dt;
      if (turn.left <= 0) openUp(g, v, turn.bite);
      return;
    case 'hinge':
      turn.left -= dt;
      turn.heat = Math.max(0, turn.heat - dt);
      turn.next -= dt;
      // One thing at a time: it waits until the last tooth is gone.
      if (turn.next <= 0 && v.shots.length === 0 && turn.left > VISE.heatSign + VISE.trembleSeconds) {
        turn.next = between(g, VISE.answerEvery);
        turn.last = g.rng() < (turn.last === null ? VISE.firstHeat : turn.last === 'heat' ? 1 - VISE.otherAnswer : VISE.otherAnswer) ? 'heat' : 'tooth';
        if (turn.last === 'heat') {
          turn.heat = VISE.heatSign + VISE.hotSeconds;
          g.events.push({ kind: 'bossWindup', attack: 'heat' });
        } else aimTooth(g, v);
      }
      if (turn.left > 0) return;
      if (v.plan[0] === 'again') v.plan.shift();
      if (g.rng() < VISE.replyChance) v.plan.unshift('again');
      openUp(g, v, turn.bite);
      return;
    case 'part':
      for (const jaw of v.jaws) jaw.out = Math.max(VISE.rest, jaw.out - VISE.openSpeed * dt);
      if (v.jaws.some(({ out }) => out > VISE.rest)) return;
      // The teeth of a volley have to be gone before the next light.
      if (v.shots.length > 0 || v.volley.left > 0) { v.turn = { kind: 'spit' }; return; }
      if (v.plan[0] === 'again') nextTurn(g, v);
      else v.turn = { kind: 'rest', left: restFor(g, 1) };
      return;
    default: {
      const _exhaustive: never = turn;
      return _exhaustive;
    }
  }
}

/** Whether the rig has broken into this jaw. */
const isAtOwnHinge = ({ turn }: Vise, side: Side): boolean => turn.kind === 'hinge' && turn.side === side;

function stepShots(g: Game, v: Vise, dt: number): void {
  const { volley } = v;
  if (volley.left > 0) {
    volley.next -= dt;
    if (volley.next <= 0) {
      Object.assign(volley, { left: volley.left - 1, next: VISE.spitEvery * pace(g) });
      aimTooth(g, v);
    }
  }
  v.shots = v.shots.filter((shot) => {
    if (shot.warn > 0) {
      shot.warn -= dt;
      // The jaw may have come closer since the sign.
      if (shot.warn <= 0) shot.x = across(shot.side, Math.max(across(shot.side, shot.x), isAtOwnHinge(v, shot.side) ? 0 : v.jaws[shot.side].out));
      if (shot.warn <= 0) g.events.push({ kind: 'toothSpat', x: shot.x, y: shot.row + 0.5 });
      return true;
    }
    const dir = shot.side === 0 ? 1 : -1;
    shot.x += dir * VISE.spitSpeed * dt;
    if (touches(g, shot.x, shot.row + 0.5, VISE.toothRadius)) {
      if (hitRig(g, 'tooth', VISE.spitDamage, dir * 5, -3)) {
        if (v.turn.kind === 'hinge') v.turn.left = 0;
        else if (g.cut.wait < VISE.jamSeconds) {
          g.cut.wait = VISE.jamSeconds;
          g.events.push({ kind: 'cutStopped', why: 'Short cut is jammed' });
        }
      }
      return false;
    }
    // The other jaw stops it. One that flies into the hole gets as far as the hinge.
    const to = otherOf(shot.side);
    const depth = isAtOwnHinge(v, to) ? roomDepth(v.jaws[to]) : 0;
    if (isOut(v) && isWhole(v.jaws[to]) && across(to, shot.x) < v.jaws[to].out - depth) return false;
    return shot.x > 0 && shot.x < WORLD.width;
  });
}

export function stepVise(g: Game, v: Vise, dt: number): void {
  if (v.mode === 'asleep') {
    if (!isInArena(g)) return;
    v.mode = 'fighting';
    if (v.turn.kind === 'wake' && g.radioLog.includes('wake')) v.turn.left = Math.min(v.turn.left, VISE.againSeconds);
    return;
  }
  if (hasLeft(g)) {
    Object.assign(v, { ...createVise(g.bossNumber, g.bossKinds), saidHalf: v.saidHalf });
    return;
  }
  stepTurn(g, v, dt);
  stepShots(g, v, dt);
  const bite = biteOf(v);
  if (!bite || !isOut(v)) return;
  throwRig(g, bite, dt);
  for (const side of wholeSides(v)) meetJaw(g, v, side, bite);

  const { turn } = v;
  if (turn.kind !== 'hinge') return;
  // It throws the rig out, so a driver who holds on gets less out of it than one who backs away.
  if (isHot(turn) && isNearHinge(g, v) && hitRig(g, 'hinge', VISE.heatDamage, (turn.side === 0 ? 1 : -1) * VISE.heatPush, -2)) turn.left = 0;
  if (!isAtHinge(g, v)) return;
  const hinge = hingeOf(v);
  hurtJaw(g, v, turn.side, VISE.drillDamagePerSecond * partValue(g, 'drill') * dt);
  if (hinge && g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: turn.side === 0 ? hinge.right : hinge.left, y: g.rig.y });
}

/** What of it can still hit the rig. */
export function viseDangers(g: Game, v: Vise): readonly Danger[] {
  const { rig } = g;
  const { turn } = v;
  const dangers: Danger[] = [];
  for (const shot of v.shots) {
    const ahead = (rig.x - shot.x) * (shot.side === 0 ? 1 : -1);
    if (ahead < -0.7) continue;
    const soon = Math.max(0, shot.warn) + Math.max(0, ahead) / VISE.spitSpeed;
    const past = Math.max(0, Math.abs(shot.row + 0.5 - rig.y) - RIG.halfHeight - VISE.toothRadius);
    // What it cannot reach in time cannot hit it.
    if (past <= 6 * soon) dangers.push({ x: shot.x, y: shot.row + 0.5, soon: soon + past / 2, what: shot });
  }
  if (turn.kind === 'hinge' && turn.heat > 0) {
    const hinge = hingeOf(v);
    if (hinge) dangers.push({ x: (hinge.left + hinge.right) / 2, y: hinge.top + VISE.slotRows / 2, soon: Math.max(0, turn.heat - VISE.hotSeconds), what: turn });
  }
  if ((turn.kind !== 'sign' && turn.kind !== 'close') || turn.bite.caught) return dangers;
  for (const side of wholeSides(v)) {
    const soon = arrival(g, v, side, turn.bite, turn.kind === 'sign' ? turn.left : 0);
    const isPast = across(side, rig.x) + RIG.halfWidth < v.jaws[side].out;
    if (soon !== null && !isPast) dangers.push({ x: tipsOf(v, side), y: rig.y, soon, what: v.jaws[side] });
  }
  return dangers;
}
