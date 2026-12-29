import { RIG, WORLD } from '../src/config';
import { PART_IDS } from '../src/data/parts';
import { CEILING, FLOOR, isInArena } from '../src/sim/arena';
import { dangerAt } from '../src/sim/boss';
import { step, useItem } from '../src/sim/game';
import { listenerHealth, LISTENER, mouthAt, pathOf, throatOf, type Act, type Listener, type Side, type Spot } from '../src/sim/listener';
import { createGame, maxFuel, maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, isSolid, setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { DT, listenerOf } from './helpers';

/** How a simulated driver goes about the fight. */
export interface Style {
  /** Seconds until they see what has changed. */
  readonly reaction: number;
  /** What they do in the open throat: go by its signs, get out at each of them, get out after so many seconds, or stay. */
  readonly throat: 'reads' | 'leaves' | 'stays' | number;
  /** Makes a noise to call it, and stops while it listens. */
  readonly noise: 'bait' | 'never' | 'always';
  /** What they do when a sign shows: get out of what is red, or always the same thing. `out` is away from the wall that they drill, and `in` is on into it. */
  readonly dodges: 'reads' | 'out' | 'in' | 'down' | 'up' | 'never';
  /** How often they miss a sign completely. */
  readonly slips: number;
  readonly charges: number;
  /** Trusts the red arrow more than the signs. */
  readonly arrow?: boolean;
  /** Signs that they do not react to at all. */
  readonly ignores?: readonly Sign[];
  /** Gets out of what is red by as little as it takes, and not by whole tiles. */
  readonly least?: boolean;
  /** Only goes to the throat if it is this many tiles away at most. */
  readonly near?: number;
  /** Only makes noise in these columns. */
  readonly home?: readonly [from: number, to: number];
}

/** From the left or right, from below or above, after a noise, right after another attack or for the engine, a false one, and the two of the throat. */
export type Sign = 'sides' | 'columns' | 'noise' | 'follow' | 'lies' | 'shaking' | 'closing';

function isIgnored({ ignores = [] }: Style, act: Act): boolean {
  const is = (sign: Sign): boolean => ignores.includes(sign);
  if (act.kind === 'gape') { const throat = throatOf(act); return (throat === 'closing' && is('closing')) || ((throat === 'shaking' || throat === 'shakes') && is('shaking')); }
  if (act.kind !== 'feint' && act.kind !== 'rise' && act.kind !== 'burst') return false;
  const { side } = act.kind === 'feint' ? act.lie : act.spot;
  return (act.kind === 'feint' && is('lies')) || is(act.blind ? 'follow' : 'noise') || is(side === 'left' || side === 'right' ? 'sides' : 'columns');
}

export const STYLES = {
  careful: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03, charges: 0 },
  bomber: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03, charges: 4 },
  sharp: { reaction: 0.2, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.02, charges: 0, arrow: true },
  /** Needs 0.4 s to react, and misses one sign in ten. */
  ordinary: { reaction: 0.4, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.1, charges: 0 },
  ordinaryArrow: { reaction: 0.4, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.1, charges: 0, arrow: true },
  clumsy: { reaction: 0.45, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.3, charges: 0 },
  silent: { reaction: 0.25, throat: 'reads', noise: 'never', dodges: 'reads', slips: 0.03, charges: 0 },
  noisy: { reaction: 0.25, throat: 'reads', noise: 'always', dodges: 'reads', slips: 0.03, charges: 0 },
  careless: { reaction: 0.25, throat: 'stays', noise: 'always', dodges: 'never', slips: 0, charges: 0 },
  // These go through the same loop each time: a noise at a wall, one step, the drill, and out.
  loopOut: { reaction: 0.25, throat: 'leaves', noise: 'bait', dodges: 'out', slips: 0, charges: 0 },
  loopIn: { reaction: 0.25, throat: 'leaves', noise: 'bait', dodges: 'in', slips: 0, charges: 0 },
  loopDown: { reaction: 0.25, throat: 'leaves', noise: 'bait', dodges: 'down', slips: 0, charges: 0 },
  loopUp: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'up', slips: 0, charges: 0 },
  loopReads: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'out', slips: 0, charges: 0 },
  loopClock: { reaction: 0.25, throat: 1.5, noise: 'bait', dodges: 'out', slips: 0, charges: 0 },
} as const satisfies Record<string, Style>;

