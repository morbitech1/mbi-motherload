import { BURN, RIG, TOWN_RESERVE, WORLD } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { perkValue } from '../../data/perks';
import { clamp } from '../../util';
import { CEILING, isInArena } from '../arena';
import { makeNoise } from '../boss';
import { climbSpeed, driveSpeed, finishDig } from '../rig';
import { endFall, hasRoom, type Controls, type Game, type Rig } from '../state';
import { CELL, tileOf } from '../tiles';
import { getCell, isSolid, openWaysHome, setCell } from '../world';
import { levelOf, stateOf } from './level';
import type { AugmentRules } from './rules';

export const ROCKET = {
  /** Rows that it climbs at tier 3, which are 150 m. */
  rows: 30,
  /** Without so many open rows over the rig, it stays on the ground. */
  leastRows: 3,
  /** Tiles a second. */
  most: { 1: 24, 2: 28, 3: 34 },
  start: 6,
  /** How fast it takes a bend, and how fast it is at the end of its way. A hit on the head at that speed costs nothing. */
  bend: 9,
  end: 3,
  /** Tiles a second, for each second. */
  speedUp: 70,
  brake: 70,
  /** How fast it gets into the middle of a column or a row. */
  aside: 8,
  /** The second press has to begin so many seconds after the first one. */
  twice: 0.4,
  /** A finger below the rig stops it after so many seconds. The two fingers of a pinch rest on the game for a bit less. */
  hold: 0.5,
  /** The rig has to stand for so many seconds first, or short presses that brake a landing would launch it. */
  rest: 0.25,
  /** Over town, the middle of the rig stops at this row, and drops from there to the ground beside its shaft. The drop does not hurt. */
  overTown: -2.2,
  /** Seconds between two sounds of the engine. */
  roar: 0.4,
} as const;

const { halfWidth: HW, halfHeight: HH } = RIG;
/** This close to a place, the rig is there. */
const THERE = 0.02;
/** With this much to the side, the rig still fits into a shaft that is one tile wide. */
const FITS = 0.1;
/** With nothing in its way, the rig is never further than this from where the rocket has left it. */
const SLIP = 0.01;
/** A rig that came so many tiles off its way got a ride, or a jaw of the Vise holds it. It can come off at once or bit by bit. */
const MOVED = 0.5;
/** How much more than the rig itself has to be open around it. */
const GAP = 0.03;

export type RocketCue =
  | { readonly kind: 'launch' }
  /** Comes again and again on the way. `breaks` says that it goes through ground. */
  | { readonly kind: 'roar'; readonly breaks: boolean }
  /** It is off, in town or anywhere below. */
  | { readonly kind: 'over'; readonly isHome: boolean }
  /** The driver asked for it, and it cannot launch here. */
  | { readonly kind: 'blocked'; readonly why: string };

export type Spot = readonly [x: number, y: number];

export interface Flight {
  /** The places where it turns, and the one where it ends. From each to the next, it goes straight up, down, or sideways. */
  way: readonly Spot[];
  speed: number;
  /** Where the rig should be after this step. */
  next: Spot;
  /** How many tiles something has pushed or held it off its way so far. */
  off: number;
  /** Seconds until the next sound. */
  roar: number;
  /** Whether it broke ground since the last sound. */
  breaks: boolean;
}

export interface RocketState {
  isUp: boolean;
  isDown: boolean;
  /** Seconds that a finger or the mouse has been on the game without asking for anything. Null once it has asked for something. */
  held: number | null;
  /** Whether the rig is in the chamber of a boss. */
  isInside: boolean;
  /** Seconds that the rig has stood without the thrusters. It counts to `ROCKET.rest`. */
  rest: number;
  /** Seconds in which another press of Up launches the rig. */
  again: number;
  /** Up went down twice during a dig, so it launches when that ends. */
  asked: boolean;
  flight: Flight | null;
}

const middle = (cell: number): number => cell + 0.5;
const cellOf = ({ x, y }: Rig): readonly [x: number, y: number] => [Math.floor(x), Math.floor(y)];

/** The ground under the buildings and under an outpost, and what is beyond the map. */
function isHard(g: Game, x: number, y: number): boolean {
  const { kind } = tileOf(getCell(g.world, x, y));
  return kind === 'foundation' || kind === 'bedrock';
}

