import { CUT, DIG, FLIP, FUSE_SECONDS, RIG, SIGHT, SLAM, WORLD } from '../config';
import { AUGMENT_IDS, PART_OF, type AugmentId } from '../data/augments';
import { BOSS_KINDS, bossKind, bossPay, fallenBefore, isKnownBoss, KINDS_BEFORE_MAPS, numberOf, OLD_BOSS_KINDS, ROUNDS, strengthOf, termsInTurn } from '../data/bosses';
import { GEAR } from '../data/gear';
import { ITEM_IDS } from '../data/items';
import { JOB_KINDS, JOB_LEVEL, SURVEY_SHAPES } from '../data/jobs';
import { ORES, RELICS } from '../data/ores';
import { OUTPOST } from '../data/outposts';
import { PART_IDS, PARTS, type PartId } from '../data/parts';
import { NO_PERKS, PERK_IDS, PERKS, type PerkLevels } from '../data/perks';
import { radioOf } from '../data/radio';
import { base64ToBytes, bytesToBase64, clamp, packBits, unpackBits } from '../util';
import { readStates } from './augments';
import { canCutDown, cutTiles, cutWait } from './augments/cut';
import { flipRest } from './augments/flip';
import type { Augments } from './augments/level';
import { loseTrip, newGearLine, tierNeeded, type GearLine } from './gear';
import { BRACE_SECONDS, CEILING, FLOOR, type BossState } from './arena';
import type { Boss } from './boss';
import { bellHealth, CHOIR, type Bell, type BellPlace, type Choir, type Turn } from './choir';
import { isLineDone, lookOf, NO_LOOK, refreshBoard, type Job, type Marker, type OreLoad, type OrePlace } from './jobs';
import { BACK_MOVES, KEEPER, keeperHealth, keeperRow, READ_HALF, type Attack, type Keeper, type Side as BackSide } from './keeper';
import { LISTENER, listenerHealth, SIDES as BURST_SIDES, type Act, type Listener, type Side as BurstSide, type Spot } from './listener';
import { UNDERSTUDY, understudyHealth, type Act as Doing, type Guard, type Habit, type Trick, type Understudy } from './understudy';
import { isWhole, jawHealth, SIDES as JAW_SIDES, VISE, type Bite, type Jaw, type Move, type Side as JawSide, type Turn as ViseTurn, type Vise } from './vise';
import type { Outpost } from './outposts';
import { wholeTurn } from './flip';
import { FIND_KINDS, newPitch, PITCH, type Pitch } from './pitch';
import { isInGround } from './rig';
import { createGame, maxFuel, maxHull, newFlip, wreck, type Charge, type Cut, type Departure, type Feats, type Flip, type Game, type Pull, type RigAction } from './state';
import { isDiggable, isKnownCell, tileOf } from './tiles';
import { newTrip, standsInTown, type Trip } from './trip';
import { getCell, layFoundations, scatterEchoes } from './world';

const VERSION = 1;
/** A save from before the lamp gets the tier that shows about as much as the screen did then. */
const OLD_LAMP = 2;
const KEY = 'gravelheart.save';

/** The part of localStorage the game needs, so tests can pass a stand-in. */
export type SaveStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The text of each map that was saved before, in parts of three rows, and the cells it was made from. */
const encoded = new WeakMap<Uint8Array, { readonly cells: Uint8Array; readonly parts: string[] }>();

/**
 * A map with one number for each cell, as base64. The game saves at every step, and a step changes a few
 * cells, so this encodes only the parts that changed. Three rows are always whole groups of 3 bytes, also
 * when 8 cells go into a byte, so the parts join up.
 */
function mapText(cells: Uint8Array, toBytes: (rows: Uint8Array) => Uint8Array = (rows) => rows): string {
  const size = WORLD.width * 3;
  const last = encoded.get(cells) ?? { cells: cells.slice(), parts: [] };
  encoded.set(cells, last);
  for (let part = 0, from = 0; from < cells.length; part++, from += size) {
    let changed = last.parts[part] === undefined;
    for (let i = from; i < from + size && !changed; i++) changed = cells[i] !== last.cells[i];
    if (!changed) continue;
    const rows = cells.subarray(from, from + size);
    last.cells.set(rows, from);
    last.parts[part] = bytesToBase64(toBytes(rows));
  }
  return last.parts.join('');
}

/** Everything about a run but its two maps, and how it was when the rig left town. */
export function runOf(g: Game): Readonly<Record<string, unknown>> {
  return {
    version: VERSION,
    seed: g.seed,
    cash: g.cash,
    upgrades: g.upgrades,
    items: g.items,
    cargo: g.cargo,
    relics: g.relics,
    rig: g.rig,
    charges: g.charges,
    rng: g.rng.state,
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
    feats: g.feats,
    playTime: g.playTime,
    ...storeBoss(g),
    augments: g.augments ?? undefined,
    pitch: g.pitch,
    cut: g.cut,
    flip: g.flip,
    // Only a run from when a win did not end it still has a fallen boss in its save.
    keeperFallen: g.boss.mode === 'fallen',
    keeperX: g.boss.kind === 'keeper' ? g.boss.x : undefined,
    fight: g.boss.mode === 'fighting' ? { ...g.boss, ...(g.boss.kind === 'keeper' && { maxHp: KEEPER.maxHp }) } : undefined,
    endingDue: g.endingDue,
  };
}

/**
 * A trip changes only a few cells of the world, so this names those: how far each is from the one before, and what was there.
 * A tremor changes hundreds, and small numbers pack much better than the places themselves, which keeps a link short.
 */