type Cell = readonly [x: number, y: number];
const keyOf = (x: number, y: number): number => y * WORLD.width + x;
/** What the lamp or the open throat has shown so far. A driver knows no more than that. */
const isKnown = (g: Game, x: number, y: number): boolean => g.seen[keyOf(x, y)] === 1;
const isOpen = (g: Game, x: number, y: number): boolean => x >= 0 && x < WORLD.width && y > CEILING - 8 && y < FLOOR && isKnown(g, x, y) && !isSolid(g.world, x, y);

const canDig = (g: Game, x: number, y: number): boolean => x >= 0 && x < WORLD.width && getCell(g.world, x, y) === CELL.loose;

/** The cheapest way to a cell that is good enough, through open cells and through loose ground if `digs` allows it. */
function wayTo(g: Game, isGoal: (x: number, y: number) => boolean, digs: number): Cell[] | null {
  const from: Cell = [Math.floor(g.rig.x), Math.floor(g.rig.y)];
  const cost = new Map<number, number>([[keyOf(...from), 0]]);
  const before = new Map<number, Cell>();
  const open: { at: Cell; far: number }[] = [{ at: from, far: 0 }];
  while (open.length > 0) {
    open.sort((a, b) => b.far - a.far);
    const { at: [x, y], far } = open.pop()!;
    if (far > (cost.get(keyOf(x, y)) ?? Infinity)) continue;
    if (isGoal(x, y)) {
      const way: Cell[] = [[x, y]];
      for (let at = before.get(keyOf(x, y)); at; at = before.get(keyOf(...at))) way.unshift(at);
      return way;
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || nx >= WORLD.width || ny >= FLOOR || ny < CEILING - 8) continue;
      const free = isOpen(g, nx, ny);
      // The drill has no hold on the ground while the rig stands in the throat.
      if (!free && g.rig.onBoss && y === from[1]) continue;
      if (!free && (dy < 0 || digs === Infinity || (isKnown(g, nx, ny) && getCell(g.world, nx, ny) !== CELL.loose))) continue;
      // A dig to the side needs ground under the rig, and a flight there takes time too.
      const next = far + (free ? 1 : digs) + (!free && dy === 0 && !isSolid(g.world, x, y + 1) ? 6 : 0);
      if (next >= (cost.get(keyOf(nx, ny)) ?? Infinity)) continue;
      cost.set(keyOf(nx, ny), next);
      before.set(keyOf(nx, ny), [x, y]);
      open.push({ at: [nx, ny], far: next });
    }
  }
  return null;
}

/** The keys that bring the rig to the next cell on its way. */
function follow(g: Game, way: readonly Cell[] | null): Partial<Controls> {
  const { rig } = g;
  if (!way || way.length === 0) return {};
  const [tx, ty] = way[1] ?? way[0]!;
  const [cx, cy] = way[0]!;
  const gap = tx + 0.5 - rig.x;
  const isWall = isSolid(g.world, tx, ty);
  if (tx !== cx) {
    // Holds its height while it flies over a gap.
    const holds = !rig.grounded && !isWall && rig.y + rig.vy * 0.15 > ty + 0.6;
    return { left: gap < -0.05, right: gap > 0.05, up: holds };
  }
  const near = Math.abs(gap) < 0.1;
  const aim = { left: gap < -0.1, right: gap > 0.1 };
  if (ty < cy) return { ...aim, up: Math.abs(gap) < 0.3 };
  if (ty > cy) return near && isWall ? { down: true } : aim;
  return aim;
}

const isSafe = (spot: Spot, x: number, y: number): boolean => {
  const { left, right, top, bottom } = pathOf(spot);
  return x < left || x >= right || y < top - 1 || y >= bottom;
};

