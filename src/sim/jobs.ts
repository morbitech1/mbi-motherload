import { WORLD } from '../config';
import { GALLERY, JOB_DEPTH, JOB_KINDS, JOB_PAY, SURVEY, type JobKind } from '../data/jobs';
import { ORES } from '../data/ores';
import { perkValue } from '../data/perks';
import { pick } from '../util';
import { baySize, cargoUnits, type Game } from './state';
import { CELL, isDiggable, oreCell, tileOf } from './tiles';
import { getCell, oreIndexAt, oreValueAt, reachableCells } from './world';

export interface Marker {
  readonly x: number;
  readonly row: number;
  reached: boolean;
}

interface JobBase {
  readonly pay: number;
  accepted: boolean;
}

export type Job =
  | (JobBase & { readonly kind: 'delivery'; readonly ore: number; readonly units: number })
  | (JobBase & { readonly kind: 'survey'; readonly markers: readonly Marker[] })
  | (JobBase & { readonly kind: 'gallery'; readonly fromRow: number; readonly tiles: number; dug: number });

const meters = (row: number): number => row * WORLD.metersPerRow;

/** What a job pays with the driver's permanent upgrades, rounded so the board shows clean numbers. */
function payFor(g: Game, base: number): number {
  const value = base * (1 + perkValue(g.perks, 'jobs'));
  const step = value < 1_000 ? 10 : value < 10_000 ? 50 : 500;
  return Math.round(value / step) * step;
}

/** Nothing on the board asks for work below this row. New games get the first rows for free. */
const lowestRow = (g: Game): number => Math.max(JOB_DEPTH.minTo + SURVEY.rowsAround, Math.min(g.deepestRow, WORLD.soilRows - 10));

function workRow(g: Game): number {
  const deepest = Math.min(g.deepestRow, WORLD.soilRows - 40);
  const from = Math.max(JOB_DEPTH.minFrom, deepest * JOB_DEPTH.from);
  const to = Math.max(JOB_DEPTH.minTo, deepest * JOB_DEPTH.to);
  return Math.round(from + g.rng() * (to - from));
}

/** A spot near the wanted one that the driver can get to, away from magma and gas. */
function markerNear(g: Game, x: number, row: number, reachable: ReadonlySet<number>): Marker {
  const spots: Marker[] = [];
  // It looks further out only where rock closes off everything nearby.
  for (let wider = 0; spots.length === 0 && wider < WORLD.width; wider++) {
    for (let my = Math.max(3, row - SURVEY.rowsAround - wider); my <= Math.min(lowestRow(g), row + SURVEY.rowsAround + wider); my++) {
      for (let mx = Math.max(1, x - 1 - wider); mx <= Math.min(WORLD.width - 2, x + 1 + wider); mx++) {
        const { kind } = tileOf(getCell(g.world, mx, my));
        if ((kind === 'soil' || kind === 'ore' || kind === 'empty') && reachable.has(my * WORLD.width + mx)) spots.push({ x: mx, row: my, reached: false });
      }
    }
  }
  return spots[Math.floor(g.rng() * spots.length)] ?? { x, row, reached: false };
}

/** Counts the cells between two rows that the driver can get to and that pass a test. */
function countCells(g: Game, reachable: ReadonlySet<number>, from: number, to: number, wanted: (code: number) => boolean): number {
  let count = 0;
  for (let i = from * WORLD.width; i < (to + 1) * WORLD.width; i++) if (reachable.has(i) && wanted(g.world.cells[i] ?? CELL.empty)) count += 1;
  return count;
}

/** A band with plenty left to dig, even where the driver has worked before. */
function galleryRow(g: Game, tiles: number, reachable: ReadonlySet<number>): number {
  const { drill } = g.upgrades;
  const roll = (): number => Math.min(workRow(g), Math.max(JOB_DEPTH.minTo, lowestRow(g) - GALLERY.rows + 1));
  const left = (row: number): number => countCells(g, reachable, row, row + GALLERY.rows - 1, (code) => isDiggable(tileOf(code), drill));
  let row = roll();
  for (let tries = 0; tries < 20 && left(row) < tiles * 2; tries++) row = roll();
  return row;
}

/** An ore from around a row, with twice the wanted units still in the ground above the lowest row. */
function deliveryOre(g: Game, row: number, units: number, reachable: ReadonlySet<number>): number {
  const left = (ore: number): number => countCells(g, reachable, 0, lowestRow(g), (code) => code === oreCell(ore));
  let ore = oreIndexAt(row, g.rng);
  for (let tries = 0; tries < 20 && left(ore) < units * 2; tries++) ore = oreIndexAt(workRow(g), g.rng);
  return ore;
}

