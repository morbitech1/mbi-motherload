/** The board always offers one job of each kind. */
export const JOB_KINDS = ['delivery', 'survey', 'gallery'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/**
 * Jobs stay between these shares of the deepest row reached, so they pay for work across the map
 * and never ask the driver to go deeper. In a new game they start in the first rows.
 */
export const JOB_DEPTH = { from: 0.4, to: 0.9, minFrom: 6, minTo: 14 } as const;

/**
 * Pay is counted in units of ore at the job's depth. Cargo bays grow and these numbers do not, so
 * a job is worth about two loads at the start and a small part of one later.
 */
export const JOB_PAY = {
  survey: { units: 16, min: 450 },
  gallery: { units: 13, min: 380 },
  delivery: { priceFactor: 2, feeUnits: 5, minFee: 150 },
} as const;

export const SURVEY = {
  /** Tiles from the middle marker to the outer ones, for the first tank and for each tier after it. */
  spread: 8,
  spreadPerTank: 3,
  maxSpread: 17,
  /** How far a marker may lie above or below the depth of the job. */
  rowsAround: 3,
  /** The rig has reached a marker when it is this close. */
  reach: 1.2,
} as const;

export const GALLERY = {
  rows: 6,
  tiles: 16,
  tilesPerDrill: 4,
} as const;