/** The side that the red arrow shows, as a driver reads it: the way that it points most. */
function sideOfArrow(g: Game): Side | null {
  const danger = dangerAt(g);
  if (!danger) return null;
  const [dx, dy] = [danger.x - g.rig.x, danger.y - g.rig.y];
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'above' : 'below';
}

/** Where the driver thinks that it comes out. All that they see of a false sign is the sign. The arrow only says the side. */
function signOf(g: Game, style: Style): Spot | null {
  const { act } = listenerOf(g);
  if (act.kind === 'rise' || act.kind === 'burst') return act.spot;
  if (act.kind !== 'feint') return null;
  const side = style.arrow ? sideOfArrow(g) : null;
  if (!side) return act.lie;
  return { ...act.lie, side, top: act.lie.floor - (side === 'left' || side === 'right' ? LISTENER.tall : LISTENER.rows) };
}

/** A cell in a hollow next to loose ground that it can dig, so that a noise there opens the throat. */
function isBaitPlace(g: Game, x: number, y: number): boolean {
  if (!isOpen(g, x, y) || y <= CEILING || !isSolid(g.world, x, y + 1)) return false;
  let open = 0;
  for (let row = y - 2; row <= y; row++) for (let column = x - 1; column <= x + 1; column++) if (row >= CEILING && isOpen(g, column, row)) open++;
  return open >= LISTENER.hollowCells;
}

export interface Fight { readonly won: boolean; readonly lost: boolean; readonly seconds: number; readonly hits: number; readonly gapes: number; readonly hull: number; readonly left: number }

/** A rig with parts of one tier that has just dug its shaft into the chamber. */
export function enterChamber(seed: number, tier: number, bossNumber = 2): Game {
  const g = createGame(seed, undefined, bossNumber);
  for (const part of PART_IDS) g.upgrades[part] = tier;
  const x = 5 + ((seed * 7) % 30);
  for (let y = CEILING - 14; y <= CEILING; y++) setCell(g.world, x, y, CELL.empty);
  Object.assign(g.rig, { x: x + 0.5, y: CEILING + 1 - RIG.halfHeight, hull: maxHull(g), fuel: maxFuel(g), grounded: true });
  return g;
}

/** What a driver can see of it. */
const looksOf = ({ act }: Listener): string => (act.kind === 'gape' ? `gape ${throatOf(act)}` : act.kind);

/** On which side the wall was at the last noise, and where the rig was when the last sign came. */
interface Step { x: number; y: number; wall: number; opened: number }

export function simulate(g: Game, style: Style, limit = 400, onStep: (dt: number) => void = () => {}): Fight {
  const l = listenerOf(g);
  const { rig } = g;
  // The driver has dice of their own, so the boss does the same against each.
  const rng = makeRng(g.seed ^ 0x51f15e);
  let [hits, gapes, seconds, wait] = [0, 0, 0, 0];
  let [seen, wasKind, slip]: [string, string, boolean] = ['roam', '', false];
  let input: Partial<Controls> = {};
  let charges = style.charges;
  const from: Step = { x: rig.x, y: rig.y, wall: 1, opened: 0 };
  let planIn = 0;
  for (; seconds < limit && g.status.kind === 'active' && l.mode !== 'fallen'; seconds += DT) {
    const { act } = l;
    if (rig.action.kind === 'digging' && act.kind === 'roam') from.wall = rig.action.dir === 'left' ? -1 : 1;
    if (looksOf(l) !== wasKind) {
      if (act.kind === 'gape' && !wasKind.startsWith('gape')) { gapes++; from.opened = g.playTime; }
      wasKind = looksOf(l);
      wait = style.reaction;
      if (wasKind === 'rise' || wasKind === 'feint' || wasKind === 'gape closing') slip = rng() < style.slips;
      if (act.kind === 'rise' || act.kind === 'feint') Object.assign(from, { x: rig.x, y: rig.y });
    }
    wait -= DT;
    if (wait <= 0) seen = wasKind;
    planIn -= DT;
    if (planIn <= 0) {
      planIn = 0.05;
      input = plan(g, style, seen, slip, from, () => { if (charges <= 0) return false; charges -= 1; g.items.breach = 1; return useItem(g, 'breach'); });
    }
    step(g, { ...NO_INPUT, ...input }, DT);
    onStep(DT);
    hits += g.events.splice(0).filter((e) => e.kind === 'caught').length;
  }
  return { won: l.mode === 'fallen', lost: g.status.kind !== 'active' && l.mode !== 'fallen', seconds, hits, gapes, hull: rig.hull / maxHull(g), left: l.hp / listenerHealth(g.bossNumber, g.bossKinds) };
}

