import { clamp, lerp, pick } from '../util';
import type { PartId } from './parts';

/** Work out in the field. Every other job is for a part of the rig, see `GEAR`. */
export const FIELD_KINDS = ['delivery', 'survey', 'gallery'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** What a job is about. The board never has two offers about the same. */
export type JobId = FieldKind | PartId;

/**
 * All offers on the board are of one tier. The driver picks a few of them, and once those are paid, the whole board
 * goes up a tier. There are as many tiers as the parts of the rig have, so each tier of jobs belongs to a tier of parts.
 */
export const BOARD = {
  tiers: 6,
  offers: 6,
  /** How many of them the driver can take. So many also end a tier. */
  most: 3,
  /**
   * At least so many offers are field work, which any rig can do that got this far. With fewer, a driver without the
   * parts would have nothing to do. With `most`, nobody would need a job for a part.
   */
  leastField: 2,
} as const;

/** Values at the first tier and at the last one. The tiers between them get values between them. */
type Range = readonly [first: number, last: number];

export const atTier = ([first, last]: Range, tier: number): number => lerp(first, last, clamp((tier - 1) / (BOARD.tiers - 1), 0, 1));

/**
 * What a job pays at each tier. Three of them bring about what one part of the next tier costs, so the board carries a
 * driver from one tier of parts to the next, but not past it. A job for a part asks for a part that costs money, so it
 * pays more. The ones that cost some hull pay the most.
 */
export const JOB_PAY = {
  tiers: [100, 300, 1_000, 4_000, 25_000, 350_000],
  gear: 1.25,
  risky: 1.5,
  riskyParts: ['hull', 'cooling'],
} as const satisfies { tiers: readonly number[]; gear: number; risky: number; riskyParts: readonly PartId[] };

/**
 * The rows that field work of a tier lies in. A rig with the parts of the tier before can get to all of them and back. So
 * the board leads the way down, and never sends anybody back up.
 */
const FIELD_ROWS: readonly (readonly [from: number, to: number])[] = [[6, 20], [30, 70], [80, 145], [150, 260], [265, 385], [390, 500]];
export const fieldRows = (tier: number): readonly [from: number, to: number] => pick(FIELD_ROWS, tier - 1);

export const SURVEY_SHAPES = ['line', 'slope', 'zigzag', 'sides'] as const;
export type SurveyShape = (typeof SURVEY_SHAPES)[number];

export const SURVEY = {
  markers: [3, 7],
  /** Tiles from the first marker to the last. */
  span: [14, 36],
  /** Rows between the highest and the lowest marker. A line has them all in one row. */
  drop: [3, 16],
  /** Tiles between two markers of a cluster at the side of the map. */
  cluster: 4,
  /** How far a marker may move to find a good spot, before the board looks for another place. */
  nudge: 3,
  /** The rig has reached a marker when it is this close. */
  reach: 1.2,
  /** How many places the board tries. */
  tries: 12,
} as const satisfies { markers: Range; span: Range; drop: Range; cluster: number; nudge: number; reach: number; tries: number };

export const GALLERY = {
  rows: 6,
  tiles: [16, 38],
  /** How many different columns the drilled tiles must cover. */
  columns: [8, 28],
  /** Some galleries are longer and some taller, by up to this share. */
  vary: 0.15,
  /** How many more columns than it asks for must still have ground to drill. */
  spareColumns: 3,
} as const satisfies { rows: number; tiles: Range; columns: Range; vary: number; spareColumns: number };

/** A delivery pays for its ore what the market does, and the pay of its tier on top. */
export const DELIVERY = {
  /** Units at each tier. They fit into the bay of the tier before. */
  units: [5, 7, 11, 16, 22, 30],
  /** From this tier, a delivery asks for two kinds of ore. */
  twoOres: 2,
  /** Share of a load of two ores that comes from the deeper one. */
  deepShare: 0.4,
  /** From this tier, the ore may have to come from some part of the map. */
  places: 2,
  /** Where that is a depth, it lies this far down the rows of the tier. */
  deepFrom: 0.35,
  /** How many columns the left or the right end of the map has. */
  sideColumns: 14,
} as const satisfies {
  units: readonly number[]; twoOres: number; deepShare: number; places: number; deepFrom: number; sideColumns: number;
};
