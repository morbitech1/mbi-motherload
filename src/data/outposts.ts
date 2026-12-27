export const OUTPOST = {
  /** What each kit costs, first to last. A driver can buy one for each price. A permanent upgrade gives one more for free. */
  prices: [4_000, 20_000, 100_000, 500_000],
  /** An outpost can stand between these rows, so never in town or right above the chamber. */
  minRow: 10,
  maxRow: 508,
  /** Tiles that must lie between two outposts. */
  spacing: 12,
  /** An outpost must lead this many rows further down. */
  wayDown: 8,
} as const;
