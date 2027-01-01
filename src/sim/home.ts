import { BURN, FLIP, LOW_FRACTION, TURN_BACK } from '../config';
import { ORES } from '../data/ores';
import { perkValue } from '../data/perks';
import { pullsPerSecond } from './augments/magnet';
import { lineOf, type Line } from './augments/pipeline';
import { fliesToTown, isOnFlightToTown, ROCKET, wayThroughGround, type Spot } from './augments/rocket';
import { isOwnTurn, turnLeft } from './flip';
import { isOutpostCell } from './outposts';
import { climbSpeed, driveSpeed, soilSeconds } from './rig';
import { hasRoom, maxFuel, type Game } from './state';
import { tileOf } from './tiles';
import { getCell, openWayCost } from './world';

const litersPerRow = (g: Game): number => (BURN.idle + BURN.thrust) / climbSpeed(g);
const litersAcross = (g: Game): number => (BURN.idle + BURN.drive) / driveSpeed(g);

const fillsIn = (line: Line, x: number, y: number): boolean => line.fills(x + 0.5, y + 0.5);

/** Rows straight up to the surface, or to where the line fills the tank and then as many as that reaches. */
function rowsUp({ rig }: Game, line: Line | null): number {
  for (let row = Math.floor(rig.y); line && row > 0; row--) if (fillsIn(line, Math.floor(rig.x), row)) return rig.y - row + line.tiles;
  return rig.y;
}

/** The heaviest ore that this row can have. */
const heaviestAt = (row: number): number => ORES.findLastIndex(({ rows: [first, , last] }) => row >= first && row <= last);

/** Liters that the Rocket burns on its way to town through ground. The ore on that way and what the Magnet pulls in make it heavier. */
function fuelThroughGround(g: Game, way: readonly Spot[], line: Line | null): number {
  const cargo = [...g.cargo];
  const loaded: Game = { ...g, cargo };
  const pullsPerRow = pullsPerSecond(g) / ROCKET.most[3];
  let pulls = 0;
  let [x, y] = [Math.floor(g.rig.x), Math.floor(g.rig.y)];
  let [row, across] = [litersPerRow(loaded), litersAcross(loaded)];
  let liters = 0;
  const take = (ore: number): void => {
    if (ore < 0 || !hasRoom(loaded)) return;
    cargo[ore] = (cargo[ore] ?? 0) + 1;
    [row, across] = [litersPerRow(loaded), litersAcross(loaded)];
  };
  for (const spot of way) {
    const [toX, toY] = [Math.floor(spot[0]), Math.floor(spot[1])];
    while (x !== toX || y !== toY) {
      liters += y === toY ? across : row;
      if (y === toY) x += Math.sign(toX - x);
      else y -= 1;
      if (y < 0) return liters;
      if (line && fillsIn(line, x, y)) return liters + line.tiles * row;
      const tile = tileOf(getCell(g.world, x, y));
      if (tile.kind === 'ore') take(tile.index);
      for (pulls += pullsPerRow; pulls >= 1; pulls -= 1) take(heaviestAt(y));
    }
  }
  return liters;
}

interface WayHome {
  readonly liters: number;
  /** What to say when the fuel is only just enough for it. */
  readonly news: FuelNews;
  /** The Rocket flies to town now, and the fuel is enough for the rest of that. */
  readonly isFlown: boolean;
}

/** A launch burns at most this many times its count, give or take a tenth of a liter. */
const LAUNCH_SLACK = 1.1;

/**
 * The open way to the surface or to an outpost. One behind solid ground does not count. A Rocket that goes through ground
 * does not follow an open way to town. Where a line begins that fills the tank from there up to town, the way is over, but as
 * many rows as it reaches still count. The line of an outpost that the rig only passes may not fill enough, so it ends nothing.
 */
function wayHome(g: Game): WayHome {
  const { x, y } = g.rig;
  const ownLine = lineOf(g);
  if (y <= 0 || ownLine?.fills(x, y)) return { liters: 0, news: 'turnBack', isFlown: false };
  const line = ownLine?.isToTown ? ownLine : null;
  const row = litersPerRow(g);
  const prices = {
    row, across: litersAcross(g), bend: TURN_BACK.bend,
    isPaid: (cx: number, cy: number) => line !== null && fillsIn(line, cx, cy), rest: (line?.tiles ?? 0) * row,
  };
  const saved = 1 - perkValue(g.perks, 'fuel');
  const end = { isTown: true };
  const open = openWayCost(g.world, Math.floor(x), Math.floor(y), (cx, cy) => {
    if (!isOutpostCell(g, cx, cy)) return false;
    end.isTown = false;
    return true;
  }, prices);
  const byHand = open ?? rowsUp(g, line) * row;
  const way = wayThroughGround(g);
  const byRocket = way ? fuelThroughGround(g, way, line) : Infinity;
  const toTown = (): number => (way ? byRocket : openWayCost(g.world, Math.floor(x), Math.floor(y), () => false, prices) ?? Infinity);
  const isFlown = isOnFlightToTown(g) && g.rig.fuel >= toTown() * saved * LAUNCH_SLACK;
  if (way && (end.isTown || byRocket < byHand)) return { liters: byRocket * saved, news: 'launch', isFlown };
  return { liters: byHand * saved, news: !end.isTown && fliesToTown(g) ? 'outpost' : 'turnBack', isFlown };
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
 * `launch` says to turn back too, and that the fuel is only sure to be enough with the Rocket. `outpost` says that it is
 * enough for an outpost, and maybe not for a launch past it to town.
 */
export type FuelNews = 'turnBack' | 'launch' | 'outpost' | 'low';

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
    const { liters, news: back, isFlown } = wayHome(g);
    this.way = liters;
    this.at = { x, y };
    const isLaunch = back === 'launch';
    const moved = Math.hypot(x - at.x, y - at.y) > MOVES;
    if (before > 0 && isLaunch) {
      // Through ground, the way is as long from the next column, give or take some ore. So only a rig that goes up is on its way home.
      if (moved) this.homeward = y < at.y - MOVES;
    } else if (this.way !== before) this.homeward = before === 0 ? g.rig.thrusting : this.way < before;
    // A launch to town flies away from the outpost that it has passed.
    if (isFlown) this.homeward = true;
    if (this.way > 0 && g.rig.fuel < fuelToTurnBack(g, this.way)) {
      // On the way home, the player already does what this asks for. Once told, only going on brings it back.
      const goesOn = isLaunch ? moved : this.way !== before;
      if (this.homeward || (this.told === back && !goesOn)) return null;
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
