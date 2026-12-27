import { RIG, SIGHT, WORLD } from '../config';
import { GEAR } from '../data/gear';
import { ITEM_IDS } from '../data/items';
import { JOB_KINDS, JOB_LEVEL, SURVEY_SHAPES } from '../data/jobs';
import { ORES, RELICS } from '../data/ores';
import { OUTPOST } from '../data/outposts';
import { PART_IDS, PARTS, type PartId } from '../data/parts';
import { NO_PERKS, PERK_IDS, PERKS, type PerkLevels } from '../data/perks';
import { RADIO } from '../data/radio';
import { base64ToBytes, bytesToBase64, clamp, packBits, unpackBits } from '../util';
import { loseTrip, tierNeeded, type GearLine } from './gear';
import { isLineDone, lookOf, NO_LOOK, refreshBoard, type Job, type Marker, type OreLoad, type OrePlace } from './jobs';
import type { Outpost } from './outposts';
import { createGame, maxFuel, maxHull, type Game } from './state';
import { isKnownCell } from './tiles';
import { newTrip, standsInTown, type Trip } from './trip';
import { layFoundations, scatterEchoes } from './world';

const VERSION = 1;
/** A save from before the lamp gets the tier that shows about as much as the screen did then. */
const OLD_LAMP = 2;
const KEY = 'gravelheart.save';

/** The part of localStorage the game needs, so tests can pass a stand-in. */
export type SaveStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function serialize(g: Game): string {
  return JSON.stringify({
    version: VERSION,
    seed: g.seed,
    cash: g.cash,
    upgrades: g.upgrades,
    items: g.items,
    cargo: g.cargo,
    relics: g.relics,
    rig: { x: g.rig.x, fuel: g.rig.fuel, hull: g.rig.hull },
    deepestRow: g.deepestRow,
    tremorIn: g.tremorIn,
    radioLog: g.radioLog,
    jobs: g.jobs,
    jobLevels: g.jobLevels,
    jobLooks: g.jobLooks,
    dropShares: g.dropShares,
    gear: g.gear,
    rocksCut: g.rocksCut,
    trip: g.trip,
    outposts: g.outposts,
    jobsTrip: g.jobsTrip,
    echoes: g.echoes,
    perks: g.perks,
    stats: g.stats,
    playTime: g.playTime,
    keeperFallen: g.keeper.mode === 'fallen',
    keeperX: g.keeper.x,
    world: bytesToBase64(g.world.cells),
    seen: bytesToBase64(packBits(g.seen)),
  });
}

class SaveError extends Error {}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function record(source: Record<string, unknown>, key: string): Record<string, unknown> {
  const v = source[key];
  if (!isRecord(v)) throw new SaveError(`${key} is not an object`);
  return v;
}

