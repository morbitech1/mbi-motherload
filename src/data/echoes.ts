import { WORLD } from '../config';
import { PARTS } from './parts';
import { ROCKS } from './rocks';

/** Echoes are crystals that only a drill can collect. They pay for upgrades that outlast a run. */
export const ECHO = {
  /** A new rig runs dry before it gets here. With every permanent upgrade, it runs dry about here, so scuttling new rigs earns next to nothing. */
  firstRow: 100,
  /** The last rows stay plain ground, like in every world. */
  lastRow: WORLD.soilRows - 3,
  /** Share of plain ground that holds one. */
  share: 0.014,
  /**
   * What a crystal gives, by how many kinds of rock occur at its depth that the drill can cut. A last
   * dive finds about as many crystals after 20 minutes as after two hours, so the value has to grow
   * faster than the time it takes to pay for the next drill. If not, many short runs beat one long run.
   */
  worth: [1, 1, 3, 18, 60],
} as const;

/** A driver can dive deep right away with a bay full of fuel cans, so depth alone earns little. It takes the drill as well. */
export const echoesAt = (row: number, drill: number): number =>
  ECHO.worth[ROCKS.filter((rock) => rock.firstRow <= row && rock.minDrill <= drill).length] ?? 1;

export interface BetterEchoes { readonly drill: number; readonly amount: number }

/** The next drill that gets more out of a crystal in this row, or null if none does. */
export function betterEchoes(row: number, drill: number): BetterEchoes | null {
  for (let next = drill + 1; next < PARTS.drill.tiers.length; next++) {
    if (echoesAt(row, next) > echoesAt(row, drill)) return { drill: next, amount: echoesAt(row, next) };
  }
  return null;
}
