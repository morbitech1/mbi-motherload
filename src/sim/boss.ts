import { bossKind } from '../data/bosses';
import { bellBody, bellHealth, blastChoir, choirPlatforms, createChoir, stepChoir, wholeBells, type Choir } from './choir';
import type { Platform } from './arena';
import { blastKeeper, createKeeper, isEnraged, keeperHealth, keeperPlatforms, stepKeeper, type Keeper } from './keeper';
import type { Game } from './state';

export type Boss = Keeper | Choir;

export function createBoss(number: number): Boss {
  const kind = bossKind(number);
  switch (kind) {
    case 'keeper': return createKeeper(number);
    case 'choir': return createChoir(number);
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/** Where the rig can stand on the boss. */
export function bossPlatforms(boss: Boss): readonly Platform[] {
  return boss.kind === 'keeper' ? keeperPlatforms(boss) : choirPlatforms(boss);
}

/** Where a charge can lie on the boss. That is also on a bell that hangs, where the rig cannot stand. */
export function chargePlatforms(boss: Boss): readonly Platform[] {
  return boss.kind === 'keeper' ? keeperPlatforms(boss) : wholeBells(boss).map(bellBody);
}

/** Whether the rig stands on a boss that its drill hurts. */
export const canDrillBoss = (g: Game): boolean => g.rig.onBoss && g.boss.mode === 'fighting';

/** What is left of the boss, as shares from 0 to 1. A boss of several parts has one for each. */
export function bossHealth(g: Game): readonly number[] {
  const { boss, bossNumber } = g;
  return boss.kind === 'keeper' ? [boss.hp / keeperHealth(bossNumber)] : boss.bells.map((bell) => bell.hp / bellHealth(bossNumber));
}

/** Whether the fight is about half won. A message says what changes then. */
export function isHalfBeaten(g: Game): boolean {
  const { boss } = g;
  return boss.kind === 'keeper' ? isEnraged(g, boss) : wholeBells(boss).length < boss.bells.length;
}

/** Whether a charge set now would do nothing to the boss. Its health bar is gray then. */
export const wouldWasteCharge = (g: Game): boolean =>
  g.boss.mode === 'fighting' && (g.boss.braced > 0 || g.charges.length > 0);

export function blastBoss(g: Game, x: number, y: number, radius: number, damage: number): void {
  const { boss } = g;
  if (boss.mode !== 'fighting') return;
  if (boss.kind === 'keeper') blastKeeper(g, boss, x, y, radius, damage);
  else blastChoir(g, boss, x, y, radius, damage);
}

export function stepBoss(g: Game, drilling: boolean, dt: number): void {
  const { boss, rig } = g;
  rig.mercy = Math.max(0, rig.mercy - dt);
  boss.hurtFlash = Math.max(0, boss.hurtFlash - dt);
  boss.braced = Math.max(0, boss.braced - dt);
  if (boss.mode === 'fallen') return;
  if (boss.kind === 'keeper') stepKeeper(g, boss, drilling, dt);
  else stepChoir(g, boss, drilling, dt);
}
