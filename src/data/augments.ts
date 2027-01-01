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

/** What makes an augment one that the driver can choose. It stays open in every later run. */
export type Opening =
  | { readonly by: 'start' }
  /** On the page of the permanent upgrades. Echoes only open it, and never make it stronger. */
  | { readonly by: 'echoes'; readonly price: number }
  /** A win over this boss. */
  | { readonly by: 'boss'; readonly boss: BossKind };

/**
 * The six for echoes cost 5,000 in all. That is what one win over each boss at the first strength pays, so a driver who has
 * beaten all five has all 14 augments, unless the echoes went into permanent upgrades. Each win about pays for the next one.
 * A driver who buys the cheapest part first has found about 85 to 180 echoes when all parts have tier 5, so the first augment opens
 * about then, before the first win. Who buys the drill first has found 300 to 500, because the fifth drill cuts obsidian.
 */
export const OPENED_BY: Readonly<Record<AugmentId, Opening>> = {
  saw: { by: 'start' }, cut: { by: 'boss', boss: 'listener' },
  living: { by: 'echoes', price: 100 }, slam: { by: 'boss', boss: 'keeper' },
  rocket: { by: 'start' }, flip: { by: 'boss', boss: 'vise' },
  pipeline: { by: 'echoes', price: 550 }, freezer: { by: 'echoes', price: 1_300 },
  burst: { by: 'echoes', price: 250 }, ghost: { by: 'boss', boss: 'understudy' },
  magnet: { by: 'start' }, bottomless: { by: 'echoes', price: 1_950 },
  lens: { by: 'echoes', price: 850 }, pitch: { by: 'boss', boss: 'choir' },
};

/** The ones that echoes open, the cheapest first. */
export const FOR_ECHOES: readonly { readonly id: AugmentId; readonly price: number }[] = AUGMENT_IDS
  .flatMap((id) => { const opening = OPENED_BY[id]; return opening.by === 'echoes' ? [{ id, price: opening.price }] : []; })
  .sort((a, b) => a.price - b.price);

/** The augments that a win over this boss opens. */
export const openedByWin = (kind: BossKind): readonly AugmentId[] => AUGMENT_IDS.filter((id) => {
  const opening = OPENED_BY[id];
  return opening.by === 'boss' && opening.boss === kind;
});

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

/** The price of a change, as a share of what the tier of the part has cost. The first choice for a part is free, also if the driver has brought one for it. */
export const SWITCH_SHARE = 0.05;
