import { CUT, MAX_ITEM_STACK, RIG, WORLD } from '../src/config';
import { ITEMS, type ItemId } from '../src/data/items';
import { PART_IDS } from '../src/data/parts';
import { CEILING, FLOOR, isInArena } from '../src/sim/arena';
import { dangerAt } from '../src/sim/boss';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { listenerHealth, LISTENER, mouthAt, pathOf, throatOf, type Act, type Listener, type Side, type Spot } from '../src/sim/listener';
import { createGame, maxFuel, maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, isSolid, setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { DT, listenerOf } from './helpers';
import { actOver, asSeenTurned, fallBack, giveFlip, landSoftly, sideOver, turnOver, type Turns } from './turned';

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
  /** What they bring. They use foam as soon as all of it does something. */
  readonly items?: Partial<Record<ItemId, number>>;
  /** Where they set their charges: in a hollow, as bait, or in the open throat while they drill there. It is bait if this is missing. */
  readonly charges?: 'bait' | 'throat';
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
  /** Lives in the bottom row, under a roof of ground, and only goes to the side there. Does nothing about an attack from the left or right. */
  readonly hides?: boolean;
  /**
   * Presses the key of Short cut at every sign, or only where it helps: out of an attack on the rig from below or above,
   * into the throat, and out of that at the last moment. The driver has the move then.
   */
  readonly cuts?: 'signs' | 'helps';
  /** Turns gravity over at these times, and goes on in the same way with everything upside down. The driver has the move then. */
  readonly turns?: Turns;
}

/** As many of each as a rig can carry. */
export const FULL = { foam: MAX_ITEM_STACK, cap: MAX_ITEM_STACK, breach: MAX_ITEM_STACK } as const satisfies Partial<Record<ItemId, number>>;
/** What practice puts into the bay. */
const PRACTICE = { foam: 3, cap: 5, breach: 2 } as const satisfies Partial<Record<ItemId, number>>;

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
  careful: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03 },
  bomber: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03, items: { breach: 4 } },
  sharp: { reaction: 0.2, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.02, arrow: true },
  /** Needs 0.4 s to react, and misses one sign in ten. */
  ordinary: { reaction: 0.4, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.1 },
  ordinaryArrow: { reaction: 0.4, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.1, arrow: true },
  /** The same driver with what practice puts into the bay. The charges go into the open throat. */
  ordinaryItems: { reaction: 0.4, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.1, items: PRACTICE, charges: 'throat' },
  /** Needs a bit more time to react than the careful one. */
  steady: { reaction: 0.3, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03 },
  /** Reads the signs, and has the charges do the calling. */
  baiter: { reaction: 0.3, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03, items: PRACTICE },
  hider: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.03, hides: true, items: PRACTICE },
  slowHider: { reaction: 0.4, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.1, hides: true, items: PRACTICE },
  clumsy: { reaction: 0.45, throat: 'reads', noise: 'bait', dodges: 'reads', slips: 0.3 },
  silent: { reaction: 0.25, throat: 'reads', noise: 'never', dodges: 'reads', slips: 0.03 },
  noisy: { reaction: 0.25, throat: 'reads', noise: 'always', dodges: 'reads', slips: 0.03 },
  careless: { reaction: 0.25, throat: 'stays', noise: 'always', dodges: 'never', slips: 0 },
  // These go through the same loop each time: a noise at a wall, one step, the drill, and out.
  loopOut: { reaction: 0.25, throat: 'leaves', noise: 'bait', dodges: 'out', slips: 0 },
  loopIn: { reaction: 0.25, throat: 'leaves', noise: 'bait', dodges: 'in', slips: 0 },
  loopDown: { reaction: 0.25, throat: 'leaves', noise: 'bait', dodges: 'down', slips: 0 },
  loopUp: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'up', slips: 0 },
  loopReads: { reaction: 0.25, throat: 'reads', noise: 'bait', dodges: 'out', slips: 0 },
  loopClock: { reaction: 0.25, throat: 1.5, noise: 'bait', dodges: 'out', slips: 0 },
} as const satisfies Record<string, Style>;

