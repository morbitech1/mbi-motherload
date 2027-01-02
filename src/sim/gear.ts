import { WORLD } from '../config';
import { GEAR, type GearGoal } from '../data/gear';
import { ITEMS } from '../data/items';
import { PARTS, type PartId } from '../data/parts';
import { perkValue } from '../data/perks';
import { ROCKS } from '../data/rocks';
import { formatInt, formatMeters, pick } from '../util';
import type { Job } from './jobs';
import { climbSpeed } from './rig';
import { baySize, cargoUnits, cargoWeight, maxFuel, maxHull, rigRow, type Game } from './state';
import { isDiggable, type Tile } from './tiles';

export type GearJob = Extract<Job, { kind: 'gear' }>;
type Goal<K extends GearGoal['kind']> = Extract<GearGoal, { kind: K }>;

/** A climb that is so much faster than the engine gets a rig off the ground is a rocket, a turn of gravity, or a ride. */
const TOO_FAST = 0.8;

const round = (value: number): number => Math.round(value * 10) / 10;

/**
 * What the job for a part asks for at the tier of the board. The permanent upgrades of the driver make two of the jobs
 * easier without a better part, so those ask for as much more.
 */
export function gearGoal(g: Pick<Game, 'jobTier' | 'perks'>, part: PartId): GearGoal {
  const { goal } = pick(GEAR[part], g.jobTier - 1);
  switch (goal.kind) {
    case 'speed': return { ...goal, seconds: round(goal.seconds / (1 + perkValue(g.perks, 'dig'))) };
    case 'magma': return { ...goal, most: round(goal.most * (1 - perkValue(g.perks, 'armor'))) };
    default: return goal;
  }
}

/** The name of the part that a job is made for, or null if the rig has that or a better one. */
export const partNeeded = (g: Pick<Game, 'jobTier' | 'upgrades'>, part: PartId): string | null =>
  (g.upgrades[part] < g.jobTier - 1 ? pick(PARTS[part].tiers, g.jobTier - 1).name : null);

