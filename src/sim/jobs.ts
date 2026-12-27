import { BURN, WORLD } from '../config';
import {
  atLevel, DELIVERY, GALLERY, JOB_DEPTH, JOB_FUEL, JOB_KINDS, JOB_LEVEL, JOB_OPENS, JOB_PAY, SURVEY, SURVEY_SHAPES,
  type JobKind, type SurveyShape,
} from '../data/jobs';
import { ORES } from '../data/ores';
import { perkValue } from '../data/perks';
import { formatInt, lerp, pick } from '../util';
import { climbSpeed, digSeconds } from './rig';
import { baySize, cargoUnits, maxFuel, partValue, type Game } from './state';
import { CELL, isDiggable, oreCell, tileOf } from './tiles';
import { getCell, oreIndexAt, oreValueAt, reachableCells } from './world';

export interface Marker {
  readonly x: number;
  readonly row: number;
  reached: boolean;
}

export interface OreLoad {
  readonly ore: number;
  readonly units: number;
}

interface JobBase {
  readonly pay: number;
  accepted: boolean;
}

/** Jobs from older saves have no second ore, no shape, and a width of 0, which asks for nothing. */
export type Job =
  | (JobBase & OreLoad & { readonly kind: 'delivery'; readonly second?: OreLoad })
  | (JobBase & { readonly kind: 'survey'; readonly markers: readonly Marker[]; readonly shape?: SurveyShape })
  | (JobBase & {
    readonly kind: 'gallery'; readonly fromRow: number; readonly tiles: number; dug: number;
    /** How many different columns the drilled tiles must cover, and the columns drilled so far. */
    readonly width: number; readonly columns: number[];
  });

const meters = (row: number): number => row * WORLD.metersPerRow;
const between = (g: Game, from: number, to: number): number => Math.round(from + g.rng() * (to - from));

function pickRandom<T>(g: Game, list: readonly T[]): T | undefined {
  return list[Math.floor(g.rng() * list.length)];
}

/** What a job pays with the driver's permanent upgrades, rounded so the board shows clean numbers. */
export function payFor(g: Game, base: number): number {
  const value = base * (1 + perkValue(g.perks, 'jobs'));
  const step = value < 1_000 ? 10 : value < 10_000 ? 50 : 500;
  return Math.round(value / step) * step;
}

// ---- Where a job may lie -------------------------------------------------------

const burnShare = (g: Game): number => 1 - perkValue(g.perks, 'fuel');

/** Liters to fly one row up. */
const fuelPerRow = (g: Game): number => ((BURN.thrust + BURN.idle) / climbSpeed(g.upgrades.engine, JOB_FUEL.load)) * burnShare(g);

/** The deepest row that leaves enough of a full tank for work. A single dive must not put jobs out of reach. */
const rowInReach = (g: Game): number => Math.floor((JOB_FUEL.flight * maxFuel(g)) / fuelPerRow(g));

/** Whether one tank is enough to dig some tiles at a row and to fly home. */
function hasFuelFor(g: Game, row: number, tiles: number): boolean {
  const perTile = digSeconds(row, partValue(g, 'drill') * (1 + perkValue(g.perks, 'dig'))) * (BURN.dig + BURN.idle) * burnShare(g);
  return row * fuelPerRow(g) + tiles * perTile <= JOB_FUEL.trip * maxFuel(g);
}

interface Place {
  readonly from: number;
  readonly to: number;
  /** Nothing in the job lies below this row. */
  readonly lowest: number;
  /** The deepest row the driver has seen and can work in. */
  readonly known: number;
}

/** The rows for a job of some level. New games get the first rows for free. */
function placeAt(g: Game, level: number): Place {
  const { from, to, below, minFrom, minTo } = JOB_DEPTH;
  const reach = Math.max(minTo + SURVEY.nudge, rowInReach(g));
  const known = Math.min(g.deepestRow, reach, WORLD.soilRows - below * 2);
  const { lastAbove, max } = JOB_LEVEL;
  const past = below * Math.max(0, (level - lastAbove) / (max - lastAbove));
  const share = lerp(to[0], to[1], Math.min(1, (level - 1) / (lastAbove - 1)));
  return {
    known,
    from: Math.max(minFrom, known * atLevel(from, level)),
    to: Math.min(reach, Math.max(minTo, known * share) + past),
    lowest: Math.floor(Math.min(reach, Math.max(minTo + SURVEY.nudge, known) + past)),
  };
}

