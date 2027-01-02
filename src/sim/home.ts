import { BURN, FLIP, LOW_FRACTION, RIG, TURN_BACK } from '../config';
import { ORES } from '../data/ores';
import { perkValue } from '../data/perks';
import { isInArena } from './arena';
import { levelOf } from './augments/level';
import { bestOreFrom, pullsPerSecond } from './augments/magnet';
import { lineOf } from './augments/pipeline';
import { fliesToTown, launchSpeed, launchToTown, wayThroughGround, type Spot } from './augments/rocket';
import { isOwnTurn, turnLeft } from './flip';
import { isOutpostCell } from './outposts';
import { climbGain, climbSpeed, driveSpeed, soilSeconds } from './rig';
import { hasRoom, maxFuel, type Game } from './state';
import { CELL, tileOf } from './tiles';
import { getCell, isSolid, openWay, setCell, type World } from './world';

const litersPerRow = (g: Game): number => (BURN.idle + BURN.thrust) / climbSpeed(g);

interface Speeds { readonly up: number; readonly gain: number; readonly across: number }
const speedsOf = (g: Game): Speeds => ({ up: climbSpeed(g), gain: climbGain(g), across: driveSpeed(g) });

/** Seconds that a climb of so many rows takes from a stop. In a short one, the rig never gets up to speed. */
function climbSeconds(rows: number, { up, gain }: Speeds): number {
  const full = up / gain;
  return rows < (up * full) / 2 ? Math.sqrt((2 * rows) / gain) : rows / up + full / 2;
}

/** The heaviest ore that this row can have. */
const heaviestAt = (row: number): number => ORES.findLastIndex(({ rows: [first, , last] }) => row >= first && row <= last);

/**
 * Liters that a way burns, by hand or with the Rocket. Ore on the way and what the Magnet pulls in make the rig heavier. Where
 * a line begins that fills the tank from there up to town, the way is over, but as many rows as it reaches still count. The line
 * of an outpost that the rig only passes may not fill enough, so it ends nothing.
 *
 * As a rule, this takes it that the Magnet finds the heaviest ore everywhere. In a shaft that it has emptied, that is more
 * than twice too much. But until the driver reacts, a rig falls on and pulls in more, and without this, the warning would come too
 * late for that. With `isExact`, only the ore that is there counts. Then the way is a launch, and its first spot is where the rig lands.
 */
function fuelAlong(g: Game, way: readonly Spot[], isLaunch: boolean, isExact = false): number {
  const cargo = [...g.cargo];
  const loaded: Game = { ...g, cargo };
  const line = lineOf(g);
  const [magnet, pulls] = [levelOf(g, 'magnet'), pullsPerSecond(g)];
  /** A copy of the map, because the Magnet finds each unit only once. */
  const world: World = { ...g.world, cells: g.world.cells.slice() };
  let speeds = speedsOf(loaded);
  let [x, y] = [Math.floor(g.rig.x), Math.floor(g.rig.y)];
  let [liters, pulled] = [0, 0];
  /** How many rows the rig has come since it last went sideways. */
  let run = 0;
  let isInShaft = true;

  const take = (ore: number, fromX: number, fromY: number): void => {
    if (!hasRoom(loaded)) return;
    setCell(world, fromX, fromY, CELL.soil);
    cargo[ore] = (cargo[ore] ?? 0) + 1;
    speeds = speedsOf(loaded);
  };
  /**
   * Pulls in one unit with the Magnet, and returns whether it found one. It swaps the cheapest ore in a full bay for a better one,
   * and never wants that back. Better ore is also heavier, so a job that wants cheap ore only makes the rig lighter than this.
   */
  const pullIn = (): boolean => {
    const find = isExact && magnet !== 0 ? bestOreFrom(world, magnet, x, y) : { x, y, ore: heaviestAt(y) };
    const cheapest = hasRoom(loaded) ? -1 : cargo.findIndex((units) => units > 0);
    if (!find || cheapest >= find.ore) return false;
    if (cheapest >= 0) cargo[cheapest] = (cargo[cheapest] ?? 0) - 1;
    take(find.ore, find.x, find.y);
    return true;
  };
  const pullAll = (): void => {
    while (pulled >= 1) pulled = pullIn() ? pulled - 1 : pulled % 1;
  };
  /** Burns the fuel for one cell, and returns how many seconds that takes. */
  const go = (down: number): number => {
    const isUpright = down !== 0;
    if (isLaunch) {
      const climb = down > 0 ? BURN.idle / RIG.terminalFall : (BURN.idle + BURN.thrust) / speeds.up;
      liters += isUpright ? climb : (BURN.idle + BURN.drive) / speeds.across;
      return 1 / (down > 0 ? RIG.terminalFall : launchSpeed(g));
    }
    if (isUpright && !isInShaft) { liters += TURN_BACK.bend; run = 0; }
    isInShaft = isUpright;
    const seconds = isUpright ? climbSeconds(run + 1, speeds) - climbSeconds(run, speeds) : 1 / speeds.across;
    run += 1;
    liters += seconds * (BURN.idle + (isUpright ? BURN.thrust : BURN.drive));
    return seconds;
  };

  for (const spot of way) {
    const [toX, toY] = [Math.floor(spot[0]), Math.floor(spot[1])];
    while (x !== toX || y !== toY) {
      const down = Math.sign(toY - y);
      pulled += pulls * go(down);
      if (down === 0) x += Math.sign(toX - x);
      else y += down;
      if (y < 0) return liters;
      if (line?.isToTown && line.fills(x + 0.5, y + 0.5)) return liters + line.tiles * litersPerRow(loaded);
      const tile = tileOf(getCell(world, x, y));
      if (tile.kind === 'ore') take(tile.index, x, y);
      pullAll();
    }
    if (isExact && spot === way[0]) {
      pulled += pulls * LAUNCH_WAIT;
      pullAll();
    }
  }
  return liters;
}

