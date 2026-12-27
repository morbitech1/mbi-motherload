import { clamp, lerp } from '../util';

/** The board offers one job of each kind, until the driver has finished every level of it. */
export const JOB_KINDS = ['delivery', 'survey', 'gallery'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** Each kind of job has these levels. The driver does each one once, and the next comes when its pay is collected. */
export const JOB_LEVEL = {
  max: 10,
  /** From this level a delivery asks for two kinds of ore. */
  twoOres: 4,
  /** Up to this level, jobs stay above the deepest row reached. */
  lastAbove: 4,
} as const;

/**
 * The row the driver must have reached before a level goes up on the board, from level 1 on. The first
 * levels are open from the start, and the last ones belong to the end of the run. No two kinds share a
 * row, so there is something new more often.
 */
export const JOB_OPENS: Readonly<Record<JobKind, readonly number[]>> = {
  delivery: [0, 0, 0, 20, 45, 85, 140, 215, 300, 390],
  survey: [0, 0, 0, 25, 60, 105, 165, 240, 325, 415],
  gallery: [0, 0, 0, 35, 70, 125, 190, 265, 350, 440],
};

/** Values at level 1 and at the highest level. The levels between them get values between them. */
type Range = readonly [first: number, last: number];

export const atLevel = ([first, last]: Range, level: number): number =>
  lerp(first, last, clamp((level - 1) / (JOB_LEVEL.max - 1), 0, 1));

/**
 * Where jobs lie, as shares of the deepest row reached. The first levels ask for work across ground the
 * driver knows. From `JOB_LEVEL.lastAbove` on, jobs go up to `below` rows past the deepest row. In a new
 * game they start in the first rows.
 */
export const JOB_DEPTH = { from: [0.4, 0.9], to: [0.9, 1], below: 20, minFrom: 6, minTo: 14 } as const satisfies {
  from: Range; to: Range; below: number; minFrom: number; minTo: number;
};

/**
 * One full tank must be enough for a survey or a gallery, also for a driver who went far too deep once.
 * `flight` is the share of a tank for the way back up, and `trip` the share for that and the digging. The
 * rest is for the way down, for detours, and for mistakes.
 */
export const JOB_FUEL = { flight: 0.35, trip: 0.75, load: 0.5 } as const;

/**
 * Pay is counted in units of ore at the job's depth. Cargo bays grow faster than these numbers do, so
 * a job is worth about two loads at the start and a small part of one later.
 */
export const JOB_PAY = {
  survey: { base: 11, perMarker: 0.75, perColumn: 0.18 },
  gallery: { base: 7.8, perTile: 0.2, perColumn: 0.25 },
  delivery: { priceFactor: 2, feeUnits: 5, minFee: 150 },
} as const;

export const SURVEY_SHAPES = ['line', 'slope', 'zigzag', 'sides'] as const;
export type SurveyShape = (typeof SURVEY_SHAPES)[number];

export const SURVEY = {
  markers: [3, 7],
  /** Tiles from the first marker to the last. */
  span: [16, 36],
  /** Rows between the highest and the lowest marker. A line has them all in one row. */
  drop: [3, 16],
  /** Tiles between two markers of a cluster at the side of the map. */
  cluster: 4,
  /** How far a marker may move to find a good spot, before the board looks for another place. */
  nudge: 3,
  /** The rig has reached a marker when it is this close. */
  reach: 1.2,
} as const satisfies { markers: Range; span: Range; drop: Range; cluster: number; nudge: number; reach: number };

export const GALLERY = {
  rows: 6,
  tiles: [16, 38],
  /** How many different columns the drilled tiles must cover. */
  columns: [8, 28],
  /** Some galleries are longer and some taller, by up to this share. */
  vary: 0.15,
  /** A new gallery lies at least this many rows from the one before it, if there is room. */
  shift: 3,
  /** How many more columns than it asks for must still have ground to drill. */
  spareColumns: 3,
} as const satisfies { rows: number; tiles: Range; columns: Range; vary: number; shift: number; spareColumns: number };

export const DELIVERY = {
  /** The smallest load. An offer asks for up to `spare` units more. */
  units: [4, 16],
  spare: 3,
  /** Share of a load of two ores that comes from the deeper one. */
  deepShare: 0.4,
} as const satisfies { units: Range; spare: number; deepShare: number };
