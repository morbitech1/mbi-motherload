import { WORLD } from '../config';
import { DELIVERY, GALLERY, SURVEY, type FieldKind, type JobId, type SurveyShape } from '../data/jobs';
import { ORES } from '../data/ores';
import { PARTS, type PartId } from '../data/parts';
import { formatCash, formatInt, formatMeters, pick } from '../util';
import { describeGear, describeGearProgress, gearGoal, goalAmount } from './gear';
import { rigRow, type Game } from './state';

export interface Marker {
  readonly x: number;
  readonly row: number;
  reached: boolean;
}

export interface OreLoad {
  readonly ore: number;
  readonly units: number;
}

/** The part of the map that the ore of a delivery has to come from. */
export interface OrePlace {
  readonly fromRow: number;
  readonly side: 'left' | 'right' | null;
}

interface JobBase {
  readonly pay: number;
  /** The driver has taken it, and it is not paid yet. */
  accepted: boolean;
  /** It stays on the board until the whole board goes up a tier. */
  paid: boolean;
}

/** An offer on the board, a job that the driver has taken, or one that is done. Nothing counts before the driver takes it. */
export type Job =
  | (JobBase & OreLoad & {
    readonly kind: 'delivery'; readonly second: OreLoad | null; readonly place: OrePlace | null;
    /** Units of the first and the second ore that came into the bay from the right place since the driver took the job. */
    readonly found: number[];
  })
  | (JobBase & { readonly kind: 'survey'; readonly markers: readonly Marker[]; readonly shape: SurveyShape })
  | (JobBase & {
    readonly kind: 'gallery'; readonly fromRow: number; readonly tiles: number; dug: number;
    /** How many different columns the drilled tiles must cover, and the columns drilled so far. */
    readonly width: number; readonly columns: number[];
  })
  /** For a part of the rig. What it asks for comes from GEAR and the tier of the board. */
  | (JobBase & {
    readonly kind: 'gear'; readonly part: PartId; count: number; ready: boolean;
    /** When each of the last tiles or rows was done, for a goal that is about speed. */
    times: number[];
    /**
     * What it counts from. For a climb, that is the row of the last step. For a gauge, it is the least that this has shown
     * since the driver took the job, so nothing from before counts.
     */
    from: number;
  });

export type Delivery = Extract<Job, { kind: 'delivery' }>;

export const idOf = (job: Job): JobId => (job.kind === 'gear' ? job.part : job.kind);
export const findJob = (g: Pick<Game, 'jobs'>, id: JobId): Job | undefined => g.jobs.find((job) => idOf(job) === id);
/** A kind of field work that the driver has taken. */
const taken = <K extends FieldKind>(g: Pick<Game, 'jobs'>, kind: K): Extract<Job, { kind: K }> | undefined =>
  g.jobs.find((job): job is Extract<Job, { kind: K }> => job.kind === kind && job.accepted);

/** The jobs the driver has taken and not been paid for, in the order of the board. */
export const takenJobs = (g: Pick<Game, 'jobs'>): readonly Job[] => g.jobs.filter((job) => job.accepted);

const meters = (row: number): number => row * WORLD.metersPerRow;

// ---- Where ore counts -----------------------------------------------------------

/** The first and the last column of a side of the map. */
export function columnsOf(side: OrePlace['side']): readonly [first: number, last: number] {
  switch (side) {
    case null: return [0, WORLD.width - 1];
    case 'left': return [0, DELIVERY.sideColumns - 1];
    case 'right': return [WORLD.width - DELIVERY.sideColumns, WORLD.width - 1];
    default: {
      const _exhaustive: never = side;
      return _exhaustive;
    }
  }
}

export function isInPlace(place: OrePlace | null, x: number, row: number): boolean {
  if (!place) return true;
  const [first, last] = columnsOf(place.side);
  return row >= place.fromRow && x >= first && x <= last;
}

/** The ores of a delivery. */
export const loadsOf = (job: Pick<Delivery, 'ore' | 'units' | 'second'>): readonly OreLoad[] => (job.second ? [job, job.second] : [job]);

/** Units of an ore in the bay that count for a delivery. */
const inBay = (g: Pick<Game, 'cargo'>, job: Delivery, { ore, units }: OreLoad): number =>
  Math.min(units, g.cargo[ore] ?? 0, job.found[ore === job.second?.ore ? 1 : 0] ?? 0);

/** Units of an ore that the accepted delivery needs, so selling can leave them in the bay. */
export function heldForDelivery(g: Game, ore: number): number {
  const job = taken(g, 'delivery');
  const load = job && loadsOf(job).find((l) => l.ore === ore);
  return job && load ? inBay(g, job, load) : 0;
}

