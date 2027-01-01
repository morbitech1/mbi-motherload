import { BURN, FLIP, LOW_FRACTION, TURN_BACK } from '../config';
import { perkValue } from '../data/perks';
import { lineReach } from './augments/pipeline';
import { wayThroughGround, type Spot } from './augments/rocket';
import { isOwnTurn, turnLeft } from './flip';
import { isOutpostCell } from './outposts';
import { climbSpeed, driveSpeed, soilSeconds } from './rig';
import { hasRoom, maxFuel, type Game } from './state';
import { tileOf } from './tiles';
import { getCell, openWayCost } from './world';

const litersPerRow = (g: Game): number => (BURN.idle + BURN.thrust) / climbSpeed(g);
const litersAcross = (g: Game): number => (BURN.idle + BURN.drive) / driveSpeed(g);

/** Whether the tank fills in this cell. */
type Fills = (x: number, y: number) => boolean;

/** Rows straight up to the surface, or to the first one where the tank fills and the ones to spare. */
function rowsUp({ rig }: Game, fills: Fills): number {
  for (let row = Math.floor(rig.y); row > 0; row--) if (fills(Math.floor(rig.x), row)) return rig.y - row + TURN_BACK.line;
  return rig.y;
}

/**
 * Liters that the Rocket burns on a way through ground, to the surface or to where the tank fills, with the rows to spare.
 * It takes the ore on that way along, so it gets heavier.
 */
function fuelThroughGround(g: Game, way: readonly Spot[], fills: Fills): number {
  const cargo = [...g.cargo];
  const loaded: Game = { ...g, cargo };
  let [x, y] = [Math.floor(g.rig.x), Math.floor(g.rig.y)];
  let [row, across] = [litersPerRow(loaded), litersAcross(loaded)];
  let liters = 0;
  for (const spot of way) {
    const [toX, toY] = [Math.floor(spot[0]), Math.floor(spot[1])];
    while (x !== toX || y !== toY) {
      liters += y === toY ? across : row;
      if (y === toY) x += Math.sign(toX - x);
      else y -= 1;
      if (y < 0) return liters;
      if (fills(x, y)) return liters + TURN_BACK.line * row;
      const tile = tileOf(getCell(g.world, x, y));
      if (tile.kind !== 'ore' || !hasRoom(loaded)) continue;
      cargo[tile.index] = (cargo[tile.index] ?? 0) + 1;
      [row, across] = [litersPerRow(loaded), litersAcross(loaded)];
    }
  }
  return liters;
}

interface WayHome {
  readonly liters: number;
  /** It is the way of a Rocket through ground. Without a launch, the same fuel may not be enough. */
  readonly isLaunch: boolean;
}

/**
 * The open way to the surface or to an outpost, as far as the Pipeline does not fill the tank there. An outpost behind solid
 * ground does not count. A Rocket that goes through ground does not follow the open way to town.
 */
function wayHome(g: Game): WayHome {
  const { x, y } = g.rig;
  const inLine = lineReach(g);
  if (y <= 0 || inLine(x, y)) return { liters: 0, isLaunch: false };
  const fills: Fills = (cx, cy) => inLine(cx + 0.5, cy + 0.5);
  const row = litersPerRow(g);
  const prices = { row, across: litersAcross(g), bend: TURN_BACK.bend, isPaid: fills, rest: TURN_BACK.line * row };
  const saved = 1 - perkValue(g.perks, 'fuel');
  const end = { isTown: true };
  const open = openWayCost(g.world, Math.floor(x), Math.floor(y), (cx, cy) => {
    if (!isOutpostCell(g, cx, cy)) return false;
    end.isTown = false;
    return true;
  }, prices);
  const way = wayThroughGround(g);
  if (!way) return { liters: (open ?? rowsUp(g, fills) * row) * saved, isLaunch: false };
  const byRocket = fuelThroughGround(g, way, fills);
  const isLaunch = end.isTown || open === null || byRocket < open;
  return { liters: (isLaunch ? byRocket : open) * saved, isLaunch };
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

/** `launch` says to turn back too, and that the fuel is only sure to be enough with the Rocket. */
export type FuelNews = 'turnBack' | 'launch' | 'low';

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
    const { liters, isLaunch } = wayHome(g);
    this.way = liters;
    this.at = { x, y };
    if (before > 0 && isLaunch) {
      // Through ground, the way is as long from the next column, give or take some ore. So only a rig that goes up is on its way home.
      if (Math.hypot(x - at.x, y - at.y) > MOVES) this.homeward = y < at.y - MOVES;
    } else if (this.way !== before) this.homeward = before === 0 ? g.rig.thrusting : this.way < before;
    if (this.way > 0 && g.rig.fuel < fuelToTurnBack(g, this.way)) {
      // On the way home, the player already does what this asks for. Once told, only going on brings it back.
      const news = isLaunch ? 'launch' : 'turnBack';
      if (this.homeward || (this.told === news && this.way === before)) return null;
      this.told = news;
      return news;
    }
    // Where the Pipeline fills the tank, it is not low for long.
    const news = g.rig.fuel / maxFuel(g) < LOW_FRACTION && !lineReach(g)(x, y) ? 'low' : null;
    if (news === this.told) return null;
    this.told = news;
    return news;
  }
}
