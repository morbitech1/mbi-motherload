import type { ActiveLevel } from '../../data/augments';
import { CEILING, isInArena } from '../arena';
import { makeNoise } from '../boss';
import { finishDig, openHeat } from '../rig';
import { hasRoom, type Game } from '../state';
import { CELL, isDiggable, tileOf, type Tile } from '../tiles';
import { getCell, setCell } from '../world';
import { NO_STATE, type AugmentRules } from './rules';

/** How many tiles each level blasts to every side of the one that the rig is in. */
const REACH = { 1: 1, 2: 2, 3: 3 } as const satisfies Readonly<Record<ActiveLevel, number>>;

type Place = readonly [x: number, y: number];

/** A blast around the tile in the middle, which has broken at least one tile. */
export interface BurstCue {
  readonly x: number;
  readonly y: number;
  readonly reach: number;
  readonly tiles: readonly Place[];
  /** The tiles of magma and gas that were too far away to hit the rig. They are not among the others. */
  readonly fires: readonly Place[];
}
export type BurstState = null;

/** Whether the blast takes this tile. What is worth something stays in the ground until the last level brings it home. */
function breaks(g: Game, tile: Tile, level: ActiveLevel): boolean {
  if (tile.kind === 'ore') return level === 3 && hasRoom(g);
  if (tile.kind === 'relic' || tile.kind === 'echo') return level === 3;
  return isDiggable(tile, g.upgrades.drill);
}

/** Takes no time and no fuel. */
function blast(g: Game, level: ActiveLevel): void {
  const { rig, world, boss } = g;
  const isInside = isInArena(g);
  // In town, it would leave a crater between the shops after every bad landing. The ground above a chamber holds during a
  // fight, or each hit would open one more place to hide.
  if (rig.y <= 0 || (!isInside && boss.mode === 'fighting')) return;
  const [cx, cy] = [Math.floor(rig.x), Math.floor(rig.y)];
  const reach = REACH[level];
  const tiles: Place[] = [];
  const fires: Place[] = [];
  /** Magma and gas right next to the rig. */
  const near: { readonly kind: 'magma' | 'gas'; readonly at: Place }[] = [];
  for (let y = cy - reach; y <= cy + reach; y++) {
    for (let x = cx - reach; x <= cx + reach; x++) {
      const tile = tileOf(getCell(world, x, y));
      if ((isInside && y < CEILING) || !breaks(g, tile, level)) continue;
      if (tile.kind !== 'magma' && tile.kind !== 'gas') {
        finishDig(g, x, y, true);
        tiles.push([x, y]);
        continue;
      }
      setCell(world, x, y, CELL.empty);
      if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) > 1) fires.push([x, y]);
      else near.push({ kind: tile.kind, at: [x, y] });
    }
  }
  if (tiles.length + fires.length + near.length === 0) return;
  g.events.push({ kind: 'augment', id: 'burst', cue: { x: cx, y: cy, reach, tiles, fires } });
  makeNoise(g, 'blast', rig.x, cy + reach + 1);
  // These hits come last. Each one comes back to `blast`, and finds nothing left to break around the rig. So there it ends.
  for (const { kind, at: [x, y] } of near) openHeat(g, kind, x, y);
}

export const BURST_RULES: AugmentRules<BurstState> = {
  ...NO_STATE,
  name: 'Burst',
  blurb: 'Each hit that you take, also a hard landing, blasts the ground around you. Magma and gas right next to you still hit you.',
  levels: ['Blasts 3 by 3 tiles, and leaves the ore', 'Blasts 5 by 5 tiles, and leaves the ore', 'Blasts 7 by 7 tiles, and you get the ore'],
  built: 3,
  hurt: blast,
};