/** Whether the rocket has to stop before this cell. It never leaves the chamber of a boss. */
const holds = (g: Game, level: ActiveLevel, x: number, y: number): boolean =>
  (y < CEILING && isInArena(g)) || (level === 3 ? isHard(g, x, y) : isSolid(g.world, x, y));

/** The closest column, from this one on to both sides, for which something is true. The side of the landing pad comes first. */
function closest(from: number, isRight: (x: number) => boolean): number | null {
  const side = from < WORLD.spawnX ? 1 : -1;
  for (let i = 1; i < WORLD.width; i++) {
    for (const x of [from + side * i, from - side * i]) if (x >= 0 && x < WORLD.width && isRight(x)) return x;
  }
  return null;
}

/** Out of the ground through this column, and over to the closest one that the rig can stand on. */
function overTown(g: Game, x: number): readonly Spot[] {
  const beside = closest(x, (column) => isSolid(g.world, column, 0));
  return [[middle(x), ROCKET.overTown], ...(beside === null ? [] : [[middle(beside), ROCKET.overTown] as const])];
}

/** Straight up, for at most so many rows. */
function straightUp(g: Game, level: ActiveLevel, most: number): readonly Spot[] {
  const [x, from] = cellOf(g.rig);
  let y = from;
  while (y >= 0 && from - y < most && !holds(g, level, x, y - 1)) y -= 1;
  return y < 0 ? overTown(g, x) : [[middle(x), middle(y)]];
}

/** The shortest open way to town that does not lead through the chamber of the boss, or nothing if there is none. */
function openWay(g: Game): readonly Spot[] {
  const [fromX, fromY] = cellOf(g.rig);
  const { width } = g.world;
  const cells = [...openWaysHome(g.world, fromX, fromY, () => false, (_, y) => y < CEILING)].reverse().map((cell) => [cell % width, Math.floor(cell / width)] as const);
  const last = cells.at(-1);
  if (!last) return [];
  const way = [...cells, [last[0], -1] as const];
  const bends = way.filter(([x, y], i) => {
    const [before, after] = [way[i - 1], way[i + 1]];
    return before && after && (before[0] === x) !== (after[0] === x) && y >= 0;
  });
  return [...bends.map(([x, y]) => [middle(x), middle(y)] as const), ...overTown(g, last[0])];
}

/** Straight up through everything, and around the ground that nothing breaks. */
function throughGround(g: Game): readonly Spot[] {
  let [x, y] = cellOf(g.rig);
  const way: Spot[] = [];
  while (true) {
    while (y >= 0 && !isHard(g, x, y - 1)) y -= 1;
    if (y < 0) return [...way, ...overTown(g, x)];
    way.push([middle(x), middle(y)]);
    const [from, row] = [x, y];
    const isOpen = (to: number): boolean => {
      for (let at = from; at !== to; at += Math.sign(to - from)) if (isHard(g, at + Math.sign(to - from), row)) return false;
      return !isHard(g, to, row - 1);
    };
    const beside = closest(from, isOpen);
    if (beside === null) return way;
    x = beside;
    way.push([middle(x), middle(y)]);
  }
}

/** Where a launch from here leads. */
function wayFrom(g: Game, level: ActiveLevel): readonly Spot[] {
  switch (level) {
    case 1: return straightUp(g, level, ROCKET.rows);
    case 2: {
      const way = openWay(g);
      return way.length > 0 ? way : straightUp(g, level, WORLD.soilRows);
    }
    case 3: return throughGround(g);
    default: {
      const _exhaustive: never = level;
      return _exhaustive;
    }
  }
}

/**
 * The way to town of a rocket that goes through ground. Null if this rig has none, or if it ends before town: at ground
 * that nothing breaks, or at the ceiling of a chamber. Below tier 6, the rocket follows the same open way as a flight without it.
 */
export function wayThroughGround(g: Game): readonly Spot[] | null {
  if (levelOf(g, 'rocket') !== 3 || isInArena(g)) return null;
  const way = throughGround(g);
  return (way.at(-1)?.[1] ?? 0) < 0 ? way : null;
}

/** Whether a launch leads to town and past every outpost on the way. At tier 3, it ends after some rows. */
export const fliesToTown = (g: Game): boolean => levelOf(g, 'rocket') >= 2;

/** Tiles a second on the long straight parts of a launch. */
export const launchSpeed = (g: Game): number => ROCKET.most[levelOf(g, 'rocket') || 1];

