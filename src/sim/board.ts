import { SIGHT, WORLD } from '../config';
import {
  atTier, BOARD, DELIVERY, FIELD_KINDS, fieldRows, GALLERY, JOB_PAY, SURVEY, SURVEY_SHAPES, type FieldKind, type JobId, type SurveyShape,
} from '../data/jobs';
import { GEAR } from '../data/gear';
import { ORES } from '../data/ores';
import { LAMP_ROWS, PART_IDS, type PartId } from '../data/parts';
import { perkValue } from '../data/perks';
import { clamp, lerp, makeRng, pick, type Rng } from '../util';
import { startGear } from './gear';
import { columnsOf, findJob, idOf, isJobReady, loadsOf, type Job, type Marker, type OreLoad, type OrePlace } from './jobs';
import { baySize, type Game } from './state';
import { CELL, isDiggable, tileOf } from './tiles';
import { getCell, reachableCells } from './world';

/** The order of the offers on the board. */
const ORDER: readonly JobId[] = [...FIELD_KINDS, ...PART_IDS];
const inOrder = (jobs: readonly Job[]): Job[] => [...jobs].sort((a, b) => ORDER.indexOf(idOf(a)) - ORDER.indexOf(idOf(b)));

/** Whether the driver has done every tier, so there is nothing more in this run. */
export const isBoardDone = (g: Pick<Game, 'jobTier'>): boolean => g.jobTier > BOARD.tiers;
/** How many jobs of this tier are done and paid. */
export const jobsPaid = (g: Pick<Game, 'jobs'>): number => g.jobs.filter((job) => job.paid).length;
/** How many more jobs of this tier the driver can take. */
export const jobsLeft = (g: Pick<Game, 'jobs'>): number => BOARD.most - g.jobs.filter((job) => job.accepted || job.paid).length;

// ---- Luck -----------------------------------------------------------------------

/**
 * The board has dice of its own, and one roll of the dice of the run decides what they show. So however much the board rolls,
 * the rest of the run goes on as if it had rolled once.
 */
const newDice = (g: Game): Rng => makeRng(Math.floor(g.rng() * 2 ** 32));

const between = (dice: Rng, lo: number, hi: number): number => lo + dice() * (hi - lo);

const pickRandom = <T>(dice: Rng, list: readonly T[]): T | undefined => list[Math.floor(dice() * list.length)];

function pickWeighted<T extends { readonly weight: number }>(dice: Rng, list: readonly T[]): T | undefined {
  let roll = dice() * list.reduce((sum, { weight }) => sum + weight, 0);
  return list.find(({ weight }) => (roll -= weight) < 0) ?? list.at(-1);
}

function shuffled<T>(dice: Rng, list: readonly T[]): T[] {
  return list.map((value) => ({ value, at: dice() })).sort((a, b) => a.at - b.at).map(({ value }) => value);
}

// ---- Pay ------------------------------------------------------------------------

/** Rounds a pay, so the board shows clean numbers. */
export function roundPay(value: number): number {
  const step = value < 1_000 ? 10 : value < 10_000 ? 50 : 500;
  return Math.round(value / step) * step;
}

/** What a job of this tier pays, by how much more than field work it is worth. The permanent upgrades of the driver count. */
const tierPay = (g: Game, factor: number): number => pick(JOB_PAY.tiers, g.jobTier - 1) * factor * (1 + perkValue(g.perks, 'jobs'));

/** What the ore of a delivery is worth on the market. */
const marketValue = (g: Game, loads: readonly OreLoad[]): number =>
  loads.reduce((sum, { ore, units }) => sum + pick(ORES, ore).value * units, 0) * (1 + perkValue(g.perks, 'price'));

// ---- Field work -------------------------------------------------------------------

const isGoodGround = (g: Game, code: number): boolean => {
  const tile = tileOf(code);
  return tile.kind !== 'magma' && tile.kind !== 'gas' && isDiggable(tile, g.upgrades.drill);
};

/** Everything that the rig can get to, down to the last row that work of this tier lies in. */
const groundFor = (g: Game): ReadonlySet<number> => reachableCells(g.world, g.upgrades.drill, fieldRows(g.jobTier)[1] + GALLERY.rows);