/** Ground the driver can drill without getting hurt. */
function isGoodGround(g: Game, code: number): boolean {
  const tile = tileOf(code);
  return tile.kind !== 'magma' && tile.kind !== 'gas' && isDiggable(tile, g.upgrades.drill);
}

// ---- Offers ----------------------------------------------------------------------

/** A spot near the wanted one that the driver can get to, away from magma, gas, and the other markers. */
function markerNear(g: Game, x: number, row: number, lowest: number, reachable: ReadonlySet<number>, others: readonly Marker[], furthest: number): Marker | null {
  // It looks further out only where nothing nearby will do.
  for (let wider = 1; wider <= furthest; wider++) {
    const spots: Marker[] = [];
    for (let my = Math.max(3, row - wider); my <= Math.min(lowest, row + wider); my++) {
      for (let mx = Math.max(1, x - wider); mx <= Math.min(WORLD.width - 2, x + wider); mx++) {
        const { kind } = tileOf(getCell(g.world, mx, my));
        if (kind !== 'soil' && kind !== 'ore' && kind !== 'empty') continue;
        if (reachable.has(my * WORLD.width + mx) && !others.some((m) => m.x === mx && m.row === my)) spots.push({ x: mx, row: my, reached: false });
      }
    }
    const spot = pickRandom(g, spots);
    if (spot) return spot;
  }
  return null;
}

/** Where the markers of a shape go: tiles from the first one, and height from 0 for the top to 1 for the lowest. */
function shapeSpots(g: Game, shape: SurveyShape, count: number, span: number): readonly { readonly dx: number; readonly depth: number }[] {
  const flip = g.rng() < 0.5 ? 0 : 1;
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    switch (shape) {
      case 'line': return { dx: t * span, depth: 1 };
      case 'slope': return { dx: t * span, depth: Math.abs(flip - t) };
      case 'zigzag': return { dx: t * span, depth: (i + flip) % 2 };
      case 'sides': return { dx: i < count / 2 ? i * SURVEY.cluster : span - (count - 1 - i) * SURVEY.cluster, depth: (i + flip) % 2 };
      default: {
        const _exhaustive: never = shape;
        return _exhaustive;
      }
    }
  });
}

/** Tiles to dig from the first marker to the last. The rig digs sideways and down, and flies back up. */
function tilesBetween(markers: readonly Marker[]): number {
  const downward = (list: readonly Marker[]): number => list.reduce((sum, m, i) => sum + Math.max(0, m.row - (list[i - 1]?.row ?? m.row)), 0);
  const xs = markers.map((m) => m.x);
  return Math.max(...xs) - Math.min(...xs) + Math.min(downward(markers), downward(markers.toReversed()));
}

function surveyJob(g: Game, markers: readonly Marker[], shape: SurveyShape): Job {
  const { base, perMarker, perColumn } = JOB_PAY.survey;
  const row = Math.round(markers.reduce((sum, m) => sum + m.row, 0) / markers.length);
  const xs = markers.map((m) => m.x);
  const units = base + markers.length * perMarker + (Math.max(...xs) - Math.min(...xs)) * perColumn;
  return { kind: 'survey', shape, markers, pay: payFor(g, oreValueAt(row) * units), accepted: false };
}

function offerSurvey(g: Game, level: number, reachable: ReadonlySet<number>): Job | null {
  const { from, to, lowest, known } = placeAt(g, level);
  const count = Math.round(atLevel(SURVEY.markers, level));
  const span = Math.round(atLevel(SURVEY.span, level));
  const pastKnown = to > known && level > JOB_LEVEL.lastAbove;
  const shapes = SURVEY_SHAPES.filter((_, i) => i !== g.jobLooks.survey);
  for (let tries = 0; tries < 8; tries++) {
    const shape = pickRandom(g, shapes) ?? 'line';
    const drop = shape === 'line' ? 0 : atLevel(SURVEY.drop, level);
    const bottom = between(g, pastKnown ? known + 1 : from, to);
    const left = 1 + g.rng() * (WORLD.width - 3 - span);
    const markers: Marker[] = [];
    for (const { dx, depth } of shapeSpots(g, shape, count, span)) {
      const row = Math.round(bottom - (1 - depth) * drop);
      const marker = markerNear(g, Math.round(left + dx), row, lowest, reachable, markers, SURVEY.nudge);
      if (marker) markers.push(marker);
    }
    if (markers.length < count) continue;
    const rows = markers.map((m) => m.row);
    if (pastKnown && Math.max(...rows) <= known) continue;
    const wayDown = Math.max(0, Math.min(...rows) - g.deepestRow);
    if (hasFuelFor(g, Math.max(...rows), tilesBetween(markers) + wayDown)) return surveyJob(g, markers, shape);
  }
  return null;
}