function num(source: Record<string, unknown>, key: string, lo = 0, hi = Number.MAX_SAFE_INTEGER): number {
  const v = source[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new SaveError(`${key} is not a number`);
  return clamp(v, lo, hi);
}

function list(source: Record<string, unknown>, key: string): readonly unknown[] {
  const v = source[key];
  if (!Array.isArray(v)) throw new SaveError(`${key} is not a list`);
  return v;
}

/** Copies amounts by position. Ores or relics added after the save was made start at 0. */
function fillAmounts(target: number[], source: readonly unknown[]): void {
  for (let i = 0; i < target.length; i++) {
    const v = source[i];
    target[i] = typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0;
  }
}

function fillCounts(target: number[], source: readonly unknown[]): void {
  fillAmounts(target, source);
  target.forEach((v, i) => { target[i] = Math.floor(v); });
}

function parseMarker(value: unknown): Marker {
  if (!isRecord(value)) throw new SaveError('job marker is not an object');
  return {
    x: Math.floor(num(value, 'x', 0, WORLD.width - 1)),
    row: Math.floor(num(value, 'row', 0, WORLD.soilRows - 1)),
    reached: value['reached'] === true,
  };
}

function parseLoad(source: Record<string, unknown>): OreLoad {
  return { ore: Math.floor(num(source, 'ore', 0, ORES.length - 1)), units: Math.floor(num(source, 'units')) };
}

function parsePlace(source: Record<string, unknown>): OrePlace {
  const { side } = source;
  if (side !== null && side !== 'left' && side !== 'right') throw new SaveError('unknown side of the map');
  const found = [0, 0];
  fillCounts(found, list(source, 'found'));
  return { fromRow: Math.floor(num(source, 'fromRow', 0, WORLD.soilRows - 1)), side, found };
}

function parseShape(source: Record<string, unknown>): Pick<Extract<Job, { kind: 'survey' }>, 'shape'> {
  if (source['shape'] === undefined) return {};
  const shape = SURVEY_SHAPES.find((s) => s === source['shape']);
  if (!shape) throw new SaveError('unknown survey shape');
  return { shape };
}

function parseColumns(source: Record<string, unknown>): Pick<Extract<Job, { kind: 'gallery' }>, 'width' | 'columns'> {
  if (source['width'] === undefined) return { width: 0, columns: [] };
  const columns = list(source, 'columns').filter((x): x is number => Number.isInteger(x) && Number(x) >= 0 && Number(x) < WORLD.width);
  return { width: Math.floor(num(source, 'width', 0, WORLD.width)), columns: [...new Set(columns)] };
}

/** Jobs from before job levels have no share, no second ore, no place, no shape, and no columns. */
function parseJob(value: unknown): Job {
  if (!isRecord(value)) throw new SaveError('job is not an object');
  const base = { pay: num(value, 'pay'), accepted: value['accepted'] === true, ...(value['share'] !== undefined && { share: num(value, 'share') }) };
  switch (value['kind']) {
    case 'delivery':
      return {
        ...base, kind: 'delivery', ...parseLoad(value), ...(value['second'] !== undefined && { second: parseLoad(record(value, 'second')) }),
        ...(value['place'] !== undefined && { place: parsePlace(record(value, 'place')) }),
      };
    case 'survey':
      return { ...base, kind: 'survey', markers: list(value, 'markers').map(parseMarker), ...parseShape(value) };
    case 'gallery':
      return {
        ...base, kind: 'gallery', fromRow: Math.floor(num(value, 'fromRow')), tiles: Math.floor(num(value, 'tiles')), dug: Math.floor(num(value, 'dug')),
        ...parseColumns(value),
      };
    default:
      throw new SaveError(`unknown job kind ${String(value['kind'])}`);
  }
}

/** A save from before job levels starts at level 1 of each kind and keeps the jobs on its board. */
function parseJobLevels(g: Game, data: Record<string, unknown>): void {
  for (const kind of JOB_KINDS) {
    if (data['jobLevels'] !== undefined) g.jobLevels[kind] = Math.floor(num(record(data, 'jobLevels'), kind, 1, JOB_LEVEL.max + 1));
    if (data['dropShares'] !== undefined) g.dropShares[kind] = num(record(data, 'dropShares'), kind);
    const job = g.jobs.find((j) => j.kind === kind);
    if (job && isLineDone(g, kind)) throw new SaveError(`the ${kind} jobs are finished`);
    if (data['jobLooks'] !== undefined) g.jobLooks[kind] = Math.floor(num(record(data, 'jobLooks'), kind, NO_LOOK));
    else g.jobLooks[kind] = job ? lookOf(job) : NO_LOOK;
  }
}

function parseGearLine(source: Record<string, unknown>, id: PartId): GearLine {
  const line = record(source, id);
  const step = Math.floor(num(line, 'step', 0, GEAR[id].length));
  return { step, count: num(line, 'count'), ready: line['ready'] === true && step < GEAR[id].length };
}

/** A save from before equipment jobs starts at the first job of each line. */
function parseGear(g: Game, data: Record<string, unknown>): void {
  if (data['gear'] === undefined) return;
  const gear = record(data, 'gear');
  for (const id of PART_IDS) {
    if (gear[id] === undefined) continue;
    const line = parseGearLine(gear, id);
    g.gear[id] = line;
    if (line.ready && tierNeeded(g, id) !== null) throw new SaveError(`the ${id} job is done without its part`);
  }
  fillCounts(g.rocksCut, list(data, 'rocksCut'));
  g.trip = parseTrip(record(data, 'trip'));
}

function parseTrip(source: Record<string, unknown>): Trip {
  const trip = newTrip(source['away'] === true, source['ride'] === true);
  trip.deepest = num(source, 'deepest');
  trip.tiles = num(source, 'tiles');
  trip.heat = num(source, 'heat');
  trip.jerrycan = source['jerrycan'] === true;
  fillCounts(trip.mined, list(source, 'mined'));
  fillAmounts(trip.damage, list(source, 'damage'));
  fillCounts(trip.carried, list(source, 'carried'));
  return trip;
}

function parseOutpost(value: unknown): Outpost {
  if (!isRecord(value)) throw new SaveError('outpost is not an object');
  return {
    x: Math.floor(num(value, 'x', 0, WORLD.width - 1)),
    row: Math.floor(num(value, 'row', OUTPOST.minRow, OUTPOST.maxRow)),
  };
}

function parsePerks(value: unknown): PerkLevels {
  if (value === undefined) return NO_PERKS;
  if (!isRecord(value)) throw new SaveError('perks is not an object');
  const levels = { ...NO_PERKS };
  for (const id of PERK_IDS) levels[id] = Math.floor(num(value, id, 0, PERKS[id].levels.length));
  return levels;
}

function parseSeen(value: unknown, { deepestRow, seen }: Game): Uint8Array {
  if (value === undefined) return seen.slice().fill(1, 0, (Math.floor(deepestRow) + SIGHT.oldSaveRows + 1) * WORLD.width);
  if (typeof value !== 'string') throw new SaveError('seen is not text');
  const bits = base64ToBytes(value);
  if (bits.length !== Math.ceil(seen.length / 8)) throw new SaveError('seen does not fit this version');
  return unpackBits(bits, seen.length);
}

function parse(text: string): Game {
  const data: unknown = JSON.parse(text);
  if (!isRecord(data)) throw new SaveError('save is not an object');
  if (data['version'] !== VERSION) throw new SaveError(`unknown save version ${String(data['version'])}`);

  const g = createGame(num(data, 'seed'), parsePerks(data['perks']));
  const world = data['world'];
  if (typeof world !== 'string') throw new SaveError('world is not text');
  const cells = base64ToBytes(world);
  if (cells.length !== g.world.cells.length || !cells.every(isKnownCell)) throw new SaveError('world does not fit this version');
  g.world.cells.set(cells);
  // A save from before echoes gets them in the ground that is still untouched.
  if (data['echoes'] === undefined) scatterEchoes(g.world, g.seed);
  else g.echoes = Math.floor(num(data, 'echoes'));
  layFoundations(g.world);

  g.cash = num(data, 'cash');
  const upgrades = record(data, 'upgrades');
  for (const id of PART_IDS) g.upgrades[id] = id === 'lamp' && upgrades[id] === undefined ? OLD_LAMP : Math.floor(num(upgrades, id, 0, PARTS[id].tiers.length - 1));
  const items = record(data, 'items');
  // Saves from before outposts have no kits and no list of them.
  for (const id of ITEM_IDS) g.items[id] = id === 'outpost' && items[id] === undefined ? 0 : Math.floor(num(items, id));
  if (data['outposts'] !== undefined) g.outposts.push(...list(data, 'outposts').map(parseOutpost));
  fillCounts(g.cargo, list(data, 'cargo').slice(0, ORES.length));
  fillCounts(g.relics, list(data, 'relics').slice(0, RELICS.length));

  const rig = record(data, 'rig');
  g.rig.x = num(rig, 'x', RIG.halfWidth, WORLD.width - RIG.halfWidth);
  g.rig.fuel = num(rig, 'fuel', 0.5, maxFuel(g));
  g.rig.hull = num(rig, 'hull', 1, maxHull(g));

  g.deepestRow = num(data, 'deepestRow');
  g.seen.set(parseSeen(data['seen'], g));
  g.tremorIn = num(data, 'tremorIn');
  g.playTime = num(data, 'playTime');
  const known = new Set(RADIO.map((m) => m.id));
  for (const id of list(data, 'radioLog')) if (typeof id === 'string' && known.has(id)) g.radioLog.push(id);
  const stats = record(data, 'stats');
  g.stats.tilesDug = num(stats, 'tilesDug');
  g.stats.oreSold = num(stats, 'oreSold');
  g.stats.earned = num(stats, 'earned');
  g.stats.trips = num(stats, 'trips');
  if (data['jobs'] === undefined) {
    // A save from before the job board. Its offers must fit the depth this driver has reached.
    g.jobs.length = 0;
    refreshBoard(g);
  } else {
    const jobs = list(data, 'jobs').map(parseJob);
    if (new Set(jobs.map((job) => job.kind)).size !== jobs.length) throw new SaveError('jobs do not fit this version');
    g.jobs.splice(0, g.jobs.length, ...jobs);
    g.jobsTrip = num(data, 'jobsTrip');
    g.stats.jobsDone = num(stats, 'jobsDone');
    g.stats.jobPay = num(stats, 'jobPay');
    parseJobLevels(g, data);
  }
  parseGear(g, data);
  // The rig is back in town, but it was on a trip. A reload must not count as a way home.
  if (g.trip.away && standsInTown(g)) loseTrip(g);
  if (data['keeperFallen'] === true) {
    g.keeper.mode = 'fallen';
    g.keeper.x = num(data, 'keeperX', 3, WORLD.width - 3);
  }
  return g;
}

export type LoadResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'loaded'; readonly game: Game }
  | { readonly kind: 'broken'; readonly reason: string };

export function loadGame(store: SaveStore): LoadResult {
  const text = store.getItem(KEY);
  if (text === null) return { kind: 'none' };
  try {
    return { kind: 'loaded', game: parse(text) };
  } catch (error) {
    return { kind: 'broken', reason: error instanceof Error ? error.message : 'unreadable save' };
  }
}

/** Returns false if the browser refused to store the save, for example when storage is full or blocked. */
export function saveGame(store: SaveStore, g: Game): boolean {
  try {
    store.setItem(KEY, serialize(g));
    return true;
  } catch {
    return false;
  }
}

export function eraseSave(store: SaveStore): void {
  store.removeItem(KEY);
}

export const hasSave = (store: SaveStore): boolean => store.getItem(KEY) !== null;
