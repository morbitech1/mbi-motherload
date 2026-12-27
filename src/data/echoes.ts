import { WORLD } from '../config';

/** Echoes are crystals that only a drill can take out whole. They pay for upgrades that outlast a run. */
export const ECHO = {
  /** A new rig runs dry before it gets here, even with every permanent upgrade, so wrecking new rigs earns nothing. */
  firstRow: 100,
  /** The last rows stay plain ground, like in every world. */
  lastRow: WORLD.soilRows - 3,
  /** Share of plain ground that holds one. */
  share: 0.014,
  /** Every this many rows, a crystal is worth one echo more, so a long run earns more per minute than short ones. */
  rowsPerStep: 15,
} as const;

export const echoesAt = (row: number): number => 1 + Math.floor((row - ECHO.firstRow) / ECHO.rowsPerStep);
