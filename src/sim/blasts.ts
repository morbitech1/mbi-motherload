import { BREACH_DAMAGE } from '../data/items';
import type { BossState } from './arena';
import type { Game } from './state';

/**
 * After a breaching charge, the next charge does this share of what it would have done. A driver can bring ten of each
 * kind. If they all did full damage, they would beat a boss for a driver who ignores its signs.
 */
export const BLAST_FADE = 0.65;

/**
 * What a charge does to this boss now, if it would do so much as the first one of the fight. A blast cap costs the next
 * ones less than a breaching charge does. So a driver who starts with the caps does not waste the rest.
 */
export const fadedDamage = ({ blasted }: BossState, damage: number): number => damage * BLAST_FADE ** (blasted / BREACH_DAMAGE);

/** A charge has hurt this boss. `damage` is what it would have done as the first one of the fight. */
export function countBlast(g: Game, boss: BossState, damage: number): void {
  // Said once in a fight, while the driver can still choose when to set the next one.
  if (boss.blasted === 0 && boss.mode === 'fighting') g.events.push({ kind: 'firstBlast' });
  boss.blasted += damage;
}