/** A rig that drops no more rows than this is about to stand again. */
const HOP = 4;

/** The same rig on the ground under it, or null if it stands already, or nearly. In the chamber of a boss, the ground is never far. */
function landed(g: Game): Game | null {
  const { rig, world } = g;
  if (rig.grounded || isInArena(g)) return null;
  const x = Math.floor(rig.x);
  let y = Math.floor(rig.y);
  while (!isSolid(world, x, y + 1)) y += 1;
  return g.flip.pull > 0 && y > rig.y + HOP ? { ...g, rig: { ...rig, y: y + 1 - RIG.halfHeight } } : null;
}

interface WayHome {
  readonly liters: number;
  /** What to say when the fuel is only just enough for it. */
  readonly news: FuelNews;
}

/**
 * The open way to the surface or to an outpost. One behind solid ground does not count. A Rocket that goes through ground does
 * not follow an open way to town. It launches from the ground, so for a rig in the air, the launch counts from down there. If the
 * open way from here takes less than that, this is for the way up by hand. During a launch, it is what is left after a stop.
 */
function wayHome(g: Game, slack = LAUNCH_SLACK): WayHome {
  const { rig, world } = g;
  const { x, y } = rig;
  if (y <= 0 || lineOf(g)?.fills(x, y)) return { liters: 0, news: 'turnBack' };
  const saved = 1 - perkValue(g.perks, 'fuel');
  const openFrom = (fromX: number, fromY: number): ReturnType<typeof openWay> =>
    openWay(world, Math.floor(fromX), Math.floor(fromY), (cx, cy) => isOutpostCell(g, cx, cy));
  const open = openFrom(x, y);
  // In an outpost, the way is empty.
  const isToTown = open === null || (open.at(-1)?.[1] ?? 0) < 0;
  const byHand = fuelAlong(g, open ?? [[x, -1]], false);
  const below = landed(g);
  const from = below ?? g;
  const through = wayThroughGround(from);
  /** What a launch burns that goes this way from where the rig lands. In the fall before it, the Magnet already pulls in ore. */
  const launchAlong = (way: readonly Spot[], isExact = false): number => fuelAlong(g, [[x, from.rig.y], ...way], true, isExact);
  const byRocket = through ? launchAlong(through) : Infinity;
  if (through && (!open || (isToTown && !below) || byRocket < byHand)) return { liters: byRocket * saved, news: 'launch' };
  if (!fliesToTown(g)) return { liters: byHand * saved, news: 'turnBack' };
  if (!isToTown) {
    // A line to town also fills the tank of a Rocket that flies past the outpost where it begins.
    return { liters: byHand * saved, news: !through && lineOf(g)?.isToTown ? 'turnBack' : 'outpost' };
  }
  if (!below || launchToTown(g)) return { liters: byHand * saved, news: 'turnBack' };
  // A driver who waits for the ground launches there. Through ground, that always takes more than flying up from here. Below tier 6,
  // a launch follows the open way. A long drop makes that longer, but the Rocket loses nothing in bends, so it can also take less.
  const wayBelow = through ?? openFrom(x, below.rig.y) ?? [];
  const fromBelow = through ? byRocket : launchAlong(wayBelow);
  // The rig falls no further than to the ground, however late the driver reacts. So the word also needs the count with the ore that is
  // really there. That count costs time, so it comes last.
  const hasToFlyUp = byHand < fromBelow && rig.fuel < fromBelow * saved * LAUNCH_SLACK && rig.fuel < launchAlong(wayBelow, true) * saved * slack;
  // With enough fuel for both, the word at tier 6 is to launch. From the ground, the fuel may be too low to fly up by hand.
  return { liters: byHand * saved, news: hasToFlyUp ? 'flyUp' : through ? 'launch' : 'turnBack' };
}

/** Liters that a good flight home takes. This searches the map, so do not call it in every step. */
export const fuelHome = (g: Game): number => wayHome(g).liters;

