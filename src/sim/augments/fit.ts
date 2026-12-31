import { levelAtTier, PART_OF, SWITCH_SHARE, type AugmentId } from '../../data/augments';
import { PARTS } from '../../data/parts';
import { pick } from '../../util';
import type { Game } from '../state';
import { rulesOf } from './index';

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

/** Null in a run without augments. */
export function offerOf({ augments, upgrades }: Game, id: AugmentId): Offer | null {
  if (!augments) return null;
  const part = PART_OF[id];
  const old = augments.fitted[part];
  if (old === id) return { kind: 'fitted' };
  if (rulesOf(id).built === 0) return { kind: 'unbuilt' };
  if (!augments.open.includes(id)) return { kind: 'closed' };
  const tier = upgrades[part];
  if (levelAtTier(tier) === 0) return { kind: 'early' };
  return { kind: 'sale', price: old ? Math.round(pick(PARTS[part].tiers, tier).price * SWITCH_SHARE) : 0 };
}

/** Puts an augment on its part, in place of the one that was there. */
export function fitAugment(g: Game, id: AugmentId): boolean {
  const offer = offerOf(g, id);
  if (!g.augments || offer?.kind !== 'sale' || g.cash < offer.price) return false;
  g.cash -= offer.price;
  g.augments.fitted[PART_OF[id]] = id;
  return true;
}
