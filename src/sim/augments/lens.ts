import { RIG, TOWN_RESERVE } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { CEILING } from '../arena';
import { noteDrill } from '../gear';
import { finishDig, soilSeconds } from '../rig';
import type { Controls, Game, GameEvent } from '../state';
import { CELL } from '../tiles';
import { getCell } from '../world';
import type { AugmentEvent } from './index';
import { levelOf, stateOf } from './level';
import type { AugmentRules, Dig } from './rules';
import { reachOf, SAW_RULES } from './saw';

/** Seconds until soil melts. The drill needs no longer than that for its own tile. */
export const MELT_SECONDS = { 1: 0.25, 2: 0.2, 3: 0.12 } as const satisfies Readonly<Record<ActiveLevel, number>>;
/** How many tiles it melts in a line. A fall through three is still a soft landing. */
const AHEAD = { 1: 1, 2: 3, 3: 3 } as const satisfies Readonly<Record<ActiveLevel, number>>;
/** How far around the rig the last level melts, with the corners rounded off. */
const AROUND = 2;
/** A rig that stands on a tile is not in it. */
const SKIN = 0.001;

type Place = readonly [x: number, y: number];
/** The tiles that have just melted. */
export interface LensCue { readonly tiles: readonly Place[] }
/** Soil that the lamp burns now. At a heat of 1 it is gone. */
export interface HotTile { readonly x: number; readonly y: number; readonly heat: number }
export interface LensState { hot: readonly HotTile[] }

/**
 * Which way the lens points: where the drill works, or where the driver steers. It points down only while the rig stands.
 * If the ground also melted under a rig that falls, no fall would end before something hard.
 */
export function aimOf({ rig: { action, grounded }, flip: { pull } }: Pick<Game, 'rig' | 'flip'>, { left, right, up, down }: Controls): readonly [dx: number, dy: number] | null {
  if (action.kind === 'digging') return action.dir === 'left' ? [-1, 0] : action.dir === 'right' ? [1, 0] : [0, pull];
  if (down && !up && grounded) return [0, pull];
  return left === right ? null : [left ? -1 : 1, 0];
}

/** The column of the rig, and the rows that its body spans. In the air, those can be two. */
function bodyOf({ rig: { x, y }, flip: { pull } }: Pick<Game, 'rig' | 'flip'>): { readonly column: number; readonly top: number; readonly bottom: number; readonly feet: number } {
  const [top, bottom] = [Math.floor(y - RIG.halfHeight + SKIN), Math.floor(y + RIG.halfHeight - SKIN)];
  return { column: Math.floor(x), top, bottom, feet: pull > 0 ? bottom : top };
}

/** The last tile over a cave stays for the drill, or the fall into the cave would be longer by all that has melted above it. */
const isRoof = (g: Game, tx: number, ty: number): boolean => getCell(g.world, tx, ty + g.flip.pull) === CELL.empty;

/** The ceiling of a chamber is for the drill alone. A driver with many holes in it could hide from the boss, or from behind its glass. */
const isCeiling = (ty: number): boolean => ty === CEILING - 1;

/**
 * The tiles in the light of the lens. Without a key for down, none of them is under the feet of the rig, so it always stands on
 * something. And while the rig is upside down, none is in the ground that it falls back to.
 */
function inLens(g: Game, level: ActiveLevel, input: Controls): readonly Place[] {
  const { rig: { y, action, grounded }, flip: { pull } } = g;
  const { column, top, bottom, feet } = bodyOf(g);
  const row = Math.floor(y);
  const aim = aimOf(g, input);
  const tiles: Place[] = [];
  if (aim) {
    const [dx, dy] = aim;
    // A rig in the air can be between two rows, and only gets into the wall if both are open.
    const starts: readonly Place[] = action.kind === 'digging' ? [[action.tx, action.ty]]
      : dy !== 0 ? [[column, feet + dy]]
        : top === bottom ? [[column + dx, row]] : [[column + dx, top], [column + dx, bottom]];
    for (const [fromX, fromY] of starts) {
      for (let i = 0; i < AHEAD[level]; i++) {
        const [tx, ty] = [fromX + dx * i, fromY + dy * i];
        if (i === 0 || dy === 0 || !isRoof(g, tx, ty)) tiles.push([tx, ty]);
      }
    }
  }
  if (level < 3) return tiles;
  const isAimedDown = aim !== null && aim[1] !== 0;
  // A rig that falls after a turn leaves the ceiling alone, or every turn would make the room higher, and the next fall longer.
  const reachesUp = pull > 0 && (grounded || action.kind === 'digging' || input.up);
  const isInReach = (tx: number, ty: number): boolean => {
    const under = (ty - feet) * pull;
    if (under > 0) return isAimedDown && !isRoof(g, tx, ty);
    return (ty >= top && ty <= bottom) || reachesUp;
  };
  for (let dy = -AROUND; dy <= AROUND; dy++) {
    for (let dx = -AROUND; dx <= AROUND; dx++) {
      const [tx, ty] = [column + dx, row + dy];
      if (Math.hypot(dx, dy) > AROUND + 0.5 || !isInReach(tx, ty)) continue;
      if (!tiles.some(([x1, y1]) => x1 === tx && y1 === ty)) tiles.push([tx, ty]);
    }
  }
  return tiles;
}

const isCut = (event: GameEvent): event is AugmentEvent<'saw'> => event.kind === 'augment' && event.id === 'saw';

