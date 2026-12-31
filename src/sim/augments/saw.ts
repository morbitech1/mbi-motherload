import type { ActiveLevel } from '../../data/augments';
import { finishDig } from '../rig';
import type { Game } from '../state';
import { isDiggable, tileOf } from '../tiles';
import { getCell } from '../world';
import { NO_STATE, type AugmentRules, type Dig } from './rules';

/** How many tiles wide each level cuts, with the one that the drill takes out. */
const WIDTHS = { 1: 2, 2: 3, 3: 5 } as const satisfies Readonly<Record<ActiveLevel, number>>;

/** The tiles that it has cut beside the one that the drill took out. */
export interface SawCue { readonly tiles: readonly (readonly [x: number, y: number])[] }
export type SawState = null;

/**
 * The ways in which the blade goes from the tile that the drill takes out, and how many tiles far. A tunnel only gets higher,
 * or the rig would lose the ground under it. A shaft gets wider on both sides, or in front of the rig if the blade has only one tile more.
 */
export function reachOf({ rig: { facing }, flip: { pull } }: Pick<Game, 'rig' | 'flip'>, level: ActiveLevel, dir: Dig['dir']): readonly { readonly dx: number; readonly dy: number; readonly far: number }[] {
  const more = WIDTHS[level] - 1;
  if (dir === 'left' || dir === 'right') return [{ dx: 0, dy: -pull, far: more }];
  return level === 1 ? [{ dx: facing, dy: 0, far: more }] : [{ dx: -1, dy: 0, far: more / 2 }, { dx: 1, dy: 0, far: more / 2 }];
}

/** Takes no time and no fuel of its own. */
function cut(g: Game, level: ActiveLevel, { dir, tx, ty }: Dig): void {
  const tiles: [number, number][] = [];
  for (const { dx, dy, far } of reachOf(g, level, dir)) {
    for (let i = 1; i <= far; i++) {
      const [x, y] = [tx + dx * i, ty + dy * i];
      const tile = tileOf(getCell(g.world, x, y));
      if (tile.kind === 'empty') continue;
      // It stops before heat, so a driver who digs around it is safe.
      if (tile.kind === 'magma' || tile.kind === 'gas' || !isDiggable(tile, g.upgrades.drill)) break;
      // Ore that no longer fits in the bay goes too, as it does below the drill. Else it would stay behind in the shaft.
      finishDig(g, x, y, true);
      tiles.push([x, y]);
    }
  }
  if (tiles.length > 0) g.events.push({ kind: 'augment', id: 'saw', cue: { tiles } });
}

export const SAW_RULES: AugmentRules<SawState> = {
  ...NO_STATE,
  name: 'Saw',
  blurb: 'A blade on the drill cuts more ground with every dig. It stops before magma, gas, and rock that is too hard.',
  levels: ['Cuts 2 tiles wide', 'Cuts 3 tiles wide', 'Cuts 5 tiles wide'],
  built: 3,
  dug: cut,
};
