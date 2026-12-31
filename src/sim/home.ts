import { BURN, FLIP, LOW_FRACTION, TURN_BACK } from '../config';
import { perkValue } from '../data/perks';
import { isOwnTurn, turnLeft } from './flip';
import { isOutpostCell } from './outposts';
import { climbSpeed, driveSpeed, soilSeconds } from './rig';
import { maxFuel, type Game } from './state';
import { openWayCost } from './world';

const litersPerRow = (g: Game): number => (BURN.idle + BURN.thrust) / climbSpeed(g);

/**
 * Liters that a good flight takes along the open way to the surface or to an outpost. An outpost behind
 * solid ground does not count. This searches the map, so do not call it in every step.
 */
export function fuelHome(g: Game): number {
  const { x, y } = g.rig;
  if (y <= 0) return 0;
  const prices = { row: litersPerRow(g), across: (BURN.idle + BURN.drive) / driveSpeed(g), bend: TURN_BACK.bend };
  const open = openWayCost(g.world, Math.floor(x), Math.floor(y), (cx, cy) => isOutpostCell(g, cx, cy), prices);
  return (open ?? y * prices.row) * (1 - perkValue(g.perks, 'fuel'));
}

/** Liters that the rig must still have when the player hears to turn back. */
export function fuelToTurnBack(g: Game, way = fuelHome(g)): number {
  const deeper = litersPerRow(g) / soilSeconds(g, g.rig.y);
  const digOn = TURN_BACK.seconds * (BURN.idle + BURN.dig + deeper) * (1 - perkValue(g.perks, 'fuel'));
  // The rest of a turn burns a lot, and most drivers do not end one early. One without an end, they have to.
  const turned = isOwnTurn(g) ? (turnLeft(g).seconds ?? 0) * BURN.thrust * FLIP.fuel * (1 - perkValue(g.perks, 'fuel')) : 0;
  return way * TURN_BACK.slack + digOn + turned;
}

export type FuelNews = 'turnBack' | 'low';

/** Decides when the player hears about the fuel in one run. */
export class FuelWatch {
  private told: FuelNews | null = null;
  private way = 0;
  /** Whether the way home got shorter when it last changed. At the first look, a rig that climbs counts too. */
  private homeward = false;

  /** What to say now, or null. This searches the map, so ask only a few times a second. */
  look(g: Game): FuelNews | null {
    const before = this.way;
    this.way = fuelHome(g);
    if (this.way !== before) this.homeward = before === 0 ? g.rig.thrusting : this.way < before;
    if (this.way > 0 && g.rig.fuel < fuelToTurnBack(g, this.way)) {
      // On the way home, the player already does what this asks for. Once told, only going on brings it back.
      if (this.homeward || (this.told === 'turnBack' && this.way === before)) return null;
      this.told = 'turnBack';
      return this.told;
    }
    const news = g.rig.fuel / maxFuel(g) < LOW_FRACTION ? 'low' : null;
    if (news === this.told) return null;
    this.told = news;
    return news;
  }
}
