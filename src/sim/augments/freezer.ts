import type { ActiveLevel } from '../../data/augments';
import { ORES } from '../../data/ores';
import { noteMagma } from '../gear';
import { magmaCost } from '../rig';
import { isInShaft, lampDistance, lightOf } from '../sight';
import type { Controls, Game } from '../state';
import { CELL, oreCell } from '../tiles';
import { getCell, oreValueAt, setCell } from '../world';
import { stateOf } from './level';
import type { AugmentRules } from './rules';

/** The frost goes out through the light in small steps, the closest tiles first. */
const WAVE = { seconds: 0.12, tiles: 6 } as const;

type Place = readonly [x: number, y: number];
/** The tiles that have just frozen. */
export interface FreezerCue { readonly tiles: readonly Place[] }
/** The cells whose ore was magma or gas once, by the same index as the world's cells. Some of them can be empty by now. */
export interface FreezerState { magma: readonly number[]; gas: readonly number[] }

/** Whether the crystal is still in this cell. A Magnet can take it, and put another ore there. */
const isCrystal = (g: Game, cell: number): boolean => g.world.cells[cell] === oreCell(crystalAt(Math.floor(cell / g.world.width)));

/** The crystals that are still in the ground. */
export function iceIn(g: Game): readonly number[] {
  const { magma, gas } = stateOf(g, 'freezer');
  return [...magma, ...gas].filter((cell) => isCrystal(g, cell));
}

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
  const state = stateOf(g, 'freezer');
  const isOld = (cell: number): boolean => isCrystal(g, cell);
  const [magma, gas] = [state.magma.filter(isOld), state.gas.filter(isOld)];
  for (const [x, y] of tiles) {
    (getCell(g.world, x, y) === CELL.magma ? magma : gas).push(y * g.world.width + x);
    setCell(g.world, x, y, oreCell(crystalAt(y)));
  }
  state.magma = magma;
  state.gas = gas;
  g.events.push({ kind: 'augment', id: 'freezer', cue: { tiles } });
}

/** The shield has jobs that ask for magma. With a freezer the drill never gets to any, so its crystal counts when the driver digs it out. */
function countMagma(g: Game, tx: number, ty: number): void {
  const state = stateOf(g, 'freezer');
  const others = state.magma.filter((cell) => cell !== ty * g.world.width + tx);
  if (others.length === state.magma.length) return;
  state.magma = others;
  noteMagma(g, magmaCost(g));
}

function readCells(value: unknown): readonly number[] {
  if (!Array.isArray(value)) throw new Error('not the crystals');
  const cells: readonly unknown[] = value;
  return cells.map((cell) => {
    if (typeof cell !== 'number' || !Number.isInteger(cell) || cell < 0) throw new Error('not a crystal');
    return cell;
  });
}

export const FREEZER_RULES: AugmentRules<FreezerState> = {
  name: 'Freezer',
  blurb: 'Turns heat into crystal that you can dig out and sell.',
  levels: ['Freezes magma next to you', 'Freezes gas too', 'Freezes everything hot in the light of your lamp'],
  built: 3,
  start: () => ({ magma: [], gas: [] }),
  read(value) {
    if (typeof value !== 'object' || value === null || !('magma' in value && 'gas' in value)) throw new Error('not the crystals');
    return { magma: readCells(value.magma), gas: readCells(value.gas) };
  },
  step: chill,
  mined: (g, _, tx, ty) => { countMagma(g, tx, ty); },
  // With a full bay, nothing comes into it, and the job still counts.
  dug: (g, _, { tx, ty }) => { countMagma(g, tx, ty); },
};
