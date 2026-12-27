import { BURN, WORLD } from '../config';
import {
  atLevel, DELIVERY, GALLERY, JOB_DEPTH, JOB_FUEL, JOB_KINDS, JOB_LEVEL, JOB_OPENS, JOB_PAY, SURVEY, SURVEY_SHAPES,
  type JobKind, type SurveyShape,
} from '../data/jobs';
import { ORES } from '../data/ores';
import { perkValue } from '../data/perks';
import { formatCash, formatInt, lerp, pick } from '../util';
import { climbSpeed, soilSeconds } from './rig';
import { baySize, cargoUnits, maxFuel, rigRow, type Game } from './state';
import { CELL, isDiggable, oreCell, tileOf } from './tiles';
import { getCell, oreValueAt, reachableCells } from './world';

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
  /** Units of the first and the second ore that the drill put in the bay from there, since the driver took the job. */
  readonly found: number[];
}

interface JobBase {
  readonly pay: number;
  /** The pay as a share of `usualPay` when the job went up. Jobs from older saves have none. */
  readonly share?: number;
  accepted: boolean;
}

/** Jobs from older saves have no second ore, no place, no shape, and a width of 0, which asks for nothing. */
export type Job =
  | (JobBase & OreLoad & { readonly kind: 'delivery'; readonly second?: OreLoad; readonly place?: OrePlace })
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

/** One of a list. A larger weight comes up more often. */
function pickWeighted<T extends { readonly weight: number }>(g: Game, list: readonly T[]): T | undefined {
  let roll = g.rng() * list.reduce((sum, { weight }) => sum + weight, 0);
  return list.find(({ weight }) => (roll -= weight) < 0) ?? list.at(-1);
}

/** Rounds a pay, so the board shows clean numbers. */
function roundPay(value: number): number {
  const step = value < 1_000 ? 10 : value < 10_000 ? 50 : 500;
  return Math.round(value / step) * step;
}

/** What a job pays with the driver's permanent upgrades. */
export const payFor = (g: Game, base: number): number => roundPay(base * (1 + perkValue(g.perks, 'jobs')));

/** Whether the pay for some work is close enough to the most a job may pay after a drop. */
const isClose = (pay: number, limit: number): boolean => pay <= limit * JOB_PAY.closeFactor;

const surveyUnits = (markers: number, span: number): number => {
  const { base, perMarker, perColumn } = JOB_PAY.survey;
  return base + markers * perMarker + span * perColumn;
};

const galleryUnits = (tiles: number, width: number): number => {
  const { base, perTile, perColumn } = JOB_PAY.gallery;
  return base + tiles * perTile + width * perColumn;
};

// ---- Where a job may lie -------------------------------------------------------

const burnShare = (g: Game): number => 1 - perkValue(g.perks, 'fuel');

/** Liters to fly one row up. */
const fuelPerRow = (g: Game): number => ((BURN.thrust + BURN.idle) / climbSpeed(g, JOB_FUEL.load)) * burnShare(g);

/** The deepest row that leaves enough of a full tank for work. A single dive must not put jobs out of reach. */
const rowInReach = (g: Game): number => Math.floor((JOB_FUEL.flight * maxFuel(g)) / fuelPerRow(g));