/** A driver with only one trick: a noise right under their shaft, up into it at each sign, and down again when the throat is open. */
export function simulateHiding(g: Game, limit = 300): Pick<Fight, 'won' | 'hits' | 'left'> {
  const l = listenerOf(g);
  const { rig } = g;
  const middle = Math.floor(rig.x) + 0.5;
  let [hits, wait, was, seen, stays] = [0, 0, '', '', 0];
  for (let t = 0; t < limit && g.status.kind === 'active' && l.mode !== 'fallen'; t += DT) {
    if (looksOf(l) !== was) [was, wait] = [looksOf(l), 0.25];
    wait -= DT;
    if (wait <= 0) seen = was;
    const up = { left: rig.x > middle + 0.06, right: rig.x < middle - 0.06, up: rig.y > CEILING - 1.3 || rig.vy > 0.5 };
    // After each noise, it waits up there for a moment to see what comes.
    stays = rig.action.kind === 'digging' ? 0.5 : stays - DT;
    const isOpenNow = seen.startsWith('gape') && seen !== 'gape closing';
    const input = seen === 'wake' ? {} : isOpenNow || (seen === 'roam' && stays <= 0) ? { ...up, up: false, down: true } : up;
    step(g, { ...NO_INPUT, ...input }, DT);
    hits += g.events.splice(0).filter((e) => e.kind === 'caught').length;
  }
  return { won: l.mode === 'fallen', hits, left: l.hp / listenerHealth(g.bossNumber, g.bossKinds) };
}

/** The shortest move out of what is red: to the side, or up. */
function leastMove(g: Game, sign: Spot): Partial<Controls> {
  const { rig } = g;
  const { left, right, top } = pathOf(sign);
  const grace = RIG.halfWidth * 0.6 + 0.05;
  if (rig.x + grace <= left || rig.x - grace >= right || rig.y + RIG.halfHeight <= top) return {};
  const [toLeft, toRight, toTop] = [left > 0 ? rig.x + grace - left : Infinity, right < WORLD.width ? right - rig.x + grace : Infinity, rig.y + RIG.halfHeight - top];
  if (toTop < Math.min(toLeft, toRight) * 0.5) return { up: true };
  return toLeft < toRight ? { left: true } : { right: true };
}

/** While it wakes up, the driver looks for a hollow, and waits there. */
function scout(g: Game): Partial<Controls> {
  const [cx, cy] = [Math.floor(g.rig.x), Math.floor(g.rig.y)];
  if (isBaitPlace(g, cx, cy) && isBaitPlace(g, cx - 1, cy) && isBaitPlace(g, cx + 1, cy)) return {};
  return follow(g, wayTo(g, (x, y) => isBaitPlace(g, x, y) && isBaitPlace(g, x - 1, y) && isBaitPlace(g, x + 1, y), 2)
    ?? wayTo(g, (x, y) => !isKnown(g, x, y) && y > CEILING + 1 && y < FLOOR - 1, 2));
}

