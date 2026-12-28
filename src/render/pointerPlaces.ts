import { RIG, WORLD } from '../config';
import type { Danger } from '../sim/arena';
import { clamp } from '../util';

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
  /** Takes the place of the name and the distance. */
  readonly label?: string;
  /** Half the size of its arrow, if that is another one. */
  readonly size?: number;
  /** It is right under the rig or right over it, so its arrow is there too. */
  readonly isUpright?: boolean;
  /** Its arrow stays on the line to it, further out than the others if they are in the way. Beside that, it would seem to mark something else. */
  readonly isOnLine?: boolean;
  /** The hit that it warns of. */
  readonly danger?: Danger;
}

export const distance = (t: Target): number => Math.hypot(t.dx, t.dy);

export const labelOf = (t: Target): string => t.label ?? `${t.name ?? ''}${Math.round(distance(t) * WORLD.metersPerRow)} m`;

/** A point on the screen, measured from the rig. One unit is the size of an arrow's own tile, at every zoom. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** A part of the screen. For arrows, it is measured from the rig too. */
export interface Area {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
const areaAt = (x: number, y: number, halfWidth: number, halfHeight: number): Area =>
  ({ left: x - halfWidth, right: x + halfWidth, top: y - halfHeight, bottom: y + halfHeight });
/** Whether there is less than this much room between two areas. */
const isClose = (a: Area, b: Area, room: number): boolean =>
  a.left - room < b.right && a.right + room > b.left && a.top - room < b.bottom && a.bottom + room > b.top;

/** Half the size of an arrow, with the edge around it. */
const SIZE = 0.32;
/** How far out an arrow lies on the line to its target. */
const REACH = 2.5;
/** No arrow comes closer to the rig than this, unless its target is close. That keeps the middle of the screen clear. */
const CLEAR = 1.6;
/** The room that a new spot needs around it. Without it, an arrow that only just fits would come and go. */
const SPARE = 0.3;
/** An arrow only leaves a free place for one that costs this much less. */
const BETTER = 2;
/** How far an arrow is from the edge of the rig, if what it points at is right under the rig or over it. */
const UPRIGHT = 0.2;
/** For how many seconds a place on the line has to be better, or nothing may move before an arrow looks beside the rig. Messages can follow each other. */
const WAIT = 1;
/** How far the rig may go over the screen while that counts as nothing. Digging down moves it a bit. */
const STILL = 0.5;
/** How fast arrows and labels follow their spot, in units a second. A new spot can be far away. */
const SPEED = 15;

/** A place for an arrow. */
type Place =
  /** On the line from the rig to its target, so far out. `x` and `y` say on which side its label is. */
  | { readonly kind: 'line'; readonly out: number; readonly x: number; readonly y: number }
  /** In a column on one side of the rig, with the label on the outside, or under the arrow. */
  | { readonly kind: 'beside'; readonly side: number; readonly out: number; readonly row: number; readonly isUnder: boolean }
  /** Right under the rig, or right over it. It points straight up or down from there. */
  | { readonly kind: 'upright'; readonly side: number };
const lineAt = (out: number): readonly Place[] => ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([x, y]) => ({ kind: 'line', out, x, y }));
const ON_LINE = lineAt(REACH);
/** For an arrow that has to stay on its line. */
const FURTHER_OUT = [2.9, 3.3, 3.7, 4.1, 4.5, 4.9, 5.3].flatMap(lineAt);
/** The columns go past a message that covers the rig itself, at the end of the town. */
const BESIDE: readonly Place[] = [1.9, 4.6, 7.3, 10, 12.7].flatMap((out) => [1, -1].flatMap((side) =>
  [0, 0.65, -0.65, 1.3, -1.3, 1.95, -1.95, 2.6, -2.6].flatMap((row) => [false, true].map((isUnder): Place => ({ kind: 'beside', side, out, row, isUnder })))));
const PLACES = [...ON_LINE, ...BESIDE];
const UPRIGHTS: readonly Place[] = [1, -1].map((side) => ({ kind: 'upright', side }));

/** Where an arrow is, and its label from there. */
interface Pose {
  readonly arrow: Point;
  readonly label: Point;
}
/** A place for one arrow in this frame. The lower the cost, the better. */
interface Spot extends Pose {
  readonly place: Place;
  /** How far out it is, or infinity if nothing keeps it from being further out. */
  readonly limit: number;
  readonly cost: number;
}
/** Where an arrow is drawn, which can be on the way to its spot. */
export interface Pointer extends Pose {
  readonly target: Target;
}
/** What covers the screen, as it was when that last changed or the rig last moved over the screen. */
interface View {
  readonly covers: readonly Area[];
  /** All widths and heights together in tiles. It changes with the panels and the zoom, but not while only the rig moves. */
  readonly size: number;
  /** For how many seconds nothing has moved, or null once the arrows have looked beside the rig for better places. */
  readonly rest: number | null;
}
/**
 * The arrows in the last frame, by the key of each target. `better` has the places on the line that are clearly better
 * than where an arrow is, and for how many seconds they have been.
 */