type Cell = readonly [x: number, y: number];
const keyOf = (x: number, y: number): number => y * WORLD.width + x;
/** What the lamp or the open throat has shown so far. The screen does not keep it, so this driver remembers all of it. */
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
  if (ty < cy) {
    // The rig flies on after the key is up again, so the driver steers against that. They climb wherever nothing is over the rig.
    const drift = gap - rig.vx * 0.12;
    const isClear = [-1, 1].every((side) => !isSolid(g.world, Math.floor(rig.x + side * RIG.halfWidth), cy - 1));
    return { left: drift < -0.1, right: drift > 0.1, up: Math.abs(gap) < 0.3 || isClear };
  }
  if (ty > cy) return near && isWall ? { down: true } : aim;
  return aim;
}

const isSafe = (spot: Spot, x: number, y: number): boolean => {
  const { left, right, top, bottom } = pathOf(spot);
  return x < left || x >= right || y < top - 1 || y >= bottom;
};

/** Whether a rig that holds Up is over an attack from the side in this cell, because the ground above keeps it there. */
const isUnderCeiling = (g: Game, { side, top }: Spot, x: number, y: number): boolean =>
  (side === 'left' || side === 'right') && y === top - 1 && isOpen(g, x, y) && isSolid(g.world, x, y - 1);

/** The side that the red arrow shows, as a driver reads it: the way that it points most. */
function sideOfArrow(g: Game): Side | null {
  const danger = dangerAt(g);
  if (!danger) return null;
  const [dx, dy] = [danger.x - g.rig.x, danger.y - g.rig.y];
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'above' : 'below';
}

/** What a driver can see of it. */
const looksOf = ({ act }: Listener): string => (act.kind === 'gape' ? `gape ${throatOf(act)}` : act.kind);

/** What the driver sees at one moment, and whether they miss it. */
interface Sight { readonly looks: string; readonly act: Act; readonly arrow: Side | null; readonly slip: boolean }

/** The eyes of a driver. All that changes gets to them in turn, and each time as late as they react. */
function eyesOf(g: Game, reaction: number, misses: () => boolean): (now: number) => Sight {
  const l = listenerOf(g);
  const look = (): Sight => ({ looks: looksOf(l), act: l.act, arrow: sideOfArrow(g), slip: misses() });
  let [last, seen] = [look(), look()];
  const coming: { readonly at: number; readonly sight: Sight }[] = [];
  return (now) => {
    if (looksOf(l) !== last.looks) {
      last = look();
      coming.push({ at: now + reaction, sight: last });
    }
    while (coming[0] && coming[0].at <= now) seen = coming.shift()!.sight;
    return seen;
  };
}

/** Where the driver thinks that it comes out. All that they see of a false sign is the sign. The arrow only says the side. */
function signOf({ act, arrow }: Sight, style: Style): Spot | null {
  if (act.kind === 'rise' || act.kind === 'burst') return act.spot;
  if (act.kind !== 'feint') return null;
  if (!style.arrow || !arrow) return act.lie;
  return { ...act.lie, side: arrow, top: act.lie.floor - (arrow === 'left' || arrow === 'right' ? LISTENER.tall : LISTENER.rows) };
}

/** A cell in a hollow next to loose ground that it can dig, so that a noise there opens the throat. */
function isBaitPlace(g: Game, x: number, y: number): boolean {
  if (!isOpen(g, x, y) || y <= CEILING || !isSolid(g.world, x, y + 1)) return false;
  let open = 0;
  for (let row = y - 2; row <= y; row++) for (let column = x - 1; column <= x + 1; column++) if (row >= CEILING && isOpen(g, column, row)) open++;
  return open >= LISTENER.hollowCells;
}

export interface Fight { readonly won: boolean; readonly lost: boolean; readonly seconds: number; readonly hits: number; readonly gapes: number; readonly hull: number; readonly left: number }

/**
 * A rig with parts of one tier that has just dug its shaft into the chamber. The shield has tier 5 whatever the rest has,
 * because the numbers of the bosses are for that one. So the tiers here say how hard the fight is, and not what a hit costs.
 */
export function enterChamber(seed: number, tier: number, bossNumber = 2): Game {
  const g = createGame(seed, undefined, bossNumber);
  for (const part of PART_IDS) g.upgrades[part] = part === 'cooling' ? 4 : tier;
  const x = 5 + ((seed * 7) % 30);
  for (let y = CEILING - 14; y <= CEILING; y++) setCell(g.world, x, y, CELL.empty);
  Object.assign(g.rig, { x: x + 0.5, y: CEILING + 1 - RIG.halfHeight, hull: maxHull(g), fuel: maxFuel(g), grounded: true });
  return g;
}

