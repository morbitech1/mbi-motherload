import { WORLD } from '../config';
import { clamp, lerp, pick, smoothstep } from '../util';

/** Something an arrow points at, measured in tiles from the rig. */
export interface Target {
  /** What it is, from one frame to the next. */
  readonly key: string;
  readonly dx: number;
  readonly dy: number;
  /** The first and the last column of something wide. An arrow points at the nearest one. */
  readonly columns?: readonly [first: number, last: number];
  /** The cell that shows it. */
  readonly cell: readonly [x: number, y: number];
  readonly color: string;
  readonly name?: string;
}

export const distance = (t: Target): number => Math.hypot(t.dx, t.dy);

export const labelOf = (t: Target): string => `${t.name ?? ''}${Math.round(distance(t) * WORLD.metersPerRow)} m`;

/** A place on the screen, measured from the rig. One unit is the size of an arrow's own tile, at every zoom. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** The middle of something and half its size. */
interface Box extends Point {
  readonly w: number;
  readonly h: number;
}
const touch = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;
const grow = (box: Box, by: number): Box => ({ ...box, w: box.w + by, h: box.h + by });

/** A part of the screen. For arrows, it is measured from the rig. */
export interface Room {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
export const EVERYWHERE: Room = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };

/** The size of what two parts of the screen share. */
const shared = (a: Room, b: Room): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** The part of a room that no panel covers and that has the most of what is near the rig. It lies on one side of each panel. */
function roomBeside(panels: readonly Room[], near: Room, room: Room): Room {
  const panel = panels.find((p) => shared(p, room) > 0);
  if (!panel) return room;
  return [{ ...room, bottom: panel.top }, { ...room, top: panel.bottom }, { ...room, left: panel.right }, { ...room, right: panel.left }]
    .map((part) => (shared(part, near) > 0 ? roomBeside(panels, near, part) : part))
    .reduce((most, other) => (shared(other, near) > shared(most, near) ? other : most));
}

/** The best room for arrows. It stays the last one while that is free and nearly as good, so arrows do not go back and forth between two. */
export function chooseRoom(panels: readonly Room[], near: Room, screen: Room, last: Room | null): Room {
  const best = roomBeside(panels, near, screen);
  return last && !panels.some((p) => shared(p, last) > 0) && shared(best, near) < shared(last, near) * 1.2 ? last : best;
}

const isInside = (box: Box, room: Room): boolean =>
  box.x - box.w >= room.left && box.x + box.w <= room.right && box.y - box.h >= room.top && box.y + box.h <= room.bottom;

/** Where an arrow and its label are. They stay there for as long as that place is free. */
interface Place {
  /** One of the places beside the rig, or null on the line from the rig to the target. */
  readonly beside: number | null;
  /** One of the places around the arrow, for its label. */
  readonly side: number;
  /** Where they are drawn, which can be on the way to that place. The label is measured from its arrow. */
  readonly arrow: Point;
  readonly label: Point;
}
export interface Pointer extends Place {
  readonly target: Target;
}
/** An arrow from an earlier frame, and for how many seconds it has been beside the rig or on its line. */
interface Kept extends Pointer { readonly age: number }
/** The arrows in the last frame, by the key of each target. */
export type Places = Map<string, Kept>;
const NOWHERE: Places = new Map();

/** From the middle of an arrow to its tip, with the edge around it. */
const TIP = 0.33;
/** How far out a single arrow lies, how much further out the next one in the same direction does, and the least between two arrows. */
const REACH = 2.5;
const NEXT = 1.3;
const APART = 0.6;
/** No arrow comes closer to the rig than this, unless its target is close or there is no room elsewhere. That keeps the middle of the screen clear. */
const CLEAR = 1.6;
/** The room that a new place needs around it. Without it, an arrow that only just fits would come and go. */
const SPARE = 0.12;
/** Seconds that an arrow stays beside the rig before it looks for room on its line again. */
const STAY = 0.5;
/** How fast arrows and labels move to a new place: at most this many units a second, and slower close to it. */
const SPEED = 15;
const EASE = 30;
/** How fast the edge of the room can push them. That is more than the rig can fall, so only something new on the screen covers them for a moment. */
const PUSH = 17;

/** How far an arrow can go in a direction before its tip leaves the room. */
function exitOf(x: number, y: number, room: Room): number {
  const across = x > 0 ? (room.right - TIP) / x : x < 0 ? (room.left + TIP) / x : Infinity;
  const down = y > 0 ? (room.bottom - TIP) / y : y < 0 ? (room.top + TIP) / y : Infinity;
  return Math.min(across, down);
}

/** How far out an arrow can lie, to stay inside another one that is `reach` out. `cos` is of the angle between them. */
function insideOf(reach: number, cos: number): number {
  if (cos <= 0) return Infinity;
  const across = reach * Math.sqrt(Math.max(0, 1 - cos * cos));
  // Where the two lines are far enough apart the limit rises quickly, but it does not jump.
  return reach * cos + (across < APART ? -Math.sqrt(APART * APART - across * across) : (across - APART) * 4);
}

