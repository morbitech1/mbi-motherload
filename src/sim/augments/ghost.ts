import { RIG, WORLD } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { CEILING, isInArena } from '../arena';
import { isOutpostCell } from '../outposts';
import { finishDig } from '../rig';
import { endFall, hasRoom, type Controls, type Game, type Pull } from '../state';
import { CELL, isDiggable, tileOf, type Tile } from '../tiles';
import { getCell, isSolid, openWayCost, setCell } from '../world';
import { stateOf } from './level';
import type { AugmentRules, Hurt } from './rules';

/** How long the ground lets the rig through after a hit. */
export const GHOST_SECONDS = { 1: 2, 2: 3, 3: 5 } as const satisfies Readonly<Record<ActiveLevel, number>>;
/** For so long before the end, the clock around the rig blinks. */
export const GHOST_WARN = 0.8;
/** The rig sinks through the ground no faster than this, in tiles a second. So it is no hard landing where the ground holds it again. */
const SINK_SPEED = 8;

const { halfWidth: HW, halfHeight: HH } = RIG;
/** A rig that touches a cell is not in it yet. */
const SKIN = 0.001;

type Place = readonly [x: number, y: number];

export type GhostCue =
  | { readonly kind: 'begins' }
  /** The rig is solid again. These tiles gave way, where it was and on its way home. */
  | { readonly kind: 'ends'; readonly tiles: readonly Place[]; readonly hasOpenedWay: boolean };

export interface Haunt {
  /** Seconds left. At 0, only the end of a dig or of a charge is still missing. */
  left: number;
  /** Where the rig was when this step began, or when its dig did. The ground that it was in then never stops it, or it would be stuck. */
  x: number;
  y: number;
  /** The way to the ground that holds the rig, or 0 while Down lets it sink. */
  holds: Pull | 0;
  /** There was an open way home when it began, so there has to be one at the end. */
  readonly hadWay: boolean;
}
export interface GhostState { now: Haunt | null }

type Span = readonly [first: number, last: number];
const columnsOf = (x: number): Span => [Math.floor(x - HW + SKIN), Math.floor(x + HW - SKIN)];
const rowsOf = (y: number): Span => [Math.floor(y - HH + SKIN), Math.floor(y + HH - SKIN)];
const isIn = ([first, last]: Span, at: number): boolean => at >= first && at <= last;

/** The solid cells that the rig is in now. */
function groundIn({ rig, world }: Game): readonly Place[] {
  const cells: Place[] = [];
  const [[left, right], [top, bottom]] = [columnsOf(rig.x), rowsOf(rig.y)];
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (isSolid(world, x, y)) cells.push([x, y]);
  return cells;
}

/** What the rig passes through. Magma and gas stop it, so it never flies into heat that it cannot see. */
function isThin(tile: Tile, level: ActiveLevel): boolean {
  switch (tile.kind) {
    case 'empty':
    case 'soil':
    case 'loose':
    case 'ore':
    case 'relic':
    case 'echo': return true;
    case 'rock': return level > 1;
    case 'magma':
    case 'gas':
    case 'foundation':
    case 'bedrock': return false;
    default: {
      const _exhaustive: never = tile;
      return _exhaustive;
    }
  }
}

const NO_PRICE = { row: 0, across: 0, bend: 0 } as const;
const hasWayHome = (g: Game): boolean =>
  g.rig.y <= 0 || openWayCost(g.world, Math.floor(g.rig.x), Math.floor(g.rig.y), (x, y) => isOutpostCell(g, x, y), NO_PRICE) !== null;

/** What it costs to open a cell on the way home. It goes around ore, and through rock that the drill does not cut only if there is nothing else. */
function priceOf(g: Game, tile: Tile): number {
  switch (tile.kind) {
    case 'empty': return 0;
    case 'soil':
    case 'loose': return 1;
    case 'ore':
    case 'relic':
    case 'echo': return 6;
    case 'rock': return isDiggable(tile, g.upgrades.drill) ? 6 : 1_000;
    case 'magma':
    case 'gas':
    case 'foundation':
    case 'bedrock': return Infinity;
    default: {
      const _exhaustive: never = tile;
      return _exhaustive;
    }
  }
}

/** The solid cells on the cheapest way from the rig to the surface or to an outpost. */
function wayHome(g: Game): readonly Place[] {
  const { boss, rig, world } = g;
  /** During a fight, the ground above the chamber opens only for a rig that has no other way out, because it sank in from there. */
  const extraAt = (y: number): number => (y < CEILING && boss.mode === 'fighting' ? 10_000 : 0);
  const start = Math.floor(rig.y) * WORLD.width + Math.floor(rig.x);
  const cameFrom = new Map<number, number>();
  /** The cells to look at, by what the way to them costs, with the cell before each. */
  const queue: (readonly [cell: number, before: number])[][] = [[[start, start]]];
  for (let cost = 0; cost < queue.length; cost++) {
    for (const [cell, before] of queue[cost] ?? []) {
      if (cameFrom.has(cell)) continue;
      cameFrom.set(cell, before);
      const [x, y] = [cell % WORLD.width, Math.floor(cell / WORLD.width)];
      if (y === 0 || isOutpostCell(g, x, y)) {
        const way: Place[] = [];
        for (let at = cell; at !== start; at = cameFrom.get(at) ?? start) way.push([at % WORLD.width, Math.floor(at / WORLD.width)]);
        return way.filter(([wx, wy]) => isSolid(world, wx, wy));
      }
      for (const [nx, ny] of [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]] as const) {
        const price = priceOf(g, tileOf(getCell(world, nx, ny)));
        if (price < Infinity) (queue[cost + price + (price > 0 ? extraAt(ny) : 0)] ??= []).push([ny * WORLD.width + nx, cell]);
      }
    }
  }
  return [];
}