/** Whether the open delivery needs more of this ore, and counts it from here. */
export function isWanted(g: Game, ore: number, x: number, row: number): boolean {
  const job = taken(g, 'delivery');
  const load = job && loadsOf(job).find((l) => l.ore === ore);
  return job !== undefined && load !== undefined && inBay(g, job, load) < load.units && isInPlace(job.place, x, row);
}

// ---- Progress -------------------------------------------------------------------

/** Units, markers, tiles, or what a part asks for. A gallery needs its columns too, see `isJobReady`. */
export function jobProgress(g: Game, job: Job): { readonly done: number; readonly goal: number } {
  switch (job.kind) {
    case 'delivery': {
      const loads = loadsOf(job);
      return { done: loads.reduce((sum, load) => sum + inBay(g, job, load), 0), goal: loads.reduce((sum, load) => sum + load.units, 0) };
    }
    case 'survey': return { done: job.markers.filter((m) => m.reached).length, goal: job.markers.length };
    case 'gallery': return { done: Math.min(job.dug, job.tiles), goal: job.tiles };
    case 'gear': {
      const goal = goalAmount(gearGoal(g, job.part));
      return { done: job.ready ? goal : Math.min(job.count, goal), goal };
    }
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

/** Whether the driver can collect the pay. */
export function isJobReady(g: Game, job: Job): boolean {
  if (!job.accepted) return false;
  if (job.kind === 'gear') return job.ready;
  const { done, goal } = jobProgress(g, job);
  return done >= goal && (job.kind !== 'gallery' || job.columns.length >= job.width);
}

function report(g: Game, job: Job): void {
  const ready = isJobReady(g, job);
  const { done, goal } = jobProgress(g, job);
  const step = job.kind === 'survey' ? `Marker ${done} of ${goal}` : describeProgress(g, job);
  g.events.push({ kind: 'job', ready, text: ready ? 'Job done. Collect at the board.' : step });
}

/** Reads the survey markers that the rig comes to. */
export function stepJobs(g: Game): void {
  const job = taken(g, 'survey');
  if (!job) return;
  for (const marker of job.markers) {
    if (marker.reached || Math.hypot(marker.x + 0.5 - g.rig.x, marker.row + 0.5 - g.rig.y) > SURVEY.reach) continue;
    marker.reached = true;
    report(g, job);
  }
}

/** Counts a drilled tile toward the gallery job. */
export function noteDrilled(g: Game, x: number, row: number): void {
  const job = taken(g, 'gallery');
  if (!job || isJobReady(g, job) || row < job.fromRow || row >= job.fromRow + GALLERY.rows) return;
  job.dug += 1;
  const isNewColumn = !job.columns.includes(x);
  if (isNewColumn) job.columns.push(x);
  // With enough tiles, only new columns still count.
  const isStep = job.dug > job.tiles ? isNewColumn : job.dug === job.tiles || job.dug % 5 === 0;
  if (isStep || isJobReady(g, job)) report(g, job);
}

/** Counts a unit of ore that has just come into the bay from some place toward the delivery. */
export function noteMined(g: Game, ore: number, x: number, row: number): void {
  const job = taken(g, 'delivery');
  const at = job ? loadsOf(job).findIndex((load) => load.ore === ore) : -1;
  if (!job || at < 0) return;
  const found = job.found[at] ?? 0;
  if (isInPlace(job.place, x, row)) { job.found[at] = found + 1; return; }
  // Says why the count stays the same, for the first unit in the bay that does not count and for every third.
  const others = (g.cargo[ore] ?? 0) - found;
  if (job.place && found < (loadsOf(job)[at]?.units ?? 0) && (others === 1 || others % 3 === 0)) {
    g.events.push({ kind: 'job', ready: false, text: `Only counts from ${describePlace(job.place, (side) => `the ${side} side`)}` });
  }
}

/** Follows ore thrown out of the bay. What does not count for the delivery goes first. */
export function noteThrown(g: Game, ore: number): void {
  const job = taken(g, 'delivery');
  const at = job ? loadsOf(job).findIndex((load) => load.ore === ore) : -1;
  if (job && at >= 0) job.found[at] = Math.min(job.found[at] ?? 0, g.cargo[ore] ?? 0);
}

// ---- Words ----------------------------------------------------------------------

const KIND_NAMES: Readonly<Record<FieldKind, string>> = { delivery: 'Delivery', survey: 'Survey', gallery: 'Gallery' };

/** For example "Survey" or "Drill job". */
export const jobLabel = (job: Job): string => (job.kind === 'gear' ? `${PARTS[job.part].label} job` : KIND_NAMES[job.kind]);

const SHAPE_TEXTS: Readonly<Record<SurveyShape, (top: string, bottom: string) => string>> = {
  line: (_, bottom) => `In a line, about ${bottom} down.`,
  slope: (top, bottom) => `On a slope from ${top} to ${bottom}.`,
  zigzag: (top, bottom) => `In a zigzag between ${top} and ${bottom}.`,
  sides: (top, bottom) => `On both sides of the map, from ${top} to ${bottom}.`,
};

/** For example "left side, 1,200 m or deeper". */
export function describePlace({ fromRow, side }: OrePlace, sideText: (side: string) => string = (name) => `${name} side`): string {
  const depth = `${formatMeters(meters(fromRow))} or deeper`;
  if (!side) return depth;
  return sideText(side) + (fromRow > 0 ? `, ${depth}` : '');
}

/** For example "right side, 1,155 m+". */
const shortPlace = ({ fromRow, side }: OrePlace): string =>
  [...(side ? [`${side} side`] : []), ...(fromRow > 0 ? [`${formatInt(meters(fromRow))} m+`] : [])].join(', ');

export function describeJob(g: Pick<Game, 'jobTier' | 'perks'>, job: Job): { readonly title: string; readonly detail: string } {
  switch (job.kind) {
    case 'delivery': {
      const names = loadsOf(job).map((load) => `${load.units} ${pick(ORES, load.ore).name}`).join(' and ');
      const starts = loadsOf(job).map(({ ore }, i) => `${pick(ORES, ore).name} ${i === 0 ? 'starts ' : ''}at ${formatMeters(meters(pick(ORES, ore).rows[0]))}`);
      return {
        title: `Deliver ${names}`,
        detail: job.place ? `The ore must come from ${describePlace(job.place, (side) => `the ${side} side of the map`)}.`
          : `${starts.join(', ')}.`,
      };
    }
    case 'survey': {
      const rows = job.markers.map((m) => m.row);
      return {
        title: `Survey ${job.markers.length} markers`,
        detail: `${SHAPE_TEXTS[job.shape](formatInt(meters(Math.min(...rows))), formatMeters(meters(Math.max(...rows))))} An arrow points the way.`,
      };
    }
    case 'gallery': return {
      title: `Dig a gallery of ${job.tiles} tiles`,
      detail: `Drill between ${formatInt(meters(job.fromRow))} and ${formatMeters(meters(job.fromRow + GALLERY.rows))}, in at least ${job.width} different columns.`,
    };
    case 'gear': return describeGear(g, job.part);
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

/** The progress of a job in words, for example "12 of 16 tiles, 5 of 8 columns". */
export function describeProgress(g: Game, job: Job): string {
  const { done, goal } = jobProgress(g, job);
  switch (job.kind) {
    // The title names the ores in the same order.
    case 'delivery': return loadsOf(job).map((load) => `${inBay(g, job, load)} of ${load.units}`).join(' and ');
    case 'survey': return `${done} of ${goal} markers`;
    case 'gallery': return `${done} of ${goal} tiles, ${Math.min(job.width, job.columns.length)} of ${job.width} columns`;
    case 'gear': return describeGearProgress(g, job);
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

/**
 * A job in one line, for a phone. The ores of a delivery and their place do not fit together. So it says where
 * to go until the rig is there, and then what to dig. Outside the place it still counts what the bay holds.
 */
export function describeShort(g: Game, job: Job): { readonly title: string; readonly note: string } {
  const { done, goal } = jobProgress(g, job);
  const title = jobLabel(job);
  if (isJobReady(g, job)) return { title, note: `Collect ${formatCash(job.pay)}` };
  switch (job.kind) {
    case 'delivery': {
      const loads = loadsOf(job).map((load) => {
        const count = `${inBay(g, job, load)}/${load.units}`;
        return { count, named: `${count} ${pick(ORES, load.ore).name}`, isShort: inBay(g, job, load) < load.units };
      });
      if (!job.place || isInPlace(job.place, Math.floor(g.rig.x), rigRow(g))) return { title: loads.map(({ named }) => named).join(', '), note: '' };
      // There is room for one name next to the place, so it goes to the ore that is still short.
      const [short, other] = loads.filter(({ isShort }) => isShort);
      const counts = short && !other ? short.named : loads.map(({ count }) => count).join(' and ');
      return { title: done === 0 ? title : counts, note: shortPlace(job.place) };
    }
    case 'survey': return { title, note: `${done}/${goal} markers` };
    case 'gallery': return { title, note: `${done}/${goal} tiles, ${Math.min(job.width, job.columns.length)}/${job.width} columns` };
    case 'gear': return { title, note: describeGearProgress(g, job) };
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}