/** On which side the wall was at the last noise, and where the rig was when the driver saw the last sign. */
interface Step { x: number; y: number; wall: number; opened: number }

/** So many seconds before the throat snaps shut, a driver who can shoot out of it does that. */
const LAST = 0.35;
/** Whether the driver presses the key of Short cut now. It goes where they steer, so this may change that. */
function wantsCut(g: Game, { cuts }: Style, { looks, act, slip }: Sight, sign: Spot | null, input: Partial<Controls>, isNew: boolean): Partial<Controls> | null {
  if (!cuts || g.cut.wait > 0 || slip) return null;
  const isSign = looks === 'feint' || looks === 'rise' || looks === 'gape closing';
  if (cuts === 'signs') return isSign && isNew ? input : null;
  const { rig } = g;
  const to = (dir: number): Partial<Controls> => ({ left: dir < 0, right: dir > 0 });
  const isIn = (x: number): boolean => x > 0.5 && x < WORLD.width - 0.5;
  const way = input.left ? -1 : input.right ? 1 : rig.facing;
  if (sign && looks !== 'burst') {
    // After a noise, the throat opens next to the rig, so it is better to stay close.
    if ((act.kind === 'rise' || act.kind === 'feint') && !act.blind) return null;
    if (sign.side === 'left' || sign.side === 'right' || isSafe(sign, Math.floor(rig.x), Math.floor(rig.y))) return null;
    const dir = [way, -way].find((side) => isIn(rig.x + side * CUT.tiles));
    return dir ? to(dir) : null;
  }
  if (act.kind !== 'gape') return null;
  const { side, column, floor } = act.spot;
  const aside = column + 0.5 - rig.x;
  if (looks === 'gape closing') return act.left < LAST && Math.abs(aside) < 1.6 && Math.floor(rig.y) === floor - 1 ? to(side === 'left' ? 1 : side === 'right' ? -1 : isIn(rig.x + way * CUT.tiles) ? way : -way) : null;
  return looks === 'gape open' && !rig.onBoss && Math.floor(rig.y) === floor - 1 && Math.abs(aside) > 2.7 && Math.abs(aside) < CUT.tiles + 1.2 ? to(aside) : null;
}

const BAIT = ['breach', 'cap'] as const satisfies readonly ItemId[];
const FOAM = ITEMS.foam.effect.kind === 'repair' ? ITEMS.foam.effect.points : Infinity;

/** What the driver does while the rig falls up: the same as always, but upside down. Only an open throat brings them back down early. */
function planTurned(g: Game, style: Style, seen: Sight, from: Step, bomb: () => boolean): Partial<Controls> {
  if (seen.act.kind === 'gape' && seen.looks !== 'gape closing' && style.turns !== 'ready') fallBack(g);
  if (seen.act.kind === 'gape') return {};
  return plan(asSeenTurned(g), style, { ...seen, act: actOver(seen.act), arrow: seen.arrow && sideOver(seen.arrow) }, { ...from, y: CEILING + FLOOR - from.y }, bomb);
}

/** Whether the driver presses the key of Wrong way up now. It helps against an attack from the side, if there is air over the rig: a fall is quicker than a flight. */
function wantsTurn(g: Game, { turns }: Style, { looks, act, slip }: Sight, isNew: boolean): boolean {
  if (!turns || slip) return false;
  const isSign = looks === 'feint' || looks === 'rise';
  switch (turns) {
    case 'ready': return true;
    case 'signs': return isSign && isNew;
    case 'helps': {
      if (!isSign || !isNew || (act.kind !== 'rise' && act.kind !== 'feint')) return false;
      const { side, top } = act.kind === 'feint' ? act.lie : act.spot;
      const { x, y } = g.rig;
      return (side === 'left' || side === 'right') && y + RIG.halfHeight > top && Array.from({ length: Math.max(0, Math.floor(y) - top + 1) }, (_, i) => top - 1 + i).every((row) => row < CEILING ? false : !isSolid(g.world, Math.floor(x), row));
    }
  }
}