export function goalAmount(goal: GearGoal): number {
  switch (goal.kind) {
    case 'tiles':
    case 'speed':
    case 'rock':
    case 'magma':
    case 'units':
    case 'light': return goal.count;
    case 'damage': return goal.amount;
    case 'climb': return goal.rows;
    case 'fuel': return goal.liters;
    case 'depth': return goal.row;
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

// ---- Counting -----------------------------------------------------------------

/** What the hull or the tank lacks, or what the bay holds, and the most that this part can lack or hold. Null for a goal that goes by something else. */
function gaugeFor(g: Game, { kind }: GearGoal): { readonly now: number; readonly most: number } | null {
  switch (kind) {
    case 'damage': return { now: maxHull(g) - g.rig.hull, most: maxHull(g) };
    case 'fuel': return { now: maxFuel(g) - g.rig.fuel, most: maxFuel(g) };
    case 'units': return { now: cargoUnits(g), most: baySize(g) };
    default: return null;
  }
}

/** Starts to count for a job that the driver takes now. */
export function startGear(g: Game, job: GearJob): void {
  Object.assign(job, { count: 0, ready: false, from: gaugeFor(g, gearGoal(g, job.part))?.now ?? rigRow(g), times: [] });
}

/** The job for a part while it counts, with its goal. */
function openGear<K extends GearGoal['kind']>(g: Game, part: PartId, kind: K): { readonly job: GearJob; readonly goal: Goal<K> } | null {
  const job = g.jobs.find((one): one is GearJob => one.kind === 'gear' && one.part === part && one.accepted && !one.ready);
  if (!job) return null;
  const goal = gearGoal(g, part);
  const isKind = (one: GearGoal): one is Goal<K> => one.kind === kind;
  return isKind(goal) ? { job, goal } : null;
}

/** Ends the job if it has all it asks for. */
function check(g: Game, job: GearJob, goal: GearGoal): void {
  if (job.count < goalAmount(goal) || (goal.kind === 'damage' && rigRow(g) < goal.row)) return;
  job.ready = true;
  g.events.push({ kind: 'job', ready: true, text: `${PARTS[job.part].label} job done. Collect at the board.` });
}

function add(g: Game, job: GearJob, goal: GearGoal, amount: number): void {
  job.count += amount;
  check(g, job, goal);
}

/** Forgets what is too long ago. The first time that is left is where the seconds start, so it does not count itself. */
function countWithin(g: Game, job: GearJob, seconds: number): void {
  while (job.times.length > 0 && g.playTime - pick(job.times, 0) > seconds) job.times.shift();
  job.count = Math.max(0, job.times.length - 1);
}

/** Counts something that took so many seconds and has just ended, for a goal that is about speed. */
function addTime(g: Game, job: GearJob, goal: Goal<'speed' | 'climb'>, took: number): void {
  if (job.times.length === 0) job.times.push(g.playTime - took);
  job.times.push(g.playTime);
  countWithin(g, job, goal.seconds);
  check(g, job, goal);
}

/** Counts a tile that the drill or an augment took out of the ground. */
export function noteDug(g: Game, tile: Tile): void {
  const tiles = openGear(g, 'drill', 'tiles');
  if (tiles) add(g, tiles.job, tiles.goal, 1);
  const rock = openGear(g, 'drill', 'rock');
  if (!rock || tile.kind !== 'rock' || tile.index !== rock.goal.rock || !isDiggable(tile, g.upgrades.drill)) return;
  add(g, rock.job, rock.goal, 1);
  if (!rock.job.ready && rock.job.count % 5 === 0) g.events.push({ kind: 'job', ready: false, text: describeGearProgress(g, rock.job) });
}

/**
 * Counts a tile that takes the drill so many seconds. The Lens melts one sooner than that. Then the tiles before it move back
 * in time, as if the drill had needed all of its seconds. So the Lens makes this goal neither easier nor harder.
 */
export function noteDrill(g: Game, row: number, seconds: number): void {
  const speed = openGear(g, 'drill', 'speed');
  if (!speed || row < speed.goal.fromRow || row > speed.goal.toRow) return;
  const { times } = speed.job;
  const saved = times.length === 0 ? 0 : Math.max(0, pick(times, times.length - 1) + seconds - g.playTime);
  speed.job.times = times.map((time) => time - saved);
  addTime(g, speed.job, speed.goal, seconds);
}

/** Counts a tile of magma that cost so much hull, or would have if it had not been frozen. */
export function noteMagma(g: Game, cost: number): void {
  const magma = openGear(g, 'cooling', 'magma');
  if (magma && cost <= magma.goal.most) add(g, magma.job, magma.goal, 1);
}

/** How many tiles to the side new ground has to be to count for the lamp. Infinity if nothing counts. */
export const litFrom = (g: Game): number => openGear(g, 'lamp', 'light')?.goal.away ?? Infinity;

/** Counts new ground that the lamp has lit. */
export function noteLit(g: Game, tiles: number): void {
  const light = tiles > 0 ? openGear(g, 'lamp', 'light') : null;
  if (light) add(g, light.job, light.goal, tiles);
}

/**
 * Counts what a gauge shows on top of what it did when the driver took the job. A repair, fuel, or a sale takes what was there
 * before first, and only then what counts. It never counts more than the part can lack or hold. An augment can give something
 * back on the way, or find room where the bay has none, and without this a weaker part would do for the job.
 */
function followGauge(g: Game, job: GearJob, goal: GearGoal): void {
  const gauge = gaugeFor(g, goal);
  if (!gauge) return;
  const { now, most } = gauge;
  const more = Math.max(0, now - job.from - job.count);
  const given = Math.max(0, -job.from);
  job.count = Math.min(job.count + more, now + given, most);
  job.from = now - job.count;
  if (rigRow(g) > 0) check(g, job, goal);
}

/** An augment gives back so much hull or fuel by itself. The driver cannot help that, so it takes nothing back from a job. */
export function noteGiven(g: Game, part: 'hull' | 'tank', amount: number): void {
  const open = openGear(g, part, part === 'hull' ? 'damage' : 'fuel');
  if (open) open.job.from -= amount;
}

/** Counts the rows that the rig flies up, as far as the town. It starts over when the rig drops, is too light, or did not fly up on its own. */
function followClimb(g: Game, job: GearJob, goal: Goal<'climb'>): void {
  const row = rigRow(g);
  const rows = job.from - row;
  job.from = row;
  const usual = 1 / climbSpeed(g);
  const isTooFast = rows > 0 && job.times.length > 0 && g.playTime - pick(job.times, job.times.length - 1) < usual * TOO_FAST;
  if (row < 0 || rows < 0 || rows > 1 || isTooFast || cargoWeight(g) < goal.weight) job.times = [];
  else if (rows === 1) { addTime(g, job, goal, usual); return; }
  countWithin(g, job, goal.seconds);
}

/** Counts for every job for a part that goes by where the rig is and what its gauges show. */
export function stepGear(g: Game): void {
  for (const job of g.jobs) {
    if (job.kind !== 'gear' || !job.accepted || job.ready) continue;
    const goal = gearGoal(g, job.part);
    switch (goal.kind) {
      case 'damage':
      case 'fuel':
      case 'units': followGauge(g, job, goal); break;
      case 'depth':
        if (g.upgrades[job.part] < (goal.tier ?? 0)) break;
        job.count = Math.max(job.count, rigRow(g));
        check(g, job, goal);
        break;
      case 'climb': followClimb(g, job, goal); break;
      case 'speed': countWithin(g, job, goal.seconds); break;
      case 'tiles':
      case 'rock':
      case 'magma':
      case 'light': break;
      default: {
        const _exhaustive: never = goal;
        return _exhaustive;
      }
    }
  }
}

// ---- Words --------------------------------------------------------------------

const meters = (row: number): string => formatMeters(row * WORLD.metersPerRow);
const seconds = (amount: number): string => `${amount}\u00a0s`;
const rockTiles = (count: number, rock: number): string => {
  const { plural } = pick(ROCKS, rock);
  return plural === 'boulders' ? `${count} boulders` : `${count} tiles of ${plural}`;
};

function describeGoal(part: PartId, goal: GearGoal): { readonly title: string; readonly detail: string } {
  switch (goal.kind) {
    case 'tiles': return { title: `Dig ${goal.count} tiles`, detail: 'Any kind of ground counts.' };
    case 'speed': return { title: `Dig ${goal.count} tiles in ${seconds(goal.seconds)}`, detail: `Between ${meters(goal.fromRow)} and ${meters(goal.toRow)}, with the drill alone.` };
    case 'rock': return { title: `Cut ${rockTiles(goal.count, goal.rock)}`, detail: `With the drill, and not with a charge. The first lie at ${meters(pick(ROCKS, goal.rock).firstRow)}.` };
    case 'damage': return { title: `Lose ${goal.amount} hull and keep going`, detail: `Without a repair, and at ${meters(goal.row)} or deeper in the end.` };
    case 'climb': return { title: `Climb ${meters(goal.rows)} in ${seconds(goal.seconds)}`, detail: `With ore that weighs ${goal.weight} or more. Only the engine counts.` };
    case 'fuel': return { title: `Burn ${goal.liters}\u00a0L on one tank`, detail: 'Without a drop of new fuel.' };
    case 'depth': return goal.tier === undefined
      ? { title: `Take the shield down to ${meters(goal.row)}`, detail: 'Any shield will do.' }
      : { title: `Take the shield down to ${meters(goal.row)}`, detail: `It has to be the ${pick(PARTS[part].tiers, goal.tier).name} or better.` };
    case 'magma': return { title: `Drill ${goal.count} ${goal.count === 1 ? 'tile' : 'tiles'} of magma`, detail: `A tile counts if it costs ${goal.most} hull or less. Magma starts at ${meters(WORLD.magmaRow)}.` };
    case 'units': return { title: `Dig up ${goal.count} units of ore at once`, detail: 'They all have to be in the bay together.' };
    case 'light': return goal.away === 0
      ? { title: `Light up ${goal.count} new tiles`, detail: 'Any ground that you have not seen yet counts.' }
      : { title: `Light up ${goal.count} tiles from afar`, detail: `New ground counts if it is ${goal.away} or more tiles to the left or right of you.` };
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

export function describeGear(g: Pick<Game, 'jobTier' | 'perks'>, part: PartId): { readonly title: string; readonly detail: string } {
  const { title, detail } = describeGoal(part, gearGoal(g, part));
  const { item } = pick(GEAR[part], g.jobTier - 1);
  return { title, detail: item ? `${detail} Also pays one ${ITEMS[item].name.toLowerCase()}.` : detail };
}

/** For example "12 of 25 tiles". */
export function describeGearProgress(g: Game, job: GearJob): string {
  const goal = gearGoal(g, job.part);
  const done = Math.min(Math.floor(job.count), goalAmount(goal));
  switch (goal.kind) {
    case 'tiles':
    case 'speed':
    case 'magma': return `${done} of ${goal.count} tiles`;
    case 'light': return `${formatInt(done)} of ${formatInt(goal.count)} tiles`;
    case 'rock': return `${done} of ${rockTiles(goal.count, goal.rock)}`;
    case 'damage': return done < goal.amount ? `${done} of ${goal.amount} hull` : `Now go down to ${meters(goal.row)}`;
    case 'climb': {
      const weight = Math.floor(cargoWeight(g));
      return weight < goal.weight ? `Ore weighs ${weight} of ${goal.weight}` : `${done * WORLD.metersPerRow} of ${meters(goal.rows)}`;
    }
    case 'fuel': return `${done} of ${goal.liters}\u00a0L`;
    case 'depth': return `${formatInt(done * WORLD.metersPerRow)} of ${meters(goal.row)}`;
    case 'units': return `${done} of ${goal.count} units`;
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}