export type Places = Map<string, Pointer & { readonly spot: Spot; readonly better: ReadonlyMap<Place, number>; readonly view: View }>;

const labelWidth = (t: Target): number => labelOf(t).length * 0.07;
const areasOf = (target: Target, { arrow, label }: Pose): [arrow: Area, label: Area] =>
  [areaAt(arrow.x, arrow.y, target.size ?? SIZE, target.size ?? SIZE), areaAt(arrow.x + label.x, arrow.y + label.y, labelWidth(target), 0.16)];

/** How far some areas can go in a direction together, at most `most`, with this much room to the others where they end. */
function reachOf(areas: readonly Area[], { x, y }: Point, others: readonly Area[], most: number, room: number): number {
  for (const area of areas) for (const other of others) {
    const across = [(other.left - area.right - room) / x, (other.right - area.left + room) / x];
    const down = [(other.top - area.bottom - room) / y, (other.bottom - area.top + room) / y];
    const from = Math.max(Math.min(...across), Math.min(...down));
    const to = Math.min(Math.max(...across), Math.max(...down));
    if (from < most && to > most) return reachOf(areas, { x, y }, others, from - 0.001, room);
  }
  return most;
}

/** The arrows look once after each change of the panels or the zoom, when nothing has moved for `WAIT` seconds. */
function nextView(last: View | undefined, covers: readonly Area[], scale: number, dt: number): View {
  const size = scale * covers.reduce((sum, { left, right, top, bottom }) => sum + Math.min(right - left, 99) + Math.min(bottom - top, 99), 0);
  if (!last || Math.abs(size - last.size) > 0.01) return { covers, size, rest: 0 };
  if (last.rest === null || last.rest >= WAIT) return { ...last, rest: null };
  const hasMoved = covers.some(({ left, right, top, bottom }, i) => {
    const was = last.covers[i];
    return !was || [left - was.left, right - was.right, top - was.top, bottom - was.bottom].some((by) => Math.abs(by) > STILL);
  });
  return hasMoved ? { covers, size, rest: 0 } : { ...last, rest: last.rest + dt };
}

/** From an arrow to its target, in tiles. */
export function aimOf({ dx, dy, columns, isUpright }: Target, arrow: Point, scale: number): Point {
  if (isUpright) return { x: 0, y: dy };
  const x = arrow.x * scale;
  return { x: (columns ? clamp(x, ...columns) : dx) - x, y: dy - arrow.y * scale };
}

/** Where an arrow in this place is, at most `limit` out and with this much room to what covers the screen. Null if that is too close to the rig. */
function spotAt(target: Target, place: Place, scale: number, covers: readonly Area[], room: number, limit: number): Spot | null {
  const far = distance(target);
  const ahead = { x: target.dx / far, y: target.dy / far };
  const closest = 0.8 / scale;
  const aside = labelWidth(target) + (target.size ?? SIZE) + 0.03;
  const under = (target.size ?? SIZE) + 0.18;
  const reachFrom = (y: number, label: Point, way: Point, most: number): number =>
    reachOf(areasOf(target, { arrow: { x: 0, y }, label }), way, covers, Math.min(most, limit), room);
  switch (place.kind) {
    case 'line': {
      // An arrow stops short of its target, or it would point away from a close one.
      const wanted = Math.min(place.out, far / scale - Math.max(closest, 0.3 + 0.4 / scale));
      const label = { x: place.x * aside, y: place.y * under };
      const reach = reachFrom(0, label, ahead, wanted);
      if (reach < Math.max(closest, Math.min(wanted, CLEAR))) return null;
      const isFull = reach === wanted;
      // One that something keeps closer would soon have to go again, so any place beside the rig is better.
      const cost = (isFull ? 0 : target.isOnLine ? 3 : 50) + (place.out - REACH) - place.x * ahead.x - place.y * ahead.y;
      return { place, limit: isFull ? Infinity : reach, arrow: { x: ahead.x * reach, y: ahead.y * reach }, label, cost };
    }
    case 'beside': {
      const { side, out, row, isUnder } = place;
      const label = isUnder ? { x: 0, y: under } : { x: side * aside, y: 0 };
      const reach = reachFrom(row, label, { x: side, y: 0 }, out);
      const arrow = { x: side * reach, y: row };
      const aim = aimOf(target, arrow, scale);
      if (reach < CLEAR || Math.hypot(aim.x, aim.y) < 0.4 * scale) return null;
      // In the direction of the target if possible, but messages often cover what is far below the rig. On a narrow
      // screen, a label under its arrow is better than one that goes to the other side whenever the rig turns.
      const cost = 4 + Math.hypot(arrow.x - ahead.x, arrow.y - ahead.y) + (Math.abs(row) > 1 ? 1 : 0) + (isUnder ? 0.5 : 0);
      return { place, limit: reach, arrow, label, cost };
    }
    case 'upright': {
      if (!target.isUpright) return null;
      const arrow = { x: 0, y: place.side * ((RIG.halfHeight + UPRIGHT) / scale + (target.size ?? SIZE)) };
      const pose = { arrow, label: { x: 0, y: 0 } };
      if (areasOf(target, pose).some((area) => covers.some((cover) => isClose(area, cover, 0)))) return null;
      return { place, limit: Infinity, ...pose, cost: place.side * target.dy > 0 ? 0 : 3 };
    }
    default: { const never: never = place; throw new Error(`unknown place ${String(never)}`); }
  }
}