/** The rest of the way of a launch to town that is on now, or null. One that the driver has stopped no longer leads there. */
export function launchToTown(g: Game): readonly Spot[] | null {
  const way = fliesToTown(g) ? stateOf(g, 'rocket').flight?.way : undefined;
  return way && (way.at(-1)?.[1] ?? 0) < 0 ? way : null;
}

const tell = (g: Game, cue: RocketCue): void => { g.events.push({ kind: 'augment', id: 'rocket', cue }); };

/** Whether the rig is where a launch can begin. In town and upside down, two presses of Up are only that. */
const canLaunch = ({ rig, flip }: Game): boolean => rig.y > 0 && flip.pull > 0;

function launch(g: Game, level: ActiveLevel, s: RocketState): void {
  const { rig } = g;
  const way = wayFrom(g, level);
  const end = way.at(-1);
  if (!end || (end[1] > 0 && Math.floor(rig.y) - Math.floor(end[1]) < ROCKET.leastRows)) {
    tell(g, { kind: 'blocked', why: level === 1 ? 'No open shaft above' : 'No open way up' });
    return;
  }
  s.flight = { way, speed: ROCKET.start, next: [rig.x, rig.y], off: 0, roar: ROCKET.roar, breaks: false };
  endFall(rig);
  tell(g, { kind: 'launch' });
  makeNoise(g, 'slam', rig.x, rig.y + HH);
}

/**
 * At tier 3, another two presses on the way lead 150 m on from there, so a deep shaft takes a few of them. At the other
 * tiers, the rocket already goes as far as it can.
 */
function goOn(g: Game, level: ActiveLevel, flight: Flight): void {
  if (level !== 1) return;
  const way = wayFrom(g, level);
  const [next, old] = [way.at(-1), flight.way.at(-1)];
  if (!next || !old || next[1] > old[1] - 1) return;
  flight.way = way;
  tell(g, { kind: 'launch' });
}

/**
 * Whether the driver has just asked for a launch: the rig stood on the ground or the rocket is on, and Up went down twice.
 * In the air without the rocket, short presses of Up only hover. A press to the side as well means that the driver hops
 * over something. A thumb can point 25 degrees to the side before it counts as that.
 */
function isAsked({ rig }: Game, s: RocketState, { left, right, up }: Controls, dt: number): boolean {
  const isNew = up && !s.isUp;
  s.isUp = up;
  s.again = Math.max(0, s.again - dt);
  const isSecond = isNew && s.again > 0;
  if (isNew) s.again = !isSecond && (s.flight !== null || s.rest >= ROCKET.rest) ? ROCKET.twice : 0;
  const stands = rig.action.kind === 'digging' || (rig.action.kind === 'free' && rig.grounded && left === right);
  s.rest = stands && !up ? Math.min(ROCKET.rest, s.rest + dt) : 0;
  return isSecond && left === right;
}

/**
 * Whether the driver has just asked it to stop: with Down, or with a finger that holds below the rig as for a dig. In
 * the air, such a finger asks for nothing. The one that launched the rig can end up there too, and does not count.
 */
function isCalledOff(s: RocketState, { left, right, up, down, byScreen = false }: Controls, dt: number): boolean {
  const isNew = down && !s.isDown;
  s.isDown = down;
  if (!byScreen) s.held = 0;
  else if (left || right || up || down) s.held = null;
  if (!byScreen || s.held === null) return isNew;
  s.held += dt;
  if (s.held < ROCKET.hold) return isNew;
  s.held = null;
  return true;
}

/** Ends it where the rig is, because something came in between. */
function breakOff(g: Game, s: RocketState): void {
  const { rig } = g;
  s.flight = null;
  // At full speed, the rig would hit its head.
  Object.assign(rig, { vx: clamp(rig.vx, -driveSpeed(g), driveSpeed(g)), vy: clamp(rig.vy, -RIG.safeLanding, RIG.safeLanding) });
  tell(g, { kind: 'over', isHome: false });
}

/** Ore that does not fit goes into the wall beside the shaft, so nothing is lost and the shaft is open. */
function pushAside(g: Game, x: number, y: number): boolean {
  const beside = closest(x, (column) => getCell(g.world, column, y) === CELL.soil);
  if (beside === null) return false;
  setCell(g.world, beside, y, getCell(g.world, x, y));
  setCell(g.world, x, y, CELL.empty);
  return true;
}

/**
 * Opens the ground where the rig is and where it will be after this step. All of it burns up in the flame, also magma
 * and gas. The drill did not do that, so it counts for no job of the drill. What a driver wants to have is collected.
 */