/**
 * How far out every arrow lies on the line from the rig to its target, or null if there is no room for all of them.
 * The targets come nearest first, and arrows in nearly the same direction keep that order. The edges of the room move
 * while the camera catches up with the rig. This follows them without any steps, so no arrow trembles.
 */
function reachesOf(targets: readonly Target[], scale: number, room: Room, spare: number): number[] | null {
  const nearest = 0.8 / scale;
  const reaches: number[] = [];
  for (let i = targets.length - 1; i >= 0; i--) {
    const target = pick(targets, i);
    const far = distance(target);
    if (nearest + 0.4 > far / scale) return null;
    let reach = REACH;
    let limit = exitOf(target.dx / far, target.dy / far, room) - spare;
    for (const [j, other] of targets.entries()) {
      const cos = (target.dx * other.dx + target.dy * other.dy) / far / distance(other);
      if (j < i) reach += NEXT * smoothstep(0.84, 0.94, cos);
      if (j > i) limit = Math.min(limit, insideOf(pick(reaches, j), cos));
    }
    // An arrow stops short of its target, or it would point away from a close one.
    reach = Math.min(reach, Math.max(nearest, far / scale - Math.max(nearest, 0.3 + 0.4 / scale)));
    if (limit < Math.max(nearest, reach < REACH ? 0 : CLEAR)) return null;
    reaches[i] = Math.min(reach, limit);
  }
  return reaches;
}

/** The last place if it is still free, or else the first one that is, if possible with room around it. */
function choose(options: readonly number[], last: number | undefined, isFree: (option: number, spare: number) => boolean): number | undefined {
  if (last !== undefined && isFree(last, 0)) return last;
  return options.find((option) => isFree(option, SPARE / 2)) ?? options.find((option) => isFree(option, 0));
}

const rigBox = (scale: number): Box => ({ x: 0, y: 0, w: 0.4 / scale, h: 0.4 / scale });
const arrowBox = (x: number, y: number): Box => ({ x, y, w: 0.25, h: 0.25 });
const labelWidth = (t: Target): number => labelOf(t).length * 0.07;
const labelBox = (t: Target, arrow: Point, label: Point): Box => ({ x: arrow.x + label.x, y: arrow.y + label.y, w: labelWidth(t), h: 0.16 });

/** The places for a label, from its arrow. The first one is ahead of it. */
const SIDES = [0, 1, 2, 3, 4];
const [RIGHT, LEFT] = [1, 2];
function sideAt(side: number, target: Target): Point {
  const far = distance(target);
  const aside = labelWidth(target) + 0.35;
  const [x, y] = pick([[target.dx / far * 0.75, target.dy / far * 0.6], [aside, 0], [-aside, 0], [0, 0.5], [0, -0.5]] as const, side);
  return { x, y };
}

/**
 * Puts arrows on the lines to their targets, each with a label, or gives null if there is no room for all of them.
 * `spare` is what has to stay free around everything.
 */
function layOnLines(targets: readonly Target[], scale: number, room: Room, places: Places, spare: number): Pointer[] | null {
  const reaches = reachesOf(targets, scale, room, spare);
  if (!reaches) return null;
  const arrows = targets.map((t, i) => arrowBox(t.dx / distance(t) * pick(reaches, i), t.dy / distance(t) * pick(reaches, i)));
  if (!arrows.every((arrow) => isInside(arrow, room))) return null;
  const taken = [rigBox(scale), ...arrows];
  const pointers: Pointer[] = [];
  for (const [i, target] of targets.entries()) {
    const arrow = pick(arrows, i);
    const side = choose(SIDES, places.get(target.key)?.side, (option, more) => {
      const box = grow(labelBox(target, arrow, sideAt(option, target)), spare + more);
      return isInside(box, room) && !taken.some((other) => other !== arrow && touch(box, other));
    });
    if (side === undefined) return null;
    const label = sideAt(side, target);
    taken.push(labelBox(target, arrow, label));
    pointers.push({ target, beside: null, side, arrow, label });
  }
  return pointers;
}

/** From an arrow to its target, in tiles. */
export function aimOf({ dx, dy, columns }: Target, arrow: Point, scale: number): Point {
  const x = arrow.x * scale;
  return { x: (columns ? clamp(x, ...columns) : dx) - x, y: dy - arrow.y * scale };
}

/** The places beside the rig: a column on each side, one further out for each, and one closer to the rig for when nothing else is free. */
const BESIDE = [0, 2.7, -1.1].flatMap((out) => [1, -1].flatMap((way) => [0, 0.65, -0.65, 1.3, -1.3].map((y) => ({ way, out, y }))));