/** Whether the blade would get to a tile here that has to wait for the drill. */
const reaches = (g: Game, level: ActiveLevel, { dir, tx, ty }: Dig): boolean => reachOf(g, level, dir).some(({ dx, dy, far }) =>
  Array.from({ length: far }, (_, i) => [tx + dx * (i + 1), ty + dy * (i + 1)] as const).some(([x, y]) =>
    isCeiling(y) || (dy === 0 && getCell(g.world, x, y) !== CELL.empty && isRoof(g, x, y))));

/**
 * The Saw cuts beside what melts in front of the rig, as it does beside the drill. The lens leaves the drill little to do, so
 * without this a driver with a Saw would lose it with a better lamp. What the lens leaves to the drill, it leaves here too.
 */
function saw(g: Game, input: Controls, melted: readonly Place[]): void {
  const level = levelOf(g, 'saw');
  const aim = aimOf(g, input);
  if (level === 0 || !aim) return;
  const [dx, dy] = aim;
  // To the side, the drill only works on the ground. If the blade cut in the air, every turn would make the tunnel higher.
  if (dx !== 0 && !g.rig.grounded && g.rig.action.kind !== 'digging') return;
  const { column, feet } = bodyOf(g);
  const dir = dx < 0 ? 'left' : dx > 0 ? 'right' : dy > 0 ? 'down' : 'up';
  const before = g.events.length;
  for (const [tx, ty] of melted) {
    const isInFront = dx !== 0 ? ty === feet && (tx - column) * dx > 0 : tx === column && (ty - feet) * dy > 0;
    if (isInFront && !reaches(g, level, { dir, tx, ty })) SAW_RULES.dug?.(g, level, { dir, tx, ty });
  }
  // Up to three cuts at the same moment are one for the driver, or their sounds would add up.
  const news = g.events.splice(before);
  const cuts = news.filter(isCut).flatMap(({ cue }) => cue.tiles);
  g.events.push(...news.filter((event) => !isCut(event)));
  if (cuts.length > 0) g.events.push({ kind: 'augment', id: 'saw', cue: { tiles: cuts } });
}

/**
 * Heats the soil in the light of the lens, and takes out what has melted. That needs no fuel. Everything else stays, also the
 * loose ground around the Listener, which hunts by the noise of the drill.
 */
function burn(g: Game, level: ActiveLevel, input: Controls, dt: number): void {
  const lens = stateOf(g, 'lens');
  const { action, fuel, y: height } = g.rig;
  // Near town, the drill does not start a dig that would strand the rig, so the lens does not open a way down either.
  const isAlmostDry = height <= TOWN_RESERVE.rows && fuel <= TOWN_RESERVE.liters;
  // Short cut opens the ground by itself, and its last level stops at every cave.
  const lit = isAlmostDry || action.kind === 'charging' ? [] : inLens(g, level, input);
  const soil = lit.filter(([x, y]) => getCell(g.world, x, y) === CELL.soil && !isCeiling(y));
  const hot = soil.map(([x, y]) => ({ x, y, heat: Math.min(1, (lens.hot.find((tile) => tile.x === x && tile.y === y)?.heat ?? 0) + dt / MELT_SECONDS[level]) }));
  const isDrilled = ({ x, y }: HotTile): boolean => action.kind === 'digging' && action.tx === x && action.ty === y;
  // The rig is already half in the tile that it digs. So the drill still ends that dig, only sooner.
  if (action.kind === 'digging' && hot.some(isDrilled)) action.elapsed += dt * Math.max(0, action.duration / MELT_SECONDS[level] - 1);
  const isGone = (tile: HotTile): boolean => tile.heat >= 1 && !isDrilled(tile);
  lens.hot = hot.filter((tile) => !isGone(tile));
  const tiles = hot.filter(isGone).map(({ x, y }) => [x, y] as const);
  for (const [x, y] of tiles) {
    // The lens leaves the drill little to do, and a job for the drill would never end.
    noteDrill(g, y, soilSeconds(g, y));
    finishDig(g, x, y, true);
  }
  if (tiles.length === 0) return;
  g.events.push({ kind: 'augment', id: 'lens', cue: { tiles } });
  saw(g, input, tiles);
}

/** The drill is through a tile. If that was hot, the lens has helped. */
function helped(g: Game, _: ActiveLevel, { tx, ty }: Dig): void {
  const lens = stateOf(g, 'lens');
  const others = lens.hot.filter(({ x, y }) => x !== tx || y !== ty);
  if (others.length === lens.hot.length) return;
  lens.hot = others;
  g.events.push({ kind: 'augment', id: 'lens', cue: { tiles: [[tx, ty]] } });
}

function readTile(value: unknown): HotTile {
  if (typeof value !== 'object' || value === null || !('x' in value && 'y' in value && 'heat' in value)) throw new Error('not a hot tile');
  const { x, y, heat } = value;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof heat !== 'number' || !Number.isInteger(x) || !Number.isInteger(y) || !(heat >= 0 && heat <= 1)) throw new Error('not a hot tile');
  return { x, y, heat };
}

export const LENS_RULES: AugmentRules<LensState> = {
  name: 'Burning lens',
  blurb: 'Your lamp melts soil where you steer, also in flight, but the ground under you only while you hold Down.',
  levels: ['Melts the soil in front of you', 'Melts soil 3 tiles ahead', 'Also melts all soil within 2 tiles, even over your head'],
  built: 3,
  start: () => ({ hot: [] }),
  read(value) {
    if (typeof value !== 'object' || value === null || !('hot' in value) || !Array.isArray(value.hot)) throw new Error('not the hot tiles');
    return { hot: value.hot.map(readTile) };
  },
  step: burn,
  dug: helped,
};