function plan(g: Game, style: Style, seen: string, slip: boolean, from: Step, bomb: () => boolean): Partial<Controls> {
  const { act } = listenerOf(g);
  const { rig } = g;
  const [cx, cy] = [Math.floor(rig.x), Math.floor(rig.y)];
  if (!isInArena(g)) return follow(g, wayTo(g, (_, y) => y > CEILING, 2));
  const sign = signOf(g, style);
  if ((seen === 'feint' || seen === 'rise' || seen === 'burst') && sign) {
    if (isIgnored(style, act)) return {};
    const gone = (rig.x - from.x) * from.wall;
    if (style.dodges === 'out') return gone > -2.6 ? { left: from.wall > 0, right: from.wall < 0 } : {};
    if (style.dodges === 'in') return gone < 2.4 ? { left: from.wall < 0, right: from.wall > 0 } : {};
    if (style.dodges === 'up') return { up: rig.y > from.y - 3.4 };
    if (style.dodges === 'down') return rig.y < from.y + 0.9 ? { down: true } : {};
    if (style.dodges === 'reads' && !slip) {
      if (style.least) return leastMove(g, sign);
      if (isSafe(sign, cx, cy) && isSafe(sign, Math.floor(rig.x - 0.25), cy) && isSafe(sign, Math.floor(rig.x + 0.25), cy)) return {};
      return follow(g, wayTo(g, (x, y) => isSafe(sign, x, y), 2));
    }
    return style.noise === 'always' ? { down: true } : {};
  }
  if (seen.startsWith('gape') && act.kind === 'gape') {
    const middle = act.spot.column;
    const isSign = seen === 'gape shaking' || seen === 'gape closing' || seen === 'gape shakes';
    if (style.near !== undefined && !rig.onBoss && Math.abs(rig.x - middle - 0.5) > style.near) return {};
    const isTime = isIgnored(style, act) ? false : style.throat === 'reads' ? seen === 'gape closing' && !slip : style.throat === 'leaves' ? isSign : style.throat === 'stays' ? false : g.playTime - from.opened > style.throat;
    if (!isTime) {
      if (rig.onBoss) return { down: true, left: rig.x > middle + 1.2, right: rig.x < middle - 0.2 };
      // Next to the throat, the drill takes the rig in.
      if (rig.grounded && mouthAt(g.world, listenerOf(g), rig.x, rig.y + RIG.halfHeight)) return { down: true };
      return follow(g, wayTo(g, (x, y) => Math.abs(x - middle) <= 1 && y === act.spot.floor - 1, 2));
    }
    return follow(g, wayTo(g, (x, y) => Math.abs(x - middle) > 1 || y <= act.spot.floor - 3, 2));
  }
  if (style.noise === 'never') return {};
  if (style.noise === 'always') return { [Math.floor(rig.x / 9) % 2 === 0 ? 'right' : 'left']: true };
  if (seen === 'listen') return {};
  if (seen === 'wake' && act.kind === 'wake') return scout(g);
  if (seen !== 'roam' || act.kind !== 'roam') return {};
  const isHome = (x: number): boolean => !style.home || (x >= style.home[0] && x <= style.home[1]);
  if (isBaitPlace(g, cx, cy) && isHome(cx) && rig.grounded) {
    if (bomb()) return {};
    if (rig.action.kind === 'digging') return {};
    if (canDig(g, cx + 1, cy) && isOpen(g, cx - 1, cy) && isOpen(g, cx - 2, cy)) return { right: true };
    if (canDig(g, cx - 1, cy) && isOpen(g, cx + 1, cy) && isOpen(g, cx + 2, cy)) return { left: true };
  }
  // At a wall, with the way out on the other side.
  const isEdge = (x: number, y: number, side: number): boolean => canDig(g, x + side, y) && isOpen(g, x - side, y) && isOpen(g, x - 2 * side, y);
  // Without a hollow, any dig calls it, and it makes one where it comes up. The way leads to what the lamp has not shown yet.
  return follow(g, wayTo(g, (x, y) => isHome(x) && isBaitPlace(g, x, y) && (isEdge(x, y, 1) || isEdge(x, y, -1)), 2)
    ?? wayTo(g, (x, y) => isHome(x) && !isKnown(g, x, y) && y > CEILING + 1 && y < FLOOR - 1, 2)
    ?? wayTo(g, (x, y) => !isKnown(g, x, y) && y > CEILING + 1 && y < FLOOR - 1, 2));
}
