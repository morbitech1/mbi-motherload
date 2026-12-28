import { FUSE_SECONDS, RIG } from '../config';
import { bossKind } from '../data/bosses';
import { CAP_DAMAGE } from '../data/items';
import { bellHealth, choirBlast, choirPlatforms, createChoir, outlinesAt, slamBell, stepChoir, wholeBells, type Choir } from './choir';
import { BRACE_SECONDS, CEILING, FLOOR, type BlastHit, type Platform } from './arena';
import { createKeeper, isEnraged, KEEPER, keeperBlast, keeperHealth, keeperPlatforms, shellAt, stepKeeper, type Keeper } from './keeper';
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

/** Where the rig can stand on the boss, or what it hits there while it slams. */
export function bossPlatforms(boss: Boss, isSlamming: boolean): readonly Platform[] {
  return boss.kind === 'keeper' ? keeperPlatforms(boss) : choirPlatforms(boss, isSlamming);
}

/** Where a charge lies on the boss at this column. That is also on a bell that hangs, where the rig cannot stand. */
export function chargePlatforms(boss: Boss, x: number): readonly Platform[] {
  return boss.kind === 'keeper' ? shellAt(boss, x) : outlinesAt(boss, x);
}

/** A charge falls this far while its fuse burns. */
const FUSE_FALL = (RIG.gravity * FUSE_SECONDS ** 2) / 2;

/**
 * The boss sees a charge coming that is set in this row, if the blast then hits something whose top is below the row
 * that this returns. So nobody can bomb a boss from where it cannot hit back.
 */
export function chargeLimit({ boss }: Game, y: number): number {
  const row = y + RIG.halfHeight + FUSE_FALL;
  // A bell can drop through the whole chamber before the blast. The Keeper only jumps, so where it is now counts.
  if (boss.kind === 'choir') return row;
  return boss.y - KEEPER.halfHeight <= row ? FLOOR : CEILING;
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

export function blastBoss(g: Game, x: number, y: number, radius: number, damage: number, seenBelow = FLOOR): void {
  const { boss } = g;
  if (boss.mode !== 'fighting' || boss.braced > 0) return;
  const hit: BlastHit | null = boss.kind === 'keeper' ? keeperBlast(g, boss, x, y, radius, damage) : choirBlast(g, boss, x, y, radius, damage);
  if (!hit) return;
  boss.braced = BRACE_SECONDS;
  if (hit.top > seenBelow) g.events.push({ kind: 'blastSeen' });
  else hit.strike();
}

/** What the weight of the rig does to the boss that it landed on. The top of what it hit is at this row. */
export function slamBoss(g: Game, row: number): void {
  const { boss, rig } = g;
  if (boss.mode !== 'fighting') return;
  g.events.push({ kind: 'bossSlammed', x: rig.x, y: row });
  if (boss.kind === 'choir') { slamBell(g, boss, row); return; }
  // To the Keeper, this is one more blast. It braces, so nobody can hammer it.
  if (boss.braced > 0) g.events.push({ kind: 'hitWasted', why: 'The Keeper is braced' });
  else blastBoss(g, rig.x, row, 1, CAP_DAMAGE);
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
