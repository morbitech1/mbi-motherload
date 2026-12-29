import { PARTS } from '../data/parts';
import { partValue, type Game, type WreckCause } from '../sim/state';

/** Every other cause is a boss, and the shield works against that. */
const NO_BOSS: ReadonlySet<WreckCause> = new Set(['fuel', 'fall', 'magma', 'gas', 'scuttle']);

/** What the shield did in a fight that the driver lost. */
export function shieldText(g: Game, cause: WreckCause): string {
  if (NO_BOSS.has(cause)) return '';
  const best = Math.max(...PARTS.cooling.tiers.map(({ value }) => value));
  const blocked = partValue(g, 'cooling');
  const percent = (v: number): string => `${Math.round(v * 100)}%`;
  return ` Your shield blocked ${percent(blocked)} of each hit${blocked < best ? `, and the best one blocks ${percent(best)}` : ''}.`;
}