/** Tiles of a band that the driver can get to and drill, as columns. */
function groundLeft(g: Game, fromRow: number, reachable: ReadonlySet<number>): readonly number[] {
  const columns: number[] = [];
  for (let i = fromRow * WORLD.width; i < (fromRow + GALLERY.rows) * WORLD.width; i++) {
    if (reachable.has(i) && isGoodGround(g, g.world.cells[i] ?? CELL.empty)) columns.push(i % WORLD.width);
  }
  return columns;
}

function galleryJob(g: Game, fromRow: number, tiles: number, width: number): Job {
  const { base, perTile, perColumn } = JOB_PAY.gallery;
  const pay = payFor(g, oreValueAt(fromRow) * (base + tiles * perTile + width * perColumn));
  return { kind: 'gallery', fromRow, tiles, width, dug: 0, columns: [], pay, accepted: false };
}

/** A band with plenty left to dig, even where the driver has worked before. */
function offerGallery(g: Game, level: number, reachable: ReadonlySet<number>): Job | null {
  const { from, to, lowest } = placeAt(g, level);
  const longer = (g.rng() * 2 - 1) * GALLERY.vary;
  const width = Math.round(atLevel(GALLERY.columns, level) * (1 + longer));
  const tiles = Math.round(atLevel(GALLERY.tiles, level) * (1 - longer));
  const rows: number[] = [];
  for (let row = Math.ceil(from); row <= Math.min(to, lowest - GALLERY.rows + 1); row++) {
    if (Math.abs(row - g.jobLooks.gallery) < GALLERY.shift) continue;
    if (hasFuelFor(g, row + GALLERY.rows, tiles + Math.max(0, row - g.deepestRow))) rows.push(row);
  }
  while (rows.length > 0) {
    const [row = 0] = rows.splice(Math.floor(g.rng() * rows.length), 1);
    const left = groundLeft(g, row, reachable);
    if (left.length >= tiles * 2 && new Set(left).size >= width + GALLERY.spareColumns) return galleryJob(g, row, tiles, width);
  }
  return null;
}

/** Units of each ore that the driver can get to above a row. */
function oresLeft(g: Game, lowest: number, reachable: ReadonlySet<number>): readonly number[] {
  const left = new Map<number, number>();
  for (const i of reachable) {
    if (i >= (lowest + 1) * WORLD.width) continue;
    const code = g.world.cells[i] ?? CELL.empty;
    left.set(code, (left.get(code) ?? 0) + 1);
  }
  return ORES.map((_, ore) => left.get(oreCell(ore)) ?? 0);
}

function deliveryJob(g: Game, first: OreLoad, second: OreLoad | undefined, row: number): Job {
  const { priceFactor, feeUnits, minFee } = JOB_PAY.delivery;
  const value = [first, ...(second ? [second] : [])].reduce((sum, load) => sum + pick(ORES, load.ore).value * load.units, 0);
  const pay = payFor(g, value * (1 + perkValue(g.perks, 'price')) * priceFactor + Math.max(minFee, oreValueAt(row) * feeUnits));
  return { kind: 'delivery', ...first, ...(second && { second }), pay, accepted: false };
}

function offerDelivery(g: Game, level: number, reachable: ReadonlySet<number>): Job | null {
  const { from, to, lowest, known } = placeAt(g, level);
  const units = Math.min(baySize(g) - 2, Math.round(atLevel(DELIVERY.units, level)) + Math.floor(g.rng() * (DELIVERY.spare + 1)));
  const deepUnits = level < JOB_LEVEL.twoOres ? 0 : Math.max(1, Math.round(units * DELIVERY.deepShare));
  const left = oresLeft(g, lowest, reachable);
  /** An ore from around some rows, with twice the wanted units still in the ground. */
  const rollOre = (fromRow: number, toRow: number, wanted: number, fits: (ore: number) => boolean): number | null => {
    for (let tries = 0; tries < 20; tries++) {
      const ore = oreIndexAt(between(g, fromRow, toRow), g.rng);
      if (fits(ore) && (left[ore] ?? 0) >= wanted * 2) return ore;
    }
    return null;
  };
  const peak = (ore: number): number => pick(ORES, ore).rows[1];
  /** Ores that were common far above the job would only send the driver back through old ground. */
  const isNew = (ore: number): boolean => ore !== g.jobLooks.delivery && peak(ore) >= JOB_DEPTH.from[0] * known;
  if (deepUnits === 0) {
    const ore = rollOre(from, to, units, isNew);
    return ore === null ? null : deliveryJob(g, { ore, units }, undefined, to);
  }
  const upper = JOB_DEPTH.from[0] * known;
  const ore = rollOre(upper, (upper + known) / 2, units - deepUnits, isNew);
  if (ore === null) return null;
  const deep = rollOre(known, to, deepUnits, (other) => peak(other) > peak(ore));
  return deep === null ? null : deliveryJob(g, { ore, units: units - deepUnits }, { ore: deep, units: deepUnits }, to);
}

