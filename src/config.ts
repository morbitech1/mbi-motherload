/** Distances are in tiles and times in seconds unless a name says otherwise. */
export const WORLD = {
  width: 40,
  /** Rows of diggable ground. Row 0 is the first row under the sky. */
  soilRows: 520,
  /** Height of the open chamber under the last soil row. */
  chamberRows: 14,
  metersPerRow: 5,
  /** No magma is higher up than this row. */
  magmaRow: 205,
  /** Center of the landing pad, where the rig starts and returns to. */
  spawnX: 19.5,
  padWidth: 3,
  /** How far up the rig can fly above the ground. */
  skyCeiling: 16,
} as const;

export const RIG = {
  halfWidth: 0.36,
  halfHeight: 0.36,
  gravity: 14,
  terminalFall: 13,
  groundAccel: 30,
  airAccel: 15,
  friction: 22,
  airDrag: 3,
  baseDrive: 5,
  drivePerEngineTier: 0.5,
  baseClimb: 5.6,
  climbPerEngineTier: 1.1,
  climbAccel: 11,
  /** An augment can make a load feel heavier than 1, but no heavier than this. From 1.43 on, the rig could not take off. */
  mostLoad: 1.25,
  /** Landings slower than this do no damage. */
  safeLanding: 9.5,
  landingDamagePerSpeed: 2.4,
} as const;

/** A press of Down in the air turns a fall into a hit. See `slam`. */
export const SLAM = {
  /** Tiles that the rig has to fall first. */
  minFall: 3,
  /** One row of ground breaks for every so many tiles, but never more than this. */
  tilesPerRow: 4,
  maxRows: 3,
  /** After a fall this long, a shelf breaks that is one kind too hard for the drill. */
  smashFall: 12,
  /**
   * On a touchscreen, it takes two pushes toward the ceiling of the mine. The second one counts for so many seconds after
   * the thumb has let go, but not before the rig has fallen far enough.
   */
  twice: 0.9,
  /** The arrow that asks for it has to blink for so many seconds first, or the slam would come without a warning. */
  blink: 0.15,
  /** The arrow goes this much sooner. A finger needs that long until the game knows that it is no pinch. */
  tooLate: 0.1,
  /** How fast the rig drops into the hole that it made. With this, three rows are still a soft landing. */
  sinkSpeed: 2,
  /** How fast it comes back up from a bell that hangs. */
  bounce: 5.5,
} as const;

/** E below ground shoots the rig sideways through the ground. See `cut`. */
export const CUT = {
  tiles: 4,
  /** Tiles a second. */
  speed: 12,
  /** Seconds from the end of one to the next. */
  wait: 8,
  /** How much of the fuel of the drill it takes. With all of it, a trip with the move brings home less than one without. */
  fuel: 0.5,
  /** A press counts for so many seconds, because the wait can be about to end. During a dig, it counts until that ends. */
  remember: 0.5,
} as const;

/** Q below ground turns gravity over for the rig and for everything loose. See `flip`. */
export const FLIP = {
  /** Seconds that the rig falls up. */
  seconds: 5,
  /** For so many seconds before the end, signs and a sound say that the rig falls back. */
  warn: 1,
  /** Seconds from the end of that to the next time. */
  wait: 20,
  /** A boss can turn gravity over for longer than the driver, but no longer than this. */
  longest: 60,
  /** What it burns, as a multiple of what the engine burns to fly. */
  fuel: 2,
  /** The same as for Short cut. */
  remember: 0.5,
  /** A driver often presses twice when nothing happens at once. So a press does not end a turn that they began less than so many seconds ago. */
  sure: 0.4,
  /** Out of the ground the rig is no faster than this, so the drop back to the ground alone does not hurt. */
  outSpeed: 9,
} as const;

/** A charge goes off this long after it was set, also in the air. Only one that lies on something can wait longer, for a boss. */
export const FUSE_SECONDS = 0.7;
/** How many tiles a charge falls in that time. With more room than this below it, it goes off in the air. */
export const FUSE_FALL = (RIG.gravity * FUSE_SECONDS ** 2) / 2;

/** Liters per second. */
export const BURN = { idle: 0.035, drive: 0.12, thrust: 0.26, dig: 0.3 } as const;

/**
 * When the game says to turn back. `seconds` of digging on fit in, which are 3 to react and 2 to finish the
 * dig and get going. `slack` is for a flight home that is not perfect. `bend` is the liters that it takes to
 * stop in the middle of the next shaft wherever the way turns. Getting up to speed again comes on top of that.
 */
export const TURN_BACK = { seconds: 5, slack: 1.2, bend: 0.12 } as const;

/**
 * Flying over town, and down to so many rows below it, never takes the last liters. So a rig that made it home
 * can hop over a shaft on the way to the depot, and get out of one that it slips into. Digging takes them, but
 * there the rig does not start a dig that the tank cannot finish.
 */
export const TOWN_RESERVE = { liters: 0.5, rows: 12 } as const;

export const DIG = {
  baseSeconds: 0.75,
  /** Every this many rows the ground gets one step harder. */
  rowsPerHardness: 80,
  minSeconds: 0.12,
  /** Loose ground takes this share of the time that soil takes. */
  looseShare: 0.4,
} as const;

export const SIGHT = {
  /**
   * A bright lamp reaches at least this far up and down, and the light down an open shaft always does. With
   * less, a falling rig would meet the ground too late.
   */
  minUpDown: 6.5,
  /** What is left of any lamp far below its depth, from the middle of the rig. */
  leastReach: 2,
  /** No lamp reaches further than this through the dust of the Listener. The half tile is the rig's own. */
  dustReach: 3.5,
  /** So many rows above its chamber the dust begins. */
  dustRows: 6,
  /** The open throat of the Listener glows this far. */
  throatGlow: 3,
  /** How far away magma shows by its own glow. */
  glowRadius: 5,
  /** The player hears that it gets dark once the lamp has less of its light than this. */
  tellBelow: 0.8,
  /** The first rows under the sky are always lit. */
  openRows: 2,
  outpostRadius: 3,
  /** A save from before the lamp has seen everything down to this many rows below its deepest one. */
  oldSaveRows: 6,
} as const;

export const PRICES = {
  fuelPerLiter: 2,
  repairPerPoint: 8,
  /** The depot tops a broke driver up to this many liters for free. */
  charityLiters: 4,
} as const;

export const TREMOR = {
  minGap: 240,
  maxGap: 480,
  minDeepestRow: 60,
  duration: 2.6,
  refillChance: 0.09,
  safeRadius: 4,
} as const;

export const MAX_ITEM_STACK = 10;
export const LOW_FRACTION = 0.25;
