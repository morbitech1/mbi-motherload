import { PARTS } from '../data/parts';
import { partValue, type Game, type WreckCause } from '../sim/state';

const BEST = Math.max(...PARTS.cooling.tiers.map(({ value }) => value));
const percent = (v: number): string => `${Math.round(v * 100)}%`;

/** What the shield did when the driver lost the rig, and whether a better one would have helped. */
export function shieldText(g: Game, cause: WreckCause): string {
  const blocked = partValue(g, 'cooling');
  switch (cause) {
    case 'fuel': case 'fall': case 'gas': case 'scuttle': return '';
    case 'magma': return blocked < BEST ? ' A better shield cuts the damage.' : '';
    // Every other cause is a boss, and the shield works against that.
    default: return ` Your shield blocked ${percent(blocked)} of each hit${blocked < BEST ? `, and the best one blocks ${percent(BEST)}` : ''}.`;
  }
}
