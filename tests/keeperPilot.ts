import { RIG, WORLD } from '../src/config';
import { PART_IDS } from '../src/data/parts';
import { CEILING, FLOOR, isInArena } from '../src/sim/arena';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { KEEPER, keeperHealth, LANE, PAST_MIDDLE, type Attack, type Keeper } from '../src/sim/keeper';
import { climbSpeed, driveSpeed } from '../src/sim/rig';
import { createGame, maxFuel, maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { DT, keeperOf, rollOn } from './helpers';
import { fallBack, giveFlip, landSoftly, turnOver, type Turns } from './turned';

/** How a simulated driver goes about the fight. */
export interface Style {
  /** Seconds until they see what has changed, and by how much that varies from one sign to the next. */
  readonly reaction: number;
  readonly varies: number;
  /**
   * What they do about a sign while they are over the Keeper: what it asks for, straight up and wait whatever
   * it is, off to the nearest side whatever it is, a hop when any spine glows and nothing else, a step over the edge
   * whatever it is unless it jumps, only a step into the lane without dust from their place at the edge of its back, or
   * nothing at all.
   */
  readonly answer: 'fitting' | 'up' | 'side' | 'hop' | 'step' | 'edge' | 'none';
  /** How often they miss a sign completely. */
  readonly slips: number;
  /** A sign that means nothing to them. */
  readonly ignores?: 'spines' | 'half' | 'crouch' | 'dust';
  readonly hop?: {
    /** How far up, in tiles. */
    readonly height: number;
    /** They hold the key for so many seconds, and do not wait until the spines are in. */
    readonly seconds?: number;
    /** They lure the Keeper to the wall first, and stand in the corner. */
    readonly isAtWall?: true;
  };
  /** How far past the edge of its back they hang, and how high above it. */
  readonly step?: { readonly aside: number; readonly up: number; readonly isAtWall?: true };
  /** They answer these signs with Short cut while it is ready: off to the nearest side, or over the back to the far one. */
  readonly cuts?: { readonly way: 'out' | 'over'; readonly at: readonly ('spines' | 'half' | 'crouch' | 'dust')[] };
  /** Turns gravity over at these times, and hangs over its back until the rig falls down again. It helps against what comes out of its back. The driver has the move then. */
  readonly turns?: Turns;
  /** What they bring, and use as soon as it helps. */
  readonly items?: { readonly foam: number; readonly cap: number; readonly breach: number };
}

export const STYLES = {
  careful: { reaction: 0.3, varies: 0.08, answer: 'fitting', slips: 0.05 },
  quick: { reaction: 0.2, varies: 0.05, answer: 'fitting', slips: 0.02 },
  /** The way that beat it before it had more than spines. */
  hopper: { reaction: 0.3, varies: 0.08, answer: 'up', slips: 0.05 },
  /** One answer that is right for each sign, but costs time, and the Keeper attacks a rig beside it too. */
  leaver: { reaction: 0.3, varies: 0.08, answer: 'side', slips: 0.05 },
  /** Up when the spines glow, down when they are in, and nothing about crouches and dust. */
  lowHop: { reaction: 0.3, varies: 0.08, answer: 'hop', slips: 0.05, hop: { height: 0.5 } },
  highHop: { reaction: 0.3, varies: 0.08, answer: 'hop', slips: 0.05, hop: { height: 2.4 } },
  /** Drills on through all spines, as far out as they can stand. */
  edge: { reaction: 0.3, varies: 0.08, answer: 'edge', slips: 0.05 },
  careless: { reaction: 0.3, varies: 0, answer: 'none', slips: 0 },
} as const satisfies Record<string, Style>;

/** What practice gives, and what a driver who prepares brings to a run. */
export const PRACTICE_ITEMS = { foam: 3, cap: 5, breach: 2 } as const;

/** What the screen shows of the Keeper. Three of its attacks begin with the same look. */
type Sign =
  | { readonly kind: 'none' | 'shake' | 'spines' | 'crouch' | 'jump' | 'leap' }
  | { readonly kind: 'half'; readonly side: -1 | 1 };

interface Moving { readonly x: number; readonly y: number; readonly vx: number; readonly vy: number; readonly gravity: number; readonly halfX: number; readonly halfY: number }
/** The screen at one moment. */
interface View { readonly at: number; readonly attack: number; readonly sign: Sign; /** The lane where no dust falls, from -1 to 1, while it falls in the others. */ readonly free: number | null; readonly x: number; readonly y: number; readonly things: readonly Moving[] }

function readSign(attack: Attack): Sign {
  switch (attack.kind) {
    case 'stalk': return { kind: 'none' };
    case 'slam': return { kind: 'jump' };
    case 'leap': return { kind: 'leap' };
    case 'spines': return attack.side ? { kind: 'half', side: attack.side } : { kind: 'spines' };
    case 'windup':
      if (attack.next === 'spines') return attack.side ? { kind: 'half', side: attack.side } : { kind: 'spines' };
      if (attack.next === 'leap') return { kind: 'crouch' };
      return { kind: attack.next === 'rubble' ? 'none' : 'shake' };
  }
}

function freeLane(k: Keeper): number | null {
  if (k.attack.kind === 'windup' && k.attack.next === 'rubble') return k.attack.free;
  const taken = k.rocks.filter(({ dusty }) => dusty).map(({ x }) => Math.round((x - k.x) / LANE));
  return taken.length === 0 ? null : [0, -1, 1].find((lane) => !taken.includes(lane)) ?? null;
}

function lookAt(g: Game, at: number): View {
  const k = keeperOf(g);
  return {
    at, attack: k.attacksMade, sign: readSign(k.attack), free: freeLane(k), x: k.x, y: k.y,
    things: [
      ...k.shards.map(({ x, y, vx, vy }) => ({ x, y, vx, vy, gravity: 0, halfX: 0.16, halfY: 0.16 })),
      ...k.waves.map(({ x, dir }) => ({ x, y: FLOOR - 0.35, vx: dir * 9, vy: 0, gravity: 0, halfX: 0.3, halfY: 0.3 })),
      // Nobody knows when a rock comes loose, so it counts as falling.
      ...k.rocks.map(({ x, y, vy }) => ({ x, y, vx: 0, vy, gravity: 18, halfX: 0.35, halfY: 0.35 })),
    ],
  };
}

export interface Fight {
  readonly won: boolean;
  readonly lost: boolean;
  readonly seconds: number;
  /** How often something hit the rig, by the damage it does. */
  readonly hits: Readonly<Record<number, number>>;
  readonly hull: number;
  /** What is left of the Keeper. */
  readonly left: number;
}

/**
 * A rig with parts of one tier, counted from 0, that comes out of its shaft into the chamber. Its shield has tier 5
 * whatever the rest has, because the numbers of the bosses are for that one.
 */
export function enterKeeper(seed: number, tier: number, bossNumber = 0): Game {
  const g = rollOn(createGame(seed, undefined, bossNumber));
  for (const part of PART_IDS) g.upgrades[part] = part === 'cooling' ? 4 : tier;
  const x = 5 + ((seed * 7) % 30);
  for (let y = CEILING - 14; y < CEILING; y++) setCell(g.world, x, y, CELL.empty);
  Object.assign(g.rig, { x: x + 0.5, y: CEILING - 1, hull: maxHull(g), fuel: maxFuel(g), grounded: false });
  g.rng.state = seed * 7919;
  return g;
}

/** How far from the middle a rig is safe from the spines on the other half. */
const HALF = PAST_MIDDLE + RIG.halfWidth;
/** Half the width of the back, and how close to it the side of the Keeper hurts. */
const BACK = KEEPER.halfWidth;
/** How far a driver stays away from what flies, on top of what they have to. */
const MARGIN = 0.1;
/** How far ahead they think about where a thing that flies will be. */
const AHEAD = 0.55;

/** The keys that bring the rig to a place in the air. */
export function toward({ rig, flip: { pull } }: Game, x: number, y: number, near = 0.12): Partial<Controls> {
  const gap = x - rig.x - (Math.sign(rig.vx) * rig.vx ** 2) / (2 * (rig.grounded ? RIG.friction : RIG.airAccel));
  // A rig that falls up needs its engine to get down.
  return { left: gap < -near, right: gap > near, up: rig.y * pull + rig.vy * pull * 0.18 > y * pull };
}

/** Seconds until something hits the rig if the driver holds these keys, or infinity if nothing does soon. */
function hitIn(g: Game, view: View, now: number, keys: Partial<Controls>): { readonly hit: number; readonly x: number; readonly y: number } {
  const { rig, flip: { pull } } = g;
  let { x, y, vx, vy } = rig;
  const [speed, climb, dt] = [driveSpeed(g), climbSpeed(g), 1 / 40];
  const steer = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  const back = view.y - KEEPER.halfHeight;
  const late = now - view.at;
  for (let t = dt; t <= AHEAD; t += dt) {
    const accel = (rig.grounded ? RIG.groundAccel : RIG.airAccel) * dt;
    vx = steer !== 0 ? vx + Math.max(-accel, Math.min(accel, steer * speed - vx)) : vx * (1 - 3 * dt);
    const sinks = vy * pull;
    vy = pull * (keys.up ? Math.max(-climb, sinks - (RIG.climbAccel + (sinks > 0 ? RIG.gravity * 0.6 : 0)) * dt) : Math.min(RIG.terminalFall, sinks + RIG.gravity * dt));
    x = Math.max(RIG.halfWidth, Math.min(WORLD.width - RIG.halfWidth, x + vx * dt));
    const feet = y + RIG.halfHeight;
    y = Math.max(CEILING + RIG.halfHeight, y + vy * dt);
    const isOver = Math.abs(x - view.x) < BACK && feet <= back + 0.3;
    if (isOver && y + RIG.halfHeight > back) { y = back - RIG.halfHeight; vy = 0; }
    if (y + RIG.halfHeight > FLOOR) { y = FLOOR - RIG.halfHeight; vy = 0; }
    for (const it of view.things) {
      const s = t + late;
      const fall = it.gravity > 0 ? Math.min(13 * s, it.vy * s + (it.gravity * s ** 2) / 2) : it.vy * s;
      if (Math.abs(it.x + it.vx * s - x) < RIG.halfWidth + it.halfX + MARGIN && Math.abs(it.y + fall - y) < RIG.halfHeight + it.halfY + MARGIN) return { hit: t, x, y };
    }
    const isBeside = Math.abs(x - view.x) < BACK + RIG.halfWidth && y + RIG.halfHeight > back + 0.35 && y - RIG.halfHeight < view.y + KEEPER.halfHeight;
    if (isBeside) return { hit: t, x, y };
  }
  return { hit: Infinity, x, y };
}

const KEYS: readonly Partial<Controls>[] = [{}, { up: true }, { left: true }, { right: true }, { left: true, up: true }, { right: true, up: true }];

/** Holds other keys for a moment if something that flies would hit the rig. */
function dodge(g: Game, view: View, now: number, keys: Partial<Controls>, to: { readonly x: number; readonly y: number }): Partial<Controls> {
  if (hitIn(g, view, now, keys).hit === Infinity) return keys;
  let best = { keys, hit: -1, far: Infinity };
  for (const other of KEYS) {
    const { hit, x, y } = hitIn(g, view, now, other);
    const far = Math.hypot(x - to.x, y - to.y);
    if (hit > best.hit || (hit === best.hit && far < best.far)) best = { keys: other, hit, far };
  }
  return best.keys;
}

/** What a driver keeps in mind from one moment to the next. */
interface Memory { corner: -1 | 1 | null; isInCorner: boolean; edge: -1 | 1 | null; hopped: number; upUntil: number; cut: number }

const isIgnored = ({ ignores }: Style, { kind }: Sign): boolean => ignores === kind || (ignores === 'crouch' && kind === 'leap');

/** What the driver does about what they see. */
function plan(g: Game, style: Style, view: View, now: number, slips: boolean, memory: Memory): Partial<Controls> {
  const { rig } = g;
  if (!isInArena(g)) return {};
  const back = view.y - KEEPER.halfHeight;
  const feet = rig.y + RIG.halfHeight;
  const dx = rig.x - view.x;
  const outward = dx < 0 ? -1 : 1;
  const isOver = rig.onBoss || (Math.abs(dx) < BACK + 0.2 && feet <= back + 0.35);
  const sign: Sign = slips || isIgnored(style, view.sign) ? { kind: 'none' } : view.sign;
  const go = (x: number, y: number, isFree = false): Partial<Controls> => {
    const to = { x: Math.max(1, Math.min(WORLD.width - 1, x)), y };
    const keys = toward(g, to.x, to.y);
    return isFree ? keys : dodge(g, view, now, keys, to);
  };
  /** Where to be over the back: this far from the middle, or as near to that as falling rocks allow. */
  const free = slips || style.answer === 'none' || style.answer === 'hop' || style.answer === 'step' || style.ignores === 'dust' ? null : view.free;
  const over = (at: number): number => (free === null ? at : Math.max((free - 0.35) * LANE, Math.min((free + 0.35) * LANE, at)));
  const hover = (): Partial<Controls> => go(view.x + over(0), back - 2);
  /** Onto its back, this far from the middle, and drill. */
  const land = (wish: number): Partial<Controls> => {
    const at = over(wish);
    // The sides of the Keeper hurt, so the way there leads over the top.
    if (!isOver && feet > back - 0.2) return go(view.x + outward * Math.max(BACK + 1.2, Math.min(Math.abs(dx), BACK + 3)), back - 1.5);
    if (!isOver) return go(view.x + at, back - 1.2);
    if (!rig.onBoss) return { ...go(view.x + at, FLOOR), down: true };
    const keys = toward(g, view.x + at, FLOOR, 0.25);
    return { ...keys, up: false, down: true };
  };
  const aside = (): Partial<Controls> => {
    const room = outward < 0 ? view.x : WORLD.width - view.x;
    const side = room > BACK + 3 ? outward : -outward;
    return go(view.x + side * (BACK + 2.2), Math.min(FLOOR - 3, rig.y));
  };
  /** Waits in the corner until the Keeper comes, and then has nothing more to say. */
  const lure = (): Partial<Controls> | null => {
    if (memory.isInCorner) return null;
    const corner = memory.corner ??= rig.x < WORLD.width / 2 ? -1 : 1;
    memory.isInCorner = (corner < 0 ? view.x : WORLD.width - view.x) < KEEPER.halfWidth + 1.2;
    return go(corner < 0 ? 1 : WORLD.width - 1, FLOOR - 5.5);
  };
  /** Keeps going around, so that nothing that aims at the rig hits it. */
  const roam = (): Partial<Controls> => {
    const way = Math.abs(rig.vx) > 1 ? Math.sign(rig.vx) : outward;
    const wall = way < 0 ? rig.x : WORLD.width - rig.x;
    const to = wall < 2.5 ? -way : way;
    // Not through the Keeper.
    const isBlocked = to !== outward && Math.abs(dx) < BACK + 3.5;
    return go(rig.x + (isBlocked && wall >= 2.5 ? outward : to) * 5, isBlocked || isOver ? back - 3 : FLOOR - 3.5);
  };

  if (style.answer === 'none') return land(0);
  if (style.answer === 'edge') return land(outward * 1.9);
  if (style.answer === 'step' && style.step) {
    const { aside: past, up, isAtWall } = style.step;
    const wait = isAtWall ? lure() : null;
    if (wait) return wait;
    const isClose = rig.onBoss || (Math.abs(dx) < BACK + 0.1 && feet <= back + 0.35);
    const edge = memory.edge = isClose || memory.edge === null ? outward : memory.edge;
    const isCalm = sign.kind === 'crouch' || sign.kind === 'leap' || (sign.kind === 'none' && (slips || view.free === null));
    const at = (x: number, y: number): Partial<Controls> => toward(g, Math.max(RIG.halfWidth, Math.min(WORLD.width - RIG.halfWidth, view.x + edge * x)), y - RIG.halfHeight);
    if (!isCalm) return at(BACK + past, back - up);
    // Back over the edge, and not into its side.
    if (!isClose) return feet > back - 0.05 ? at(Math.max(BACK + 0.5, Math.min(Math.abs(dx), BACK + 3)), back - 0.64) : at(1.9, back - 0.34);
    return { ...at(1.9, FLOOR), up: false, down: true };
  }
  if (style.answer === 'hop' && style.hop) {
    const { height, seconds, isAtWall } = style.hop;
    const wait = isAtWall ? lure() : null;
    if (wait) return wait;
    const isGlowing = sign.kind === 'spines' || sign.kind === 'half';
    if (!isOver) return land(0);
    if (seconds !== undefined && isGlowing && memory.hopped !== view.attack) Object.assign(memory, { hopped: view.attack, upUntil: now + seconds });
    if (seconds === undefined ? isGlowing : now < memory.upUntil) return { up: seconds !== undefined || feet + rig.vy * 0.15 > back - height };
    if (isAtWall && memory.corner) return { ...toward(g, view.x + memory.corner * 1.9, FLOOR), up: false, down: true };
    return { down: true, left: dx > 1.7, right: dx < -1.7 };
  }
  if (style.answer === 'up' && isOver) return sign.kind === 'none' && free === null ? land(Math.max(-1.5, Math.min(1.5, dx))) : { up: rig.onBoss || rig.y + rig.vy * 0.2 > back - 2.4 };
  if (style.answer === 'side' && isOver) return sign.kind === 'none' && free === null ? land(Math.max(-1.9, Math.min(1.9, outward * 1.9))) : go(view.x + outward * (BACK + 2.2), back - 1.5);
  switch (sign.kind) {
    case 'none': return free === null || isOver ? land(0) : go(view.x + outward * (BACK + 1.6), back - 1.5);
    case 'spines': return isOver ? hover() : go(view.x + outward * (BACK + 1.5), back - 2);
    case 'half': {
      const safe = -sign.side * 1.35;
      // Those spines are long. If rocks fall on the other half, or if it is too far, only the side is left.
      const isNear = Math.abs(dx - safe) < BACK + 0.6 - dx * sign.side;
      return over(safe) * -sign.side > HALF && isNear ? land(safe) : go(view.x + outward * (BACK + 1.6), back - 1.5);
    }
    case 'crouch':
      if (rig.onBoss) return land(0);
      // Down on it in time is safe too, and quicker than leaving.
      return isOver && back - feet < 2.4 ? land(0) : aside();
    case 'leap': return rig.onBoss ? land(0) : aside();
    case 'jump': return rig.onBoss ? land(0) : isOver ? aside() : go(rig.x, Math.min(rig.y, FLOOR - 2.5));
    case 'shake': return roam();
  }
}

/** What a driver does whose rig falls up: hang over its back, and get out of the way of rocks and shards there. The rig comes down again once nothing shows. */
function planTurned(g: Game, style: Style, view: View, now: number, slips: boolean): Partial<Controls> {
  const outward = g.rig.x < view.x ? -1 : 1;
  const free = slips ? null : view.free;
  if (style.turns !== 'ready' && view.sign.kind === 'none' && free === null && view.things.length === 0) fallBack(g);
  const to = { x: Math.max(1, Math.min(WORLD.width - 1, view.x + (free === null ? 0 : outward * (BACK + 1.6)))), y: CEILING + RIG.halfHeight };
  const keys = toward(g, to.x, to.y);
  return slips ? keys : dodge(g, view, now, keys, to);
}

/** Whether the driver presses the key of Wrong way up now. */
function wantsTurn(g: Game, { turns }: Style, view: View, isNew: boolean): boolean {
  switch (turns) {
    case undefined: return false;
    case 'ready': return isInArena(g);
    case 'signs': return isNew && (view.sign.kind !== 'none' || view.free !== null);
    case 'helps': return isNew && (view.sign.kind === 'spines' || view.sign.kind === 'crouch') && g.rig.y < view.y - KEEPER.halfHeight;
  }
}

/** Presses Short cut if that is how this driver answers what they see, once for each sign. Returns whether they did. */
function cutAway(g: Game, { cuts }: Style, view: View, memory: Memory): boolean {
  const sign = view.sign.kind === 'none' && view.free !== null ? 'dust' : view.sign.kind;
  const dx = g.rig.x - view.x;
  if (!cuts?.at.some((known) => known === sign) || memory.cut === view.attack || g.cut.wait > 0 || (!g.rig.onBoss && Math.abs(dx) > BACK)) return false;
  memory.cut = view.attack;
  askCut(g);
  return true;
}

/** Welds the hull as soon as nothing of it is wasted, and sets a charge whenever the Keeper does not brace. */
function spend(g: Game): void {
  const { rig, items } = g;
  const k = keeperOf(g);
  if (rig.hull < maxHull(g) - 40) useItem(g, 'foam');
  const isClose = Math.abs(rig.x - k.x) < 1.8 && Math.abs(rig.y + RIG.halfHeight - k.y + KEEPER.halfHeight) < 1.5;
  if (isClose && g.charges.length === 0 && k.braced === 0) useItem(g, items.breach > 0 ? 'breach' : 'cap');
}

export function simulateKeeper(g: Game, style: Style, limit = 300, watch: (g: Game, seconds: number, slipped: boolean) => void = () => {}): Fight {
  const k = keeperOf(g);
  // The driver has dice of their own, so the boss does the same against each.
  const rng = makeRng(g.seed ^ 0x51f15e);
  const views: View[] = [];
  const hits: Record<number, number> = {};
  const memory: Memory = { corner: null, isInCorner: false, edge: null, hopped: -1, upUntil: 0, cut: -1 };
  if (style.items) Object.assign(g.items, style.items);
  if (style.turns) giveFlip(g);
  let turnedFor = -1;
  let view = lookAt(g, 0);
  let input: Partial<Controls> = {};
  let [seconds, planIn, slipped, seen, late] = [0, 0, -1, 0, style.reaction];
  for (; seconds < limit && g.status.kind === 'active'; seconds += DT) {
    planIn -= DT;
    if (planIn <= 0) {
      planIn = 0.05;
      views.push(lookAt(g, seconds));
      if (views.length > 1 && views.at(-1)?.sign.kind !== views.at(-2)?.sign.kind) late = style.reaction + (2 * rng() - 1) * style.varies;
      while (views[0] && views[0].at <= seconds - late) view = views.shift() ?? view;
      if (view.attack !== seen) {
        seen = view.attack;
        if (rng() < style.slips) slipped = seen;
      }
      if (slipped !== seen && wantsTurn(g, style, view, turnedFor !== view.attack) && turnOver(g)) turnedFor = view.attack;
      input = g.flip.pull < 0 ? planTurned(g, style, view, seconds, slipped === seen) : plan(g, style, view, seconds, slipped === seen, memory);
      if (style.turns) input = landSoftly(g, input);
      if (slipped !== seen && cutAway(g, style, view, memory)) {
        const isLeft = (g.rig.x < view.x) === (style.cuts?.way === 'out');
        input = { left: isLeft, right: !isLeft };
      }
      if (style.items) spend(g);
    }
    step(g, { ...NO_INPUT, ...input }, DT);
    watch(g, seconds, slipped === seen);
    for (const event of g.events.splice(0)) if (event.kind === 'hurt') hits[Math.round(event.amount)] = (hits[Math.round(event.amount)] ?? 0) + 1;
  }
  return { won: g.status.kind === 'won', lost: g.status.kind === 'wrecked', seconds, hits, hull: g.rig.hull / maxHull(g), left: k.hp / keeperHealth(g.bossNumber, g.bossKinds) };
}
