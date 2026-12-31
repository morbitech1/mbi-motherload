import { RIG, TOWN_RESERVE } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { isOverGlass } from '../boss';
import { finishDig } from '../rig';
import type { Controls, Game } from '../state';
import { CELL } from '../tiles';
import { getCell } from '../world';
import { stateOf } from './level';
import type { AugmentRules, Dig } from './rules';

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

/**
 * The tiles in the light of the lens. Without a key for down, none of them is under the feet of the rig, so it always stands on
 * something. And while the rig is upside down, none is in the ground that it falls back to.
 */
function inLens(g: Game, level: ActiveLevel, input: Controls): readonly Place[] {
  const { rig: { x, y, action, grounded }, flip: { pull } } = g;
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const [top, bottom] = [Math.floor(y - RIG.halfHeight + SKIN), Math.floor(y + RIG.halfHeight - SKIN)];
  const feet = pull > 0 ? bottom : top;
  const aim = aimOf(g, input);
  // The last tile over a cave stays for the drill, or the fall into the cave would be longer by all that has melted above it.
  const isRoof = (tx: number, ty: number): boolean => getCell(g.world, tx, ty + pull) === CELL.empty;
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
        if (i === 0 || dy === 0 || !isRoof(tx, ty)) tiles.push([tx, ty]);
      }
    }
  }
  if (level < 3) return tiles;
  const isAimedDown = aim !== null && aim[1] !== 0;
  // A rig that falls after a turn leaves the ceiling alone, or every turn would make the room higher, and the next fall longer.
  const reachesUp = pull > 0 && (grounded || action.kind === 'digging' || input.up);
  const isInReach = (tx: number, ty: number): boolean => {
    const under = (ty - feet) * pull;
    if (under > 0) return isAimedDown && !isRoof(tx, ty);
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

/**
 * Heats the soil in the light of the lens, and takes out what has melted. That needs no fuel. Everything else stays, also the
 * loose ground around the Listener, which hunts by the noise of the drill.
 */
function burn(g: Game, level: ActiveLevel, input: Controls, dt: number): void {
  const lens = stateOf(g, 'lens');
  const { action, fuel, y: height } = g.rig;
  // Near town, the drill does not start a dig that would strand the rig, so the lens does not open a way down either.
  const isAlmostDry = height <= TOWN_RESERVE.rows && fuel <= TOWN_RESERVE.liters;
  // Short cut opens the ground by itself, and its last level stops at every cave. And nothing breaks the glass of the Understudy.
  const soil = isAlmostDry || action.kind === 'charging' || isOverGlass(g) ? [] : inLens(g, level, input).filter(([x, y]) => getCell(g.world, x, y) === CELL.soil);
  const hot = soil.map(([x, y]) => ({ x, y, heat: Math.min(1, (lens.hot.find((tile) => tile.x === x && tile.y === y)?.heat ?? 0) + dt / MELT_SECONDS[level]) }));
  const isDrilled = ({ x, y }: HotTile): boolean => action.kind === 'digging' && action.tx === x && action.ty === y;
  // The rig is already half in the tile that it digs. So the drill still ends that dig, only sooner.
  if (action.kind === 'digging' && hot.some(isDrilled)) action.elapsed += dt * Math.max(0, action.duration / MELT_SECONDS[level] - 1);
  const isGone = (tile: HotTile): boolean => tile.heat >= 1 && !isDrilled(tile);
  lens.hot = hot.filter((tile) => !isGone(tile));
  const tiles = hot.filter(isGone).map(({ x, y }) => [x, y] as const);
  for (const [x, y] of tiles) finishDig(g, x, y, true);
  if (tiles.length > 0) g.events.push({ kind: 'augment', id: 'lens', cue: { tiles } });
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
