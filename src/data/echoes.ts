import { WORLD } from '../config';

/** Echoes are crystals that only a drill can take out whole. They pay for upgrades that outlast a run. */
export const ECHO = {
  firstRow: 8,
  /** The last rows stay plain ground, like in every world. */
  lastRow: WORLD.soilRows - 3,
  /** Share of plain ground that holds one. */
  share: 0.014,
  /** Every this many rows, one crystal is worth one echo more. */
  rowsPerStep: 100,
} as const;

export const echoesAt = (row: number): number => 1 + Math.floor(row / ECHO.rowsPerStep);