/** Units of each ore that the rig can get to in some part of the map, in the rows of this tier. */
function oresLeft(g: Game, place: OrePlace | null, reachable: ReadonlySet<number>): readonly number[] {
  const left = ORES.map(() => 0);
  const [from, to] = fieldRows(g.jobTier);
  const [first, last] = columnsOf(place?.side ?? null);
  for (let row = Math.max(from, place?.fromRow ?? 0); row <= to; row++) {
    for (let x = first; x <= last; x++) {
      const tile = tileOf(getCell(g.world, x, row));
      if (tile.kind === 'ore' && reachable.has(row * WORLD.width + x)) left[tile.index] = (left[tile.index] ?? 0) + 1;
    }
  }
  return left;
}

/** Any ore there is enough of. What there is more of comes up more often. */
function offerDelivery(g: Game, dice: Rng, reachable: ReadonlySet<number>): Job | null {
  // All of it has to be in the bay at once, and the bay can be older than the tier of the board.
  const units = Math.min(pick(DELIVERY.units, g.jobTier - 1), baySize(g));
  const deep = g.jobTier < DELIVERY.twoOres ? 0 : Math.round(units * DELIVERY.deepShare);
  const [from, to] = fieldRows(g.jobTier);
  const fromRow = Math.round(lerp(from, to, DELIVERY.deepFrom));
  const places: readonly (OrePlace | null)[] = [null, { fromRow, side: null }, { fromRow: 0, side: 'left' }, { fromRow: 0, side: 'right' }];
  for (const place of g.jobTier < DELIVERY.places ? [null] : shuffled(dice, places)) {
    const left = oresLeft(g, place, reachable);
    // Twice what the job needs must be in the ground. ORES lists the ores by depth, so the second one of a pair is the deeper one.
    const enough = (wanted: number): number[] => [...ORES.keys()].filter((ore) => (left[ore] ?? 0) >= wanted * 2);
    const offers = enough(units - deep).flatMap((ore): readonly { readonly loads: readonly [OreLoad, OreLoad | null]; readonly weight: number }[] => {
      const first = { ore, units: units - deep };
      if (deep === 0) return [{ loads: [first, null], weight: left[ore] ?? 0 }];
      return enough(deep).filter((other) => other > ore).map((other) => ({ loads: [first, { ore: other, units: deep }], weight: (left[ore] ?? 0) * (left[other] ?? 0) }));
    });
    const offer = pickWeighted(dice, offers);
    if (!offer) continue;
    const [first, second] = offer.loads;
    const pay = roundPay(marketValue(g, loadsOf({ ...first, second })) + tierPay(g, 1));
    return { kind: 'delivery', ...first, second, place, found: [0, 0], pay, accepted: false, paid: false };
  }
  return null;
}

const isOpenGround = (kind: string): boolean => kind === 'soil' || kind === 'ore' || kind === 'empty';

/** A spot near the wanted one that the rig can get to, away from magma, gas, and the other markers. */
function markerNear(g: Game, dice: Rng, x: number, row: number, reachable: ReadonlySet<number>, others: readonly Marker[]): Marker | null {
  const [from, to] = fieldRows(g.jobTier);
  // It looks further out only where nothing nearby will do.
  for (let wider = 1; wider <= SURVEY.nudge; wider++) {
    const spots: Marker[] = [];
    for (let my = Math.max(from, row - wider); my <= Math.min(to, row + wider); my++) {
      for (let mx = Math.max(1, x - wider); mx <= Math.min(WORLD.width - 2, x + wider); mx++) {
        if (!isOpenGround(tileOf(getCell(g.world, mx, my)).kind) || !reachable.has(my * WORLD.width + mx)) continue;
        if (!others.some((m) => m.x === mx && m.row === my)) spots.push({ x: mx, row: my, reached: false });
      }
    }
    const spot = pickRandom(dice, spots);
    if (spot) return spot;
  }
  return null;
}