export function simulate(g: Game, style: Style, limit = 400, onStep: (held: Partial<Controls>) => void = () => {}): Fight {
  const l = listenerOf(g);
  const { rig } = g;
  // The driver has dice of their own, so the boss does the same against each.
  const rng = makeRng(g.seed ^ 0x51f15e);
  let [hits, gapes, seconds] = [0, 0, 0];
  const look = eyesOf(g, style.reaction, () => rng() < style.slips);
  let seen = look(0);
  let input: Partial<Controls> = {};
  Object.assign(g.items, { foam: 0, breach: 0, cap: 0, ...style.items });
  const bomb = (): boolean => {
    const id = BAIT.find((it) => g.items[it] > 0);
    return id !== undefined && g.charges.length === 0 && l.braced <= 0 && useItem(g, id);
  };
  const isBaiter = style.charges !== 'throat';
  if (style.cuts) g.bossesBeaten = Math.max(g.bossesBeaten, 3);
  if (style.turns) giveFlip(g);
  const from: Step = { x: rig.x, y: rig.y, wall: 1, opened: 0 };
  let [planIn, isNew] = [0, false];
  for (; seconds < limit && g.status.kind === 'active' && l.mode !== 'fallen'; seconds += DT) {
    const { act } = l;
    if (rig.action.kind === 'digging' && act.kind === 'roam') from.wall = rig.action.dir === 'left' ? -1 : 1;
    const before = seen;
    seen = look(seconds);
    if (seen !== before) {
      isNew = true;
      if (seen.act.kind === 'gape' && before.act.kind !== 'gape') { gapes++; from.opened = g.playTime; }
      if (seen.act.kind === 'rise' || seen.act.kind === 'feint') Object.assign(from, { x: rig.x, y: rig.y });
    }
    planIn -= DT;
    if (planIn <= 0) {
      planIn = 0.05;
      if (g.items.foam > 0 && maxHull(g) - rig.hull >= FOAM) useItem(g, 'foam');
      if (!isBaiter && rig.onBoss && seen.looks === 'gape open') bomb();
      if (wantsTurn(g, style, seen, isNew)) turnOver(g);
      input = (g.flip.pull < 0 ? planTurned : plan)(g, style, seen, from, isBaiter ? bomb : () => false);
      if (style.turns) input = landSoftly(g, input);
      const shot = wantsCut(g, style, seen, signOf(seen, style), input, isNew);
      if (shot) { input = shot; askCut(g); }
      isNew = false;
    }
    step(g, { ...NO_INPUT, ...input }, DT);
    onStep(input);
    hits += g.events.splice(0).filter((e) => e.kind === 'caught').length;
  }
  return { won: l.mode === 'fallen', lost: g.status.kind !== 'active' && l.mode !== 'fallen', seconds, hits, gapes, hull: rig.hull / maxHull(g), left: l.hp / listenerHealth(g.bossNumber, g.bossKinds) };
}