function breakGround(g: Game, flight: Flight, [nextX, nextY]: Spot): void {
  const { x, y } = g.rig;
  const last = Math.floor(Math.max(y, nextY) + HH - GAP);
  for (let row = Math.max(0, Math.floor(Math.min(y, nextY) - HH - GAP)); row <= last; row++) {
    for (let column = Math.floor(Math.min(x, nextX) - HW - GAP); column <= Math.floor(Math.max(x, nextX) + HW + GAP); column++) {
      const { kind } = tileOf(getCell(g.world, column, row));
      if (kind === 'empty' || isHard(g, column, row)) continue;
      flight.breaks = true;
      const isFind = kind === 'ore' || kind === 'relic' || kind === 'echo';
      if (!isFind) setCell(g.world, column, row, CELL.empty);
      else if (kind !== 'ore' || hasRoom(g) || !pushAside(g, column, row)) finishDig(g, column, row, true);
    }
  }
}

/**
 * It burns what the engine would burn on the same way, and only saves time. Down, a rig falls almost for free. The step
 * of the rig already takes a part of that.
 */
function burn(g: Game, { left, right, up }: Controls, across: number, down: number, dt: number): void {
  const { rig } = g;
  const upright = down > 0 ? down * (BURN.idle / RIG.terminalFall) : -down * ((BURN.idle + BURN.thrust) / climbSpeed(g));
  const way = upright + across * ((BURN.idle + BURN.drive) / driveSpeed(g));
  const taken = (BURN.idle + (up ? BURN.thrust : 0) + (left !== right ? BURN.drive : 0)) * dt;
  const least = rig.y <= TOWN_RESERVE.rows ? Math.min(rig.fuel, TOWN_RESERVE.liters) : 0;
  rig.fuel = Math.max(least, rig.fuel - Math.max(0, way - taken) * (1 - perkValue(g.perks, 'fuel')));
}

/** How far it still flies until it has braked. */
const brakeWay = (speed: number): number => (speed ** 2 - ROCKET.end ** 2) / (2 * ROCKET.brake);

function fly(g: Game, level: ActiveLevel, s: RocketState, flight: Flight, input: Controls, isStopped: boolean, dt: number): void {
  const { rig } = g;
  const off = Math.hypot(rig.x - flight.next[0], rig.y - flight.next[1]);
  if (off > SLIP) flight.off += off;
  if (rig.action.kind !== 'free' || g.flip.pull < 0 || flight.off > MOVED) { breakOff(g, s); return; }

  const [there] = flight.way;
  if (there && Math.hypot(there[0] - rig.x, there[1] - rig.y) < THERE) flight.way = flight.way.slice(1);
  const [to] = flight.way;
  if (!to) {
    s.flight = null;
    const isHome = rig.y < 0;
    // At the ceiling of the chamber, the rest of its speed would carry it into the shaft above.
    Object.assign(rig, { vx: 0, vy: isHome || isInArena(g) ? 0 : -ROCKET.end });
    endFall(rig);
    tell(g, { kind: 'over', isHome });
    return;
  }

  const isUpright = Math.abs(to[1] - rig.y) >= Math.abs(to[0] - rig.x);
  const dir = Math.sign(isUpright ? to[1] - rig.y : to[0] - rig.x);
  let left = Math.abs(isUpright ? to[1] - rig.y : to[0] - rig.x);
  /** How far from here it ends, if it does not go on after that. Before a bend it is still fast, so there it ends at the bend. */
  let end: number | null = isStopped ? clamp(brakeWay(flight.speed), 0, left) : null;
  // A tremor can close a way that was open at the launch.
  const [x, y] = cellOf(rig);
  const cells = Math.abs(isUpright ? Math.floor(to[1]) - y : Math.floor(to[0]) - x);
  for (let i = 1; i <= Math.min(cells, Math.ceil(brakeWay(ROCKET.most[level])) + 1); i++) {
    if (!holds(g, level, isUpright ? x : x + dir * i, isUpright ? y + dir * i : y)) continue;
    const open = Math.max(0, (isUpright ? middle(y + dir * (i - 1)) - rig.y : middle(x + dir * (i - 1)) - rig.x) * dir);
    end = Math.min(end ?? open, open);
    break;
  }
  if (end !== null) {
    left = end;
    flight.way = [isUpright ? [to[0], rig.y + dir * left] : [rig.x + dir * left, to[1]]];
  }

  const aside = isUpright ? to[0] - rig.x : to[1] - rig.y;
  const limit = Math.sqrt((flight.way.length > 1 ? ROCKET.bend : ROCKET.end) ** 2 + 2 * ROCKET.brake * left);
  flight.speed = Math.min(flight.speed + ROCKET.speedUp * dt, limit, ROCKET.most[level]);
  const along = Math.abs(aside) < FITS ? dir * Math.min(left, flight.speed * dt) : 0;
  const over = clamp(aside, -ROCKET.aside * dt, ROCKET.aside * dt);
  const [dx, dy] = isUpright ? [over, along] : [along, over];
  // Without Up, a rig never goes down faster than in a long fall. So there, nothing holds it.
  flight.next = [rig.x + dx, rig.y + (input.up ? dy : Math.min(dy, RIG.terminalFall * dt))];
  if (level === 3) breakGround(g, flight, flight.next);
  burn(g, input, Math.abs(dx), dy, dt);
  Object.assign(rig, { vx: dx / dt, vy: dy / dt, ...(!isUpright && { facing: dir < 0 ? -1 : 1 }) });
  flight.roar -= dt;
  if (flight.roar > 0) return;
  tell(g, { kind: 'roar', breaks: flight.breaks });
  Object.assign(flight, { roar: ROCKET.roar, breaks: false });
}

