import { WORLD } from '../config';
import { GEAR, type GearGoal, type GearStep } from '../data/gear';
import { ITEMS } from '../data/items';
import { ORES } from '../data/ores';
import { PART_IDS, PARTS, type PartId, type Tier } from '../data/parts';
import { ROCKS } from '../data/rocks';
import { formatCash, formatInt, formatMeters, pick } from '../util';
import { orePrice } from './game';
import { payFor } from './jobs';
import { hullForMagma } from './rig';
import { baySize, cargoUnits, maxHull, type Game } from './state';
import { bandOf, newTrip, stepTrip, type Trip } from './trip';

/** How far the driver is with the jobs for one part. */
export interface GearLine {
  /** Position in GEAR of the job that is next. After the last one it is the length of the line. */
  step: number;
  /** How much of it is done, now or on the last trip. */
  count: number;
  /** Done, and not paid yet. */
  ready: boolean;
}

export const newGearLine = (step = 0): GearLine => ({ step, count: 0, ready: false });

/** The next job of a line, open or not, or null after the last one. */
export const gearStep = (g: Pick<Game, 'gear'>, id: PartId): GearStep | null => GEAR[id][g.gear[id].step] ?? null;

/** The first bay that holds a load. */
export const bayFor = (units: number): Tier | null => PARTS.bay.tiers.find(({ value }) => value >= units) ?? null;

/** The name of the part that a line waits for, or null if it waits for none. */
export function tierNeeded(g: Game, id: PartId): string | null {
  const step = gearStep(g, id);
  if (!step || g.gear[id].ready) return null;
  if (g.upgrades[id] < g.gear[id].step) return pick(PARTS[id].tiers, g.gear[id].step).name;
  const { goal } = step;
  if (goal.kind === 'lift') return nameIfBetter(bayFor(goal.units), baySize(g));
  return goal.kind === 'heat' ? nameIfBetter(hullForMagma(g, goal.count), maxHull(g)) : null;
}

const nameIfBetter = (tier: Tier | null, value: number): string | null => (tier && tier.value > value ? tier.name : null);

const countsInRun = (goal: GearGoal): boolean => goal.kind === 'rock' || goal.kind === 'light';

/** Units of an ore in the bay that this trip dug up. */
const haul = (g: Game, ore: number): number => Math.min(g.cargo[ore] ?? 0, g.trip.mined[ore] ?? 0);

/** Whether this trip had help that a goal does not allow. */
function isRuledOut({ jerrycan, ride }: Trip, goal: GearGoal): boolean {
  if (goal.kind === 'lift') return ride;
  return (goal.kind === 'tiles' || goal.kind === 'depth') && goal.oneTank && (jerrycan || ride);
}