/** Puts an arrow beside the rig, as close as possible to the direction of its target, with the label on the outside. */
function layBeside(target: Target, taken: readonly Box[], scale: number, room: Room, places: Places): Pointer | null {
  const placeAt = (option: number): Pointer => {
    const { way, out, y } = pick(BESIDE, option);
    const side = way > 0 ? RIGHT : LEFT;
    // At the edge of the clear middle, or as close to that as the room is.
    const start = pushInside({ x: way * (CLEAR + 0.3), y: 0, w: TIP, h: TIP }, room);
    return { target, beside: option, side, arrow: { x: start.x + way * out, y: start.y + y }, label: sideAt(side, target) };
  };
  const far = distance(target);
  const wayOff = ({ arrow }: Pointer): number => Math.hypot(arrow.x - target.dx / far, arrow.y - target.dy / far);
  const isFree = (option: number, spare: number): boolean => {
    const { arrow, label } = placeAt(option);
    const aim = aimOf(target, arrow, scale);
    return Math.hypot(aim.x, aim.y) > 0.4 * scale
      && [arrowBox(arrow.x, arrow.y), labelBox(target, arrow, label)].map((box) => grow(box, spare))
        .every((box) => isInside(box, room) && !taken.some((other) => touch(box, other)));
  };
  const options = [...BESIDE.keys()].sort((a, b) => wayOff(placeAt(a)) - wayOff(placeAt(b)));
  const clear = options.filter((option) => pick(BESIDE, option).out >= 0);
  const beside = choose(clear, clear.find((option) => option === places.get(target.key)?.beside), isFree) ?? options.find((option) => isFree(option, 0));
  return beside === undefined ? null : placeAt(beside);
}

/** Goes from one point to another, but only this part of the way and this far. */
function toward(from: Point, to: Point, most: number, share = 1): Point {
  const way = Math.hypot(to.x - from.x, to.y - from.y);
  const part = way * share > most ? most / way : share;
  return { x: lerp(from.x, to.x, part), y: lerp(from.y, to.y, part) };
}
const glide = (from: Point, to: Point, dt: number): Point => toward(from, to, SPEED * dt, 1 - Math.exp(-dt * EASE));

/** Moves an arrow back from a target that it would cover. That can happen while the rig goes past a close one. */
function keepOff(target: Target, arrow: Point, scale: number): Point {
  const aim = aimOf(target, arrow, scale);
  const away = Math.hypot(aim.x, aim.y) / scale;
  const back = away > 0 ? Math.max(0, 0.4 / away - 1) / scale : 0;
  return { x: arrow.x - aim.x * back, y: arrow.y - aim.y * back };
}

/** Moves something into the room, as far as it fits. */
const pushInside = ({ x, y, w, h }: Box, room: Room): Point => ({
  x: clamp(x, room.left + w, room.right - w),
  y: clamp(y, room.top + h, room.bottom - h),
});

/**
 * Finds a place for every arrow and its label. The targets come nearest first. An arrow lies on the line to its
 * target. Where many targets lie in one direction and there is no room for that, the nearest ones stay on the line and
 * the others go beside the rig. `places` holds what this found in the last frame, `dt` seconds ago.
 */
export function layPointers(targets: readonly Target[], scale: number, room: Room, places: Places, dt: number): Pointer[] {
  let pointers: Pointer[] = [];
  const beside: Target[] = [];
  for (const target of targets) {
    const together = [...pointers.map((p) => p.target), target];
    // To come to its line, an arrow needs more room than to stay there.
    const last = places.get(target.key);
    const canCome = last?.beside === null || ((last?.age ?? STAY) >= STAY && layOnLines(together, scale, room, NOWHERE, SPARE) !== null);
    const next = canCome && layOnLines(together, scale, room, places, 0);
    if (next) pointers = next;
    else beside.push(target);
  }
  for (const target of beside) {
    const taken = pointers.flatMap((p) => [arrowBox(p.arrow.x, p.arrow.y), labelBox(p.target, p.arrow, p.label)]);
    const pointer = layBeside(target, taken, scale, room, places);
    if (pointer) pointers.push(pointer);
  }
  const before = new Map(places);
  places.clear();
  return targets.flatMap((target) => {
    const goal = pointers.find((p) => p.target === target);
    if (!goal) return [];
    const last = before.get(target.key);
    // On the way to a new place, both still stay on the screen.
    const arrow = last
      ? keepOff(target, toward(last.arrow, pushInside({ ...glide(last.arrow, goal.arrow, dt), w: TIP, h: TIP }, room), PUSH * dt), scale)
      : goal.arrow;
    const { x, y } = last ? pushInside(labelBox(target, arrow, glide(last.label, goal.label, dt)), room) : labelBox(target, arrow, goal.label);
    const pointer = { ...goal, arrow, label: last ? toward(last.label, { x: x - arrow.x, y: y - arrow.y }, PUSH * dt) : goal.label };
    places.set(target.key, { ...pointer, age: last && (last.beside === null) === (goal.beside === null) ? last.age + dt : 0 });
    return [pointer];
  });
}