/**
 * For ground where nothing else fits: the best that is left close to the surface or to what the driver knows.
 * It never asks for more than there is, so a line of jobs cannot get stuck.
 */
function lastResort(g: Game, kind: JobKind, reachable: ReadonlySet<number>, lowest: number): Job {
  const { to } = placeAt(g, 1);
  switch (kind) {
    case 'delivery': {
      const left = oresLeft(g, lowest, reachable);
      const ore = left.indexOf(Math.max(...left));
      return deliveryJob(g, { ore, units: Math.min(baySize(g) - 2, DELIVERY.units[0], left[ore] ?? 0) }, undefined, to);
    }
    case 'survey': {
      const [count] = SURVEY.markers;
      const [span] = SURVEY.span;
      let row = Math.round(to);
      while (row > JOB_DEPTH.minFrom && !hasFuelFor(g, row, span + Math.max(0, row - g.deepestRow))) row -= 1;
      const left = between(g, 1, WORLD.width - 2 - span);
      const markers: Marker[] = [];
      for (let i = 0; i < count; i++) {
        const x = Math.round(left + (i * span) / (count - 1));
        markers.push(markerNear(g, x, row, lowest, reachable, markers, WORLD.width) ?? { x, row, reached: false });
      }
      return surveyJob(g, markers, 'line');
    }
    case 'gallery': {
      let best = { row: JOB_DEPTH.minFrom, tiles: 0, columns: 0 };
      let bestScore = 0;
      for (let row = JOB_DEPTH.minFrom; row <= lowest - GALLERY.rows + 1; row++) {
        const left = groundLeft(g, row, reachable);
        const columns = new Set(left).size;
        // The place of the last gallery is only second choice.
        const score = columns - (Math.abs(row - g.jobLooks.gallery) < GALLERY.shift ? 0.5 : 0);
        if (score <= bestScore) continue;
        bestScore = score;
        best = { row, tiles: left.length, columns };
      }
      return galleryJob(g, best.row, Math.min(GALLERY.tiles[0], best.tiles), Math.min(GALLERY.columns[0], best.columns));
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

function offerAt(g: Game, kind: JobKind, level: number, reachable: ReadonlySet<number>): Job | null {
  switch (kind) {
    case 'delivery': return offerDelivery(g, level, reachable);
    case 'survey': return offerSurvey(g, level, reachable);
    case 'gallery': return offerGallery(g, level, reachable);
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/**
 * An offer for the driver's level in this kind of job. Where the tank, the ground, or the drill does not
 * allow that much, the work and the depth are those of the first lower level that fits.
 */
export function rollJob(g: Game, kind: JobKind): Job {
  const reachable = reachableCells(g.world, g.upgrades.drill, placeAt(g, g.jobLevels[kind]).lowest);
  for (let level = g.jobLevels[kind]; level >= 1; level--) {
    const job = offerAt(g, kind, level, reachable);
    if (job) return job;
  }
  const near = lastResort(g, kind, reachable, placeAt(g, 1).lowest);
  if (jobProgress(g, near).goal > 0) return near;
  // Everything close by is gone, so look through the whole map.
  const last = WORLD.soilRows - 1;
  return lastResort(g, kind, reachableCells(g.world, g.upgrades.drill, last), last);
}

/** The look of nothing, for a kind that has had no offer yet. */
export const NO_LOOK = -1;

/** What makes two offers of a kind look alike: the ore, the shape, or the band. */
export function lookOf(job: Job): number {
  switch (job.kind) {
    case 'delivery': return job.ore;
    case 'survey': return job.shape ? SURVEY_SHAPES.indexOf(job.shape) : NO_LOOK;
    case 'gallery': return job.fromRow;
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

const findJob = (g: Game, kind: JobKind): Job | undefined => g.jobs.find((job) => job.kind === kind);

/** Whether the driver has done every level of this kind. */
export const isLineDone = (g: Pick<Game, 'jobLevels'>, kind: JobKind): boolean => g.jobLevels[kind] > JOB_LEVEL.max;

/** The row that opens the level a kind is at. */
const opensAt = (g: Pick<Game, 'jobLevels'>, kind: JobKind): number => JOB_OPENS[kind][g.jobLevels[kind] - 1] ?? 0;

/** How deep the driver has to go once for the next level, in meters, or null if it is open or there is none. */
export const opensAtMeters = (g: Pick<Game, 'jobLevels' | 'deepestRow'>, kind: JobKind): number | null =>
  isLineDone(g, kind) || g.deepestRow >= opensAt(g, kind) ? null : meters(opensAt(g, kind));

/**
 * Posts missing jobs whose level is open. After each sale it also moves offers nobody took, so they follow
 * the driver down. A new delivery waits for an empty bay, so one load of ore never pays for two of them.
 */
export function refreshBoard(g: Game): void {
  const stale = g.jobsTrip !== g.stats.trips;
  g.jobsTrip = g.stats.trips;
  for (const kind of JOB_KINDS) {
    if (isLineDone(g, kind) || opensAtMeters(g, kind) !== null || (kind === 'delivery' && cargoUnits(g) > 0)) continue;
    const at = g.jobs.findIndex((job) => job.kind === kind);
    if (at >= 0 && (!stale || g.jobs[at]?.accepted)) continue;
    const job = rollJob(g, kind);
    g.jobLooks[kind] = lookOf(job);
    g.jobs.splice(at < 0 ? g.jobs.length : at, 1, job);
  }
}

export function acceptJob(g: Game, kind: JobKind): void {
  const job = findJob(g, kind);
  if (job) job.accepted = true;
}

/** Takes a job off the board. The same level comes back in another place, so a job that got impossible never ends a line. */
export function dropJob(g: Game, kind: JobKind): void {
  const job = findJob(g, kind);
  if (!job) return;
  g.jobs.splice(g.jobs.indexOf(job), 1);
  refreshBoard(g);
}

/** The ores of a delivery. */
const loadsOf = (job: Extract<Job, { kind: 'delivery' }>): readonly OreLoad[] => (job.second ? [job, job.second] : [job]);
const inBay = (g: Pick<Game, 'cargo'>, { ore, units }: OreLoad): number => Math.min(units, g.cargo[ore] ?? 0);

/** Units, markers, or tiles. A gallery needs its columns too, see `isJobReady`. */
export function jobProgress(g: Pick<Game, 'cargo'>, job: Job): { readonly done: number; readonly goal: number } {
  switch (job.kind) {
    case 'delivery': {
      const loads = loadsOf(job);
      return { done: loads.reduce((sum, load) => sum + inBay(g, load), 0), goal: loads.reduce((sum, load) => sum + load.units, 0) };
    }
    case 'survey': return { done: job.markers.filter((m) => m.reached).length, goal: job.markers.length };
    case 'gallery': return { done: Math.min(job.dug, job.tiles), goal: job.tiles };
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

export function isJobReady(g: Game, job: Job): boolean {
  const { done, goal } = jobProgress(g, job);
  return job.accepted && done >= goal && (job.kind !== 'gallery' || job.columns.length >= job.width);
}

/** The progress of a job in words, for example "12 of 16 tiles, 5 of 8 columns". */
export function describeProgress(g: Pick<Game, 'cargo'>, job: Job): string {
  const { done, goal } = jobProgress(g, job);
  switch (job.kind) {
    // The title names the ores in the same order.
    case 'delivery': return loadsOf(job).map((load) => `${inBay(g, load)} of ${load.units}`).join(' and ');
    case 'survey': return `${done} of ${goal} markers`;
    case 'gallery': return `${done} of ${goal} tiles${job.width > 0 ? `, ${Math.min(job.width, job.columns.length)} of ${job.width} columns` : ''}`;
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

/** Pays for a finished job, takes the ore of a delivery, and posts the next level. Returns the pay. */
export function collectJob(g: Game, kind: JobKind): number {
  const job = findJob(g, kind);
  if (!job || !isJobReady(g, job)) return 0;
  if (job.kind === 'delivery') for (const { ore, units } of loadsOf(job)) g.cargo[ore] = (g.cargo[ore] ?? 0) - units;
  g.cash += job.pay;
  g.stats.jobsDone += 1;
  g.stats.jobPay += job.pay;
  g.jobLevels[kind] += 1;
  g.jobs.splice(g.jobs.indexOf(job), 1);
  refreshBoard(g);
  return job.pay;
}

/** Units of an ore that the accepted delivery needs, so selling can leave them in the bay. */
export function heldForDelivery(g: Game, ore: number): number {
  const job = findJob(g, 'delivery');
  if (job?.kind !== 'delivery' || !job.accepted) return 0;
  const load = loadsOf(job).find((l) => l.ore === ore);
  return load ? inBay(g, load) : 0;
}

function report(g: Game, job: Job): void {
  const ready = isJobReady(g, job);
  const { done, goal } = jobProgress(g, job);
  const step = job.kind === 'survey' ? `Marker ${done} of ${goal}` : describeProgress(g, job);
  g.events.push({ kind: 'job', ready, text: ready ? 'Job done. Collect at the board.' : step });
}

export function stepJobs(g: Game): void {
  const job = findJob(g, 'survey');
  if (job?.kind !== 'survey' || !job.accepted) return;
  for (const marker of job.markers) {
    if (marker.reached || Math.hypot(marker.x + 0.5 - g.rig.x, marker.row + 0.5 - g.rig.y) > SURVEY.reach) continue;
    marker.reached = true;
    report(g, job);
  }
}

/** Counts a drilled tile toward the gallery job. */
export function noteDrilled(g: Game, x: number, row: number): void {
  const job = findJob(g, 'gallery');
  if (job?.kind !== 'gallery' || !job.accepted || isJobReady(g, job)) return;
  if (row < job.fromRow || row >= job.fromRow + GALLERY.rows) return;
  job.dug += 1;
  const isNewColumn = !job.columns.includes(x);
  if (isNewColumn) job.columns.push(x);
  // With enough tiles, only new columns still count.
  const isStep = job.dug > job.tiles ? isNewColumn : job.dug === job.tiles || job.dug % 5 === 0;
  if (isStep || isJobReady(g, job)) report(g, job);
}

const KIND_NAMES: Readonly<Record<JobKind, string>> = { delivery: 'Delivery', survey: 'Survey', gallery: 'Gallery' };
export const jobLabel = (g: Game, kind: JobKind): string =>
  `${KIND_NAMES[kind]}, ${isLineDone(g, kind) ? 'finished' : `${g.jobLevels[kind]} of ${JOB_LEVEL.max}`}`;

const SHAPE_TEXTS: Readonly<Record<SurveyShape, (top: string, bottom: string) => string>> = {
  line: (_, bottom) => `In a line, about ${bottom} m down.`,
  slope: (top, bottom) => `On a slope from ${top} to ${bottom} m.`,
  zigzag: (top, bottom) => `In a zigzag between ${top} and ${bottom} m.`,
  sides: (top, bottom) => `On both sides of the map, from ${top} to ${bottom} m.`,
};

export function describeJob(job: Job): { readonly title: string; readonly detail: string } {
  switch (job.kind) {
    case 'delivery': {
      const names = loadsOf(job).map((load) => `${load.units} ${pick(ORES, load.ore).name}`).join(' and ');
      const deep = job.second && pick(ORES, job.second.ore);
      return {
        title: `Deliver ${names}`,
        detail: deep
          ? `Pays twice the market price, plus a fee. ${deep.name} starts at ${formatInt(meters(deep.rows[0]))} m.`
          : 'Bring the ore here. It pays twice the market price, plus a fee.',
      };
    }
    case 'survey': {
      const rows = job.markers.map((m) => m.row);
      const [top, bottom] = [Math.min(...rows), Math.max(...rows)].map((row) => formatInt(meters(row)));
      const place = job.shape ? SHAPE_TEXTS[job.shape](top ?? '', bottom ?? '') : `Between ${top} and ${bottom} m.`;
      return { title: `Survey ${job.markers.length} markers`, detail: `${place} Arrows point the way.` };
    }
    case 'gallery': {
      const [top, bottom] = [job.fromRow, job.fromRow + GALLERY.rows].map((row) => formatInt(meters(row)));
      return {
        title: `Dig a gallery of ${job.tiles} tiles`,
        detail: `Drill between ${top} and ${bottom} m${job.width > 0 ? `, in at least ${job.width} different columns` : ''}.`,
      };
    }
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}