function step(g: Game, level: ActiveLevel, input: Controls, dt: number): void {
  const s = stateOf(g, 'rocket');
  const isInside = isInArena(g);
  // A press in the chamber and one in the shaft above it would launch the rig out of the fight.
  if (isInside !== s.isInside) Object.assign(s, { isInside, again: 0, asked: false });
  const isStopped = isCalledOff(s, input, dt);
  const isNew = isAsked(g, s, input, dt) && canLaunch(g);
  if (s.flight) {
    if (isNew) goOn(g, level, s.flight);
    fly(g, level, s, s.flight, input, isStopped, dt);
    return;
  }
  if (isNew) s.asked = true;
  if (!s.asked || g.rig.action.kind === 'digging') return;
  s.asked = false;
  if (!canLaunch(g) || g.rig.action.kind !== 'free') return;
  launch(g, level, s);
}

function hurt(g: Game): void {
  const s = stateOf(g, 'rocket');
  // A hit pushes the rig somewhere, and that has to count.
  if (s.flight) breakOff(g, s);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function number(v: unknown, lo: number, hi: number): number {
  if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw new Error('the rocket has a wrong number');
  return v;
}

function spot(v: unknown): Spot {
  if (!Array.isArray(v) || v.length !== 2) throw new Error('the rocket flies nowhere');
  return [number(v[0], 0, WORLD.width), number(v[1], -WORLD.skyCeiling, WORLD.soilRows + WORLD.chamberRows)];
}

function readFlight(v: unknown): Flight | null {
  if (v === null) return null;
  if (!isRecord(v) || !Array.isArray(v['way'])) throw new Error('the rocket has no way');
  return {
    way: v['way'].map(spot), speed: number(v['speed'], 0, ROCKET.most[3]), next: spot(v['next']),
    // A save from before this was counted does not have it.
    off: number(v['off'] ?? 0, 0, MOVED), roar: number(v['roar'], 0, ROCKET.roar), breaks: v['breaks'] === true,
  };
}

export const ROCKET_RULES: AugmentRules<RocketState> = {
  name: 'Rocket',
  blurb: 'Stand still and press Up twice to shoot up. Down stops it. It burns as much fuel as a normal flight.',
  levels: ['150 m up an open shaft. Press Up twice on the way for 150 m more', 'All the way to town, around every bend', 'Straight to town, through solid ground'],
  built: 3,
  start: () => ({ isUp: false, isDown: false, held: 0, isInside: false, rest: 0, again: 0, asked: false, flight: null }),
  read(value) {
    if (!isRecord(value)) throw new Error('the rocket has no state');
    return {
      isUp: value['isUp'] === true, isDown: value['isDown'] === true, isInside: value['isInside'] === true,
      held: typeof value['held'] === 'number' ? number(value['held'], 0, ROCKET.hold) : null,
      rest: number(value['rest'], 0, ROCKET.rest), again: number(value['again'], 0, ROCKET.twice),
      asked: value['asked'] === true, flight: readFlight(value['flight']),
    };
  },
  step,
  hurt,
};