/** The next point on the way from one to another. */
function toward(from: Point, to: Point, dt: number): Point {
  const [x, y] = [from.x - to.x, from.y - to.y];
  const left = Math.max(0, 1 - (SPEED * dt) / (Math.hypot(x, y) || 1));
  return { x: to.x + x * left, y: to.y + y * left };
}

/**
 * Finds a spot for every arrow and its label. The targets come nearest first. An arrow stays where it is until something
 * covers it, or until another place has been clearly better for a while. `covers` is what lies over the ground, and
 * `places` holds what this found in the last frame, `dt` seconds ago.
 */
export function layPointers(targets: readonly Target[], scale: number, covers: readonly Area[], places: Places, dt: number): Pointer[] {
  const before = new Map(places);
  places.clear();
  const taken: Area[] = [];
  // It takes up less than this when the arrows are bigger.
  const rig = areaAt(0, 0, 0.4, 0.4);
  const view = nextView([...before.values()][0]?.view, covers, scale, dt);
  for (const [i, target] of targets.entries()) {
    const known = target.isOnLine ? [...PLACES, ...FURTHER_OUT] : PLACES;
    const last = before.get(target.key);
    /** The cost of going to a spot. The way there counts too, so an arrow that has to move does not go far. */
    const costOf = ({ arrow, cost }: Spot): number => cost + (last ? Math.hypot(arrow.x - last.spot.arrow.x, arrow.y - last.spot.arrow.y) * 0.3 : 0);
    /** The best spot with this much room to what covers the screen, and to the others. */
    const best = (among: readonly Place[], others: readonly Area[], room: number, limit = Infinity, most = Infinity): Spot | undefined =>
      among.flatMap((place) => spotAt(target, place, scale, covers, room, limit) ?? [])
        .filter((spot) => {
          const [arrow, label] = areasOf(target, spot);
          return spot.cost < most && !isClose(label, rig, 0) && !others.some((other) => isClose(arrow, other, room) || isClose(label, other, room));
        })
        .sort((a, b) => costOf(a) - costOf(b))[0];
    // An arrow that moves leaves the others where they are, if there is room elsewhere.
    const all = [...taken, ...targets.slice(i + 1).flatMap((t) => { const other = before.get(t.key); return other ? areasOf(other.target, other.spot) : []; })];
    const bestNew = (among: readonly Place[], most?: number): Spot | undefined => best(among, all, SPARE, Infinity, most);
    const better = new Map<Place, number>();
    // While the rig drives on past a panel, a better place beside it would soon be covered again. So only the line counts.
    if (last) for (const place of ON_LINE) if (bestNew([place], last.spot.cost - BETTER)) better.set(place, (last.better.get(place) ?? 0) + dt);
    const spot = (target.isUpright ? best(UPRIGHTS, taken, 0) : undefined)
      ?? bestNew(ON_LINE.filter((place) => (better.get(place) ?? 0) >= WAIT))
      ?? (last?.spot.place.kind === 'beside' && (view.rest ?? 0) >= WAIT ? bestNew(BESIDE, last.spot.cost - BETTER) : undefined)
      ?? (last && best([last.spot.place], taken, 0, last.spot.limit))
      ?? bestNew(known) ?? best(known, taken, 0);
    if (!spot) continue;
    taken.push(...areasOf(target, spot));
    // An arrow does not go over the rig to the other side. It appears there.
    const from = last && last.arrow.x * spot.arrow.x + last.arrow.y * spot.arrow.y > -1 ? last : null;
    places.set(target.key, {
      target, spot, better, view,
      arrow: from ? toward(from.arrow, spot.arrow, dt) : spot.arrow,
      label: from ? toward(from.label, spot.label, dt) : spot.label,
    });
  }
  return [...places.values()];
}
