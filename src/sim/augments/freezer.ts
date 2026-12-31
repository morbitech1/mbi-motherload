import type { ActiveLevel } from '../../data/augments';
import { ORES } from '../../data/ores';
import { isInShaft, lampDistance, lightOf } from '../sight';
import type { Controls, Game } from '../state';
import { CELL, oreCell, tileOf } from '../tiles';
import { getCell, oreValueAt, setCell } from '../world';
import { stateOf } from './level';
import type { AugmentRules } from './rules';

/** The frost goes out through the light in small steps, the closest tiles first. */
const WAVE = { seconds: 0.12, tiles: 6 } as const;

type Place = readonly [x: number, y: number];
/** The tiles that have just frozen. */
export interface FreezerCue { readonly tiles: readonly Place[] }
/** The cells whose ore was hot once, by the same index as the world's cells. Some of them can be empty by now. */
export interface FreezerState { ice: readonly number[] }

/** The crystals that are still in the ground. */
export const iceIn = (g: Game): readonly number[] => stateOf(g, 'freezer').ice.filter((cell) => tileOf(g.world.cells[cell] ?? CELL.empty).kind === 'ore');

/**
 * What heat becomes at this row, as a position in ORES: the best ore that is worth no more than the usual one there. So it is
 * worth the room in the bay at any depth, and a driver still looks for the real ore first.
 */
export function crystalAt(row: number): number {
  const usual = oreValueAt(row);
  return Math.max(0, ORES.findLastIndex(({ value, rows: [first, , last] }) => value <= usual && row >= first && row <= last));
}

/** Everything hot around the rig, the closest first. It looks so many tiles to the sides and up and down, and `isLit` leaves some out. */
function heatWithin(g: Game, level: ActiveLevel, across: number, upDown: number, isLit: (x: number, y: number) => boolean): readonly Place[] {
  const { rig: { x, y }, world } = g;
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const found: Place[] = [];
  for (let ty = row - upDown; ty <= row + upDown; ty++) {
    for (let tx = column - across; tx <= column + across; tx++) {
      const code = getCell(world, tx, ty);
      if ((code === CELL.magma || (level > 1 && code === CELL.gas)) && isLit(tx, ty)) found.push([tx, ty]);
    }
  }
  const away = ([tx, ty]: Place): number => Math.hypot(tx + 0.5 - x, ty + 0.5 - y);
  return found.sort((a, b) => away(a) - away(b));
}

/** The next part of the light that freezes, if it is time for that. */
function nextWave(g: Game, level: ActiveLevel, dt: number): readonly Place[] {
  const beat = (at: number): number => Math.floor(at / WAVE.seconds);
  if (beat(g.playTime) === beat(g.playTime - dt)) return [];
  const light = lightOf(g);
  const { across, upDown, shaft } = light;
  const rows = Math.ceil(Math.max(upDown, shaft.y1 - g.rig.y, g.rig.y - shaft.y0));
  return heatWithin(g, level, Math.ceil(across), rows, (x, y) => lampDistance(g, light, x + 0.5, y + 0.5) <= 1 || isInShaft(light, x, y)).slice(0, WAVE.tiles);
}

/** Freezes what is next to the rig at once, before the drill can get to it. */
function chill(g: Game, level: ActiveLevel, _: Controls, dt: number): void {
  const close = heatWithin(g, level, 1, 1, () => true);
  const tiles = close.length > 0 || level < 3 ? close : nextWave(g, level, dt);
  if (tiles.length === 0) return;
  for (const [x, y] of tiles) {
    // The shield has jobs that ask for magma. With a freezer the drill never gets to any, so this counts too.
    if (getCell(g.world, x, y) === CELL.magma) g.trip.heat += 1;
    setCell(g.world, x, y, oreCell(crystalAt(y)));
  }
  stateOf(g, 'freezer').ice = [...iceIn(g).filter((cell) => !tiles.some(([x, y]) => y * g.world.width + x === cell)), ...tiles.map(([x, y]) => y * g.world.width + x)];
  g.events.push({ kind: 'augment', id: 'freezer', cue: { tiles } });
}

export const FREEZER_RULES: AugmentRules<FreezerState> = {
  name: 'Freezer',
  blurb: 'Turns heat into crystal that you can dig out and sell, before it burns you.',
  levels: ['Freezes magma next to you', 'Freezes gas too', 'Freezes everything hot in the light of your lamp'],
  built: 3,
  start: () => ({ ice: [] }),
  read(value) {
    if (typeof value !== 'object' || value === null || !('ice' in value) || !Array.isArray(value.ice)) throw new Error('not the crystals');
    const ice: readonly unknown[] = value.ice;
    return { ice: ice.map((cell) => {
      if (typeof cell !== 'number' || !Number.isInteger(cell) || cell < 0) throw new Error('not a crystal');
      return cell;
    }) };
  },
  step: chill,
};
