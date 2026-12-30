import { RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { askFlip } from '../src/sim/flip';
import { step, useItem } from '../src/sim/game';
import { maxHull, NO_INPUT, type Controls, type Game, type Pull } from '../src/sim/state';
import { guardOf, UNDERSTUDY, understudyHealth, type Guard, type Understudy } from '../src/sim/understudy';
import { clamp, makeRng } from '../src/util';
import { bossAt, DT, understudyOf } from './helpers';
import { enterChamber } from './listenerPilot';

/** What the screen shows of the fight. A lazy driver does not react to all of it. */
export const SIGNS = ['guard', 'rocks', 'bombs', 'dash', 'whirl', 'rev', 'rattle'] as const;
export type Sign = (typeof SIGNS)[number];

/** How a simulated driver goes about the fight. They know only what the screen shows, and only after their reaction time. */
export interface Style {
  /** The mean, in seconds. */
  readonly reaction: number;
  /** A person is not a clock: each sign takes them another time, and where they stop is off by up to so many tiles. */
  readonly spread: number;
  /** How often they do not see a sign at all. */
  readonly slips: number;
  /** The signs that they never react to. */
  readonly misses: readonly Sign[];
  /** In the air, they do what its feet say, or the same every time. A blind one always slams a few tiles toward the middle of the chamber. */
  readonly duel: 'reads' | 'slams' | 'dodges' | 'blind' | 'nothing';
  /** Uses the move whenever it is ready. */
  readonly turns: boolean;
  /** Falls onto its roof when it is out of breath, or every time that it is on their side. */
  readonly roof: 'reads' | 'always' | 'never';
  /** Leaves a charge before turning over, as long as there are some. */
  readonly mines: number;
  /** Uses the items that practice gives: weld foam once the hull is low, and the charges before a turn. */
  readonly hasKit: boolean;
  /** Turns over beside a charge of its own, so that it lands on that. */
  readonly tricks: boolean;
  /** Sets every charge right beside it while it lies on its back. */
  readonly blasts: boolean;
  /** Where they stay while nothing happens: they stand, hang in the air, or stay in one column. */
  readonly height: number;
  readonly column: number | null;
  readonly drills: boolean;
}

const careful: Style = {
  reaction: 0.3, spread: 0, slips: 0.03, misses: [], duel: 'reads', turns: true, roof: 'reads', mines: 0, hasKit: false, tricks: false, blasts: false, height: 0, column: null, drills: true,
};
export const STYLES = {
  careful,
  quick: { ...careful, reaction: 0.2, slips: 0 },
  ordinary: { ...careful, reaction: 0.4, slips: 0.1 },
  slammer: { ...careful, duel: 'slams' },
  dodger: { ...careful, duel: 'dodges' },
  blind: { ...careful, duel: 'blind' },
  still: { ...careful, misses: SIGNS, duel: 'nothing', turns: false, roof: 'never' },
} as const satisfies Record<string, Style>;

/** The same driver with the spread of a person: 0.2 to 0.45 s if the mean is 0.3, and off by up to 0.3 tiles. */
export const asPerson = (style: Style): Style => ({ ...style, spread: 0.3 });

/** What the screen shows of the Understudy at one moment. */
export interface View {
  readonly key: object;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly way: Pull;
  readonly guard: Guard | null;
  readonly does: Understudy['act']['kind'];
  readonly trick: string | null;
  readonly dir: number;
  readonly rattles: boolean;
  readonly rocks: readonly { readonly x: number; readonly y: number; readonly lies: boolean }[];
  readonly bombs: readonly { readonly x: number; readonly y: number; readonly lies: boolean }[];
}

export function look(u: Understudy): View {
  const { act } = u;
  return {
    key: act, x: u.x, y: u.y, vx: u.vx, way: u.way, guard: guardOf(u), does: act.kind, trick: act.kind === 'sign' ? act.trick : null, dir: 'dir' in act ? act.dir : 0,
    rattles: act.kind === 'down' && act.left < UNDERSTUDY.rattleSeconds,
    rocks: u.rocks.map(({ x, y, dust }) => ({ x, y, lies: dust > 0 })), bombs: u.bombs.map(({ x, y, on }) => ({ x, y, lies: on !== null })),
  };
}

export interface Fight {
  readonly won: boolean; readonly lost: boolean; readonly seconds: number; readonly hull: number; readonly left: number;
  readonly downs: Readonly<Record<string, number>>; readonly hits: Readonly<Record<string, number>>;
}

export const enterUnderstudy = (seed: number, tier: number, round = 0): Game => {
  const g = enterChamber(seed, tier, bossAt('understudy', round));
  // The wake is only for the driver.
  const { act } = understudyOf(g);
  if (act.kind === 'wake') act.left = 1;
  return g;
};

/** Between two thirds and one and a half times the mean, and most often a bit below it. */
function reactionOf({ reaction, spread }: Style, rng: () => number): number {
  if (spread === 0) return reaction;
  const [low, mode, high] = [2 / 3, 5 / 6, 1.5];
  const at = rng();
  const share = at < (mode - low) / (high - low) ? low + Math.sqrt(at * (high - low) * (mode - low)) : high - Math.sqrt((1 - at) * (high - low) * (high - mode));
  return reaction * share;
}

/** What a driver has to notice. */
const signOf = ({ does, guard, trick, rattles, rocks, bombs }: View): string => [does, guard, trick, rattles, rocks.length > 0, bombs.length].join();

/** `watch` sees the game after every step. */
export function simulate(g: Game, style: Style, limit = 600, watch: (g: Game) => void = () => {}): Fight {
  const u = understudyOf(g);
  const { rig } = g;
  const rng = makeRng(g.seed ^ 0x51f15e);
  const views: View[] = [];
  let late = Math.round(reactionOf(style, rng) / DT);
  let [seconds, planIn, sign, slip, miss, mines] = [0, 0, '', false, 0, style.mines];
  let last: object | null = null;
  let input: Partial<Controls> = {};
  const downs: Record<string, number> = {};
  const hits: Record<string, number> = {};
  if (style.hasKit) Object.assign(g.items, { foam: 3, cap: 5, breach: 2 });
  for (; seconds < limit && g.status.kind === 'active' && u.mode !== 'fallen'; seconds += DT) {
    const now = look(u);
    views.push(now);
    const next = signOf(now);
    if (next !== sign && style.spread > 0) {
      late = Math.round(reactionOf(style, rng) / DT);
      miss = (rng() * 2 - 1) * style.spread;
    }
    sign = next;
    const seen = views.length > late ? views.splice(0, views.length - late).at(-1) : undefined;
    if (seen && seen.key !== last) { last = seen.key; slip = rng() < style.slips; }
    planIn -= DT;
    if (planIn <= 0 && seen) {
      planIn = 0.04;
      const { turn, mine, ...keys } = plan(g, style, slip ? null : seen, seen, miss, mines > 0 || (style.hasKit && g.items.cap + g.items.breach > 0));
      input = keys;
      if (mine && g.charges.length === 0) {
        if (!style.hasKit) { mines -= 1; g.items.breach = 1; }
        useItem(g, g.items.breach > 0 ? 'breach' : 'cap');
      } else if (turn) askFlip(g);
      if (style.hasKit && rig.hull < maxHull(g) * 0.4 && g.items.foam > 0) useItem(g, 'foam');
    }
    step(g, { ...NO_INPUT, ...input }, DT);
    watch(g);
    for (const e of g.events.splice(0)) {
      if (e.kind === 'knockedOver') downs[e.how] = (downs[e.how] ?? 0) + 1;
      if (e.kind === 'hurt') hits[e.cause] = (hits[e.cause] ?? 0) + 1;
    }
  }
  return {
    won: u.mode === 'fallen', lost: g.status.kind !== 'active' && u.mode !== 'fallen', seconds, hull: rig.hull / maxHull(g),
    left: u.hp / understudyHealth(g.bossNumber, g.bossKinds), downs, hits,
  };
}

type Keys = Partial<Controls> & { readonly turn?: boolean; readonly mine?: boolean };

const BLIND_TILES = 4;
const [FIRST, LAST] = [RIG.halfWidth + 0.1, WORLD.width - RIG.halfWidth - 0.1];
const toColumn = ({ rig }: Game, x: number, slack = 0.15): Partial<Controls> => {
  // The rig rolls on for a bit.
  const at = rig.x + rig.vx * (rig.grounded ? 0.05 : 0.12);
  return { left: at > x + slack, right: at < x - slack };
};

/** The nearest column where nothing falls that they see, and that is good for something else too. A bomb in the air can wait while rocks come down. */
function clearColumn(from: number, view: View, sees: (sign: Sign) => boolean, isGood: (x: number) => boolean = () => true): number | null {
  const bombs = view.bombs.filter(({ lies }) => lies || view.rocks.length === 0 || !sees('rocks'));
  const isClear = (x: number): boolean =>
    (!sees('rocks') || view.rocks.every((rock) => Math.abs(rock.x - x) > RIG.halfWidth + UNDERSTUDY.rockRadius + 0.12))
    && (!sees('bombs') || bombs.every((bomb) => Math.abs(bomb.x - x) > RIG.halfWidth + UNDERSTUDY.bombReach + 0.25));
  for (let far = 0; far < WORLD.width; far += 0.15) for (const x of [from - far, from + far]) if (x > FIRST && x < LAST && isGood(x) && isClear(x)) return x;
  return null;
}

/** Holds the rig so many rows over the ground under its feet. */
function hold({ rig, flip: { pull } }: Game, rows: number): Partial<Controls> {
  const ground = pull > 0 ? FLOOR : CEILING;
  const high = (ground - rig.y) * pull;
  const fall = rig.vy * pull;
  return { up: high - fall * (fall > 0 ? 0.2 : 0.08) < rows };
}

/** `view` is null if they missed the last sign. Then they only know where it was. */
export function plan(g: Game, style: Style, view: View | null, seen: View, miss: number, hasCharge: boolean): Keys {
  const { rig, flip } = g;
  const { pull } = flip;
  const sees = (sign: Sign): boolean => view !== null && !style.misses.includes(sign);
  if (rig.y < CEILING + 0.3 && pull > 0) return {};
  const home = style.column ?? rig.x;
  const idle = (): Keys => {
    const clear = clearColumn(home, seen, sees) ?? home;
    // Who has no place of their own stays where they are.
    const isThere = style.column === null && clear === home;
    return { ...(isThere ? {} : toColumn(g, clear + (seen.rocks.length + seen.bombs.length > 0 ? 0 : miss))), ...(style.height > 0 ? hold(g, style.height) : {}) };
  };
  const high = ((pull > 0 ? FLOOR : CEILING) - rig.y) * pull;
  /** To the side of it, by so many tiles, and to where no rock comes down if there is such a place. */
  const aside = (tiles: number): Partial<Controls> => {
    const off = rig.x - seen.x;
    const side = seen.x < 4 ? 1 : seen.x > WORLD.width - 4 ? -1 : Math.sign(off) || 1;
    const near = Math.abs(off) > tiles ? rig.x : seen.x + side * (tiles + 0.4);
    return toColumn(g, clearColumn(near, seen, sees, (x) => (x - seen.x) * side > tiles) ?? near);
  };
  /** Behind it, or first away from the rocks that still fall. */
  const behind = (): Partial<Controls> => (seen.rocks.length > 0 && seen.does === 'sign' ? idle() : toColumn(g, clamp(seen.x - seen.dir * 1.9, FIRST, LAST)));

  // Turning over stops whatever it is about to do. But what falls already falls back.
  const canTurn = style.turns && pull > 0 && flip.wait === 0 && rig.grounded && seen.way !== pull && Math.abs(seen.x - rig.x) < 2.5
    && seen.does !== 'dash' && seen.rocks.every(({ lies }) => lies) && seen.bombs.every(({ x }) => Math.abs(x - rig.x) > 3);

  switch (seen.does) {
    case 'flung':
    case 'down': {
      if (seen.way !== pull && seen.does === 'down') return { ...idle(), turn: pull < 0 || flip.wait === 0 };
      if (seen.rattles && sees('rattle')) return aside(2.6);
      const isOn = rig.onBoss;
      return { ...toColumn(g, seen.x, 0.5), down: isOn && style.drills, mine: isOn && style.blasts && hasCharge };
    }
    case 'cross': {
      const act = style.duel === 'reads' ? (sees('guard') ? seen.guard : null) : style.duel === 'slams' ? 'claws' : style.duel === 'dodges' ? 'plate' : null;
      const isPast = (seen.y - rig.y) * pull < -1;
      const { act: now } = understudyOf(g);
      // They know where they turned over.
      if (style.duel === 'blind' && !isPast && now.kind === 'cross') return { ...toColumn(g, now.goal + (now.goal > WORLD.width / 2 ? -BLIND_TILES : BLIND_TILES)), down: true };
      if (isPast || act === null) return idle();
      if (act === 'plate') return aside(2.3);
      return { ...toColumn(g, clamp(seen.x + seen.vx * style.reaction, FIRST, LAST) + miss, 0.3), down: true };
    }
    case 'whirl':
      return sees('whirl') && seen.way !== pull ? aside(3.2) : idle();
    case 'leap':
      return sees('whirl') && seen.way === pull ? aside(2.6) : idle();
    case 'rev':
    case 'charge':
      if (seen.way !== pull) return idle();
      if (style.roof === 'always') return { ...toColumn(g, seen.x, 0.5), ...(high > 5.7 || rig.slamming ? { down: true } : hold(g, 6.4)) };
      return sees('rev') ? { ...hold(g, 6), ...toColumn(g, home) } : idle();
    case 'spent': {
      if (style.roof === 'never' || seen.way !== pull) return idle();
      const isOver = Math.abs(rig.x - seen.x) < 1.2;
      return { ...toColumn(g, seen.x, 0.5), ...(isOver && high > 5.6 ? { down: true } : rig.slamming || rig.press === 'new' ? { down: true } : hold(g, 6.4)) };
    }
    case 'sign':
      if (seen.trick === 'dash' && sees('dash') && !canTurn) return behind();
      break;
    case 'dash':
      // While it still comes toward them, they go on.
      if (sees('dash')) return toColumn(g, clamp((rig.x - seen.x) * seen.dir > -1 ? rig.x - seen.dir * 2 : clearColumn(rig.x, seen, sees) ?? rig.x, FIRST, LAST));
      break;
    default: break;
  }
  if (style.tricks && style.turns && pull > 0 && flip.wait === 0 && rig.grounded && seen.way !== pull) {
    // It lands where they stand now, if a charge of its own lies there.
    const own = seen.bombs.filter(({ lies }) => lies).toSorted((a, b) => Math.abs(a.x - rig.x) - Math.abs(b.x - rig.x))[0];
    if (own && Math.abs(own.x - rig.x) < 1.3) return { turn: true };
    if (own && Math.abs(own.x - rig.x) < 4) return toColumn(g, own.x, 1);
    if (seen.does === 'bombs' || (seen.does === 'sign' && seen.trick === 'bombs') || seen.bombs.length > 0) return {};
  }
  if (canTurn) {
    // It lands where they are now.
    if (hasCharge && g.charges.length === 0 && !style.blasts) return { mine: true };
    return { turn: true };
  }
  return idle();
}