/** Whether one tank is enough to dig some tiles at a row and to fly home. */
function hasFuelFor(g: Game, row: number, tiles: number): boolean {
  const perTile = soilSeconds(g, row) * (BURN.dig + BURN.idle) * burnShare(g);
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

/** Whether jobs of this level go below the deepest row. They do not for a driver who dived further than the tank allows. */
function isPastKnown(g: Game, level: number): boolean {
  const { to, known } = placeAt(g, level);
  return level > JOB_LEVEL.lastAbove && to > known;
}

/** Ground the driver can drill without getting hurt. */
function isGoodGround(g: Game, code: number): boolean {
  const tile = tileOf(code);
  return tile.kind !== 'magma' && tile.kind !== 'gas' && isDiggable(tile, g.upgrades.drill);
}

/** The board looks for the ore of a delivery down to this row. The first levels stay in ground the driver knows. */
function oreFloor(g: Game, level: number, side: OrePlace['side']): number {
  const { known, lowest } = placeAt(g, level);
  if (level < JOB_LEVEL.twoOres) return lowest;
  const reach = Math.max(JOB_DEPTH.minTo + SURVEY.nudge, rowInReach(g));
  const further = level <= JOB_LEVEL.lastAbove ? JOB_DEPTH.below : side ? DELIVERY.sideSearchRows : DELIVERY.searchRows;
  return Math.min(WORLD.soilRows - 1, reach, known + further);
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
  const row = Math.round(markers.reduce((sum, m) => sum + m.row, 0) / markers.length);
  const xs = markers.map((m) => m.x);
  const units = surveyUnits(markers.length, Math.max(...xs) - Math.min(...xs));
  return { kind: 'survey', shape, markers, pay: payFor(g, oreValueAt(row) * units), accepted: false };
}

/** `limit` is the most the job can pay after a drop. Pay grows with depth, so a low one keeps the job high up. */
function offerSurvey(g: Game, level: number, reachable: ReadonlySet<number>, limit: number): Job | null {
  const { from, to, lowest, known } = placeAt(g, level);
  const count = Math.round(atLevel(SURVEY.markers, level));
  const span = Math.round(atLevel(SURVEY.span, level));
  const pastKnown = isPastKnown(g, level);
  const shapes = SURVEY_SHAPES.filter((_, i) => i !== g.jobLooks.survey);
  const first = pastKnown ? known + 1 : from;
  let close = to;
  while (close > first && !isClose(payFor(g, oreValueAt(Math.round(close)) * surveyUnits(count, span)), limit)) close -= 1;
  // Where no spot is good that close to the limit, it looks deeper bit by bit.
  for (let tries = 0; tries < (close < to ? 16 : 8); tries++) {
    const shape = pickRandom(g, shapes) ?? 'line';
    const drop = shape === 'line' ? 0 : atLevel(SURVEY.drop, level);
    const bottom = tries < 8 ? between(g, first, close) : lerp(close, to, (tries - 7) / 8);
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
  return { kind: 'gallery', fromRow, tiles, width, dug: 0, columns: [], pay: payFor(g, oreValueAt(fromRow) * galleryUnits(tiles, width)), accepted: false };
}

/** A band with plenty left to dig, even where the driver has worked before. For `limit`, see `offerSurvey`. */
function offerGallery(g: Game, level: number, reachable: ReadonlySet<number>, limit: number): Job | null {
  const { from, to, lowest, known } = placeAt(g, level);
  const pastKnown = isPastKnown(g, level);
  // At least half of a band past the deepest row is new ground.
  const first = pastKnown ? known - GALLERY.rows / 2 + 1 : Math.ceil(from);
  const last = pastKnown ? to : Math.min(to, lowest - GALLERY.rows + 1);
  const longer = (g.rng() * 2 - 1) * GALLERY.vary;
  const width = Math.round(atLevel(GALLERY.columns, level) * (1 + longer));
  const tiles = Math.round(atLevel(GALLERY.tiles, level) * (1 - longer));
  const rows: number[] = [];
  for (let row = first; row <= last; row++) {
    if (Math.abs(row - g.jobLooks.gallery) < GALLERY.shift) continue;
    if (hasFuelFor(g, row + GALLERY.rows, tiles + Math.max(0, row - g.deepestRow))) rows.push(row);
  }
  const close = rows.filter((row) => isClose(payFor(g, oreValueAt(row) * galleryUnits(tiles, width)), limit));
  const deeper = rows.filter((row) => !close.includes(row));
  while (close.length + deeper.length > 0) {
    const row = close.splice(Math.floor(g.rng() * close.length), 1)[0] ?? deeper.shift() ?? 0;
    const left = groundLeft(g, row, reachable);
    if (left.length >= tiles * 2 && new Set(left).size >= width + GALLERY.spareColumns) return galleryJob(g, row, tiles, width);
  }
  return null;
}

type OreArea = Pick<OrePlace, 'fromRow' | 'side'>;
const ANYWHERE: OreArea = { fromRow: 0, side: null };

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

function isInArea({ fromRow, side }: OreArea, x: number, row: number): boolean {
  const [first, last] = columnsOf(side);
  return row >= fromRow && x >= first && x <= last;
}

/** Units of each ore that the driver can get to in some part of the map, down to a row. */
function oresLeft(g: Game, { fromRow, side }: OreArea, lowest: number, reachable: ReadonlySet<number>): readonly number[] {
  const left = new Map<number, number>();
  const [first, last] = columnsOf(side);
  for (let row = fromRow; row <= lowest; row++) {
    for (let x = first; x <= last; x++) {
      const i = row * WORLD.width + x;
      const code = g.world.cells[i] ?? CELL.empty;
      if (tileOf(code).kind === 'ore' && reachable.has(i)) left.set(code, (left.get(code) ?? 0) + 1);
    }
  }
  return ORES.map((_, ore) => left.get(oreCell(ore)) ?? 0);
}

type Delivery = Extract<Job, { kind: 'delivery' }>;

/** The ores of a delivery. */
const loadsOf = (job: Pick<Delivery, 'ore' | 'units' | 'second'>): readonly OreLoad[] => (job.second ? [job, job.second] : [job]);

/** What the ore of a delivery is worth on the market. */
const marketValue = (g: Game, loads: readonly OreLoad[]): number =>
  loads.reduce((sum, load) => sum + pick(ORES, load.ore).value * load.units, 0) * (1 + perkValue(g.perks, 'price'));

function deliveryJob(g: Game, first: OreLoad, second: OreLoad | undefined, { fromRow, side }: OreArea, row: number): Delivery {
  const { priceFactor, feeUnits, perLimit } = JOB_PAY.delivery;
  const limits = (fromRow > 0 ? 1 : 0) + (side ? 1 : 0);
  const fee = oreValueAt(row) * feeUnits * (1 + limits * perLimit);
  return {
    kind: 'delivery', ...first, ...(second && { second }), ...(limits > 0 && { place: { fromRow, side, found: [0, 0] } }),
    pay: payFor(g, marketValue(g, [first, ...(second ? [second] : [])]) * priceFactor + fee), accepted: false,
  };
}

/** How many units a level asks for. Two places in the bay stay free. */
const loadAt = (g: Game, level: number): number => Math.min(baySize(g) - 2, Math.round(atLevel(DELIVERY.units, level)));

/** Every delivery that fits a level. Ore there is more of comes up more often. */
function deliveriesFor(g: Game, level: number, reachable: ReadonlySet<number>): readonly { readonly job: Delivery; readonly weight: number }[] {
  const { to, known } = placeAt(g, level);
  const units = loadAt(g, level);
  const deepUnits = level < JOB_LEVEL.twoOres ? 0 : Math.max(1, Math.round(units * DELIVERY.deepShare));
  const isDeep = DELIVERY.deepLevels.some((l) => l === level);
  const fromRow = !isDeep ? 0 : isPastKnown(g, level) ? known + 1 : Math.round(to * DELIVERY.deepFrom);
  const sides = DELIVERY.sideLevels.some((l) => l === level) ? (['left', 'right'] as const) : [null];
  return sides.flatMap((side) => {
    const left = oresLeft(g, { fromRow, side }, oreFloor(g, level, side), reachable);
    // Twice what the job needs must be in the ground. Ore that was common far above would only send the driver back.
    const enough = (wanted: number): number[] =>
      [...ORES.keys()].filter((ore) => (left[ore] ?? 0) >= wanted * 2 && (fromRow > 0 || pick(ORES, ore).rows[1] >= JOB_DEPTH.from[0] * known));
    // ORES lists the ores by depth, so the second one of a pair is the deeper one.
    return enough(units - deepUnits).flatMap((ore) => {
      const first = { ore, units: units - deepUnits };
      if (deepUnits === 0) return [{ job: deliveryJob(g, first, undefined, { fromRow, side }, to), weight: left[ore] ?? 0 }];
      return enough(deepUnits).filter((other) => other > ore).map((other) => ({
        job: deliveryJob(g, first, { ore: other, units: deepUnits }, { fromRow, side }, to), weight: (left[ore] ?? 0) * (left[other] ?? 0),
      }));
    });
  });
}

/** `limit` is the most the job can pay after a drop. */
function offerDelivery(g: Game, level: number, reachable: ReadonlySet<number>, limit: number): Job | null {
  const offers = deliveriesFor(g, level, reachable);
  // Ore for which the limit is too low would sell for about as much on the market.
  const fair = offers.filter(({ job }) => limit >= marketValue(g, loadsOf(job)) * DELIVERY.fairFactor);
  const isFresh = ({ job }: { readonly job: Job }): boolean => lookOf(job) !== g.jobLooks.delivery;
  const fresh = fair.filter(isFresh);
  const pool = [fresh.filter(({ job }) => isClose(job.pay, limit)), fresh, fair, offers.filter(isFresh)].find((list) => list.length > 0) ?? offers;
  return pickWeighted(g, pool)?.job ?? null;
}

/**
 * For ground where nothing else fits: the best that is left close to the surface or to what the driver knows.
 * It never asks for more than there is, so a line of jobs cannot get stuck.
 */
function lastResort(g: Game, kind: JobKind, reachable: ReadonlySet<number>, lowest: number): Job {
  const { to } = placeAt(g, 1);
  switch (kind) {
    case 'delivery': {
      const left = oresLeft(g, ANYWHERE, lowest, reachable);
      const ore = left.indexOf(Math.max(...left));
      return deliveryJob(g, { ore, units: Math.min(loadAt(g, g.jobLevels.delivery), left[ore] ?? 0) }, undefined, ANYWHERE, to);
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

function offerAt(g: Game, kind: JobKind, level: number, reachable: ReadonlySet<number>, limit: number): Job | null {
  switch (kind) {
    case 'delivery': return offerDelivery(g, level, reachable, limit);
    case 'survey': return offerSurvey(g, level, reachable, limit);
    case 'gallery': return offerGallery(g, level, reachable, limit);
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/** What a job of some level pays on average, or null if the rig or the ground does not allow that much. */
function averagePay(g: Game, kind: JobKind, level: number, reachable: ReadonlySet<number>): number | null {
  const { to } = placeAt(g, level);
  const payAt = (units: number, tiles: number): number | null => (hasFuelFor(g, to, tiles) ? payFor(g, oreValueAt(to) * units) : null);
  switch (kind) {
    case 'delivery': {
      const offers = deliveriesFor(g, level, reachable);
      const total = offers.reduce((sum, { weight }) => sum + weight, 0);
      return offers.length > 0 ? offers.reduce((sum, { job, weight }) => sum + job.pay * weight, 0) / total : null;
    }
    case 'survey': {
      const span = atLevel(SURVEY.span, level);
      return payAt(surveyUnits(atLevel(SURVEY.markers, level), span), span);
    }
    case 'gallery': {
      const tiles = atLevel(GALLERY.tiles, level);
      return payAt(galleryUnits(tiles, atLevel(GALLERY.columns, level)), tiles);
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/**
 * About what the next job of a kind pays, without any luck. It only changes with the ground, and when the
 * driver goes deeper or buys parts.
 */
function usualPay(g: Game, kind: JobKind, reachable: ReadonlySet<number>): number | null {
  for (let level = g.jobLevels[kind]; level >= 1; level--) {
    const pay = averagePay(g, kind, level, reachable);
    if (pay !== null) return pay;
  }
  return null;
}

/**
 * An offer for the driver's level in this kind of job. Where the tank, the ground, or the drill does not
 * allow that much, the work and the depth are those of the first lower level that fits.
 */
function offerFor(g: Game, kind: JobKind, reachable: ReadonlySet<number>, limit: number): Job {
  for (let level = g.jobLevels[kind]; level >= 1; level--) {
    const job = offerAt(g, kind, level, reachable, limit);
    if (job) return job;
  }
  const near = lastResort(g, kind, reachable, placeAt(g, 1).lowest);
  if (jobProgress(g, near).goal > 0) return near;
  // Everything close by is gone, so look through the whole map.
  const last = WORLD.soilRows - 1;
  return lastResort(g, kind, reachableCells(g.world, g.upgrades.drill, last), last);
}

/** The next job of a kind. It is no better deal than the last one of its level that the driver dropped. */
export function rollJob(g: Game, kind: JobKind): Job {
  const { lowest } = placeAt(g, g.jobLevels[kind]);
  const reachable = reachableCells(g.world, g.upgrades.drill, Math.max(lowest + GALLERY.rows, oreFloor(g, g.jobLevels[kind], 'left')));
  const usual = usualPay(g, kind, reachable);
  const share = g.dropShares[kind] || Infinity;
  const limit = usual === null ? Infinity : roundPay(usual * share);
  const job = offerFor(g, kind, reachable, limit);
  return { ...job, pay: Math.min(job.pay, limit), share: Math.min(share, job.pay / (usual ?? job.pay)) };
}

/** The look of nothing, for a kind that has had no offer yet. */
export const NO_LOOK = -1;

/** One number for the ores and the side of a delivery. */
const deliveryLook = (ore: number, second: number | undefined, side: OrePlace['side']): number =>
  ore + ORES.length * ((second ?? -1) + 1 + (ORES.length + 1) * (side === null ? 0 : side === 'left' ? 1 : 2));

/** What makes two offers of a kind look alike: the ores and the side, the shape, or the band. */
export function lookOf(job: Job): number {
  switch (job.kind) {
    case 'delivery': return deliveryLook(job.ore, job.second?.ore, job.place?.side ?? null);
    case 'survey': return job.shape ? SURVEY_SHAPES.indexOf(job.shape) : NO_LOOK;
    case 'gallery': return job.fromRow;
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

const findJob = (g: Game, kind: JobKind): Job | undefined => g.jobs.find((job) => job.kind === kind);

/** The jobs the driver has taken, in the order of the board. */
export const takenJobs = (g: Game): readonly Job[] => JOB_KINDS.flatMap((kind) => findJob(g, kind) ?? []).filter((job) => job.accepted);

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

/**
 * Takes a job off the board. The same level comes back in another place, so a job that got impossible never
 * ends a line. Until the level is done, no offer is a better deal than the dropped one, or dropping would be a
 * way to look for the best one. The pay still grows with the depth and the rig.
 */
export function dropJob(g: Game, kind: JobKind): void {
  const job = findJob(g, kind);
  if (!job) return;
  g.dropShares[kind] = job.share ?? 1;
  g.jobs.splice(g.jobs.indexOf(job), 1);
  refreshBoard(g);
}

/** Units of an ore in the bay that count for a delivery. */
function inBay(g: Pick<Game, 'cargo'>, job: Delivery, { ore, units }: OreLoad): number {
  const fromPlace = job.place ? job.place.found[ore === job.second?.ore ? 1 : 0] ?? 0 : Infinity;
  return Math.min(units, g.cargo[ore] ?? 0, fromPlace);
}

/** Units, markers, or tiles. A gallery needs its columns too, see `isJobReady`. */
export function jobProgress(g: Pick<Game, 'cargo'>, job: Job): { readonly done: number; readonly goal: number } {
  switch (job.kind) {
    case 'delivery': {
      const loads = loadsOf(job);
      return { done: loads.reduce((sum, load) => sum + inBay(g, job, load), 0), goal: loads.reduce((sum, load) => sum + load.units, 0) };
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
    case 'delivery': return loadsOf(job).map((load) => `${inBay(g, job, load)} of ${load.units}`).join(' and ');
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
  g.dropShares[kind] = 0;
  g.jobs.splice(g.jobs.indexOf(job), 1);
  refreshBoard(g);
  return job.pay;
}

/** Units of an ore that the accepted delivery needs, so selling can leave them in the bay. */
export function heldForDelivery(g: Game, ore: number): number {
  const job = findJob(g, 'delivery');
  if (job?.kind !== 'delivery' || !job.accepted) return 0;
  const load = loadsOf(job).find((l) => l.ore === ore);
  return load ? inBay(g, job, load) : 0;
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

/** The place of the open delivery that needs an ore, and the position of that ore in it. */
function placeFor(g: Game, ore: number): { readonly place: OrePlace; readonly at: number; readonly units: number } | null {
  const job = findJob(g, 'delivery');
  if (job?.kind !== 'delivery' || !job.accepted || !job.place) return null;
  const at = loadsOf(job).findIndex((load) => load.ore === ore);
  const units = loadsOf(job)[at]?.units;
  return units === undefined ? null : { place: job.place, at, units };
}

/** Counts a unit of ore that the drill just put in the bay toward a delivery from one part of the map. */
export function noteMined(g: Game, ore: number, x: number, row: number): void {
  const wanted = placeFor(g, ore);
  if (!wanted) return;
  const { place, at, units } = wanted;
  const found = place.found[at] ?? 0;
  if (isInArea(place, x, row)) { place.found[at] = found + 1; return; }
  // Says why the count stays the same, for the first unit in the bay that does not count and for every third.
  const others = (g.cargo[ore] ?? 0) - found;
  if (found < units && (others === 1 || others % 3 === 0)) {
    g.events.push({ kind: 'job', ready: false, text: `Only counts from ${describePlace(place, (side) => `the ${side} side`)}` });
  }
}

/** Follows ore thrown out of the bay. What does not count for the delivery goes first. */
export function noteThrown(g: Game, ore: number): void {
  const wanted = placeFor(g, ore);
  if (wanted) wanted.place.found[wanted.at] = Math.min(wanted.place.found[wanted.at] ?? 0, g.cargo[ore] ?? 0);
}

/** Remembers how deep the driver has been, and says when that opens a level. */
export function noteDepth(g: Game, row: number): void {
  if (row <= g.deepestRow) return;
  const closed = JOB_KINDS.filter((kind) => opensAtMeters(g, kind) !== null);
  g.deepestRow = row;
  for (const kind of closed) {
    if (opensAtMeters(g, kind) === null) g.events.push({ kind: 'job', ready: false, text: `${KIND_NAMES[kind]} ${g.jobLevels[kind]} is on the job board` });
  }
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

/** For example "left side, 1,200 m or deeper". */
export function describePlace({ fromRow, side }: OrePlace, sideText: (side: string) => string = (name) => `${name} side`): string {
  const depth = `${formatInt(meters(fromRow))} m or deeper`;
  if (!side) return depth;
  return sideText(side) + (fromRow > 0 ? `, ${depth}` : '');
}

/** For example "right side, 1,155 m+". */
const shortPlace = ({ fromRow, side }: OrePlace): string =>
  [...(side ? [`${side} side`] : []), ...(fromRow > 0 ? [`${formatInt(meters(fromRow))} m+`] : [])].join(', ');

/**
 * A job in one line, for a phone. The ores of a delivery and their place do not fit together. So it says where
 * to go until the rig is there, and then what to dig. Outside the place it still counts what the bay holds.
 */
export function describeShort(g: Game, job: Job): { readonly title: string; readonly note: string } {
  const { done, goal } = jobProgress(g, job);
  const title = KIND_NAMES[job.kind];
  if (isJobReady(g, job)) return { title, note: `Collect ${formatCash(job.pay)}` };
  switch (job.kind) {
    case 'delivery': {
      const loads = loadsOf(job).map((load) => {
        const count = `${inBay(g, job, load)}/${load.units}`;
        return { count, named: `${count} ${pick(ORES, load.ore).name}`, isShort: inBay(g, job, load) < load.units };
      });
      if (!job.place || isInArea(job.place, Math.floor(g.rig.x), rigRow(g))) return { title: loads.map(({ named }) => named).join(', '), note: '' };
      // There is room for one name next to the place, so it goes to the ore that is still short.
      const [short, other] = loads.filter(({ isShort }) => isShort);
      const counts = short && !other ? short.named : loads.map(({ count }) => count).join(' and ');
      return { title: done === 0 ? title : counts, note: shortPlace(job.place) };
    }
    case 'survey': return { title, note: `${done}/${goal} markers` };
    case 'gallery': return { title, note: `${done}/${goal} tiles${job.width > 0 ? `, ${Math.min(job.width, job.columns.length)}/${job.width} columns` : ''}` };
    default: {
      const _exhaustive: never = job;
      return _exhaustive;
    }
  }
}

export function describeJob(job: Job): { readonly title: string; readonly detail: string } {
  switch (job.kind) {
    case 'delivery': {
      const names = loadsOf(job).map((load) => `${load.units} ${pick(ORES, load.ore).name}`).join(' and ');
      const deep = job.second && pick(ORES, job.second.ore);
      const startOf = (ore: number): string => formatInt(meters(pick(ORES, ore).rows[0]));
      return {
        title: `Deliver ${names}`,
        detail: job.place ? `The ore must come from ${describePlace(job.place, (side) => `the ${side} side of the map`)}.`
          : deep ? `${pick(ORES, job.ore).name} starts at ${startOf(job.ore)} m, ${deep.name} at ${startOf(job.second.ore)} m.`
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
