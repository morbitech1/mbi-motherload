import type { BossKind } from './bosses';
import type { PartId } from './parts';

/** Two for each part, in the order of the parts in the Works. The four moves that bosses bring keep their names from `MOVE_IDS`. Saves store these. */
export const AUGMENT_IDS = [
  'saw', 'cut', 'living', 'slam', 'rocket', 'flip', 'pipeline', 'freezer', 'burst', 'ghost', 'magnet', 'bottomless', 'lens', 'pitch',
] as const;
export type AugmentId = (typeof AUGMENT_IDS)[number];

/** The part that an augment goes on. A part has room for one. */
export const PART_OF = {
  saw: 'drill', cut: 'drill', living: 'hull', slam: 'hull', rocket: 'engine', flip: 'engine', pipeline: 'tank', freezer: 'tank',
  burst: 'cooling', ghost: 'cooling', magnet: 'bay', bottomless: 'bay', lens: 'lamp', pitch: 'lamp',
} as const satisfies Readonly<Record<AugmentId, PartId>>;

/** What each map lends for the whole run. It takes no room on its part. Without these, some bosses cannot fall: only Short cut gets the rig into the hinge of the Vise. */
export const LENT_ON: Readonly<Record<BossKind, readonly AugmentId[]>> = {
  keeper: [], choir: ['slam'], listener: ['pitch'], vise: ['cut'], understudy: ['flip', 'slam'],
};

/** How strong an augment is. At 0 the rig does not have it. */
export type AugmentLevel = 0 | 1 | 2 | 3;
export type ActiveLevel = Exclude<AugmentLevel, 0>;

/** The tiers of a part that make its augment stronger, counted from 0. The tiers between them only raise the number of the part. */
export const LEVEL_TIERS = [2, 4, 5] as const;

/** A shield of tier 7 is no stronger here than one of tier 6. */
export function levelAtTier(tier: number): AugmentLevel {
  const [first, second, third] = LEVEL_TIERS;
  return tier >= third ? 3 : tier >= second ? 2 : tier >= first ? 1 : 0;
}

/** The price of a change, as a share of what the tier of the part has cost. The first choice for a part is free. */
export const SWITCH_SHARE = 0.05;
