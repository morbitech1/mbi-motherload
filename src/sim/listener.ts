import { DIG, RIG, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { approach, clamp, makeRng, pick } from '../util';
import { blastGap, BRACE_SECONDS, CEILING, FLOOR, hasLeft, isInArena, type BlastHit, type BossState, type Danger, type Mouth, type Platform } from './arena';
import { soilSeconds } from './rig';
import { hitRig, partValue, win, type Charge, type Game } from './state';
import { CELL } from './tiles';
import { getCell, isSolid, openWaysHome, setCell, type World } from './world';

/**
 * A blind thing in the ground around the chamber, which is packed with loose ground. It goes for the last loud
 * thing and bursts out there, from any side. In a hollow it cannot pull back at once, and hangs there with its
 * throat open. Only then the drill gets to it.
 */
export const LISTENER = {
  hp: 1_300,
  /** It hears nothing while it wakes up, so a driver has the time to read what comes over the radio. Later in the run it only takes a moment. */
  wakeSeconds: 10,
  againSeconds: 3,
  drillDamagePerSecond: 25,
  /** From below and from above, it breaks out over this many columns to each side of the middle one, and this many rows up from the floor there. */
  side: 1,
  rows: 4,
  /** From the left and from the right, it takes this many rows, and goes this many columns past the middle one. */
  tall: 3,
  past: 1,
  /** It only comes from a side with this many rows or columns of ground in one piece, with one gap at most. */
  behind: 2,
  /** From the left and from the right, it can cross this many open columns first. So it comes through a hollow too, but not through a long tunnel. */
  crosses: 7,
  /** It never comes from the same side more often than this in a row. */
  sameSide: 2,
  /** Half the width of its open throat. The drawing has the same width. */
  throat: 1.3,
  /** So many columns beside the middle of its throat, and all along its neck, Down takes the rig into the throat. Its jaws reach nearly this far. */
  beside: 2.5,
  /** A charge that goes off in its throat does this many times its damage. With more, a few of them would beat it without the drill. */
  inside: 1.2,
  /** How fast it gets to a noise under the ground, in columns a second, and the least that this takes. */
  speed: 16,
  comeSeconds: [0.3, 0.7],
  /** It answers the first, the second, or the third tile that the drill cuts. These are the odds each time. Anything louder brings it at once. */
  answers: [1 / 3, 1 / 2, 1],
  /** When it lets a noise pass, it stays awake for at least so long. So a driver can try again before it listens. */
  stirSeconds: 1.4,
  /** How fast it wanders while it has nothing to go for. */
  wander: 4,
  /** The rumble lasts about this long before it stops to listen. */
  roamSeconds: [2, 3.6],
  listenSeconds: [1.5, 3],
  /** It hears nothing in the first moment, because a driver needs time to notice that the rumble is gone. A dig from then is forgiven to its end. */
  settleSeconds: 0.5,
  /** After so many times in a row in which it heard nothing, it goes for the hum of the engine. */
  patience: 2,
  /** How long the sign shows before it bursts out. A noise while it listens brings it up faster. */
  riseSeconds: 0.95,
  quickSeconds: 0.75,
  /** No sign is ever shorter than this. */
  minSign: 0.75,
  /** Without open air to the side of it, at most this far from its middle, a rig has to drill or climb out. Then the sign lasts at least so long. */
  nearWay: 2.2,
  climbSeconds: 1.02,
  /** And at least this much longer than its drill needs for the way to the side. */
  drillSeconds: 0.38,
  /** After it came for a noise, it comes for the rig itself this many times more, at least and at most. The second pair is for below half of its health. */
  more: [[0, 1], [1, 2]],
  /** And once more for each time that it lost this much health in its throat. So a driver who drills to the last moment has more to get away from. */
  pays: 65,
  mostMore: 7,
  /** If it bites the rig, it gets back this share of that health. */
  heals: 0.5,
  /** Below half of its health, it starts this share of its attacks with a sign on a side from which it does not come. */
  feintShare: 0.75,
  feintSeconds: 0.8,
  burstSeconds: 0.3,
  gapeSeconds: 4,
  /** For so long before its throat snaps shut, it trembles. */
  closeSeconds: 0.8,
  /** In this share of the times that it hangs there, it shakes its head once. That hits everything beside its throat, up to `shakeReach` columns away. */
  shakeShare: 0.8,
  shakeSign: 0.85,
  shakeSeconds: 0.25,
  shakeReach: 3,
  sinkSeconds: 0.3,
  damage: 30,
  /** A place is a hollow with this many open cells in the 3 by 3 over its floor. */
  hollowCells: 6,
} as const;

/** What it hears. Driving, flying, and landing are quiet. */
export type Noise = 'drill' | 'slam' | 'charge' | 'blast';

/** Where something was loud: the column, and the row of the ground below it. */
interface Heard { readonly x: number; readonly floor: number; readonly what: Noise }

/** Where it comes from. */
export const SIDES = ['below', 'left', 'right', 'above'] as const;
export type Side = (typeof SIDES)[number];

/** Where it bursts out. It opens the ground from the row `top` to the one above `floor`. */
export interface Spot { readonly side: Side; readonly column: number; readonly floor: number; readonly top: number }

export interface Area { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }

export type Act =
  /** It wakes up, and is still deaf. */
  | { kind: 'wake'; left: number }
  /** It rumbles, and wanders under the ground. */
  | { kind: 'roam'; left: number }
  /** It lies still and listens, for `of` seconds in all. */
  | { kind: 'listen'; left: number; readonly of: number }
  /** It is on its way to the last noise. A new one draws it away. */
  | { kind: 'come'; left: number }
  /** It shows a sign at `lie`, and will come out at `spot`. `blind` is the same as in its next act. */
  | { kind: 'feint'; left: number; readonly lie: Spot; readonly spot: Spot; readonly blind: boolean }
  /** The sign before it bursts out. `blind` is for when it goes for the engine. Then it keeps its throat shut. */
  | { kind: 'rise'; left: number; readonly spot: Spot; readonly blind: boolean }
  | { kind: 'burst'; left: number; readonly spot: Spot; stuck: boolean; readonly blind: boolean }
  /** It hangs in a hollow with its throat open. It shakes its head when so many seconds are left, or never if that is 0. */
  | { kind: 'gape'; left: number; readonly spot: Spot; readonly shakeAt: number }
  /** Goes back into the ground. */
  | { kind: 'sink'; left: number; readonly spot: Spot };

export interface Listener extends BossState {
  readonly kind: 'listener';
  /** The column under which it is. */
  x: number;
  hp: number;
  act: Act;
  heard: Heard | null;
  /** How often in a row it has listened and heard nothing. */
  quiet: number;
  /** The column that it wanders to. */
  goal: number;
  /** How many noises it has let pass since it came the last time. */
  passed: number;
  /** How many times more it comes for the rig, each time from another side, before it hears anything again. Only those count that the rig does not sit out in the shaft. */
  more: number;
  /** How much health it lost since it last came for a noise. */
  lost: number;
  /** The sides that it came from, with the last one at the end. It keeps only as many as it needs. */
  sides: readonly Side[];
}

export const listenerHealth = (bossNumber: number, bossKinds?: number): number => LISTENER.hp * bossStrength(bossNumber, bossKinds).health;

export function createListener(bossNumber: number, bossKinds?: number): Listener {
  return {
    kind: 'listener', mode: 'asleep', saidHalf: false, hurtFlash: 0, braced: 0,
    x: WORLD.width / 2, hp: listenerHealth(bossNumber, bossKinds), act: { kind: 'wake', left: LISTENER.wakeSeconds }, heard: null, quiet: 0, goal: WORLD.width / 2, passed: 0, more: 0, lost: 0, sides: [],
  };
}

/** The hollows that its chamber starts with, each in its own part of the map. */
const HOLLOWS = { count: 6, height: 3, widths: [5, 6, 7] } as const;

/** Packs the chamber with loose ground, with a few hollows in it. It has its own dice, so the rest of a world stays as its seed made it. */
export function fillChamber(world: World, seed: number): void {
  const rng = makeRng(seed ^ 0x3a7c51d);
  world.cells.fill(CELL.loose, CEILING * world.width);
  const slice = world.width / HOLLOWS.count;
  for (let i = 0; i < HOLLOWS.count; i++) {
    const width = pick(HOLLOWS.widths, Math.floor(rng() * HOLLOWS.widths.length));
    const left = clamp(Math.floor(slice * i + rng() * (slice - width + 2)), 1, world.width - 1 - width);
    const top = CEILING + 2 + Math.floor(rng() * (WORLD.chamberRows - 2 - HOLLOWS.height));
    for (let y = top; y < top + HOLLOWS.height; y++) for (let x = left; x < left + width; x++) setCell(world, x, y, CELL.empty);
  }
}

/** Half of its health is gone. From then on it lies, and comes more often in a row. */
export const isFrantic = (g: Game, l: Listener): boolean => l.hp < listenerHealth(g.bossNumber, g.bossKinds) / 2;
const pace = (g: Game, l: Listener): number => bossStrength(g.bossNumber, g.bossKinds).pace * (isFrantic(g, l) ? 0.85 : 1);
const sign = (g: Game, l: Listener, seconds: number): number => Math.max(LISTENER.minSign, seconds * pace(g, l));

/** Whether the ground shakes, because it moves in it. */
export const isRumbling = ({ act }: Listener): boolean => act.kind === 'wake' || act.kind === 'roam' || act.kind === 'come' || act.kind === 'feint' || act.kind === 'rise';

export const middleOf = ({ column }: Spot): number => column + 0.5;

/** The ground that it breaks open. */
export function boxOf({ side, column, floor, top }: Spot): Area {
  const long = LISTENER.rows - LISTENER.past - 1;
  const wide = LISTENER.side;
  switch (side) {
    case 'below':
    case 'above': return { left: column - wide, right: column + wide + 1, top, bottom: floor };
    case 'left': return { left: column - long, right: column + LISTENER.past + 1, top, bottom: floor };
    case 'right': return { left: column - LISTENER.past, right: column + long + 1, top, bottom: floor };
    default: {
      const _exhaustive: never = side;
      return _exhaustive;
    }
  }
}

/** All that it hits: the place where it breaks out, and everything behind that, because its neck is there. */
export function pathOf(spot: Spot): Area {
  const box = boxOf(spot);
  switch (spot.side) {
    case 'below': return { ...box, bottom: FLOOR };
    case 'above': return { ...box, top: CEILING };
    case 'left': return { ...box, left: 0 };
    case 'right': return { ...box, right: WORLD.width };
    default: {
      const _exhaustive: never = spot.side;
      return _exhaustive;
    }
  }
}

/** Its open throat is level with the floor of the hollow, and the rig can stand in it. A slam hits it from the jaws on. */
export function listenerPlatforms({ act }: Listener, isSlamming: boolean): readonly Platform[] {
  if (act.kind !== 'gape') return [];
  const half = isSlamming ? LISTENER.beside : LISTENER.throat;
  return [{ left: middleOf(act.spot) - half, right: middleOf(act.spot) + half, top: act.spot.floor }];
}

/**
 * Its open throat, for a rig that stands on its jaws, in front of its neck, or in a hole of one row next to it. A driver
 * who holds Down there means the throat. A hole beside it would only put the rig too low for the drill.
 */
export function mouthAt(world: World, { act, mode }: Listener, x: number, feet: number): Mouth | null {
  if (act.kind !== 'gape' || mode !== 'fighting') return null;
  const { spot } = act;
  const middle = middleOf(spot);
  const from = spot.side === 'left' ? 0 : middle - LISTENER.beside;
  const to = spot.side === 'right' ? world.width : middle + LISTENER.beside;
  if (x < from || x > to || feet > spot.floor + 1.05 || feet < spot.floor - LISTENER.tall) return null;
  // Ground between the rig and the throat has to be dug first.
  const row = Math.min(spot.floor, Math.ceil(feet - 0.01)) - 1;
  const [first, last] = [Math.floor(Math.min(x, middle)), Math.floor(Math.max(x, middle))];
  for (let column = first; column <= last; column++) if (isSolid(world, column, row)) return null;
  return { x: middle, half: LISTENER.throat, top: spot.floor, isClosing: throatOf(act) === 'closing' };
}

/** A dig straight down next to the throat ends when it opens. The tile stays, so the rig is not too low for the drill. */
function endDig({ rig, world }: Game, l: Listener): void {
  const { action } = rig;
  if (action.kind !== 'digging' || action.dir !== 'down' || !mouthAt(world, l, rig.x, action.fromY + RIG.halfHeight)) return;
  Object.assign(rig, { y: action.fromY, vx: 0, vy: 0, action: { kind: 'free' } });
}

/** What it does while it hangs there. Its own signs show in `shaking` and in `closing`, and they ask for opposite things. */
export type Throat = 'open' | 'shaking' | 'shakes' | 'closing';
export function throatOf({ left, shakeAt }: Extract<Act, { kind: 'gape' }>): Throat {
  if (left <= LISTENER.closeSeconds) return 'closing';
  if (shakeAt <= 0 || left > shakeAt + LISTENER.shakeSign || left <= shakeAt - LISTENER.shakeSeconds) return 'open';
  return left > shakeAt ? 'shaking' : 'shakes';
}

/** What it hits when its throat snaps shut. */
export const biteOf = (spot: Spot): Area => ({ left: middleOf(spot) - 1.5, right: middleOf(spot) + 1.5, top: spot.floor - 1.6, bottom: spot.floor + 1 });

/** What it hits when it shakes its head: both sides of its throat, but not what stands in it. */
export function shakeOf(spot: Spot): readonly [Area, Area] {
  const [near, far] = [LISTENER.throat + 0.3, LISTENER.throat + 0.3 + LISTENER.shakeReach];
  const rows = { top: spot.floor - LISTENER.tall, bottom: spot.floor };
  return [{ ...rows, left: middleOf(spot) - far, right: middleOf(spot) - near }, { ...rows, left: middleOf(spot) + near, right: middleOf(spot) + far }];
}

/** The arrow points down for the throat, and out to the side for the shaking. So it always points away from where the rig is safe. */
function dangersOfThroat(rig: Game['rig'], act: Extract<Act, { kind: 'gape' }>): readonly Danger[] {
  const { spot, left, shakeAt } = act;
  const throat = throatOf(act);
  switch (throat) {
    case 'open': return [];
    case 'closing': return [{ ...sourceOf({ ...spot, side: 'below' }, rig.x, rig.y), soon: left, what: act }];
    case 'shaking':
    case 'shakes': {
      const way = rig.x < middleOf(spot) ? -1 : 1;
      const far = Math.max(Math.abs(rig.x - middleOf(spot)), LISTENER.throat + LISTENER.shakeReach) + BEHIND;
      return [{ x: middleOf(spot) + way * far, y: rig.y, soon: Math.max(0, left - shakeAt), what: spot }];
    }
    default: {
      const _exhaustive: never = throat;
      return _exhaustive;
    }
  }
}

/** So far behind the place and the rig is what the arrow points to, so it always shows the side. */
const BEHIND = 2.5;
function sourceOf(spot: Spot, x: number, y: number): { readonly x: number; readonly y: number } {
  const { left, right, top, bottom } = boxOf(spot);
  switch (spot.side) {
    case 'below': return { x: middleOf(spot), y: Math.max(bottom, y) + BEHIND };
    case 'above': return { x: middleOf(spot), y: Math.min(top, y) - BEHIND };
    case 'left': return { x: Math.min(left, x) - BEHIND, y: clamp(y, top, bottom) };
    case 'right': return { x: Math.max(right, x) + BEHIND, y: clamp(y, top, bottom) };
    default: {
      const _exhaustive: never = spot.side;
      return _exhaustive;
    }
  }
}

/** The next hit, from the moment that a sign shows. A false sign does not fool the splinter. */
export function listenerDangers({ rig }: Game, { act }: Listener): readonly Danger[] {
  switch (act.kind) {
    case 'feint': return [{ ...sourceOf(act.spot, rig.x, rig.y), soon: act.left + LISTENER.minSign, what: act.spot }];
    case 'rise':
    case 'burst': return [{ ...sourceOf(act.spot, rig.x, rig.y), soon: act.left, what: act.spot }];
    case 'gape': return dangersOfThroat(rig, act);
    case 'wake':
    case 'roam':
    case 'listen':
    case 'come':
    case 'sink': return [];
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
}

/** How many rows over its floor count for a hollow. The drill can make a hole in that floor, and the hollow is still one if the hole is this deep. */
const HOLLOW_ROWS = 3;
const HOLE_ROWS = 3;

/** The first solid row at or under a point, for something as wide as the rig. */
function floorUnder(world: World, x: number, feet: number): number {
  const columns = [Math.floor(x - RIG.halfWidth), Math.floor(x + RIG.halfWidth)];
  // A blast opens the ground below it, also what is under the chamber.
  let row = clamp(Math.floor(feet + 0.01), CEILING, FLOOR);
  while (row < FLOOR && !columns.some((column) => isSolid(world, column, row))) row++;
  return row;
}

/**
 * The place around a noise, for an attack from this side. It never opens the ground above the chamber. After a
 * noise in the first rows it takes deeper ground, so that its hole is a hollow there too.
 */
function spotAt(side: Side, x: number, floor: number): Spot {
  const column = clamp(Math.floor(x), LISTENER.side, WORLD.width - 1 - LISTENER.side);
  const row = clamp(floor, CEILING + HOLLOW_ROWS, FLOOR);
  const rows = side === 'left' || side === 'right' ? LISTENER.tall : LISTENER.rows;
  return { side, column, floor: row, top: Math.max(CEILING, row - rows) };
}

/** Where the rig is, also if it flies. */
function spotOfRig({ rig, world }: Game, side: Side): Spot {
  const floor = floorUnder(world, rig.x, rig.y + RIG.halfHeight);
  if (side === 'left' || side === 'right') return spotAt(side, rig.x, Math.min(floor, Math.floor(rig.y) + 2));
  const spot = spotAt(side, rig.x, floor);
  return { ...spot, top: clamp(Math.floor(rig.y) - 1, CEILING, spot.top) };
}

function countOpen(world: World, { left, right, top, bottom }: Area): number {
  let open = 0;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (getCell(world, x, y) === CELL.empty) open++;
  return open;
}

function isHollow(world: World, { column, floor }: Spot): boolean {
  for (let hole = 0; hole <= HOLE_ROWS; hole++) {
    const bottom = floor - hole;
    if (countOpen(world, { left: column - 1, right: column + 2, top: Math.max(CEILING, bottom - HOLLOW_ROWS), bottom }) >= LISTENER.hollowCells) return true;
  }
  return false;
}

/** Whether there is ground for it to come out of. The bottom of the world always is. */
function hasGround(world: World, spot: Spot): boolean {
  const { left, right, top, bottom } = boxOf(spot);
  const isPacked = (behind: Area): boolean => countOpen(world, behind) <= 1;
  switch (spot.side) {
    case 'below': return true;
    case 'above': return top - LISTENER.behind >= CEILING && isPacked({ left, right, top: top - LISTENER.behind, bottom: top });
    case 'left':
    case 'right':
      for (let far = 0; far <= LISTENER.crosses; far++) {
        const from = spot.side === 'left' ? left - far - LISTENER.behind : right + far;
        if (from < 0 || from + LISTENER.behind > world.width) return false;
        if (isPacked({ left: from, right: from + LISTENER.behind, top, bottom })) return true;
      }
      return false;
    default: {
      const _exhaustive: never = spot.side;
      return _exhaustive;
    }
  }
}

/** The places from which it can come now. `last` is the side of an attack that it follows up. */
function choices(g: Game, l: Listener, at: (side: Side) => Spot, last: Side | null): readonly Spot[] {
  const isWorn = (side: Side): boolean => l.sides.length === LISTENER.sameSide && l.sides.every((it) => it === side);
  const found = SIDES.filter((side) => side !== last && !isWorn(side)).map(at).filter((spot) => hasGround(g.world, spot));
  // In a tunnel or at a wall, there may be nothing else.
  return found.length > 0 ? found : [at('below')];
}

const oneOf = <T>(g: Game, list: readonly T[]): T => pick(list, Math.floor(g.rng() * list.length));

/**
 * Something is loud here. The ground above the chamber keeps it out, so nobody can call it from where it cannot hit back.
 * A dig is loud in every step, and `isNew` marks its first one.
 */
export function hear(g: Game, l: Listener, what: Noise, x: number, y: number, isNew = true): void {
  if (l.mode !== 'fighting' || y <= CEILING) return;
  const { act } = l;
  // It still comes for the rig, and nothing draws it away from that.
  if (l.more > 0) return;
  switch (act.kind) {
    case 'roam':
      if (what === 'drill') {
        if (!isNew) return;
        if (g.rng() >= pick(LISTENER.answers, l.passed)) {
          l.passed += 1;
          l.quiet = 0;
          l.goal = x;
          act.left = Math.max(act.left, LISTENER.stirSeconds);
          g.events.push({ kind: 'stirred', x, y, times: l.passed });
          return;
        }
      }
      l.act = comeTo(g);
      break;
    case 'come': break;
    case 'listen':
      // A blast, from a charge that a rig in the shaft had set before it left.
      if (!isInArena(g)) { l.act = comeTo(g); break; }
      if (act.of - act.left < LISTENER.settleSeconds) return;
      l.act = attack(g, l, (side) => spotOfRig(g, side), { seconds: LISTENER.quickSeconds, blind: false });
      return;
    // It is deaf, it has made up its mind, or it is busy.
    case 'wake':
    case 'feint':
    case 'rise':
    case 'burst':
    case 'gape':
    case 'sink': return;
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
  l.quiet = 0;
  l.heard = { x, floor: floorUnder(g.world, x, y), what };
}

const isInPath = (spot: Spot, x: number, y: number): boolean => {
  const { left, right, top, bottom } = pathOf(spot);
  return x > left && x < right && y > top && y < bottom + 1;
};

/** Whether it is on its way to this charge. The charge then waits for it, so it always gets there in time. */
export const isBait = (l: Listener, charge: Charge): boolean =>
  l.mode === 'fighting' && ((l.act.kind === 'come' && l.heard?.what === 'charge' && Math.floor(l.heard.x) === Math.floor(charge.x))
    || ((l.act.kind === 'feint' || l.act.kind === 'rise') && isInPath(l.act.spot, charge.x, charge.y)));

export function hurtListener(g: Game, l: Listener, amount: number): void {
  // A rig that was lost in this same step has not won.
  if (l.mode !== 'fighting' || g.status.kind !== 'active') return;
  l.hp = Math.max(0, l.hp - amount);
  l.lost += amount;
  l.hurtFlash = 0.12;
  if (l.hp > 0) return;
  l.mode = 'fallen';
  l.heard = null;
  win(g, l.x, 'spot' in l.act ? l.act.spot.floor - 1 : FLOOR - 1);
}

/** What a blast here does to it, or null. It only reaches it while it is out of the ground. In its throat, a charge does a bit more. */
export function listenerBlast(g: Game, l: Listener, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const { act } = l;
  if (act.kind !== 'gape' && act.kind !== 'burst') return null;
  const { floor } = act.spot;
  const { left, right } = boxOf(act.spot);
  if (blastGap(x, y, { left, right, top: floor - 1, bottom: floor + 1 }) > radius + 1) return null;
  // A charge lies in the throat, and the weight of the rig only hits its edge.
  const isInside = act.kind === 'gape' && Math.abs(x - middleOf(act.spot)) < LISTENER.throat && y < floor && y > floor - 1;
  return {
    top: floor,
    strike: () => {
      g.events.push({ kind: 'bossHurt', x: clamp(x, left, right), y: floor });
      if (isInside) g.events.push({ kind: 'swallowed', x, y: floor });
      hurtListener(g, l, damage * (isInside ? LISTENER.inside : 1));
    },
  };
}

/** Swallows the charges that lie where it bursts out. They go off inside it. */
function swallow(g: Game, l: Listener, spot: Spot): void {
  for (const charge of g.charges.filter(({ x, y }) => isInPath(spot, x, y))) {
    g.charges.splice(g.charges.indexOf(charge), 1);
    if (l.braced > 0) { g.events.push({ kind: 'hitWasted', why: 'The Listener is braced' }); continue; }
    // It hears a charge that falls from high up, and spits it out.
    if (spot.floor > charge.seenBelow) { g.events.push({ kind: 'blastSeen' }); continue; }
    g.events.push({ kind: 'swallowed', x: charge.x, y: spot.floor });
    l.braced = BRACE_SECONDS;
    hurtListener(g, l, charge.bossDamage * LISTENER.inside);
  }
}

/** Which way it throws the rig: ahead of it if it comes from a side, and otherwise off its middle. */
function throwOf({ rig }: Game, spot: Spot): number {
  switch (spot.side) {
    case 'left': return 1;
    case 'right': return -1;
    case 'below':
    case 'above': return rig.x < middleOf(spot) ? -1 : 1;
    default: {
      const _exhaustive: never = spot.side;
      return _exhaustive;
    }
  }
}

/** Hits the rig if any of it is in this area, and says whether it did. */
function strike(g: Game, spot: Spot, { left, right, top, bottom }: Area, blind: boolean): boolean {
  const { rig } = g;
  const grace = RIG.halfWidth * 0.6;
  if (rig.x + grace <= left || rig.x - grace >= right || rig.y + RIG.halfHeight <= top || rig.y - RIG.halfHeight >= bottom) return false;
  if (!hitRig(g, blind ? 'hum' : 'listener', LISTENER.damage, throwOf(g, spot) * 7, -4)) return false;
  g.events.push({ kind: 'caught' });
  // A dig goes on to its end. The push would only throw the rig around after that.
  if (rig.action.kind === 'digging') Object.assign(rig, { vx: 0, vy: 0 });
  return true;
}

function burst(g: Game, l: Listener, spot: Spot, blind: boolean): Act {
  const wasHollow = isHollow(g.world, spot);
  // The shaft is a safe place, but not one to win from. Otherwise a driver could go up at each sign, and down again to each open throat.
  const isGone = !isInArena(g);
  const stuck = !blind && wasHollow && !isGone;
  if (!blind && wasHollow && isGone) g.events.push({ kind: 'hitWasted', why: 'You left, so its throat stays shut' });
  if (blind && isGone) l.more += 1;
  const { left, right, top, bottom } = boxOf(spot);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) setCell(g.world, x, y, CELL.empty);
  l.x = middleOf(spot);
  g.events.push({ kind: 'burst', x: middleOf(spot), y: spot.floor, stuck, isNew: !wasHollow && isHollow(g.world, spot) });
  swallow(g, l, spot);
  return { kind: 'burst', left: LISTENER.burstSeconds, spot, stuck, blind };
}

/** A hollow falls in once it has hung there. The ways out of the chamber stay open, and so does the ground around the rig. */
function caveIn(g: Game, { column, floor, top }: Spot): void {
  const { world, rig } = g;
  const keep = openWaysHome(world, Math.floor(rig.x), Math.floor(rig.y), (_, y) => y === CEILING - 1);
  // The noise may have been in a hole in the floor of it. All of the hollow goes then.
  for (let y = Math.max(CEILING, Math.min(top, floor - HOLLOW_ROWS - HOLE_ROWS)); y < floor; y++) {
    for (let x = column - 3; x <= column + 3; x++) {
      const isNear = Math.abs(x + 0.5 - rig.x) < 1.6 && Math.abs(y + 0.5 - rig.y) < 1.6;
      if (x < 0 || x >= world.width || isNear || keep.has(y * world.width + x) || getCell(world, x, y) !== CELL.empty) continue;
      setCell(world, x, y, CELL.loose);
    }
  }
  g.events.push({ kind: 'caveIn', x: column + 0.5, y: floor });
}

/** A dig cannot stop halfway. So one that began before the driver could know better does not count, however slow the drill is. */
const isForgiven = ({ act }: Listener, elapsed: number): boolean =>
  act.kind === 'listen' && act.of - act.left - elapsed < LISTENER.settleSeconds;

const between = (g: Game, [least, most]: readonly [number, number]): number => least + g.rng() * (most - least);

function roam(g: Game, l: Listener): Act {
  // It has no idea where the rig is, so it wanders around where it was last.
  l.goal = clamp(l.x + (g.rng() - 0.5) * 16, 2, WORLD.width - 2);
  return { kind: 'roam', left: between(g, LISTENER.roamSeconds) * pace(g, l) };
}

function listen(g: Game): Act {
  const of = between(g, LISTENER.listenSeconds);
  return { kind: 'listen', left: of, of };
}

/** It does not always set out at once. */
const comeTo = (g: Game): Act => ({ kind: 'come', left: between(g, LISTENER.comeSeconds) });

/** Whether there is open air from here to the end of its way on one side, close enough for a rig that drives. */
function hasWayOut({ rig, world }: Game, spot: Spot): boolean {
  const { left, right } = pathOf(spot);
  const row = Math.floor(rig.y);
  const isOpenTo = (end: number): boolean => {
    const [from, to] = [Math.floor(Math.min(rig.x - RIG.halfWidth, end)), Math.floor(Math.max(rig.x + RIG.halfWidth, end))];
    if (Math.abs(end - rig.x) > LISTENER.nearWay + 0.5 || from < 0 || to >= world.width) return false;
    for (let x = from; x <= to; x++) if (isSolid(world, x, row)) return false;
    return true;
  };
  // From the left or the right, its way goes to that side of the map, so there is no way out on that side.
  return isOpenTo(left - 0.5) || isOpenTo(right + 0.5);
}

/** The least that a sign has to last for this rig. With less, no input would get it out of the way. */
function leastSign(g: Game, spot: Spot): number {
  const { action, x, y } = g.rig;
  const isDigging = action.kind === 'digging';
  if (!isInPath(spot, x, y) || (!isDigging && hasWayOut(g, spot))) return LISTENER.minSign;
  const { left, right } = pathOf(spot);
  // From a side of the map, the shortest way out is one tile longer.
  const tiles = Math.ceil(Math.min(left > 0 ? x - left : Infinity, right < g.world.width ? right - x : Infinity, LISTENER.side + LISTENER.past + 1));
  const drill = tiles * soilSeconds(g, y) * DIG.looseShare + (isDigging ? action.duration - action.elapsed : 0);
  return Math.max(LISTENER.climbSeconds, LISTENER.drillSeconds + drill);
}

function rise(g: Game, seconds: number, spot: Spot, blind: boolean): Act {
  g.events.push({ kind: 'bossWindup', attack: 'rise' });
  return { kind: 'rise', left: seconds, spot, blind };
}

function gape(g: Game, spot: Spot): Act {
  const { gapeSeconds, closeSeconds, shakeSign, shakeSeconds, shakeShare } = LISTENER;
  // Between the two signs, and after the head comes out, there is a moment to see what is next.
  const shakeAt = g.rng() < shakeShare ? between(g, [closeSeconds + shakeSeconds + 0.4, gapeSeconds - shakeSign - 0.4]) : 0;
  return { kind: 'gape', left: gapeSeconds, spot, shakeAt };
}

/** The sounds of its throat, and the hit when it shakes its head. */
function stepThroat(g: Game, act: Extract<Act, { kind: 'gape' }>, before: Throat): void {
  const now = throatOf(act);
  if (now === 'shakes') for (const area of shakeOf(act.spot)) strike(g, { ...act.spot, side: 'below' }, area, false);
  if (now === before) return;
  if (now === 'shaking' || now === 'closing') g.events.push({ kind: 'bossWindup', attack: now === 'shaking' ? 'shake' : 'bite' });
  if (now === 'shakes') g.events.push({ kind: 'thrash', x: middleOf(act.spot), y: act.spot.floor });
}

interface Plan {
  readonly seconds: number;
  readonly blind: boolean;
  /** The side of the attack that this one follows. It then comes from another one, and the count of those that are still to come goes on. */
  readonly after?: Side;
  readonly canFeint?: boolean;
}

/** Nobody can tell how often it comes this time. */
function howOften(g: Game, l: Listener): number {
  const [least, most] = LISTENER.more[isFrantic(g, l) ? 1 : 0];
  return least + Math.floor(g.rng() * (most - least + 1));
}

/** Picks a side, and shows the sign for it, or first a false one. */
function attack(g: Game, l: Listener, at: (side: Side) => Spot, { seconds, blind, after, canFeint = false }: Plan): Act {
  const spots = choices(g, l, at, after ?? null);
  const spot = oneOf(g, spots);
  l.quiet = 0;
  l.passed = 0;
  l.heard = null;
  if (after) l.more -= 1;
  else Object.assign(l, { more: blind ? 0 : howOften(g, l), lost: 0 });
  l.sides = [...l.sides, spot.side].slice(-LISTENER.sameSide);
  const lies = spots.filter(({ side }) => side !== spot.side);
  if (!canFeint || !isFrantic(g, l) || lies.length === 0 || g.rng() >= LISTENER.feintShare) {
    return rise(g, Math.max(sign(g, l, seconds), leastSign(g, spot)), spot, blind);
  }
  g.events.push({ kind: 'bossWindup', attack: 'feint' });
  return { kind: 'feint', left: sign(g, l, LISTENER.feintSeconds), lie: oneOf(g, lies), spot, blind };
}

/** It comes for the rig itself, from another side than the last time. */
const follow = (g: Game, l: Listener): Act =>
  attack(g, l, (side) => spotOfRig(g, side), { seconds: LISTENER.quickSeconds, blind: true, after: l.sides.at(-1) ?? 'below', canFeint: true });

/** A bite gives it back some of what it lost since it came. So it does not pay to stay in its throat and take the hit. */
function heal(g: Game, l: Listener): void {
  l.hp = Math.min(listenerHealth(g.bossNumber, g.bossKinds), l.hp + l.lost * LISTENER.heals);
  g.events.push({ kind: 'hitWasted', why: 'It bit you, and that heals it' });
}

/** What comes after this act. */
function nextAct(g: Game, l: Listener, act: Act): Act {
  switch (act.kind) {
    case 'wake': return roam(g, l);
    case 'roam':
      if (l.more <= 0) return listen(g);
      // It waits for a rig that went up into the shaft.
      return isInArena(g) ? follow(g, l) : roam(g, l);
    case 'listen':
      l.quiet += 1;
      if (l.quiet < LISTENER.patience || !isInArena(g)) return roam(g, l);
      return attack(g, l, (side) => spotOfRig(g, side), { seconds: LISTENER.riseSeconds, blind: true });
    case 'come': {
      const { heard } = l;
      if (!heard) return roam(g, l);
      if (Math.abs(l.x - heard.x) > 0.5) return act;
      return attack(g, l, (side) => spotAt(side, heard.x, heard.floor), { seconds: LISTENER.riseSeconds, blind: false, canFeint: true });
    }
    // The red arrow has pointed there since the false sign began, so this sign is as short as they get.
    case 'feint': return rise(g, LISTENER.minSign, act.spot, act.blind);
    case 'rise': return burst(g, l, act.spot, act.blind);
    case 'burst':
      return act.stuck ? gape(g, act.spot) : { kind: 'sink', left: LISTENER.sinkSeconds, spot: act.spot };
    case 'gape':
      g.events.push({ kind: 'snap', x: middleOf(act.spot), y: act.spot.floor });
      if (strike(g, { ...act.spot, side: 'below' }, biteOf(act.spot), false)) heal(g, l);
      caveIn(g, act.spot);
      l.more = Math.min(LISTENER.mostMore, l.more + Math.floor(l.lost / LISTENER.pays));
      return { kind: 'sink', left: LISTENER.sinkSeconds, spot: act.spot };
    case 'sink':
      if (l.more <= 0 || !isInArena(g)) return roam(g, l);
      return follow(g, l);
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
}

function hearDrill(g: Game, l: Listener): void {
  const { action } = g.rig;
  if (action.kind !== 'digging' || isForgiven(l, action.elapsed)) return;
  // The hole that the drill makes in the floor counts, or the rig would be safe in it.
  const [x, y] = action.dir === 'down' ? [action.tx + 0.5, action.ty + 1] : [action.fromX, action.fromY + RIG.halfHeight];
  hear(g, l, 'drill', x, y, action.elapsed === 0);
}

export function stepListener(g: Game, l: Listener, drilling: boolean, dt: number): void {
  const { rig } = g;
  if (l.mode === 'asleep') {
    if (!isInArena(g)) return;
    l.mode = 'fighting';
    l.act = { kind: 'wake', left: g.radioLog.includes('wake') ? LISTENER.againSeconds : LISTENER.wakeSeconds };
    return;
  }
  if (hasLeft(g)) {
    Object.assign(l, { ...createListener(g.bossNumber, g.bossKinds), saidHalf: l.saidHalf });
    fillChamber(g.world, g.seed);
    return;
  }

  hearDrill(g, l);
  const { act } = l;
  const throat = act.kind === 'gape' ? throatOf(act) : 'open';
  act.left -= dt;
  if (act.kind === 'gape') stepThroat(g, act, throat);
  if (act.kind === 'roam' || act.kind === 'wake') l.x = approach(l.x, l.goal, LISTENER.wander * dt);
  if (act.kind === 'come' && l.heard) l.x = approach(l.x, l.heard.x, (LISTENER.speed * dt) / pace(g, l));
  if (act.kind === 'burst' && strike(g, act.spot, pathOf(act.spot), act.blind) && act.stuck) {
    // It got what it came for. Otherwise a driver with a thick hull could wait for each open throat right where it comes.
    act.stuck = false;
    g.events.push({ kind: 'hitWasted', why: 'It caught you, so its throat stays shut' });
  }
  if (act.left <= 0) {
    l.act = nextAct(g, l, act);
    if (act.kind === 'burst') endDig(g, l);
  }

  // The rig does not slip off the edge. Once the throat closes, nothing holds it.
  if (rig.onBoss && l.act.kind === 'gape' && throatOf(l.act) !== 'closing') {
    const inner = LISTENER.throat - 0.4;
    rig.x = approach(rig.x, clamp(rig.x, middleOf(l.act.spot) - inner, middleOf(l.act.spot) + inner), 3 * dt);
  }
  // While it closes, there is nothing to drill, so nobody gets more out of it by staying for the bite.
  if (!rig.onBoss || !drilling || l.act.kind !== 'gape' || throatOf(l.act) === 'closing') return;
  hurtListener(g, l, LISTENER.drillDamagePerSecond * partValue(g, 'drill') * dt);
  if (g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: rig.x, y: rig.y + RIG.halfHeight });
}