export function rollJob(g: Game, kind: JobKind): Job {
  const row = workRow(g);
  const reachable = reachableCells(g.world, g.upgrades.drill, lowestRow(g) + GALLERY.rows);
  switch (kind) {
    case 'delivery': {
      const units = Math.min(baySize(g) - 2, 4 + Math.floor(g.rng() * 4));
      const ore = deliveryOre(g, row, units, reachable);
      const { priceFactor, feeUnits, minFee } = JOB_PAY.delivery;
      const pay = pick(ORES, ore).value * (1 + perkValue(g.perks, 'price')) * units * priceFactor + Math.max(minFee, oreValueAt(row) * feeUnits);
      return { kind, ore, units, pay: payFor(g, pay), accepted: false };
    }
    case 'survey': {
      const spread = Math.min(SURVEY.maxSpread, SURVEY.spread + g.upgrades.tank * SURVEY.spreadPerTank);
      const middle = spread + 1 + g.rng() * (WORLD.width - 3 - spread * 2);
      const markers = [-spread, 0, spread].map((dx) => markerNear(g, Math.round(middle + dx), row, reachable));
      const pay = Math.max(JOB_PAY.survey.min, oreValueAt(row) * JOB_PAY.survey.units);
      return { kind, markers, pay: payFor(g, pay), accepted: false };
    }
    case 'gallery': {
      const tiles = GALLERY.tiles + g.upgrades.drill * GALLERY.tilesPerDrill;
      const fromRow = galleryRow(g, tiles, reachable);
      const pay = Math.max(JOB_PAY.gallery.min, oreValueAt(fromRow) * JOB_PAY.gallery.units);
      return { kind, fromRow, tiles, dug: 0, pay: payFor(g, pay), accepted: false };
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

const findJob = (g: Game, kind: JobKind): Job | undefined => g.jobs.find((job) => job.kind === kind);

/**
 * Posts missing jobs. After each sale it also replaces offers nobody took. A new delivery waits for
 * an empty bay, so one load of ore never pays for two of them.
 */
export function refreshBoard(g: Game): void {
  const stale = g.jobsTrip !== g.stats.trips;
  g.jobsTrip = g.stats.trips;
  for (const kind of JOB_KINDS) {
    if (kind === 'delivery' && cargoUnits(g) > 0) continue;
    const at = g.jobs.findIndex((job) => job.kind === kind);
    if (at < 0) g.jobs.push(rollJob(g, kind));
    else if (stale && !g.jobs[at]?.accepted) g.jobs[at] = rollJob(g, kind);
  }
}

export function acceptJob(g: Game, kind: JobKind): void {
  const job = findJob(g, kind);
  if (job) job.accepted = true;
}

/** Puts a job back on the board with its progress cleared. The offer stays the same, so dropping never buys a better one. */
export function dropJob(g: Game, kind: JobKind): void {
  const job = findJob(g, kind);
  if (!job) return;
  job.accepted = false;
  if (job.kind === 'survey') for (const marker of job.markers) marker.reached = false;
  if (job.kind === 'gallery') job.dug = 0;
}

export function jobProgress(g: Game, job: Job): { readonly done: number; readonly goal: number } {
  switch (job.kind) {
    case 'delivery': return { done: Math.min(job.units, g.cargo[job.ore] ?? 0), goal: job.units };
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
  return job.accepted && done >= goal;
}

/** Pays for a finished job, takes the ore of a delivery, and posts a new offer. Returns the pay. */
export function collectJob(g: Game, kind: JobKind): number {
  const job = findJob(g, kind);
  if (!job || !isJobReady(g, job)) return 0;
  if (job.kind === 'delivery') g.cargo[job.ore] = (g.cargo[job.ore] ?? 0) - job.units;
  g.cash += job.pay;
  g.stats.jobsDone += 1;
  g.stats.jobPay += job.pay;
  g.jobs.splice(g.jobs.indexOf(job), 1);
  refreshBoard(g);
  return job.pay;
}

/** Units of an ore that the accepted delivery needs, so selling can leave them in the bay. */
export function heldForDelivery(g: Game, ore: number): number {
  const job = findJob(g, 'delivery');
  if (job?.kind !== 'delivery' || !job.accepted || job.ore !== ore) return 0;
  return Math.min(job.units, g.cargo[ore] ?? 0);
}

function report(g: Game, job: Job): void {
  const { done, goal } = jobProgress(g, job);
  const ready = done >= goal;
  const step = job.kind === 'survey' ? `Marker ${done} of ${goal}` : `${done} of ${goal} tiles`;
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
export function noteDrilled(g: Game, row: number): void {
  const job = findJob(g, 'gallery');
  if (job?.kind !== 'gallery' || !job.accepted || job.dug >= job.tiles) return;
  if (row < job.fromRow || row >= job.fromRow + GALLERY.rows) return;
  job.dug += 1;
  if (job.dug === job.tiles || job.dug % 5 === 0) report(g, job);
}

export function describeJob(job: Job): { readonly title: string; readonly detail: string } {
  switch (job.kind) {
    case 'delivery':
      return { title: `Deliver ${job.units} ${pick(ORES, job.ore).name}`, detail: 'Bring the ore here. It pays twice the market price, plus a fee.' };
    case 'survey': {
      const average = job.markers.reduce((sum, m) => sum + m.row, 0) / job.markers.length;
      return { title: 'Survey three markers', detail: `Drive to each marker, around ${meters(Math.round(average))} m down. Arrows point the way.` };
    }
    case 'gallery':
      return {
        title: `Dig a gallery of ${job.tiles} tiles`,
        detail: `Drill them out between ${meters(job.fromRow)} and ${meters(job.fromRow + GALLERY.rows)} m. A straight shaft covers only ${GALLERY.rows}.`,
      };
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}
