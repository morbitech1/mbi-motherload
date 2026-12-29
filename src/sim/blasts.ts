import type { BossState } from './arena';
import type { Game } from './state';

/**
 * Each charge does this share of what the one before would have done. A driver can bring ten of each kind. If they all
 * did full damage, they would beat a boss for a driver who ignores its signs.
 */
export const BLAST_FADE = 0.65;

/** What a charge does to this boss now, if it would do so much as the first one of the fight. */
export const fadedDamage = ({ blasts }: BossState, damage: number): number => damage * BLAST_FADE ** blasts;

/** A charge has hurt this boss. The second one of a fight is the first that did less, so the driver learns why. */
export function countBlast(g: Game, boss: BossState): void {
  boss.blasts += 1;
  if (boss.blasts === 2 && boss.mode === 'fighting') g.events.push({ kind: 'hitWasted', why: 'It braces harder after every charge' });
}