/** Where the markers of a shape go: tiles from the first one, and height from 0 for the top to 1 for the lowest. */
function shapeSpots(dice: Rng, shape: SurveyShape, count: number, span: number): readonly { readonly dx: number; readonly depth: number }[] {
  const flip = dice() < 0.5 ? 0 : 1;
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

function offerSurvey(g: Game, dice: Rng, reachable: ReadonlySet<number>): Job | null {
  const [from, to] = fieldRows(g.jobTier);
  const count = Math.round(atTier(SURVEY.markers, g.jobTier));
  const span = Math.round(atTier(SURVEY.span, g.jobTier));
  for (let tries = 0; tries < SURVEY.tries; tries++) {
    const shape = pickRandom(dice, SURVEY_SHAPES) ?? 'line';
    const drop = shape === 'line' ? 0 : atTier(SURVEY.drop, g.jobTier);
    const bottom = between(dice, from + drop, to);
    const left = between(dice, 1, WORLD.width - 2 - span);
    const markers: Marker[] = [];
    for (const { dx, depth } of shapeSpots(dice, shape, count, span)) {
      const marker = markerNear(g, dice, Math.round(left + dx), Math.round(bottom - (1 - depth) * drop), reachable, markers);
      if (marker) markers.push(marker);
    }
    if (markers.length === count) return { kind: 'survey', shape, markers, pay: roundPay(tierPay(g, 1)), accepted: false, paid: false };
  }
  return null;
}

/** Tiles of a band that the rig can get to and drill, as columns. */
function groundLeft(g: Game, fromRow: number, reachable: ReadonlySet<number>): readonly number[] {
  const columns: number[] = [];
  for (let i = fromRow * WORLD.width; i < (fromRow + GALLERY.rows) * WORLD.width; i++) {
    if (reachable.has(i) && isGoodGround(g, g.world.cells[i] ?? CELL.empty)) columns.push(i % WORLD.width);
  }
  return columns;
}

/** A band with plenty left to dig, even where the driver has worked before. */
function offerGallery(g: Game, dice: Rng, reachable: ReadonlySet<number>): Job | null {
  const [from, to] = fieldRows(g.jobTier);
  const longer = between(dice, -GALLERY.vary, GALLERY.vary);
  const width = Math.round(atTier(GALLERY.columns, g.jobTier) * (1 + longer));
  const tiles = Math.round(atTier(GALLERY.tiles, g.jobTier) * (1 - longer));
  for (const fromRow of shuffled(dice, Array.from({ length: to - from - GALLERY.rows + 1 }, (_, i) => from + i))) {
    const left = groundLeft(g, fromRow, reachable);
    if (left.length < tiles * 2 || new Set(left).size < width + GALLERY.spareColumns) continue;
    return { kind: 'gallery', fromRow, tiles, width, dug: 0, columns: [], pay: roundPay(tierPay(g, 1)), accepted: false, paid: false };
  }
  return null;
}

/** Field work of some kind, or null if the ground of this tier has no room for it. */
function offerField(g: Game, dice: Rng, kind: FieldKind, reachable: ReadonlySet<number>): Job | null {
  switch (kind) {
    case 'delivery': return offerDelivery(g, dice, reachable);
    case 'survey': return offerSurvey(g, dice, reachable);
    case 'gallery': return offerGallery(g, dice, reachable);
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/** Tiles that the driver has never seen, as far down as the lamp of this tier is bright. */
function darkTiles(g: Game): number {
  const { bright } = pick(LAMP_ROWS, g.jobTier - 1);
  let dark = 0;
  for (let i = SIGHT.openRows * WORLD.width; i < Math.min(bright, WORLD.soilRows) * WORLD.width; i++) if (g.seen[i] === 0) dark += 1;
  return dark;
}

/** Whether the map has so many times what the job for a part asks for. Only ground for a lamp can run out. */
function hasWork(g: Game, part: PartId, times: number): boolean {
  const { goal } = pick(GEAR[part], g.jobTier - 1);
  return goal.kind !== 'light' || darkTiles(g) >= goal.count * times;
}

/** Whether a rig can still do a job that nobody has taken. The driver has dug on since it went up. */
function isPossible(g: Game, job: Job, reachable: ReadonlySet<number>): boolean {
  switch (job.kind) {
    case 'delivery': {
      const left = oresLeft(g, job.place, reachable);
      return loadsOf(job).every(({ ore, units }) => (left[ore] ?? 0) >= units);
    }
    case 'survey': return job.markers.every(({ x, row }) => reachable.has(row * WORLD.width + x));
    case 'gallery': {
      const left = groundLeft(g, job.fromRow, reachable);
      return left.length >= job.tiles && new Set(left).size >= job.width;
    }
    case 'gear': return hasWork(g, job.part, 1);
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

// ---- The board --------------------------------------------------------------------

/** The job for a part. Every rig gets it, also one that cannot do it yet. */
function gearJob(g: Game, part: PartId): Job {
  const isRisky = JOB_PAY.riskyParts.some((risky) => risky === part);
  return {
    kind: 'gear', part, count: 0, ready: false, times: [], from: 0,
    pay: roundPay(tierPay(g, isRisky ? JOB_PAY.risky : JOB_PAY.gear)), accepted: false, paid: false,
  };
}

/** Puts up six new offers of the tier that the board is at. */
function rollBoard(g: Game): void {
  const dice = newDice(g);
  const reachable = groundFor(g);
  const field = shuffled(dice, FIELD_KINDS).flatMap((kind) => offerField(g, dice, kind, reachable) ?? []);
  const sure = field.slice(0, BOARD.leastField);
  const others = shuffled(dice, [...field.slice(BOARD.leastField), ...PART_IDS.filter((part) => hasWork(g, part, 2)).map((part) => gearJob(g, part))]);
  g.jobs.splice(0, g.jobs.length, ...inOrder([...sure, ...others.slice(0, BOARD.offers - sure.length)]));
}

/** Something that is not on the board yet: field work if the ground has room for it, or else a job for a part. */
function otherJob(g: Game, dice: Rng, reachable: ReadonlySet<number>): Job {
  const isFree = (id: JobId): boolean => !findJob(g, id);
  for (const kind of shuffled(dice, FIELD_KINDS.filter(isFree))) {
    const job = offerField(g, dice, kind, reachable);
    if (job) return job;
  }
  return gearJob(g, pickRandom(dice, PART_IDS.filter((part) => isFree(part) && hasWork(g, part, 2))) ?? 'drill');
}

/** Puts another offer in the place of one. It is about the same, unless the ground has no more room for that. */
function replaceJob(g: Game, job: Job, reachable: ReadonlySet<number>): void {
  const dice = newDice(g);
  const same = job.kind !== 'gear' ? offerField(g, dice, job.kind, reachable) : hasWork(g, job.part, 2) ? gearJob(g, job.part) : null;
  const next = same ?? otherJob(g, dice, reachable);
  g.jobs.splice(0, g.jobs.length, ...inOrder(g.jobs.map((one) => (one === job ? next : one))));
}

/**
 * Fills an empty board, and moves offers that the driver has made impossible since they went up. Everything else stays as
 * it is, or a driver could look for better work by coming back again and again.
 */
export function refreshBoard(g: Game): void {
  if (isBoardDone(g)) return;
  if (g.jobs.length === 0) { rollBoard(g); return; }
  const reachable = groundFor(g);
  for (const job of [...g.jobs]) if (!job.accepted && !job.paid && !isPossible(g, job, reachable)) replaceJob(g, job, reachable);
}

/** Starts the board anew at some tier. `BOARD.tiers + 1` is a board where everything is done. */
export function openBoard(g: Game, tier: number): void {
  g.jobTier = clamp(Math.floor(tier), 1, BOARD.tiers + 1);
  g.jobs.length = 0;
  refreshBoard(g);
}

/** The tier of the board that fits the parts of a rig, for a run that has none from before. */
export const boardTierFor = ({ upgrades }: Pick<Game, 'upgrades'>): number =>
  clamp(Math.floor(PART_IDS.reduce((sum, id) => sum + upgrades[id], 0) / PART_IDS.length) + 1, 1, BOARD.tiers);

/** Takes an offer, if the driver has not taken as many as a tier allows. Returns whether it did. */
export function acceptJob(g: Game, id: JobId): boolean {
  const job = findJob(g, id);
  if (!job || job.accepted || job.paid || jobsLeft(g) <= 0) return false;
  job.accepted = true;
  if (job.kind === 'gear') startGear(g, job);
  return true;
}

/**
 * Gives a job back. What the driver did for it is lost. The board offers the same work in another place and for the pay of
 * the same tier, so a job that got impossible never holds up the board, and nobody gets rich by dropping jobs.
 */
export function dropJob(g: Game, id: JobId): void {
  const job = findJob(g, id);
  if (job?.accepted) replaceJob(g, job, groundFor(g));
}

/**
 * Pays for a finished job, and takes the ore of a delivery. After the last one of a tier, the whole board goes up to the next
 * one. Returns the pay.
 */
export function collectJob(g: Game, id: JobId): number {
  const job = findJob(g, id);
  if (!job || !isJobReady(g, job)) return 0;
  if (job.kind === 'delivery') for (const { ore, units } of loadsOf(job)) g.cargo[ore] = (g.cargo[ore] ?? 0) - units;
  if (job.kind === 'gear') {
    const { item } = pick(GEAR[job.part], g.jobTier - 1);
    if (item) g.items[item] += 1;
  }
  g.cash += job.pay;
  g.stats.jobsDone += 1;
  g.stats.jobPay += job.pay;
  Object.assign(job, { accepted: false, paid: true });
  if (jobsPaid(g) >= BOARD.most) openBoard(g, g.jobTier + 1);
  return job.pay;
}
