import { FUSE_SECONDS, RIG } from '../config';
import { bossKind, bossName } from '../data/bosses';
import { CAP_DAMAGE } from '../data/items';
import { bellBody, bellHealth, choirBlast, choirDangers, choirPlatforms, createChoir, outlinesAt, slamBell, stepChoir, wholeBells, type Choir } from './choir';
import { BRACE_SECONDS, CEILING, FLOOR, isInArena, type BlastHit, type Body, type Danger, type Mouth, type Platform } from './arena';
import { countBlast, fadedDamage } from './blasts';
import { createKeeper, isEnraged, KEEPER, keeperBlast, keeperBody, keeperDangers, keeperHealth, keeperPlatforms, shellAt, stepKeeper, type Keeper } from './keeper';
import { createListener, hear, isBait, isFrantic, listenerBlast, listenerBody, listenerDangers, listenerHealth, listenerPlatforms, mouthAt, stepListener, type Listener, type Noise } from './listener';
import type { Charge, DigDirection, Game, Pull } from './state';
import { createUnderstudy, isHalved, isLying, isMine, stepUnderstudy, understudyBlast, understudyBody, understudyDangers, understudyHealth, understudyPlatforms, type Understudy } from './understudy';
import { chargeVise, createVise, isAtHinge, jawHealth, stepVise, viseBlast, viseDangers, visePlatforms, isWorn, wholeSides, type Vise } from './vise';

export type Boss = Keeper | Choir | Listener | Vise | Understudy;

