import { ORES, RELICS, type Ore, type Relic } from '../data/ores';
import { ROCKS, type Rock } from '../data/rocks';

/** World cells are stored as bytes. These codes are part of the save format. */
export const CELL = {
  empty: 0,
  soil: 1,
  magma: 3,
  gas: 4,
  foundation: 5,
  bedrock: 6,
  echo: 10,
  /** Soft ground in the chamber of the Listener. A version without the Listener cannot open a save that has it, which is right. */
  loose: 11,
} as const;
/** Codes for ROCKS, by index. Boulders came first, so code 2 stays theirs. */
const ROCK_CODES: readonly number[] = [2, 7, 8, 9];
const ORE_BASE = 16;
const RELIC_BASE = 64;

export type Tile =
  | { readonly kind: 'empty' }
  | { readonly kind: 'soil' }
  | { readonly kind: 'loose' }
  | { readonly kind: 'rock'; readonly index: number; readonly rock: Rock }
  | { readonly kind: 'magma' }
  | { readonly kind: 'gas' }
  | { readonly kind: 'foundation' }
  | { readonly kind: 'bedrock' }
  | { readonly kind: 'echo' }
  | { readonly kind: 'ore'; readonly index: number; readonly ore: Ore }
  | { readonly kind: 'relic'; readonly index: number; readonly relic: Relic };

export function rockCell(index: number): number {
  const code = ROCK_CODES[index];
  if (code === undefined) throw new Error(`Rock ${index} has no cell code`);
  return code;
}

const BEDROCK: Tile = { kind: 'bedrock' };

const TABLE = new Map<number, Tile>([
  [CELL.empty, { kind: 'empty' }],
  [CELL.soil, { kind: 'soil' }],
  [CELL.loose, { kind: 'loose' }],
  [CELL.magma, { kind: 'magma' }],
  [CELL.gas, { kind: 'gas' }],
  [CELL.foundation, { kind: 'foundation' }],
  [CELL.bedrock, BEDROCK],
  [CELL.echo, { kind: 'echo' }],
  ...ROCKS.map((rock, index): [number, Tile] => [rockCell(index), { kind: 'rock', index, rock }]),
  ...ORES.map((ore, index): [number, Tile] => [ORE_BASE + index, { kind: 'ore', index, ore }]),
  ...RELICS.map((relic, index): [number, Tile] => [RELIC_BASE + index, { kind: 'relic', index, relic }]),
]);

export const oreCell = (index: number): number => ORE_BASE + index;
export const relicCell = (index: number): number => RELIC_BASE + index;
export const isKnownCell = (code: number): boolean => TABLE.has(code);
export const tileOf = (code: number): Tile => TABLE.get(code) ?? BEDROCK;

/** `drillTier` counts from 0, like PARTS.drill.tiers. */
export function isDiggable(tile: Tile, drillTier: number): boolean {
  switch (tile.kind) {
    case 'soil':
    case 'loose':
    case 'ore':
    case 'relic':
    case 'echo':
    case 'magma':
    case 'gas':
      return true;
    case 'rock':
      return drillTier >= tile.rock.minDrill;
    case 'empty':
    case 'foundation':
    case 'bedrock':
      return false;
    default: {
      const _exhaustive: never = tile;
      return _exhaustive;
    }
  }
}
