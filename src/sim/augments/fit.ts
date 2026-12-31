import { AUGMENT_IDS, LENT_ON, levelAtTier, PART_OF, SWITCH_SHARE, type AugmentId } from '../../data/augments';
import { PARTS, type PartId } from '../../data/parts';
import { pick } from '../../util';
import type { Game } from '../state';
import { rulesOf } from './index';
import type { Augments } from './level';

/** What the Works says about an augment. */
export type Offer =
  | { readonly kind: 'fitted' }
  /** This version of the game does not have it yet. */
  | { readonly kind: 'unbuilt' }
  /** The driver has not opened it. */
  | { readonly kind: 'closed' }
  /** Its part is not good enough. */
  | { readonly kind: 'early' }
  | { readonly kind: 'sale'; readonly price: number };

/** Whether the driver has still to choose for this part. The one that came along is on its part without a choice there. */
const isUnchosen = ({ fitted, brought }: Augments, part: PartId): boolean => fitted[part] === undefined || fitted[part] === brought;

/** Null in a run without augments. */
export function offerOf({ augments, upgrades }: Game, id: AugmentId): Offer | null {
  if (!augments) return null;
  const part = PART_OF[id];
  if (augments.fitted[part] === id) return { kind: 'fitted' };
  if (rulesOf(id).built === 0) return { kind: 'unbuilt' };
  if (!augments.open.includes(id)) return { kind: 'closed' };
  const tier = upgrades[part];
  if (levelAtTier(tier) === 0) return { kind: 'early' };
  return { kind: 'sale', price: isUnchosen(augments, part) ? 0 : Math.round(pick(PARTS[part].tiers, tier).price * SWITCH_SHARE) };
}

/** Puts an augment on its part, in place of the one that was there. */
export function fitAugment(g: Game, id: AugmentId): boolean {
  const offer = offerOf(g, id);
  if (!g.augments || offer?.kind !== 'sale' || g.cash < offer.price) return false;
  const part = PART_OF[id];
  // From here on, every switch on this part costs something, also the way back to the one that came along. That one loses
  // nothing: a driver can only choose at a tier where it is as strong on its own.
  if (g.augments.fitted[part] === g.augments.brought) g.augments = { ...g.augments, brought: null };
  g.cash -= offer.price;
  g.augments.fitted[part] = id;
  return true;
}

/** Whether a choice makes this one stronger than the rig has it without. The map can lend it, and that is as strong as at tier 3. */
export const isWorthChoosing = (g: Game, id: AugmentId): boolean =>
  offerOf(g, id)?.kind === 'sale' && levelAtTier(g.upgrades[PART_OF[id]]) > (LENT_ON[g.boss.kind].includes(id) ? 1 : 0);

/** Whether a part has no augment, although a free choice would bring the driver something. */
export const hasFreeChoice = (g: Game, part: PartId): boolean =>
  g.augments !== null && g.augments.fitted[part] === undefined && AUGMENT_IDS.some((id) => PART_OF[id] === part && isWorthChoosing(g, id));