export function createBoss(number: number, kinds?: number): Boss {
  const kind = bossKind(number, kinds);
  switch (kind) {
    case 'keeper': return createKeeper(number, kinds);
    case 'choir': return createChoir(number, kinds);
    case 'listener': return createListener(number, kinds);
    case 'vise': return createVise(number, kinds);
    case 'understudy': return createUnderstudy(number, kinds);
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/** Where the rig can stand on the boss, or what it hits there while it slams. Only the rooms in the jaws of the Vise and the Understudy hold one that falls up. */
export function bossPlatforms(boss: Boss, isSlamming: boolean, pull: Pull): readonly Platform[] {
  if (boss.kind === 'vise') return visePlatforms(boss, pull);
  if (boss.kind === 'understudy') return understudyPlatforms(boss, pull);
  if (pull < 0) return [];
  switch (boss.kind) {
    case 'keeper': return keeperPlatforms(boss);
    case 'choir': return choirPlatforms(boss, isSlamming);
    case 'listener': return listenerPlatforms(boss, isSlamming);
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** The open throat of the boss that is next to the rig, or null. Only the Listener has one. */
export const bossMouth = ({ boss, rig, world }: Game): Mouth | null => (boss.kind === 'listener' ? mouthAt(world, boss, rig.x, rig.y + RIG.halfHeight) : null);

/** Where a charge lies on the boss at this column. That is also on a bell that hangs, where the rig cannot stand. */
export function chargePlatforms(boss: Boss, x: number, pull: Pull): readonly Platform[] {
  if (boss.kind === 'vise') return visePlatforms(boss, pull);
  if (boss.kind === 'understudy') return understudyPlatforms(boss, pull);
  if (pull < 0) return [];
  switch (boss.kind) {
    case 'keeper': return shellAt(boss, x);
    case 'choir': return outlinesAt(boss, x);
    case 'listener': return listenerPlatforms(boss, false);
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** A charge falls this far while its fuse burns. */
const FUSE_FALL = (RIG.gravity * FUSE_SECONDS ** 2) / 2;

/**
 * The boss sees a charge coming that is set in this row, if the blast then hits something whose top is below the row
 * that this returns. So nobody can bomb a boss from where it cannot hit back.
 */
export function chargeLimit(g: Game, y: number): number {
  const { boss } = g;
  const row = y + RIG.halfHeight + FUSE_FALL;
  switch (boss.kind) {
    // It only jumps, so where it is now counts.
    case 'keeper': return boss.y - KEEPER.halfHeight <= row ? FLOOR : CEILING;
    // A bell can drop through the whole chamber before the blast.
    case 'choir': return row;
    // It can come up anywhere. It is blind, but it hears a charge that falls for long, and one from the shaft above.
    case 'listener': return boss.mode === 'fighting' && !isInArena(g) ? CEILING : row;
    // Only a rig that broke into a jaw can set a charge at its hinge.
    case 'vise': return FLOOR;
    // It lies on its back only after a driver knocked it over.
    case 'understudy': return FLOOR;
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** Something in the chamber was loud, at this place and with the ground at this row. It began `since` seconds ago. Only the Listener cares. */
export function makeNoise(g: Game, what: Noise, x: number, row: number, since = 0): void {
  if (g.boss.kind === 'listener') hear(g, g.boss, what, x, row, since);
}

/** Whether a rig in the middle of a charge would run into one of these with its next bit of way. It gets away from one that it is in already. */
const runsInto = (bodies: readonly Body[], x: number, y: number, dir: -1 | 1): boolean =>
  bodies.some(({ left, right, top, bottom }) => ((left + right) / 2 - x) * dir > 0
    && x + RIG.halfWidth > left && x - RIG.halfWidth < right && y + RIG.halfHeight > top + 0.01 && y - RIG.halfHeight < bottom - 0.01);

/**
 * What a charging rig meets on the boss, asked before each bit of its way. x and y are where its middle would be then.
 * `stop` ends the charge where the rig is, and says why. After `through`, the rig goes on, whatever the ground there is.
 * A boss can also put the rig somewhere else, and that ends the charge too.
 */
export function chargeBoss(g: Game, x: number, y: number, dir: -1 | 1): 'stop' | 'through' | null {
  const { boss } = g;
  if (boss.mode !== 'fighting') return null;
  const stopAt = (bodies: readonly Body[], what: string): 'stop' | null => {
    if (!runsInto(bodies, x, y, dir)) return null;
    g.events.push({ kind: 'cutStopped', why: `${what} does not give way` });
    return 'stop';
  };
  switch (boss.kind) {
    case 'keeper': return stopAt([keeperBody(boss)], 'The Keeper');
    case 'choir': return stopAt(wholeBells(boss).map(bellBody), 'The bell');
    case 'listener': return stopAt(listenerBody(boss), 'The Listener');
    case 'vise': return chargeVise(g, boss, x, y, dir);
    case 'understudy': return stopAt([understudyBody(boss)], 'The Understudy');
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** Whether the boss is on its way to swallow this charge, or will land on it. Its fuse waits for that. */
export const isBossBait = ({ boss }: Game, charge: Charge): boolean =>
  (boss.kind === 'listener' && isBait(boss, charge)) || (boss.kind === 'understudy' && isMine(boss, charge));

/** While the Understudy fights, the floor and the ceiling of the chamber are one pane of glass each. Nothing breaks them, and a fall onto them does not hurt. */
export const hasGlass = ({ boss }: Game): boolean => boss.kind === 'understudy' && boss.mode === 'fighting';
/** Whether the rig is in a chamber like that. In the shaft above it, everything is as usual. */
export const isOverGlass = (g: Game): boolean => hasGlass(g) && isInArena(g);

function dangersOf(g: Game): readonly Danger[] {
  const { boss } = g;
  switch (boss.kind) {
    case 'keeper': return keeperDangers(g, boss);
    case 'choir': return choirDangers(g, boss);
    case 'listener': return listenerDangers(g, boss);
    case 'vise': return viseDangers(g, boss);
    case 'understudy': return understudyDangers(g, boss);
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** What the red arrow points to, and since when, in the time of the run. */
export interface Aim extends Danger { readonly since: number }

/** The arrow only leaves something for another thing that hits this many seconds earlier. Without this, it would switch back and forth between two shards. */
const SOONER = 0.2;
/** Nobody can follow an arrow that turns faster than this, so it stays for so many seconds, also with what has just passed. */
const HOLD = 0.35;
/** But a hit that comes this soon gets the arrow at once. */
const CLOSE = 0.3;

/** Where the next hit comes from, or null while nothing can hit the rig. `last` is what this was before. */
export function dangerAt(g: Game, last: Aim | null = null): Aim | null {
  if (g.boss.mode !== 'fighting') return null;
  const dangers = [...dangersOf(g)].sort((a, b) => a.soon - b.soon);
  const [first] = dangers;
  const same = last && dangers.find(({ what }) => what === last.what);
  if (!first) return null;
  // Right after a hit, nothing can hit the rig for a moment.
  const isHeld = last && g.playTime - last.since < HOLD && Math.max(first.soon, g.rig.mercy) > CLOSE;
  if (last && (isHeld || (same && same.soon - first.soon < SOONER))) return { ...(same ?? last), since: last.since };
  return { ...first, since: g.playTime };
}

/** Whether the rig stands on a boss that its drill hurts. */
export const canDrillBoss = (g: Game): boolean => g.rig.onBoss && g.boss.mode === 'fighting' && g.boss.kind !== 'vise';

/** Which way the drill turns because it hurts a boss, or null. */
export function drillsBoss(g: Game): DigDirection | null {
  const { boss, rig } = g;
  if (canDrillBoss(g)) return g.flip.pull > 0 ? 'down' : 'up';
  if (boss.kind !== 'vise' || boss.mode !== 'fighting' || !isAtHinge(g, boss)) return null;
  return rig.facing < 0 ? 'left' : 'right';
}

/** What is left of the boss, as shares from 0 to 1. A boss of several parts has one for each. */
export function bossHealth(g: Game): readonly number[] {
  const { boss, bossNumber, bossKinds } = g;
  switch (boss.kind) {
    case 'keeper': return [boss.hp / keeperHealth(bossNumber, bossKinds)];
    case 'choir': return boss.bells.map((bell) => bell.hp / bellHealth(bossNumber, bossKinds));
    case 'listener': return [boss.hp / listenerHealth(bossNumber, bossKinds)];
    case 'vise': return boss.jaws.map((jaw) => jaw.hp / jawHealth(bossNumber, bossKinds));
    case 'understudy': return [boss.hp / understudyHealth(bossNumber, bossKinds)];
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** Whether the fight is about half won. A message says what changes then. */
export function isHalfBeaten(g: Game): boolean {
  const { boss } = g;
  switch (boss.kind) {
    case 'keeper': return isEnraged(g, boss);
    case 'choir': return wholeBells(boss).length < boss.bells.length;
    case 'listener': return isFrantic(g, boss);
    case 'vise': return isWorn(g, boss);
    case 'understudy': return isHalved(g, boss);
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

/** Whether only one jaw of the Vise is left. That one has rules of its own, and a message says them. */
export const isOnLastJaw = ({ boss }: Game): boolean => boss.kind === 'vise' && wholeSides(boss).length === 1;

/** Whether a charge set now would do nothing to the boss. Its health bar is gray then. */
export const wouldWasteCharge = (g: Game): boolean =>
  g.boss.mode === 'fighting' && (g.boss.braced > 0 || g.charges.length > 0);

function blastHit(g: Game, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const { boss } = g;
  switch (boss.kind) {
    case 'keeper': return keeperBlast(g, boss, x, y, radius, damage);
    case 'choir': return choirBlast(g, boss, x, y, radius, damage);
    case 'listener': return listenerBlast(g, boss, x, y, radius, damage);
    case 'vise': return viseBlast(g, boss, x, y, radius, damage);
    case 'understudy': return understudyBlast(g, boss, x, y, radius, damage);
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

function hitBoss(g: Game, x: number, y: number, radius: number, damage: number, seenBelow = FLOOR): void {
  const { boss } = g;
  if (boss.mode !== 'fighting' || boss.braced > 0) return;
  const hit = blastHit(g, x, y, radius, damage);
  if (!hit) return;
  boss.braced = BRACE_SECONDS;
  if (hit.top > seenBelow) g.events.push({ kind: 'blastSeen' });
  else hit.strike();
}

const healthLeft = (g: Game): number => bossHealth(g).reduce((sum, share) => sum + share, 0);

/** A charge goes off here. `damage` is what it does as the first one of a fight. */
export function blastBoss(g: Game, x: number, y: number, radius: number, damage: number, seenBelow?: number): void {
  const before = healthLeft(g);
  hitBoss(g, x, y, radius, fadedDamage(g.boss, damage), seenBelow);
  // One that missed, that the boss saw coming, or that only shook a bell loose does not count.
  if (healthLeft(g) < before) countBlast(g, g.boss, damage);
}

/** What the weight of the rig does to the boss that it landed on. The top of what it hit is at this row. */
export function slamBoss(g: Game, row: number): void {
  const { boss, rig } = g;
  if (boss.mode !== 'fighting') return;
  g.events.push({ kind: 'bossSlammed', x: rig.x, y: row });
  if (boss.kind === 'choir') { slamBell(g, boss, row); return; }
  if (boss.kind === 'vise') { g.events.push({ kind: 'hitWasted', why: 'It does not feel that. Only its hinges are soft' }); return; }
  if (boss.kind === 'understudy' && !isLying(boss)) return;
  // To the others, this is one more blast. They brace, so nobody can hammer them.
  // But it is no charge. So it stays as strong as it is, and the next charge does too.
  if (boss.braced > 0) g.events.push({ kind: 'hitWasted', why: `The ${bossName(g.bossNumber, g.bossKinds)} is braced` });
  else hitBoss(g, rig.x, row, 1, CAP_DAMAGE);
}

export function stepBoss(g: Game, drilling: boolean, dt: number): void {
  const { boss, rig } = g;
  rig.mercy = Math.max(0, rig.mercy - dt);
  boss.hurtFlash = Math.max(0, boss.hurtFlash - dt);
  boss.braced = Math.max(0, boss.braced - dt);
  if (boss.mode === 'fallen') return;
  switch (boss.kind) {
    case 'keeper': stepKeeper(g, boss, drilling, dt); return;
    case 'choir': stepChoir(g, boss, drilling, dt); return;
    case 'listener': stepListener(g, boss, drilling, dt); return;
    case 'vise': stepVise(g, boss, dt); return;
    case 'understudy': stepUnderstudy(g, boss, drilling, dt); return;
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}