/** A driver with only one trick: a noise right under their shaft, up into it at each sign, and down again when the throat is open. */
export function simulateHiding(g: Game, limit = 300): Pick<Fight, 'won' | 'hits' | 'left'> {
  const l = listenerOf(g);
  const { rig } = g;
  const middle = Math.floor(rig.x) + 0.5;
  const look = eyesOf(g, 0.25, () => false);
  let [hits, stays] = [0, 0];
  for (let t = 0; t < limit && g.status.kind === 'active' && l.mode !== 'fallen'; t += DT) {
    const seen = look(t).looks;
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

/** A driver who digs a tunnel along the bottom from wall to wall, drives to and fro there without a stop, and drops charges. They never look at a sign. */
export function simulateRunning(g: Game, foam = 3, limit = 300): Pick<Fight, 'won' | 'hits' | 'left'> {
  const l = listenerOf(g);
  const { rig } = g;
  Object.assign(g.items, { breach: 10, foam });
  let way = rig.x < WORLD.width / 2 ? -1 : 1;
  let [hits, walls] = [0, 0];
  for (let t = 0; t < limit && g.status.kind === 'active' && l.mode !== 'fallen'; t += DT) {
    if (rig.x * way > (way > 0 ? WORLD.width - 0.7 : -0.7)) { way = -way; walls++; }
    if (g.items.foam > 0 && maxHull(g) - rig.hull >= FOAM) useItem(g, 'foam');
    if (walls >= 2 && l.act.kind === 'roam' && l.more === 0 && g.charges.length === 0 && g.items.breach > 0) useItem(g, 'breach');
    step(g, { ...NO_INPUT, ...(rig.y < FLOOR - 1 && rig.grounded && walls === 0 ? { down: true } : { left: way < 0, right: way > 0 }) }, DT);
    hits += g.events.splice(0).filter((e) => e.kind === 'caught').length;
  }
  return { won: l.mode === 'fallen', hits, left: l.hp / listenerHealth(g.bossNumber, g.bossKinds) };
}

/** The same game once more, so a test can try something in it. */
function copyOf({ rng, events: _, ...rest }: Game): Game {
  return { ...structuredClone(rest), rng: Object.assign(makeRng(0), { state: rng.state }), events: [] };
}

const HOLDS = [{}, { left: true }, { right: true }, { up: true }, { down: true }, { up: true, left: true }, { up: true, right: true }] as const satisfies readonly Partial<Controls>[];

/**
 * Whether anything gets the rig out of the attack whose sign has just begun. The driver needs `late` seconds to see it, and
 * goes on with `held` until then. After that they hold one of the keys, or two of them in turn.
 */
export function hasWayOut(now: Game, held: Partial<Controls>, late = 0.3): boolean {
  /** Holds these keys for so long, or until the attack is over. */
  const tryOut = (g: Game, keys: Partial<Controls>, seconds: number): 'hit' | 'on' | 'over' => {
    for (let t = 0; t < seconds; t += DT) {
      step(g, { ...NO_INPUT, ...keys }, DT);
      if (g.events.splice(0).some(({ kind }) => kind === 'caught' || kind === 'wrecked')) return 'hit';
      const { act: { kind } } = listenerOf(g);
      if (kind !== 'rise' && kind !== 'burst') return 'over';
    }
    return 'on';
  };
  const start = copyOf(now);
  if (tryOut(start, held, late) !== 'on') return false;
  if (HOLDS.some((keys) => tryOut(copyOf(start), keys, 9) === 'over')) return true;
  for (let first = 0.1; first < 1.5; first += 0.1) {
    for (const keys of HOLDS) {
      const half = copyOf(start);
      if (tryOut(half, keys, first) === 'on' && HOLDS.some((then) => tryOut(copyOf(half), then, 9) === 'over')) return true;
    }
  }
  return false;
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

/** What a driver who hides does, or null while the throat is open. */
function planHiding(g: Game, style: Style, { looks, act, slip }: Sight, sign: Spot | null, bomb: () => boolean): Partial<Controls> | null {
  const { rig, world } = g;
  const [cx, cy, bottom] = [Math.floor(rig.x), Math.floor(rig.y), FLOOR - 1];
  const isRoofed = (x: number): boolean => x >= 0 && x < WORLD.width && isSolid(world, x, bottom - 1);
  const isHidden = (x: number, y: number): boolean => y === bottom && isRoofed(x) && (isRoofed(x - 1) || !isOpen(g, x - 1, bottom));
  const isCalm = rig.action.kind === 'digging' || (isHidden(cx, cy) && Math.abs(rig.x - cx - 0.5) < 0.2);
  const hide = (): Partial<Controls> => (isCalm ? {} : follow(g, wayTo(g, isHidden, 1.2)));
  if (act.kind === 'gape') return looks === 'gape closing' && !slip ? hide() : null;
  // Once there is nothing left to dig, only the ballast is loud.
  const hasBallast = g.bossesBeaten > 0;
  const isTall = (x: number): boolean => [1, 2, 3, 4].every((up) => isOpen(g, x, FLOOR - up));
  if (hasBallast && looks === 'roam' && !rig.grounded && cy >= FLOOR - 4) {
    if (rig.vy > 0) return { down: rig.y - rig.fallFrom > 0.5 };
    return { up: rig.y + rig.vy * 0.05 > FLOOR - 3.55 };
  }
  if (cy < bottom) return rig.action.kind === 'digging' ? {} : follow(g, wayTo(g, (_, y) => y === bottom, 2));
  if (sign) {
    const isAtSide = sign.side === 'left' || sign.side === 'right';
    if (slip || isAtSide || [0, -0.25, 0.25].every((aside) => isSafe(sign, Math.floor(rig.x + aside), cy))) return {};
    return follow(g, wayTo(g, (x, y) => y === bottom && isSafe(sign, x, y), 2));
  }
  if (looks === 'listen') return {};
  if (looks !== 'roam' || g.charges.length > 0) return hide();
  if (rig.action.kind === 'digging') return {};
  const isPlace = (x: number, y: number): boolean => y === bottom && isBaitPlace(g, x, y);
  if (isPlace(cx, cy) && rig.grounded && bomb()) return {};
  const toPlace = style.charges !== 'throat' && BAIT.some((id) => g.items[id] > 0) ? wayTo(g, isPlace, 6) : wayTo(g, (x, y) => isPlace(x, y) && (canDig(g, x + 1, y) || canDig(g, x - 1, y)), 3);
  if (toPlace && toPlace.length > 1 && toPlace.length < 14) return follow(g, toPlace);
  if (canDig(g, cx + 1, cy)) return { right: true };
  if (canDig(g, cx - 1, cy)) return { left: true };
  const toWall = wayTo(g, (x, y) => y === bottom && (!isKnown(g, x, y) || canDig(g, x + 1, y) || canDig(g, x - 1, y)), 2);
  if (toWall || !hasBallast) return follow(g, toWall);
  return isTall(cx) ? { up: true } : follow(g, wayTo(g, (x, y) => y === bottom && isTall(x), 2));
}

function plan(g: Game, style: Style, sight: Sight, from: Step, bomb: () => boolean): Partial<Controls> {
  const { looks: seen, act, slip } = sight;
  const { rig } = g;
  const [cx, cy] = [Math.floor(rig.x), Math.floor(rig.y)];
  if (!isInArena(g)) return follow(g, wayTo(g, (_, y) => y > CEILING, 2));
  const sign = signOf(sight, style);
  const hidden = style.hides ? planHiding(g, style, sight, sign, bomb) : null;
  if (hidden) return hidden;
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
      if (isUnderCeiling(g, sign, cx, cy)) return { left: rig.x > cx + 0.6, right: rig.x < cx + 0.4, up: true };
      const way = wayTo(g, (x, y) => isSafe(sign, x, y) || isUnderCeiling(g, sign, x, y), 2);
      const isUp = !rig.grounded && way !== null && way.at(-1)![1] < cy;
      return { ...follow(g, way), ...(isUp ? { up: true } : {}) };
    }
    return style.noise === 'always' ? { down: true } : {};
  }
  if (seen.startsWith('gape') && act.kind === 'gape') {
    const middle = act.spot.column;
    const isSign = seen === 'gape shaking' || seen === 'gape closing' || seen === 'gape shakes';
    if (style.near !== undefined && !rig.onBoss && Math.abs(rig.x - middle - 0.5) > style.near) return {};
    if (style.cuts === 'helps' && g.cut.wait <= 0 && rig.onBoss && act.left > LAST) return { down: true };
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
  if (seen === 'wake') return scout(g);
  if (seen !== 'roam') return {};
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

/** How many fights most of these tests watch. */
export const SEEDS = 12;
export interface Fights { readonly won: number; readonly lost: number; readonly seconds: number; readonly hits: number; readonly clean: number }
const known = new Map<string, Fights>();
/** Some tests compare with the same driver. Their fights only have to run once. */
export const fights = (style: keyof typeof STYLES, tier: number, limit = 300, seeds = SEEDS, cuts?: Style['cuts']): Fights => {
  const key = [style, tier, limit, seeds, cuts].join();
  const found = known.get(key) ?? fightAll({ ...STYLES[style], cuts }, tier, limit, seeds);
  known.set(key, found);
  return found;
};
const fightAll = (style: Style, tier: number, limit: number, seeds: number): Fights => {
  const all = Array.from({ length: seeds }, (_, i) => simulate(enterChamber(i + 1, tier), style, limit));
  return {
    won: all.filter(({ won }) => won).length, lost: all.filter(({ lost }) => lost).length,
    seconds: all.reduce((sum, { seconds }) => sum + seconds, 0) / seeds, hits: all.reduce((sum, { hits: times }) => sum + times, 0) / seeds,
    clean: all.filter(({ won, hits: times }) => won && times === 0).length,
  };
};
