import { WORLD } from '../config';
import { clamp } from '../util';

/** Pixels per tile for a canvas of this size, before the player zooms. */
export function tileSize(width: number, height: number): number {
  // The window shows at most 23 columns and 13 rows. A phone held upright is so narrow that it shows more
  // rows, or only a few columns would fit.
  return clamp(Math.round(Math.min(Math.max(width / 23, height / 13), width / 9.5)), 24, 200);
}

/** A tile gets no smaller than this many CSS pixels, unless the lamp reaches further than that shows. */
const SMALLEST_TILE = 16;
const FEWEST_COLUMNS = 9;
const FEWEST_ROWS = 6;

/**
 * The smallest and the largest tile the player can zoom to. `ratio` is the number of canvas pixels in a CSS
 * pixel, and `lampColumns` the number of columns the lamp lights.
 */
export function zoomRange(width: number, height: number, ratio: number, lampColumns: number): { readonly min: number; readonly max: number } {
  const standard = tileSize(width, height);
  const smallest = Math.max(width / WORLD.width, Math.min(SMALLEST_TILE * ratio, Math.floor(width / lampColumns)));
  const largest = Math.min(width / FEWEST_COLUMNS, height / FEWEST_ROWS);
  return { min: Math.min(standard, Math.ceil(smallest)), max: Math.max(standard, Math.floor(largest)) };
}

/** The largest tile that shows every column the lamp lights, or the smallest one if the whole map does not fit. */
export function lampTile(width: number, height: number, ratio: number, lampColumns: number): number {
  return Math.max(zoomRange(width, height, ratio, lampColumns).min, Math.floor(width / Math.min(lampColumns, WORLD.width)));
}

/** What covers the edges of the screen, in CSS pixels from each of them. */
export interface Edges { readonly top: number; readonly bottom: number; readonly sides: number }

/** Rock to see above and below a room that has to fit on the screen, in rows. */
const ROOM_EDGE = 0.5;
/** The largest tile that shows a room of this many rows from its floor to its ceiling, between what covers the screen. */
export const roomTile = (height: number, { top, bottom }: Edges, ratio: number, rows: number): number =>
  Math.max(8, Math.floor((height - (top + bottom) * ratio) / (rows + ROOM_EDGE * 2)));

/** The row in the middle of the screen when `row` is in the middle of what nothing covers. */
export const roomMiddle = (row: number, { top, bottom }: Edges, ratio: number, tile: number): number => row - ((top - bottom) * ratio) / 2 / tile;

/** Text and arrows over the ground get smaller with the tiles until a tile has this many CSS pixels. */
const READABLE_TILE = 38;
/** How much larger than its tile text has to be to stay readable, from 1 up. */
export const textScale = (tile: number, ratio: number): number => Math.max(1, (READABLE_TILE * ratio) / tile);

/** How many tiles below the middle of the screen the rig stands in town, to show more sky, with `clearRows` between it and the controls. */
export function townLift(rows: number, coveredRows: number, clearRows: number): number {
  return Math.min(rows * 0.21, rows / 2 - coveredRows - clearRows);
}

/** The lowest row the middle of the screen can show, so the controls never cover the floor of the chamber. */
export function lowestMiddle(floorRow: number, rows: number, coveredRows: number): number {
  return floorRow + Math.max(1.5, coveredRows) - rows / 2;
}
