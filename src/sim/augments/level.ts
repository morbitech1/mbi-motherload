import { LENT_ON, levelAtTier, PART_OF, type AugmentId, type AugmentLevel } from '../../data/augments';
import { hasMove, type MoveId } from '../../data/moves';
import type { PartId } from '../../data/parts';
import type { Game } from '../state';
import type { AugmentStates } from './index';

/** The augments of a run. A run without them has the moves that bosses bring, as all runs had before. */
export interface Augments {
  /** What the driver has chosen for each part. It works from tier 3 of the part. */
  readonly fitted: Partial<Record<PartId, AugmentId>>;
  /** Came along from an earlier run. For as long as it is on its part, it works at any tier. */
  readonly brought: AugmentId | null;
  /** The ones that this driver can choose in this run. */
  readonly open: readonly AugmentId[];
  readonly states: AugmentStates;
}

/** How strong an augment is now. A boss changes nothing about that. Where a move needs another rule in a chamber, its own file says so. */
export function levelOf(g: Game, id: AugmentId): AugmentLevel {
  const { augments, upgrades, boss } = g;
  if (!augments) return 0;
  const part = PART_OF[id];
  const isFitted = augments.fitted[part] === id;
  const own = isFitted ? levelAtTier(upgrades[part]) : 0;
  const isGiven = LENT_ON[boss.kind].includes(id) || (isFitted && augments.brought === id);
  return own === 0 && isGiven ? 1 : own;
}

/** Whether the rig has this move: as an augment, or in a run without them, from a boss that has fallen. */
export const canMove = (g: Game, id: MoveId): boolean => (g.augments ? levelOf(g, id) > 0 : hasMove(g.bossesBeaten, id));

/** What an augment remembers. It asks for this itself, so the run has augments. */
export function stateOf<K extends AugmentId>(g: Game, id: K): AugmentStates[K] {
  if (!g.augments) throw new Error(`this run has no ${id}`);
  return g.augments.states[id];
}