/** Liters that the rig must still have when the player hears to turn back. */
export function fuelToTurnBack(g: Game, way = fuelHome(g)): number {
  const deeper = litersPerRow(g) / soilSeconds(g, g.rig.y);
  const digOn = TURN_BACK.seconds * (BURN.idle + BURN.dig + deeper) * (1 - perkValue(g.perks, 'fuel'));
  // The rest of a turn burns a lot, and most drivers do not end one early. One without an end, they have to.
  const turned = isOwnTurn(g) ? (turnLeft(g).seconds ?? 0) * BURN.thrust * FLIP.fuel * (1 - perkValue(g.perks, 'fuel')) : 0;
  return way * TURN_BACK.slack + digOn + turned;
}

/**
 * What the player hears about the fuel. All but `low` come when it is only just enough.
 * - `launch`: turn back, and a launch makes it. From the ground, the way up by hand may not.
 * - `outpost`: it is enough for an outpost, and maybe not for a launch past it to town.
 * - `flyUp`: a launch from the ground below may not make it, so fly up by hand at once.
 * - `flyOn`: a launch to town is on, and after a stop it may not be enough.
 */
export type FuelNews = 'turnBack' | 'launch' | 'outpost' | 'flyUp' | 'flyOn' | 'low';

/**
 * A launch burns at most this many times its count, give or take a tenth of a liter. With the Magnet and many bends, it can be
 * up to 1.18 times, because the Rocket is slower there and the Magnet has more time. That is for a launch right after the landing. A
 * driver who stands among a lot of ore for 2 seconds first can burn 1.34 times the count.
 */
const LAUNCH_SLACK = 1.1;

/**
 * The same for a driver who has heard to fly up. From one look to the next, the count finds a unit of ore more or less, and with the
 * same number, the words would take turns many times in one fall.
 */
const FLY_UP_SLACK = 1.15;

/** Seconds that a driver may stand on the ground before a launch. The Magnet goes on pulling in ore meanwhile. */
const LAUNCH_WAIT = 2;

/** Liters that the rest of a launch to town takes, or Infinity if none is on. */
function launchHome(g: Game): number {
  const way = launchToTown(g);
  return way ? fuelAlong(g, way, true) * (1 - perkValue(g.perks, 'fuel')) : Infinity;
}

/** A rig that came less than this far between two looks only settles on the ground. */
const MOVES = 0.1;

/** Decides when the player hears about the fuel in one run. */
export class FuelWatch {
  private told: FuelNews | null = null;
  private way = 0;
  private at = { x: 0, y: 0 };
  /** Whether the way home got shorter when it last changed. At the first look, a rig that climbs counts too. */
  private homeward = false;

  /** What to say now, or null. This searches the map, so ask only a few times a second. */
  look(g: Game): FuelNews | null {
    const { way: before, at } = this;
    const { x, y } = g.rig;
    const { liters, news: back } = wayHome(g, this.told === 'flyUp' ? FLY_UP_SLACK : LAUNCH_SLACK);
    this.way = liters;
    this.at = { x, y };
    // Who heard not to stop hears nothing else until the launch is over. The start of one burns a bit more than its share, and that would
    // bring the opposite word a moment later.
    if (this.told === 'flyOn' && launchToTown(g)) return null;
    const isLaunch = back === 'launch';
    const moved = Math.hypot(x - at.x, y - at.y) > MOVES;
    if (before > 0 && isLaunch) {
      // Through ground, the way is as long from the next column, give or take some ore. So only a rig that goes up is on its way home.
      if (moved) this.homeward = y < at.y - MOVES;
    } else if (this.way !== before) this.homeward = before === 0 ? g.rig.thrusting : this.way < before;
    // If the fuel may just not last to town, a stop is good only for the way back to an outpost.
    if (g.rig.fuel >= launchHome(g) * (back === 'outpost' ? LAUNCH_SLACK : 1)) {
      // It flies away from an outpost that it has passed, and is on its way home all the same.
      this.homeward = true;
      if (g.rig.fuel < liters * TURN_BACK.slack) return (this.told = 'flyOn');
    }
    if (this.way > 0 && g.rig.fuel < fuelToTurnBack(g, this.way)) {
      // On the way home, the player already does what this asks for. Once told, only going on brings it back.
      const goesOn = isLaunch ? moved : this.way !== before;
      if (this.homeward || (this.told === back && !goesOn)) return null;
      // Above each ledge of an old shaft, a launch is as good as flying up. A driver who follows both words goes up and down until the tank is empty.
      if (this.told === 'flyUp' && isLaunch && !g.rig.grounded) return null;
      this.told = back;
      return back;
    }
    // Where the Pipeline fills the tank, it is not low for long.
    const news = g.rig.fuel / maxFuel(g) < LOW_FRACTION && !lineOf(g)?.fills(x, y) ? 'low' : null;
    if (news === this.told) return null;
    this.told = news;
    return news;
  }
}