function storeDeparture({ run, cells, seen }: Departure, now: Uint8Array): object {
  const changed: number[] = [];
  let last = 0;
  cells.forEach((cell, i) => {
    if (cell === now[i]) return;
    changed.push(i - last, cell);
    last = i;
  });
  return { run, changed, seen: mapText(seen, packBits) };
}

export function serialize(g: Game): string {
  return JSON.stringify({
    ...runOf(g),
    departure: g.departure ? storeDeparture(g.departure, g.world.cells) : undefined,
    world: mapText(g.world.cells),
    seen: mapText(g.seen, packBits),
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

/** A whole number from 0 up. Anything else counts as 0. */
export const count = (v: unknown, most = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(most, Math.max(0, Math.floor(v))) : 0;

/** Which boss a run has, how strong it is, and what a win pays. A win that nobody has seen yet stores the same. */
export type BossOfRun = Pick<Game, 'bossNumber' | 'bossKinds' | 'beatenBefore' | 'bossPay'>;

/** No version from before the maps has this boss, so none of them opens the run. It would count a win for every boss up to there. */
const NOT_FOR_OLDER = { bossNumber: KINDS_BEFORE_MAPS, bossKinds: KINDS_BEFORE_MAPS + 1 } as const;

export function storeBoss({ bossNumber, bossKinds, beatenBefore, bossPay }: BossOfRun): object {
  const boss = { kind: bossKind(bossNumber, bossKinds), strength: strengthOf(bossNumber, bossKinds) };
  return { ...(boss.strength === 0 ? { bossNumber, bossKinds } : NOT_FOR_OLDER), boss, beatenBefore, bossPay };
}

/** Null for a boss or a strength that only a newer version has. A run from before the maps has nothing but its number. */
export function parseBoss(data: Record<string, unknown>): BossOfRun | null {
  const { boss } = data;
  if (!isRecord(boss)) {
    const [bossNumber, bossKinds] = [count(data['bossNumber']), parseBossKinds(data['bossKinds'])];
    return isKnownBoss(bossNumber, bossKinds) ? { bossNumber, bossKinds, ...termsInTurn(bossNumber, bossKinds) } : null;
  }
  const kind = BOSS_KINDS.find((known) => known === boss['kind']);
  const strength = count(boss['strength']);
  if (!kind || strength >= ROUNDS) return null;
  return {
    bossNumber: numberOf(kind, strength), bossKinds: BOSS_KINDS.length,
    beatenBefore: Math.max(fallenBefore(kind, strength), count(data['beatenBefore'], BOSS_KINDS.length)),
    bossPay: Math.max(bossPay(kind, strength), count(data['bossPay'])),
  };
}

/** A run and a win from before the third boss do not say how many there were. */
const parseBossKinds = (v: unknown): number => (Number.isSafeInteger(v) ? Math.max(OLD_BOSS_KINDS, Number(v)) : OLD_BOSS_KINDS);

/** Copies counts by position. Ores or relics added after the save was made start at 0. */
function fillCounts(target: number[], source: readonly unknown[]): void {
  for (let i = 0; i < target.length; i++) target[i] = count(source[i]);
}

/** Copies amounts that do not have to be whole. */
function fillAmounts(target: number[], source: readonly unknown[]): void {
  for (let i = 0; i < target.length; i++) {
    const v = source[i];
    target[i] = typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0;
  }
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

/** Reads something that the run can go on without. Returns null if it is missing or damaged. */
function readOrNull<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof SaveError) return null;
    throw error;
  }
}

/**
 * A save from before equipment jobs starts at the first job of each line. A line that is damaged does too,
 * and the run goes on.
 */
function parseGear(g: Game, data: Record<string, unknown>): void {
  for (const id of PART_IDS) {
    const line = readOrNull(() => parseGearLine(record(data, 'gear'), id)) ?? newGearLine();
    g.gear[id] = line.ready && g.upgrades[id] < line.step ? newGearLine() : line;
    // In an older save, a job can have a count that waits for a better hull now.
    if (tierNeeded(g, id) !== null) g.gear[id].count = 0;
  }
  fillCounts(g.rocksCut, readOrNull(() => list(data, 'rocksCut')) ?? []);
  const trip = readOrNull(() => parseTrip(record(data, 'trip')));
  if (!trip) loseTrip(g);
  // Nobody knows if this trip had help, so what is left of it counts as one that had.
  g.trip = trip ?? newTrip(!standsInTown(g), true);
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
  const told = source['told'] === undefined ? [] : list(source, 'told');
  trip.told.push(...told.flatMap((value) => PART_IDS.filter((id) => id === value)));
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

/** A number that can be negative, such as a speed. */
const signed = (source: Record<string, unknown>, key: string, most = WORLD.soilRows * 2): number => num(source, key, -most, most);

const records = (source: Record<string, unknown>, key: string): readonly Record<string, unknown>[] =>
  list(source, key).map((v) => {
    if (!isRecord(v)) throw new SaveError(`${key} holds something else`);
    return v;
  });

/** `pull` is which way gravity pulls the rig, because only one that falls up can dig up. */
function parseAction(g: Game, value: Record<string, unknown>, pull: Pull): RigAction {
  const { kind, dir } = { kind: value['kind'], dir: value['dir'] };
  if (kind === 'free') return { kind };
  if (kind === 'charging' && (dir === 1 || dir === -1 || (dir === 0 && canCutDown(g)))) {
    const most = cutTiles(g);
    return { kind, dir, left: num(value, 'left', 0, most + 0.5), elapsed: num(value, 'elapsed', 0, most / CUT.speed), counts: value['counts'] !== false };
  }
  if (kind !== 'digging' || (dir !== 'left' && dir !== 'right' && dir !== 'down' && dir !== 'up') || dir === (pull > 0 ? 'up' : 'down')) throw new SaveError('unknown rig action');
  const fromX = num(value, 'fromX');
  const fromY = signed(value, 'fromY');
  const isUpright = dir === 'down' || dir === 'up';
  const tx = Math.floor(fromX) + (isUpright ? 0 : dir === 'left' ? -1 : 1);
  const ty = Math.floor(fromY) + (isUpright ? pull : 0);
  // A blast can empty the cell while the rig still digs in it.
  const tile = tileOf(getCell(g.world, tx, ty));
  if (tile.kind !== 'empty' && !isDiggable(tile, g.upgrades.drill)) throw new SaveError('the rig digs where it cannot');
  const duration = num(value, 'duration', DIG.minSeconds);
  return { kind, dir, tx, ty, fromX, fromY, duration, elapsed: num(value, 'elapsed', 0, duration) };
}

const parseCharge = (c: Record<string, unknown>): Charge => ({
  // No charge starts higher than the sky, so each one lands in the end.
  x: num(c, 'x'), y: num(c, 'y', -WORLD.skyCeiling),
  // In older saves, charges hang still.
  vy: c['vy'] === undefined ? 0 : signed(c, 'vy', RIG.terminalFall), radius: c['radius'] === 2 ? 2 : 1,
  // The Keeper was the only boss when older saves were made.
  bossDamage: num(c, c['bossDamage'] === undefined ? 'keeperDamage' : 'bossDamage'), maxRock: num(c, 'maxRock'), fuse: num(c, 'fuse', 0, FUSE_SECONDS), on: c['on'] === 1 || c['on'] === -1 ? c['on'] : null,
  seenBelow: c['seenBelow'] === undefined ? FLOOR : num(c, 'seenBelow', -WORLD.skyCeiling),
});

/** In older saves, spines have no side. They come out of the whole back then, as they always did. */
const parseBackSide = ({ side }: Record<string, unknown>): { side?: BackSide } => (side === -1 || side === 1 ? { side } : {});

function parseAttack(value: Record<string, unknown>): Attack {
  const { kind, next, free } = { kind: value['kind'], next: value['next'], free: value['free'] };
  // No part of an attack takes this long, and none of them is this fast.
  const left = kind === 'slam' || kind === 'leap' ? 0 : num(value, 'left', 0, 5);
  const vy = kind === 'slam' || kind === 'leap' ? signed(value, 'vy', 25) : 0;
  switch (kind) {
    case 'stalk': return { kind, left };
    case 'spines': return { kind, left, ...parseBackSide(value) };
    case 'slam': return { kind, vy };
    case 'leap': return { kind, vy, ridden: value['ridden'] === true };
    case 'windup':
      if (next === 'shards' || next === 'slam' || next === 'rockfall' || next === 'leap') return { kind, next, left };
      if (next === 'spines') return { kind, next, left, ...parseBackSide(value) };
      if (next === 'rubble') return { kind, next, left, free: free === -1 || free === 1 ? free : 0 };
      break;
    default: break;
  }
  throw new SaveError('unknown attack');
}

const parseBossState = (b: Record<string, unknown>): BossState => ({
  mode: 'fighting', saidHalf: b['saidHalf'] === true, hurtFlash: num(b, 'hurtFlash'), braced: num(b, 'braced', 0, BRACE_SECONDS),
  // Older saves do not have it.
  blasted: count(b['blasted']),
});

/** The Keeper began with this much health when saves did not say how much. */
const OLD_KEEPER_HP = 1300;

function parseKeeper(k: Record<string, unknown>, health: number): Keeper {
  const attack = parseAttack(record(k, 'attack'));
  // A fight keeps the share of health that was left, also when a new version changes how much there is.
  const change = KEEPER.maxHp / (k['maxHp'] === undefined ? OLD_KEEPER_HP : num(k, 'maxHp', 1));
  return {
    ...parseBossState(k), kind: 'keeper',
    x: num(k, 'x', KEEPER.halfWidth, WORLD.width - KEEPER.halfWidth), y: keeperRow(attack, num(k, 'y')), hp: Math.min(health, num(k, 'hp') * change),
    facing: k['facing'] === 1 ? 1 : -1, attack, attacksMade: num(k, 'attacksMade'),
    // A fight from before it had more than spines begins with them again.
    lastMove: BACK_MOVES.find((move) => move === k['lastMove']) ?? null, repeats: count(k['repeats'], 2), paired: k['paired'] === true, isNew: k['isNew'] === true, reading: k['reading'] === undefined ? 0 : num(k, 'reading', 0, READ_HALF),
    shards: records(k, 'shards').map((s) => ({ x: signed(s, 'x'), y: num(s, 'y'), vx: signed(s, 'vx'), vy: signed(s, 'vy'), left: num(s, 'left') })),
    waves: records(k, 'waves').map((w) => ({ x: signed(w, 'x'), dir: w['dir'] === 1 ? 1 : -1, left: num(w, 'left') })),
    rocks: records(k, 'rocks').map((r) => ({ x: num(r, 'x'), y: num(r, 'y'), vy: num(r, 'vy'), warn: signed(r, 'warn', 5), ...(r['dusty'] === true && { dusty: true as const }) })),
  };
}

function parseBellPlace(value: Record<string, unknown>): BellPlace {
  const { kind } = value;
  const forked = value['forked'] === true;
  switch (kind) {
    case 'hang':
    case 'rise': return { kind };
    case 'aim': return { kind, left: num(value, 'left') };
    case 'shake': return { kind, left: num(value, 'left'), forked };
    case 'stuck': return { kind, left: num(value, 'left'), forked, slammed: value['slammed'] === true };
    case 'fall': return { kind, vy: num(value, 'vy'), forked, ridden: value['ridden'] === true };
    default: throw new SaveError('unknown place of a bell');
  }
}

const parseBell = (bell: Record<string, unknown>, health: number): Bell => ({
  x: num(bell, 'x', CHOIR.halfWidth, WORLD.width - CHOIR.halfWidth), y: num(bell, 'y', CEILING, CHOIR.stuckY),
  hp: num(bell, 'hp', 0, health), place: parseBellPlace(record(bell, 'place')),
});

function parseTurn(value: Record<string, unknown>): Turn {
  const { kind } = value;
  const left = num(value, 'left');
  switch (kind) {
    case 'rest':
    case 'hush':
    case 'shock': return { kind, left };
    case 'sing': return { kind, left, bell: Math.floor(num(value, 'bell', 0, CHOIR.bells - 1)) };
    default: throw new SaveError('unknown turn of the Choir');
  }
}

function parseChoir(c: Record<string, unknown>, health: number): Choir {
  const bells = records(c, 'bells').map((bell) => parseBell(bell, health));
  if (bells.length !== CHOIR.bells || bells.every((bell) => bell.hp === 0)) throw new SaveError('the bells do not fit this version');
  return {
    ...parseBossState(c), kind: 'choir', bells, center: num(c, 'center', 0, WORLD.width), turn: parseTurn(record(c, 'turn')),
    attacksMade: num(c, 'attacksMade'), dropsLeft: num(c, 'dropsLeft'), ringing: num(c, 'ringing', 0, CHOIR.ringSeconds),
    notes: records(c, 'notes').map((n) => ({ x: signed(n, 'x'), y: num(n, 'y', CEILING, FLOOR), vx: signed(n, 'vx'), vy: signed(n, 'vy') })),
  };
}

/** Before it came from every side, it always came from below. */
const parseBurstSide = (value: unknown): BurstSide => BURST_SIDES.find((side) => side === value) ?? 'below';

function parseSpot(value: Record<string, unknown>): Spot {
  const floor = Math.floor(num(value, 'floor', CEILING + 1, FLOOR));
  return { side: parseBurstSide(value['side']), column: Math.floor(num(value, 'column', LISTENER.side, WORLD.width - 1 - LISTENER.side)), floor, top: Math.floor(num(value, 'top', CEILING, floor - 1)) };
}

function parseAct(value: Record<string, unknown>): Act {
  const { kind } = value;
  const left = num(value, 'left');
  switch (kind) {
    case 'wake':
    case 'roam':
    case 'come': return { kind, left };
    // It always listened for 2 seconds before that time changed.
    case 'listen': return { kind, left, of: value['of'] === undefined ? Math.max(2, left) : num(value, 'of', left) };
    case 'feint': return { kind, left, lie: parseSpot(record(value, 'lie')), spot: parseSpot(record(value, 'spot')), blind: value['blind'] === true };
    case 'rise': return { kind, left, spot: parseSpot(record(value, 'spot')), blind: value['blind'] === true };
    case 'burst': return { kind, left, spot: parseSpot(record(value, 'spot')), stuck: value['stuck'] === true, blind: value['blind'] === true };
    case 'gape': return { kind, left, spot: parseSpot(record(value, 'spot')), shakeAt: value['shakeAt'] === undefined ? 0 : num(value, 'shakeAt', 0, LISTENER.gapeSeconds) };
    case 'sink': return { kind, left, spot: parseSpot(record(value, 'spot')) };
    default: throw new SaveError('unknown act of the Listener');
  }
}

function parseHeard(value: unknown): Listener['heard'] {
  if (!isRecord(value)) return null;
  const { what } = value;
  if (what !== 'drill' && what !== 'slam' && what !== 'charge' && what !== 'blast') throw new SaveError('unknown noise');
  return { x: num(value, 'x', 0, WORLD.width), floor: Math.floor(num(value, 'floor', CEILING, FLOOR)), what };
}

/** Before it came more than twice in a row, its act said whether it comes again. */
function parseMore({ more, act }: Record<string, unknown>): number {
  if (more !== undefined) return count(more, LISTENER.mostMore);
  return isRecord(act) && act['again'] === true && act['stuck'] !== true ? 1 : 0;
}

const parseListener = (l: Record<string, unknown>, health: number): Listener => ({
  ...parseBossState(l), kind: 'listener', x: num(l, 'x', 0, WORLD.width), hp: num(l, 'hp', 0, health), act: parseAct(record(l, 'act')),
  heard: parseHeard(l['heard']), quiet: count(l['quiet'], LISTENER.patience), goal: num(l, 'goal', 0, WORLD.width),
  passed: count(l['passed'], LISTENER.answers.length - 1), more: parseMore(l), lost: l['lost'] === undefined ? 0 : num(l, 'lost', 0, health), sides: Array.isArray(l['sides']) ? l['sides'].map(parseBurstSide).slice(-LISTENER.sameSide) : [],
});

function parseJawSide(value: unknown): JawSide {
  const side = JAW_SIDES.find((known) => known === value);
  if (side === undefined) throw new SaveError('unknown jaw');
  return side;
}

const parseSlot = (value: Record<string, unknown>, key: string): number => Math.floor(num(value, key, 0, VISE.slots - 1));

function parseBite(value: Record<string, unknown>): Bite {
  const { grind, opened } = value;
  const [gap, crack] = [parseSlot(value, 'gap'), parseSlot(value, 'crack')];
  const slides = isRecord(grind) ? { at: num(grind, 'at', -WORLD.width, WORLD.width * 2), by: grind['by'] === 1 ? 1 : -1, left: num(grind, 'left', 0, VISE.grindSeconds) } as const : null;
  const isOff = (slot: number): boolean => slot < 0 || slot >= VISE.slots;
  if (gap === crack || (slides && [gap, crack].some((slot) => isOff(slot + slides.by)))) throw new SaveError('the teeth do not fit');
  return {
    cracked: parseJawSide(value['cracked']), shows: num(value, 'shows', 0, WORLD.width * 2), guard: value['guard'] === null || value['guard'] === undefined ? null : num(value, 'guard', -WORLD.width, WORLD.width * 2),
    first: parseJawSide(value['first']), meet: num(value, 'meet', 0, WORLD.width), gap, crack, lag: num(value, 'lag', 0, WORLD.width), way: num(value, 'way', 0, WORLD.width * 2), crank: num(value, 'crank', 0, VISE.crankTiles[1]), stop: num(value, 'stop'),
    grind: slides, caught: value['caught'] === true, opened: opened === null || opened === undefined ? null : parseJawSide(opened),
  };
}

function parseViseTurn(value: Record<string, unknown>): ViseTurn {
  const { kind } = value;
  switch (kind) {
    case 'spit': return { kind };
    case 'wake':
    case 'rest': return { kind, left: num(value, 'left') };
    case 'sign':
    case 'shut': return { kind, left: num(value, 'left'), bite: parseBite(record(value, 'bite')) };
    case 'close':
    case 'part': return { kind, bite: parseBite(record(value, 'bite')) };
    case 'hinge': return { kind, left: num(value, 'left', 0, VISE.hingeSeconds), side: parseJawSide(value['side']), bite: parseBite(record(value, 'bite')), next: num(value, 'next', -1), last: value['last'] === 'heat' || value['last'] === 'tooth' ? value['last'] : null, heat: num(value, 'heat', 0, VISE.heatSign + VISE.hotSeconds) };
    default: throw new SaveError('unknown turn of the Vise');
  }
}

function parseMove(value: unknown): Move {
  if (value === 'spit' || value === 'bite' || value === 'again' || value === 'burst') return value;
  throw new SaveError('unknown move of the Vise');
}

function parseVise(v: Record<string, unknown>, health: number): Vise {
  const [left, right, ...more] = records(v, 'jaws').map((jaw): Jaw => ({ hp: num(jaw, 'hp', 0, health), out: num(jaw, 'out', VISE.rest, WORLD.width) }));
  if (!left || !right || more.length > 0 || ![left, right].some(isWhole)) throw new SaveError('the jaws do not fit this version');
  const [led, volley] = [record(v, 'led'), record(v, 'volley')];
  return {
    ...parseBossState(v), kind: 'vise', jaws: [left, right], turn: parseViseTurn(record(v, 'turn')), plan: list(v, 'plan').map(parseMove),
    shots: records(v, 'shots').map((s) => ({ side: parseJawSide(s['side']), row: Math.floor(num(s, 'row', CEILING, FLOOR - 1)), x: num(s, 'x', 0, WORLD.width), warn: signed(s, 'warn') })),
    volley: { left: count(volley['left'], VISE.spitCount[1]), next: num(volley, 'next') }, led: { side: parseJawSide(led['side']), times: count(led['times']) }, wasDark: v['wasDark'] === true,
  };
}

/** One of the words that this version knows. */
function oneOf<T extends string>(value: unknown, known: readonly T[], what: string): T {
  const found = known.find((word) => word === value);
  if (found === undefined) throw new SaveError(`unknown ${what} of the Understudy`);
  return found;
}
const TRICKS = ['rocks', 'bombs', 'dash'] as const satisfies readonly Trick[];
const GUARDS = ['claws', 'plate'] as const satisfies readonly Guard[];
const parseWay = (value: unknown): Pull => (value === -1 ? -1 : 1);

function parseHabit<T extends string>(u: Record<string, unknown>, key: string, known: readonly T[]): Habit<T> {
  const habit = record(u, key);
  return habit['what'] === null ? { what: null, times: 0 } : { what: oneOf(habit['what'], known, key), times: count(habit['times'], 2) };
}

function parseDoing(value: Record<string, unknown>): Doing {
  const { kind } = value;
  switch (kind) {
    case 'leap': return { kind, isDone: value['isDone'] === true };
    case 'flung': return { kind };
    case 'mirror': return { kind, left: num(value, 'left', -UNDERSTUDY.overSeconds) };
    case 'wake':
    case 'spent':
    case 'down': return { kind, left: num(value, 'left') };
    case 'sign': return { kind, trick: oneOf(value['trick'], TRICKS, 'trick'), left: num(value, 'left'), dir: parseWay(value['dir']) };
    case 'bombs': return { kind, count: count(value['count'], 9), next: num(value, 'next') };
    case 'dash': return { kind, left: num(value, 'left', 0, WORLD.width), dir: parseWay(value['dir']), toRock: num(value, 'toRock') };
    case 'cross': return {
      kind, age: num(value, 'age'), guard: oneOf(value['guard'], GUARDS, 'guard'), shows: num(value, 'shows'), meets: num(value, 'meets'), late: num(value, 'late'),
      slideTo: typeof value['slideTo'] === 'number' ? num(value, 'slideTo', 0, WORLD.width) : null, goal: num(value, 'goal', 0, WORLD.width), falls: value['falls'] === true, outdone: value['outdone'] === true,
    };
    case 'whirl': return { kind, left: num(value, 'left'), isFalse: value['isFalse'] === true };
    case 'rev': return { kind, left: num(value, 'left'), dir: parseWay(value['dir']) };
    case 'charge': return { kind, left: num(value, 'left', 0, WORLD.width * 2), dir: parseWay(value['dir']) };
    default: throw new SaveError('unknown act of the Understudy');
  }
}

const parseUnderstudy = (u: Record<string, unknown>, health: number): Understudy => ({
  ...parseBossState(u), kind: 'understudy', hp: num(u, 'hp', 0, health), x: num(u, 'x', UNDERSTUDY.halfWidth, WORLD.width - UNDERSTUDY.halfWidth),
  y: num(u, 'y', CEILING + UNDERSTUDY.halfHeight, FLOOR - UNDERSTUDY.halfHeight), vx: signed(u, 'vx', WORLD.width), vy: signed(u, 'vy', RIG.terminalFall),
  facing: parseWay(u['facing']), way: parseWay(u['way']), rigWay: parseWay(u['rigWay']), act: parseDoing(record(u, 'act')),
  rocks: records(u, 'rocks').map((r) => ({ x: num(r, 'x', 0, WORLD.width), y: num(r, 'y', CEILING, FLOOR), vy: signed(r, 'vy', RIG.terminalFall), dust: Math.max(0, signed(r, 'dust')), isTorn: r['isTorn'] === true })),
  bombs: records(u, 'bombs').map((b) => ({
    x: num(b, 'x', 0, WORLD.width), y: num(b, 'y', CEILING, FLOOR), vy: signed(b, 'vy', RIG.terminalFall), on: b['on'] === 1 || b['on'] === -1 ? b['on'] : null, fuse: num(b, 'fuse', 0, UNDERSTUDY.bombLies),
  })),
  since: u['since'] === -1 ? -1 : count(u['since']), fooled: count(u['fooled']), calm: u['calm'] === undefined ? 0 : num(u, 'calm', 0, UNDERSTUDY.harmless),
  careless: u['careless'] === true, wary: u['wary'] === true, trick: parseHabit(u, 'trick', TRICKS), guard: parseHabit(u, 'guard', GUARDS), whirl: parseHabit(u, 'whirl', ['real', 'false']),
});

function parseFight(fight: Record<string, unknown>, { boss, bossNumber, bossKinds }: Game): Boss {
  switch (boss.kind) {
    case 'keeper': return parseKeeper(fight, keeperHealth(bossNumber, bossKinds));
    case 'choir': return parseChoir(fight, bellHealth(bossNumber, bossKinds));
    case 'listener': return parseListener(fight, listenerHealth(bossNumber, bossKinds));
    case 'vise': return parseVise(fight, jawHealth(bossNumber, bossKinds));
    case 'understudy': return parseUnderstudy(fight, understudyHealth(bossNumber, bossKinds));
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

function parsePitch(source: Record<string, unknown>): Pitch {
  const [wait, left] = [num(source, 'wait', 0, PITCH.every), num(source, 'left', 0, PITCH.shows)];
  if (source['find'] === null) return { wait, left: 0, find: null };
  const find = record(source, 'find');
  const what = FIND_KINDS.find((kind) => kind === find['what']);
  if (!what) throw new SaveError('unknown find');
  return { wait, left, find: { what, x: Math.floor(num(find, 'x', 0, WORLD.width - 1)), y: Math.floor(num(find, 'y', 0, WORLD.soilRows - 1)) } };
}

/** A run from before the move can use it at once. If this is damaged, the driver waits as after a charge. */
const parseCut = (g: Game, data: Record<string, unknown>): Cut =>
  (data['cut'] === undefined ? { wait: 0, asked: 0 } : readOrNull(() => {
    const cut = record(data, 'cut');
    return { wait: num(cut, 'wait', 0, Math.max(CUT.wait, cutWait(g))), asked: num(cut, 'asked', 0, CUT.remember) };
  }) ?? { wait: cutWait(g), asked: 0 });

/**
 * A run from before the move can use it at once. If this is damaged, down is down, and the driver waits as after a turn.
 * A turn of the driver always leaves the whole wait. A better engine makes that shorter, but not one that has begun.
 */
const parseFlip = (g: Game, data: Record<string, unknown>): Flip =>
  (data['flip'] === undefined ? newFlip() : readOrNull((): Flip => {
    const flip = record(data, 'flip');
    const pull = flip['pull'] === -1 ? -1 : 1;
    const by = flip['by'] === 'boss' ? 'boss' : 'driver';
    const longest = by === 'boss' ? FLIP.longest : wholeTurn(g);
    const due = flip['due'] === null || flip['due'] === undefined ? null : record(flip, 'due');
    return {
      pull, by, left: pull < 0 ? num(flip, 'left', 0, longest) : 0,
      wait: pull < 0 && by === 'driver' ? flipRest(g) : num(flip, 'wait', 0, Math.max(FLIP.wait, flipRest(g))), asked: num(flip, 'asked', 0, FLIP.remember),
      due: due && { pull: due['pull'] === -1 ? -1 : 1, seconds: num(due, 'seconds', 0, FLIP.longest), costsWait: due['costsWait'] === true },
    };
  }) ?? { ...newFlip(), wait: flipRest(g) });

/** What is on the parts of a rig. An augment that only a newer version has is left out. */
export function parseFitted({ fitted, brought }: Readonly<Record<string, unknown>>): Pick<Augments, 'fitted' | 'brought'> {
  const known = (v: unknown): AugmentId | null => AUGMENT_IDS.find((id) => id === v) ?? null;
  const onParts: Partial<Record<PartId, AugmentId>> = {};
  for (const part of PART_IDS) {
    const id = isRecord(fitted) ? known(fitted[part]) : null;
    if (id && PART_OF[id] === part) onParts[part] = id;
  }
  return { fitted: onParts, brought: known(brought) };
}

/** A run without augments keeps its moves. No run is lost over an augment that this version does not have. */
function parseAugments(value: unknown): Augments | null {
  if (!isRecord(value)) return null;
  const { open, states } = value;
  return {
    ...parseFitted(value), open: AUGMENT_IDS.filter((id) => Array.isArray(open) && open.includes(id)),
    states: readStates(isRecord(states) ? states : {}),
  };
}

/** No run is lost over these. A fight without them, as in an older save, may have seen a charge. */
function parseFeats(value: unknown): Feats {
  const feats = isRecord(value) ? value : {};
  return {
    deepest: count(feats['deepest']), leftEdge: count(feats['leftEdge']), rightEdge: count(feats['rightEdge']),
    flung: feats['flung'] === true, blasted: feats['blasted'] !== false, shocked: feats['shocked'] !== false, caught: feats['caught'] !== false, bitten: feats['bitten'] !== false,
    struck: feats['struck'] !== false,
    // In an older save it was a yes or no, and once was enough.
    tricked: feats['tricked'] === true ? 2 : count(feats['tricked']),
  };
}

/** Whether the rig can be here. An augment that lets it into the ground can go by where the rig is, so it is there for the question. */
function hasRoomAt(g: Game, at: { readonly x: number; readonly y: number }): boolean {
  const { x, y } = g.rig;
  Object.assign(g.rig, { x: at.x, y: at.y });
  const isFree = !isInGround(g, at.x, at.y);
  Object.assign(g.rig, { x, y });
  return isFree;
}

/** Puts the rig back in the middle of what it was doing, with the charges that burn and the fight with the boss. */
function resumeTrip(g: Game, data: Record<string, unknown>): void {
  const rig = record(data, 'rig');
  const flip = parseFlip(g, data);
  const x = num(rig, 'x', RIG.halfWidth, WORLD.width - RIG.halfWidth);
  const y = num(rig, 'y', -WORLD.skyCeiling, g.world.height - RIG.halfHeight);
  const action = parseAction(g, record(rig, 'action'), flip.pull);
  // A rig that digs is on its way into solid ground. The place it started from has to be open.
  const stands = action.kind === 'digging' ? { x: action.fromX, y: action.fromY } : { x, y };
  if (!hasRoomAt(g, stands)) throw new SaveError('the rig is inside the ground');
  const charges = records(data, 'charges').map(parseCharge);
  const fight = data['fight'] === undefined ? null : parseFight(record(data, 'fight'), g);
  Object.assign(g.rig, {
    x, y, action, vx: signed(rig, 'vx', RIG.terminalFall), vy: signed(rig, 'vy', RIG.terminalFall),
    facing: rig['facing'] === -1 ? -1 : 1, grounded: rig['grounded'] === true, onBoss: rig['onBoss'] === true || rig['onKeeper'] === true, mercy: num(rig, 'mercy'),
    // In older saves, no fall counts yet.
    fallFrom: rig['fallFrom'] === undefined ? y : signed(rig, 'fallFrom'),
    press: rig['press'] === 'old' || rig['press'] === 'aimed' || rig['press'] === 'new' ? rig['press'] : 'none', slamming: rig['slamming'] === true,
    again: rig['again'] === undefined ? 0 : num(rig, 'again', 0, SLAM.twice), blink: rig['blink'] === undefined ? 0 : num(rig, 'blink', 0, SLAM.blink),
  });
  Object.assign(g.flip, flip);
  g.charges.push(...charges);
  if (fight) Object.assign(g.boss, fight);
  Object.assign(g.feats, parseFeats(data['feats']));
}

/** How the run was when the rig left town. `cells` is the world in the save. */
function parseDeparture(value: Record<string, unknown>, cells: Uint8Array): Departure {
  const changed = list(value, 'changed');
  const before = cells.slice();
  let at = 0;
  for (let i = 0; i < changed.length; i += 2) {
    const [gap, cell] = [changed[i], changed[i + 1]];
    at += Number(gap);
    if (!(at in before) || typeof cell !== 'number' || !isKnownCell(cell)) throw new SaveError('the world before the trip does not fit this version');
    before[at] = cell;
  }
  const seen = readSeen(value['seen'], cells.length);
  if (!seen) throw new SaveError('the explored map before the trip does not fit this version');
  return { run: record(value, 'run'), cells: before, seen };
}

/** The explored map in a save, or null when it is missing or damaged. */
function readSeen(value: unknown, cells: number): Uint8Array | null {
  if (typeof value !== 'string') return null;
  try {
    const bits = base64ToBytes(value);
    return bits.length === Math.ceil(cells / 8) ? unpackBits(bits, cells) : null;
  } catch {
    return null; // It is not base64.
  }
}

/** No run is lost over its map. Without one, everything down to a bit below the deepest row counts as seen. */
const parseSeen = (value: unknown, { deepestRow, seen }: Game): Uint8Array =>
  readSeen(value, seen.length) ?? seen.slice().fill(1, 0, (Math.floor(deepestRow) + SIGHT.oldSaveRows + 1) * WORLD.width);

function parse(data: unknown): { game: Game; oldRules: boolean } {
  if (!isRecord(data)) throw new SaveError('save is not an object');
  if (data['version'] !== VERSION) throw new SaveError(`unknown save version ${String(data['version'])}`);

  const boss = parseBoss(data);
  if (!boss) throw new SaveError('it is from a newer version of the game');
  const g = createGame(num(data, 'seed'), parsePerks(data['perks']), boss.bossNumber, boss.bossKinds, boss);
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
  // The trip needs them, because an augment can take the rig into the ground.
  g.augments = parseAugments(data['augments']);
  const items = record(data, 'items');
  // Saves from before outposts have no kits and no list of them, and saves from before the Choir have no forks.
  for (const id of ITEM_IDS) g.items[id] = (id === 'outpost' || id === 'fork') && items[id] === undefined ? 0 : Math.floor(num(items, id));
  if (data['outposts'] !== undefined) g.outposts.push(...list(data, 'outposts').map(parseOutpost));
  fillCounts(g.cargo, list(data, 'cargo').slice(0, ORES.length));
  fillCounts(g.relics, list(data, 'relics').slice(0, RELICS.length));

  const rig = record(data, 'rig');
  const oldRules = rig['y'] === undefined;
  if (oldRules) {
    // Back then the game saved in town only.
    g.rig.x = num(rig, 'x', RIG.halfWidth, WORLD.width - RIG.halfWidth);
    g.rig.fuel = num(rig, 'fuel', 0, maxFuel(g));
    g.rig.hull = num(rig, 'hull', 1, maxHull(g));
  } else {
    // Not a drop is added here. A reload just before the end would be worth it otherwise.
    g.rig.fuel = num(rig, 'fuel', 0, maxFuel(g));
    g.rig.hull = num(rig, 'hull', 0, maxHull(g));
    try {
      resumeTrip(g, data);
    } catch (error) {
      // The rest of the run is fine, so only the trip is lost. A new rig already stands in town.
      if (!(error instanceof SaveError)) throw error;
    }
  }

  g.deepestRow = num(data, 'deepestRow');
  g.seen.set(parseSeen(data['seen'], g));
  g.tremorIn = num(data, 'tremorIn');
  g.playTime = num(data, 'playTime');
  const known = new Set(radioOf(g).map((m) => m.id));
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
  // A run from before the move gets it as a new one does.
  Object.assign(g.pitch, readOrNull(() => parsePitch(record(data, 'pitch'))) ?? newPitch());
  Object.assign(g.cut, parseCut(g, data));
  g.flip.wait = parseFlip(g, data).wait;
  // The save was damaged, or from when a reload put the rig in town. Neither must count as a way home.
  if (g.trip.away && standsInTown(g)) loseTrip(g);
  if (data['keeperFallen'] === true) {
    g.boss.mode = 'fallen';
    if (g.boss.kind === 'keeper') g.boss.x = num(data, 'keeperX', 3, WORLD.width - 3);
    g.endingDue = data['endingDue'] === true;
  }
  if (data['rng'] !== undefined) g.rng.state = num(data, 'rng') >>> 0;
  // The game never saves a lost rig. If such a save turns up anyway, the rig is lost at once.
  if (g.rig.hull <= 0) wreck(g, 'fall');
  // Without it, the next step takes the run as it is then.
  g.departure = readOrNull(() => parseDeparture(record(data, 'departure'), cells));
  return { game: g, oldRules };
}

/** The run as it was when the rig left town, or null if this version cannot read it. */
export function reopen({ run, cells, seen }: Departure): Game | null {
  try {
    return parse({ ...run, world: bytesToBase64(cells), seen: bytesToBase64(packBits(seen)) }).game;
  } catch {
    return null;
  }
}

export type LoadResult =
  | { readonly kind: 'none' }
  /** `oldRules` is true for a save from when the game saved only in town. */
  | { readonly kind: 'loaded'; readonly game: Game; readonly oldRules: boolean }
  | { readonly kind: 'broken'; readonly reason: string };

export function loadGame(store: SaveStore): LoadResult {
  const text = store.getItem(KEY);
  if (text === null) return { kind: 'none' };
  try {
    return { kind: 'loaded', ...parse(JSON.parse(text)) };
  } catch (error) {
    return { kind: 'broken', reason: error instanceof Error ? error.message : 'unreadable save' };
  }
}

/** Returns false for a lost rig, or if the browser refused to store the save, for example when storage is full. */
export function saveGame(store: SaveStore, g: Game): boolean {
  if (g.status.kind !== 'active') return false;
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

const PAGE_KEY = 'gravelheart.page';

/**
 * Makes this page the only one that may save. Without this, a second tab with the same run could go on
 * from before a trip that went wrong in the first one.
 */
export function takeSave(store: SaveStore, page: string): void {
  try {
    store.setItem(PAGE_KEY, page);
  } catch {
    store.removeItem(PAGE_KEY);
  }
}

/** Whether no other page has opened a run since this one did. */
export const holdsSave = (store: SaveStore, page: string): boolean => (store.getItem(PAGE_KEY) ?? page) === page;

export { KEY as SAVE_KEY };