/** What the drill could not have cut only goes away, and counts for nothing. */
function open(g: Game, [x, y]: Place): void {
  if (isDiggable(tileOf(getCell(g.world, x, y)), g.upgrades.drill)) finishDig(g, x, y, true);
  else setCell(g.world, x, y, CELL.empty);
}

/** Whether there is any ground for the rig to pass through. While a boss fights, that is only in the chamber of the Listener. */
function hasGround(g: Game): boolean {
  const { boss, rig, world } = g;
  if (isInArena(g)) return world.cells.subarray(CEILING * WORLD.width).some((cell) => cell !== CELL.empty);
  return rig.y > 0 && boss.mode !== 'fighting';
}

/** A hard landing does not count, or a driver who holds Down would fall through one floor after the other. */
function begin(g: Game, level: ActiveLevel, { cause }: Hurt): void {
  // Without ground, a faint rig would only look as if nothing could hit it.
  if (cause === 'fall' || !hasGround(g)) return;
  const state = stateOf(g, 'ghost');
  const { rig: { x, y } } = g;
  if (state.now) state.now.left = GHOST_SECONDS[level];
  else state.now = { left: GHOST_SECONDS[level], x, y, holds: g.flip.pull, hadWay: hasWayHome(g) };
  g.events.push({ kind: 'augment', id: 'ghost', cue: { kind: 'begins' } });
}

/** The rig is solid again. The ground around it gives way, and so does a way home if it has none anymore. */
function end(g: Game, { hadWay }: Haunt): void {
  const around = groundIn(g);
  for (const at of around) open(g, at);
  const way = hadWay && !hasWayHome(g) ? wayHome(g) : [];
  for (const at of way) open(g, at);
  g.events.push({ kind: 'augment', id: 'ghost', cue: { kind: 'ends', tiles: [...around, ...way], hasOpenedWay: way.length > 0 } });
}

function haunt(g: Game, level: ActiveLevel, { down }: Controls, dt: number): void {
  const state = stateOf(g, 'ghost');
  const { now } = state;
  if (!now) return;
  const { rig, flip: { pull } } = g;
  const { action } = rig;
  // It can have begun where the driver had more time than here, right above a chamber.
  now.left = Math.max(0, Math.min(now.left, GHOST_SECONDS[level]) - dt);
  // A save looks at the place where a dig began, and that can be in the ground.
  Object.assign(now, action.kind === 'digging' ? { x: action.fromX, y: action.fromY } : { x: rig.x, y: rig.y }, { holds: down ? 0 : pull });
  const inside = groundIn(g);
  // The driver can build an outpost in here, and nobody could travel to one that is buried.
  for (const [x, y] of inside) if (isOutpostCell(g, x, y)) open(g, [x, y]);
  // A dig already has its tile, and a charge opens its own way.
  if (action.kind !== 'free') return;
  if (now.left === 0) {
    state.now = null;
    end(g, now);
    return;
  }
  if (inside.length === 0) return;
  // In the ground, it does not fall freely, so no slam begins there.
  endFall(rig);
  if (rig.vy * pull > SINK_SPEED) rig.vy = SINK_SPEED * pull;
  if (level < 3) return;
  for (const [x, y] of inside) {
    const { kind } = tileOf(getCell(g.world, x, y));
    if ((kind === 'ore' && hasRoom(g)) || kind === 'relic' || kind === 'echo') finishDig(g, x, y, true);
  }
}

function passes(g: Game, level: ActiveLevel, x: number, y: number): boolean {
  const { now } = stateOf(g, 'ghost');
  if (!now) return false;
  const rows = rowsOf(now.y);
  if (isIn(columnsOf(now.x), x) && isIn(rows, y)) return true;
  if (now.left <= 0 || g.status.kind !== 'active') return false;
  // The ground under its feet holds it until the driver wants to sink. Gravity can turn within a step, and a save only knows later which way it is, so both have to agree.
  const { pull } = g.flip;
  const isUnder = pull > 0 ? y > rows[1] : y < rows[0];
  if (isUnder && now.holds === pull) return false;
  // Nobody gets out of a fight through the ground above the chamber, or hides in it.
  if (y < CEILING && g.boss.mode === 'fighting') return false;
  return isThin(tileOf(getCell(g.world, x, y)), level);
}

export const GHOST_RULES: AugmentRules<GhostState> = {
  name: 'Ghost',
  blurb: 'After magma or gas hits you, you pass through the ground. A hard landing does not count. Hold Down to sink. Your drill still opens magma and gas, and they hit you.',
  levels: ['Through soil, for 2 seconds', 'Through rock too, for 3 seconds', 'For 5 seconds, and you collect ore on the way'],
  built: 3,
  start: () => ({ now: null }),
  read(value) {
    const { now } = Object(value);
    if (now === null) return { now };
    const { left, x, y, holds, hadWay } = Object(now);
    if (![left, x, y].every(Number.isFinite) || (holds !== 0 && holds !== 1 && holds !== -1) || typeof hadWay !== 'boolean') throw new Error('it must say where the rig passes through the ground');
    return { now: { left: Math.min(GHOST_SECONDS[3], Math.max(0, left)), x, y, holds, hadWay } };
  },
  hurt: begin,
  step: haunt,
  passes,
};