function progress(g: Game, goal: GearGoal): number {
  const { trip } = g;
  if (isRuledOut(trip, goal)) return 0;
  switch (goal.kind) {
    case 'tiles': return trip.tiles;
    case 'depth': return trip.deepest;
    case 'rock': return g.rocksCut[goal.rock] ?? 0;
    case 'damage': return trip.damage.slice(bandOf(goal.fromRow)).reduce((a, b) => a + b, 0);
    case 'lift': return Math.min(trip.carried[bandOf(goal.fromRow)] ?? 0, cargoUnits(g));
    case 'heat': return trip.heat;
    case 'units': return ORES.reduce((sum, _, ore) => sum + haul(g, ore), 0);
    case 'kinds': return ORES.filter((_, ore) => haul(g, ore) >= goal.units).length;
    case 'worth': return ORES.reduce((sum, _, ore) => sum + haul(g, ore) * orePrice(g, ore), 0);
    case 'light': return g.seen.subarray(goal.fromRow * WORLD.width, WORLD.soilRows * WORLD.width).reduce((sum, seen) => sum + seen, 0);
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

export function goalAmount(goal: GearGoal): number {
  switch (goal.kind) {
    case 'tiles':
    case 'rock':
    case 'heat':
    case 'units':
    case 'light':
    case 'kinds': return goal.count;
    case 'depth': return goal.row;
    case 'damage': return goal.amount;
    case 'lift': return goal.units;
    case 'worth': return goal.cash;
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

function isMet(g: Game, id: PartId): boolean {
  const step = gearStep(g, id);
  return step !== null && g.gear[id].count >= goalAmount(step.goal);
}

/** The parts whose job has all it asks for on this trip, and only needs the way home. */
export const gearToBringHome = (g: Game): readonly PartId[] =>
  PART_IDS.filter((id) => isMet(g, id) && !g.gear[id].ready);

/** For example "Drill job", or "2 equipment jobs". */
export function gearName(ids: readonly PartId[]): string {
  const [first, ...others] = ids;
  return first && others.length === 0 ? `${PARTS[first].label} job` : `${ids.length} equipment jobs`;
}

/** Counts for the open job of a line. `isNew` is for a job that just opened. Returns true if the job just got done. */
function countFor(g: Game, id: PartId, isHome: boolean, isNew = false): boolean {
  const line = g.gear[id];
  const step = gearStep(g, id);
  if (!step || line.ready || tierNeeded(g, id) !== null) return false;
  const inRun = countsInRun(step.goal);
  // Adding up all the light takes long, so that happens once a trip.
  if (step.goal.kind === 'light' ? !isHome && !isNew : !inRun && !g.trip.away && !isHome) return false;
  const before = line.count;
  line.count = progress(g, step.goal);
  if (isMet(g, id)) {
    line.ready = inRun || isHome;
  } else if (step.goal.kind === 'rock' && line.count > before && line.count % 5 === 0) {
    g.events.push({ kind: 'job', ready: false, text: describeCount(step.goal, line.count) });
  }
  return line.ready;
}

/** Follows the trip and counts for every open equipment job. The driver does not have to take them. */
export function stepGear(g: Game): void {
  const met = gearToBringHome(g);
  const isHome = stepTrip(g);
  announce(g, PART_IDS.filter((id) => countFor(g, id, isHome)));
  const reached = gearToBringHome(g).filter((id) => !g.trip.told.includes(id));
  if (reached.length > 0) {
    g.trip.told.push(...reached);
    g.events.push({ kind: 'job', ready: false, text: `${gearName(reached)}: now get home` });
  }
  // Help sets a count back to 0. That is worth a word if the driver was already on the way home with it.
  const lost = met.filter((id) => {
    const step = gearStep(g, id);
    return step && !isMet(g, id) && isRuledOut(g.trip, step.goal);
  });
  if (lost.length > 0) g.events.push({ kind: 'job', ready: false, text: `${gearName(lost)}: ${g.trip.ride ? 'you got a ride' : 'jerrycan used'}. Try again next trip.` });
}

function announce(g: Game, done: readonly PartId[]): void {
  if (done.length > 0) g.events.push({ kind: 'job', ready: true, text: `${gearName(done)} done. Collect at the board.` });
}

/** Forgets a trip whose rig stands in town without having come home, and what the trip counted. */
export function loseTrip(g: Game): void {
  g.trip = newTrip();
  for (const id of PART_IDS) {
    const step = gearStep(g, id);
    if (step && !g.gear[id].ready && !countsInRun(step.goal)) g.gear[id].count = 0;
  }
}

/** The cash for the job a line is at, with the driver's permanent upgrades. */
export const gearPay = (g: Game, id: PartId): number => payFor(g, gearStep(g, id)?.cash ?? 0);

/** Pays for a finished job and goes on to the next. Returns the cash. */
export function collectGear(g: Game, id: PartId): number {
  const line = g.gear[id];
  const step = gearStep(g, id);
  if (!line.ready || !step) return 0;
  const pay = gearPay(g, id);
  g.cash += pay;
  g.stats.jobsDone += 1;
  g.stats.jobPay += pay;
  if (step.item) g.items[step.item] += 1;
  g.gear[id] = newGearLine(line.step + 1);
  // Rock and light from earlier in the run count at once. The board is open and shows it.
  countFor(g, id, false, true);
  return pay;
}

/** For a job that a new part has just opened. Rock and light from earlier in the run count at once. */
export function openGear(g: Game, id: PartId): void {
  if (countFor(g, id, false, true)) announce(g, [id]);
}

const meters = (row: number): string => formatMeters(row * WORLD.metersPerRow);
const rockTiles = (count: number | string, rock: number): string => {
  const { plural } = pick(ROCKS, rock);
  return plural === 'boulders' ? `${count} boulders` : `${count} tiles of ${plural}`;
};

/** For example "12 of 25 tiles". */
export function describeCount(goal: GearGoal, count: number): string {
  const done = Math.min(Math.floor(count), goalAmount(goal));
  switch (goal.kind) {
    case 'tiles':
    case 'heat': return `${done} of ${goal.count} tiles`;
    case 'depth': return `${formatInt(done * WORLD.metersPerRow)} of ${meters(goal.row)}`;
    case 'rock': return `${done} of ${rockTiles(goal.count, goal.rock)}`;
    case 'damage': return `${done} of ${goal.amount} damage`;
    case 'lift': return `${done} of ${goal.units} units`;
    case 'units': return `${done} of ${goal.count} units`;
    case 'kinds': return `${done} of ${goal.count} kinds`;
    case 'worth': return `${formatCash(done)} of ${formatCash(goal.cash)}`;
    case 'light': return `${formatInt(done)} of ${formatInt(goal.count)} tiles`;
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

const ON_ONE_TANK = 'No jerrycan, slingshot, recall line, or outpost.';

function describeGoal(goal: GearGoal): { readonly title: string; readonly detail: string } {
  switch (goal.kind) {
    case 'tiles': return goal.oneTank
      ? { title: `Dig ${goal.count} tiles on one tank`, detail: ON_ONE_TANK }
      : { title: `Dig ${goal.count} tiles in one trip`, detail: 'Any kind of ground counts.' };
    case 'depth': return goal.oneTank
      ? { title: `Go to ${meters(goal.row)} and back on one tank`, detail: ON_ONE_TANK }
      : { title: `Test the shield at ${meters(goal.row)}`, detail: 'Go that deep and come home.' };
    case 'rock': return { title: `Cut ${rockTiles(goal.count, goal.rock)}`, detail: 'With the drill, on as many trips as you like.' };
    case 'damage': return { title: `Take ${goal.amount} damage in one trip`, detail: `Only at ${meters(goal.fromRow)} or deeper. Then bring the rig home.` };
    case 'lift': return { title: `Fly ${goal.units} units up from ${meters(goal.fromRow)}`, detail: 'No slingshot, recall line, or outpost.' };
    case 'heat': return { title: `Drill ${goal.count} ${goal.count === 1 ? 'tile' : 'tiles'} of magma`, detail: 'In one trip. Then bring the rig home.' };
    case 'units': return { title: `Bring home ${goal.count} units of ore`, detail: 'All dug up in one trip.' };
    case 'kinds': return { title: `Bring home ${goal.count} kinds of ore`, detail: `At least ${goal.units} units of each, from one trip.` };
    case 'worth': return { title: `Bring home ore worth ${formatCash(goal.cash)}`, detail: 'All dug up in one trip.' };
    case 'light': return { title: `Light up ${formatInt(goal.count)} tiles from ${meters(goal.fromRow)} down`, detail: 'Everything you have seen there counts.' };
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

export function describeGear({ goal, item }: GearStep): { readonly title: string; readonly detail: string } {
  const { title, detail } = describeGoal(goal);
  return { title, detail: item ? `${detail} Also pays one ${ITEMS[item].name.toLowerCase()}.` : detail };
}

/** For example "Last trip: 12 of 25 tiles". The board is in town, so a trip is always over there. */
export function describeGearProgress({ goal }: GearStep, count: number): string {
  const text = describeCount(goal, count);
  return countsInRun(goal) || count === 0 ? text : `Last trip: ${text}`;
}

/** The open jobs, each with how far this trip or the last one got. */
export function openGearJobs(g: Game): readonly { readonly title: string; readonly progress: string }[] {
  return PART_IDS.flatMap((id) => {
    const step = gearStep(g, id);
    if (!step || tierNeeded(g, id) !== null) return [];
    const { count, ready } = g.gear[id];
    const { goal } = step;
    const text = ready ? 'Done. Collect your pay at the job board.'
      : !g.trip.away ? describeGearProgress(step, count)
      : isRuledOut(g.trip, goal) ? 'Not on this trip. You had help.'
      // The light of this trip counts at the end of it.
      : describeCount(goal, goal.kind === 'light' ? progress(g, goal) : count);
    return [{ title: describeGear(step).title, progress: text }];
  });
}

export const isGearDone = (g: Pick<Game, 'gear'>, id: PartId): boolean => gearStep(g, id) === null;

export const gearLabel = (g: Pick<Game, 'gear'>, id: PartId): string =>
  `${PARTS[id].label}, ${isGearDone(g, id) ? 'finished' : `${g.gear[id].step + 1} of ${GEAR[id].length}`}`;
