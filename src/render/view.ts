import { clamp } from '../util';

/** Pixels per tile for a canvas of this size. */
export function tileSize(width: number, height: number): number {
  // The window shows at most 23 columns and 13 rows. A phone held upright is so narrow that it shows more
  // rows, or only a few columns would fit.
  return clamp(Math.round(Math.min(Math.max(width / 23, height / 13), width / 9.5)), 24, 200);
}

/** How many tiles below the middle of the screen the rig stands in town, to show more sky. */
export function townLift(rows: number, coveredRows: number): number {
  return Math.min(rows * 0.21, rows / 2 - coveredRows - 1);
}

/** The lowest row the middle of the screen can show, so the controls never cover the floor of the chamber. */
export function lowestMiddle(floorRow: number, rows: number, coveredRows: number): number {
  return floorRow + Math.max(1.5, coveredRows) - rows / 2;
}
