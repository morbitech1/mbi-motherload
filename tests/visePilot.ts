import { RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { loadRatio, maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { MARK_TILES } from '../src/render/viseArt';
import { across, backOf, biteOf, chargeReach, isCrackLit, isHeld, isNewLight, SIDES, slotTop, tipsOf, VISE, wholeSides, type Side, type Vise } from '../src/sim/vise';
import { clamp, makeRng } from '../src/util';
import { bossAt, DT, viseOf } from './helpers';
import { enterChamber } from './listenerPilot';
import { giveFlip, landSoftly, turnOver, type Turns } from './turned';

/** How many tiles a screen shows from its middle to each side, and up and down. The rig is in the middle. */
export const SCREENS = {
  desktop: { across: 11.5, upDown: 6.5 },
  flat: { across: 11.5, upDown: 5.3 },
  upright: { across: 4.75, upDown: 10.2 },
} as const;

/** What the screen shows of an attack. A lazy driver does not react to all of it. `white` and `orange` are the lights, `late` an orange one that comes on later. */
export const SIGNS = ['white', 'orange', 'late', 'arrows', 'rows', 'guard', 'slide', 'holeTooth', 'heat'] as const;
export type Sign = (typeof SIGNS)[number];

/** How a simulated driver goes about the fight. They know only what the screen shows, and only after their reaction time. */
export interface Style {
  /** The mean, in seconds. */
  readonly reaction: number;
  /** A person is not a clock: each sign takes them another time, and where they stop or charge is off by up to so many tiles. */
  readonly spread: number;
  readonly screen: { readonly across: number; readonly upDown: number };
  /** The signs that they do not react to. */
  readonly misses: readonly Sign[];
  /** How much they count on it that a jaw which moves goes on, from 0 to 1. */
  readonly trust: number;
  /** Drives toward a jaw that stops out of reach. */
  readonly closesIn: boolean;
  /** Goes to the crack even if Short cut is not ready. */
  readonly always: boolean;
  /** How often they do not see a sign at all. */
  readonly slips: number;
  /** Drills the hinge. */
  readonly drills: boolean;
  readonly charges: number;
  /** Uses the items that practice gives: weld foam once the hull is low, and every charge at the hinge. */
  readonly hasKit: boolean;
  /** Where they wait: on the floor, in the air at half height, or where the last bite left them. */
  readonly waits: 'floor' | 'air' | 'here';
  /** Always stays this far from the left wall, or goes to the side of the cracked tooth. */
  readonly column: number | null;
  /** Which jaw a driver charges at who does not look at the arrowheads: the one that comes first or the other one. */
  readonly guess: 'first' | 'second';
  /** Moves no further than they have to. */
  readonly isLazy: boolean;
  /** Knows how far the rig still goes until it hangs still. Others fly past the light now and then. */
  readonly stopsWell: boolean;
  /** Looks at the mark at the edge of the screen. */
  readonly seesMark: boolean;
  /**
   * Where they go once one jaw is broken. They stay so many tiles away from the wall of the last jaw, or they wait in
   * the middle, and then flee to the other wall once the light shows or once the jaw is close, or drive at the jaw.
   */
  readonly lastAct: number | 'flees' | 'along' | 'toward' | null;
  /** Turns gravity over at these times. It helps if the light that they go to is far above them. The driver has the move then. */
  readonly turns?: Turns;
}

const careful: Style = { reaction: 0.3, spread: 0, screen: SCREENS.flat, misses: [], trust: 0.5, closesIn: true, always: false, slips: 0.03, drills: true, charges: 0, hasKit: false, waits: 'air', column: null, guess: 'first', isLazy: false, stopsWell: false, seesMark: true, lastAct: null };
export const STYLES = {
  careful,
  quick: { ...careful, reaction: 0.2, slips: 0 },
  upright: { ...careful, screen: SCREENS.upright },
  bomber: { ...careful, charges: 6 },
  onlyCharges: { ...careful, drills: false, charges: 99 },
  hider: { ...careful, misses: ['orange'] },
  still: { ...careful, misses: SIGNS, waits: 'floor' },
  /** One answer to every sign: to the crack, charge as soon as a jaw is near, hold on to the hinge. */
  loop: { ...careful, trust: 0, misses: ['rows', 'guard', 'arrows', 'holeTooth', 'heat'], always: true },
  /** Knows the bites and the teeth, but holds on to the hinge whatever it does. */
  holds: { ...careful, misses: ['holeTooth', 'heat'] },
  /** Stays where it is until a jaw comes close, and never drives toward one. */
  patient: { ...careful, closesIn: false },
  /** The same with one answer to every sign. */
  patientLoop: { ...careful, trust: 0, misses: ['rows', 'guard', 'arrows', 'holeTooth', 'heat'], always: true, closesIn: false },
  /** Knows everything but the arrowheads: waits in the orange row, and charges at any jaw that comes. */
  waiter: { ...careful, trust: 0.25, closesIn: false, misses: ['arrows'] },
  /** As good as a driver gets: waits for the moment that works best. */
  expert: { ...careful, trust: 0.25, closesIn: false },
  grounded: { ...careful, waits: 'floor' },
} as const satisfies Record<string, Style>;

/** The mark at the edge of the screen only tells about how far away a jaw is. */
function marked(v: Vise, side: Side, x: number, across: number): number | null {
  const far = Math.abs(tipsOf(v, side) - x);
  if ((v.turn.kind !== 'sign' && v.turn.kind !== 'close') || far > across + MARK_TILES) return null;
  return x + Math.sign(tipsOf(v, side) - x) * Math.round(far);
}

const sees = ({ misses }: Style, sign: Sign): boolean => !misses.includes(sign);

/** The same driver with the spread of a person: 0.2 to 0.45 s if the mean is 0.3, and off by up to 0.3 tiles. */
export const asPerson = (style: Style): Style => ({ ...style, spread: 0.3 });

/** What they press. `cut` is the key for Short cut. */
export type Keys = Partial<Controls> & { readonly cut?: boolean };

/** What the screen shows at one moment. */
export interface View {
  readonly light: { readonly gap: number | null; readonly crack: number | null; readonly side: Side; readonly isNew: boolean; readonly key: object } | null;
  /** The column of the tips of each jaw, if they are on the screen or the mark at its edge shows them. */
  readonly tips: readonly (number | null)[];
  readonly isStopped: boolean;
  readonly isInside: boolean;
  readonly isHot: boolean;
  readonly rows: readonly number[];
}

export function look(g: Game, v: Vise, style: Style): View {
  const { rig } = g;
  const { screen } = style;
  const bite = biteOf(v);
  const isLit = bite && v.turn.kind !== 'part' && v.turn.kind !== 'hinge';
  // The camera stops at the floor and shows a bit of it, so the whole screen is above that.
  const middle = Math.min(rig.y, FLOOR + 1.5 - screen.upDown);
  const seen = (slot: number): number | null => {
    if (!bite) return null;
    // The arrowheads show where the light goes, so nobody waits until it is there.
    const slide = bite.grind && bite.grind.left < VISE.grindSeconds && sees(style, 'slide') ? bite.grind.by : 0;
    const y = CEILING + (slot + 0.5 + slide) * VISE.slotRows;
    return Math.abs(y - middle) < screen.upDown + 0.5 ? y : null;
  };
  const crack = bite && isCrackLit(bite) ? seen(bite.crack) : null;
  return {
    light: isLit ? { gap: sees(style, 'white') ? seen(bite.gap) : null, crack, side: bite.cracked, isNew: isNewLight(bite), key: bite } : null,
    tips: SIDES.map((side) => (!wholeSides(v).includes(side) ? null
      : Math.abs(tipsOf(v, side) - rig.x) < screen.across ? tipsOf(v, side) : style.seesMark ? marked(v, side, rig.x, screen.across) : null)),
    isStopped: (bite?.stop ?? 0) > 0 || (bite !== null && isHeld(v, bite)) || (bite?.grind?.left ?? VISE.grindSeconds) < VISE.grindSeconds,
    isInside: v.turn.kind === 'hinge',
    isHot: v.turn.kind === 'hinge' && v.turn.heat > 0,
    rows: v.shots.filter(({ row }) => Math.abs(row + 0.5 - middle) < screen.upDown).map(({ row }) => row + 0.5),
  };
}

/** What a driver has to notice. */
const signOf = ({ light, isStopped, isInside, isHot, rows, tips }: View): string =>
  [light !== null, light !== null && light.crack !== null, isStopped, isInside, isHot, rows.length, tips.map((tip) => tip !== null)].join();

export interface Fight {
  readonly won: boolean; readonly lost: boolean; readonly seconds: number; readonly hull: number; readonly left: number;
  readonly bites: number; readonly bitten: number; readonly teeth: number; readonly burned: number; readonly opened: number;
}

export const enterVise = (seed: number, tier: number, round = 0): Game => {
  const g = enterChamber(seed, tier, bossAt('vise', round));
  // The wake is only for the driver.
  const v = viseOf(g);
  if (v.turn.kind === 'wake') v.turn.left = 1;
  return g;
};

/** The same from the moment when this jaw is broken. The bites have all their tricks by then. */
export function enterLastAct(seed: number, tier: number, broken: Side): Game {
  const g = enterVise(seed, tier);
  const v = viseOf(g);
  v.jaws[broken].hp = 0;
  v.led = { side: 0, times: 1 };
  return g;
}

/** `watch` sees the game after every step. */
export function simulate(g: Game, style: Style, limit = 400, watch: (g: Game) => void = () => {}): Fight {
  const v = viseOf(g);
  const { rig } = g;
  const rng = makeRng(g.seed ^ 0x51f15e);
  const views: View[] = [];
  let seen: View | undefined;
  /** Between two thirds and one and a half times the mean, and most often a bit below it. */
  const reaction = (): number => {
    if (style.spread === 0) return style.reaction;
    const [low, mode, high] = [2 / 3, 5 / 6, 1.5];
    const at = rng();
    const share = at < (mode - low) / (high - low) ? low + Math.sqrt(at * (high - low) * (mode - low)) : high - Math.sqrt((1 - at) * (high - low) * (high - mode));
    return style.reaction * share;
  };
  let late = Math.round(reaction() / DT);
  const miss = { x: 0, y: 0, home: rig.x };
  let sign = '';
  const count = { bites: 0, bitten: 0, tooth: 0, burned: 0, opened: 0 };
  let [seconds, planIn, charges, slip] = [0, 0, style.charges, false];
  let last: object | null = null;
  let isLate = false;
  /** They remember where a light was that is not on the screen any more. */
  let known: { gap: number | null; crack: number | null } = { gap: null, crack: null };
  let input: Partial<Controls> = {};
  if (style.hasKit) Object.assign(g.items, { foam: 3, cap: 5, breach: 2 });
  if (style.turns) giveFlip(g);
  let turnedFor: object | null = null;
  for (; seconds < limit && g.status.kind === 'active' && v.mode !== 'fallen'; seconds += DT) {
    const now = look(g, v, style);
    views.push(now);
    // With each new sign they are faster or slower, and judge a bit differently.
    const next = signOf(now);
    if (next !== sign && style.spread > 0) {
      late = Math.round(reaction() / DT);
      miss.x = (rng() * 2 - 1) * style.spread;
      miss.y = (rng() * 2 - 1) * style.spread;
    }
    sign = next;
    // Whoever takes longer for a new sign goes on with what they saw before, and steers all the time.
    if (views.length > late) seen = views.splice(0, views.length - late).at(-1);
    if (seen?.light && seen.light.key !== last) { last = seen.light.key; slip = rng() < style.slips; miss.home = rig.x; known = { gap: null, crack: null }; isLate = seen.light.crack === null; }
    if (seen?.light) known = { gap: seen.light.gap ?? known.gap, crack: seen.light.crack ?? known.crack };
    if (!sees(style, 'orange') || (isLate && !sees(style, 'late'))) known.crack = null;
    const view = seen?.light ? { ...seen, light: { ...seen.light, ...known } } : seen;
    planIn -= DT;
    if (planIn <= 0 && view) {
      planIn = 0.04;
      const { cut, ...keys } = plan(g, v, style, view, slip, miss);
      input = style.turns ? landSoftly(g, keys) : keys;
      if (cut) askCut(g);
      if (style.turns === 'ready') turnOver(g);
      else if (style.turns && view.light && !slip && turnedFor !== view.light.key) {
        turnedFor = view.light.key;
        const goal = view.light.crack ?? view.light.gap;
        if (style.turns === 'signs' || (goal !== null && rig.y - goal > 4)) turnOver(g);
      }
      if (view.isInside && charges > 0 && v.braced <= 0 && g.charges.length === 0) { charges -= 1; g.items.breach = 1; useItem(g, 'breach'); }
      if (style.hasKit && view.isInside && v.braced <= 0 && g.charges.length === 0) useItem(g, g.items.breach > 0 ? 'breach' : 'cap');
      if (style.hasKit && rig.hull < maxHull(g) * 0.4 && g.items.foam > 0) useItem(g, 'foam');
    }
    step(g, { ...NO_INPUT, ...input }, DT);
    watch(g);
    for (const e of g.events.splice(0)) {
      if (e.kind === 'bossWindup' && e.attack === 'bite') count.bites++;
      if (e.kind === 'bitten') count.bitten++;
      if (e.kind === 'hurt' && e.cause === 'tooth') count.tooth++;
      if (e.kind === 'hurt' && e.cause === 'hinge') count.burned++;
      if (e.kind === 'toothBroke') count.opened++;
    }
  }
  return {
    won: v.mode === 'fallen', lost: g.status.kind !== 'active' && v.mode !== 'fallen', seconds, hull: rig.hull / maxHull(g),
    left: v.jaws.reduce((sum, { hp }) => sum + hp, 0), bites: count.bites, bitten: count.bitten, teeth: count.tooth, burned: count.burned, opened: count.opened,
  };
}

/** The keys that bring the rig to a height, and hold it there. */
export function flyTo(g: Game, y: number, stopsWell = false): Partial<Controls> {
  const { rig, flip: { pull } } = g;
  // A rig that falls up needs its engine to get down.
  const sinks = rig.vy * pull;
  const brake = sinks > 0 ? RIG.climbAccel * (1 - 0.7 * loadRatio(g)) + RIG.gravity * 0.6 : RIG.gravity;
  // It drops for a moment after the key is up, and rises for one after it is down.
  const usual = sinks * (sinks > 0 ? 0.2 : 0.08);
  const whole = (sinks * Math.abs(sinks)) / (2 * brake);
  return { up: rig.y * pull + (stopsWell && Math.abs(whole) > Math.abs(usual) ? whole : usual) > y * pull + 0.08 };
}

/** The nearest height that no tooth flies at. */
function clearHeight(rows: readonly number[], y: number, room = 0.12): number {
  const isClear = (at: number): boolean => rows.every((row) => Math.abs(row - at) > RIG.halfHeight + VISE.toothRadius + room);
  for (let far = 0; far < 8; far += 0.1) {
    for (const at of [y - far, y + far]) if (at > CEILING + 0.4 && at < FLOOR - 0.36 && isClear(at)) return at;
  }
  return y;
}

/** At a wall there is no time to charge, so they get away from it once they see it. */
function inward({ rig }: Game, { screen }: Style): Partial<Controls> {
  const near = Math.min(9, screen.across);
  return { right: rig.x < near, left: rig.x > WORLD.width - near };
}

/** The jaw that comes first is the closer one, if they see both. */
function guessed({ rig }: Game, { tips }: View, { guess }: Style): readonly Side[] {
  const seen = SIDES.flatMap((side) => { const tip = tips[side] ?? null; return tip === null ? [] : [{ side, far: Math.abs(tip - rig.x) }]; }).sort((a, b) => a.far - b.far);
  return (guess === 'first' ? seen.slice(0, 1) : seen.slice(-1)).map(({ side }) => side);
}

const toColumn = ({ rig }: Game, x: number): Partial<Controls> => ({ left: rig.x > x + 0.4, right: rig.x < x - 0.4 });

/** The jaws meet where the rig was, so the other jaw does not come to the side of the cracked one. */
function toSide({ rig }: Game, v: Vise, side: Side, home: number): Partial<Controls> {
  const least = VISE.leastWay;
  // The last jaw comes from one side only, and there is more time further away from it.
  const isLast = wholeSides(v).length === 1;
  const goal = isLast ? across(side, Math.max(least, across(side, home))) : across(side, clamp(Math.min(across(side, home), WORLD.width - least) - 3, 9, WORLD.width));
  return { left: rig.x > goal + 0.5, right: rig.x < goal - 0.5 };
}

/** The keys to the left and right of a driver who has their own idea about the last jaw. */
function inLastAct(g: Game, v: Vise, { lastAct }: Style, { light, tips, isStopped }: View): Partial<Controls> {
  const [side = 0] = wholeSides(v);
  const tip = tips[side] ?? null;
  const far = light && tip !== null ? Math.abs(tip - g.rig.x) : Infinity;
  const stay = (tiles: number): Partial<Controls> => toColumn(g, across(side, tiles));
  const [away, toward] = [stay(WORLD.width - RIG.halfWidth), stay(RIG.halfWidth)];
  if (typeof lastAct === 'number') return stay(lastAct);
  switch (lastAct) {
    case 'flees': return light ? away : stay(WORLD.width / 2);
    case 'along': return far < 12 ? away : light ? {} : stay(WORLD.width / 2);
    case 'toward': return far < 12 && !isStopped ? toward : light ? {} : stay(WORLD.width / 2);
    case null: return {};
    default: {
      const _exhaustive: never = lastAct;
      return _exhaustive;
    }
  }
}

/** `miss` is how far off their eye is now, and where they were when the light came on. */
export function plan(g: Game, v: Vise, style: Style, view: View, slip: boolean, miss = { x: 0, y: 0, home: g.rig.x }): Keys {
  const { rig } = g;
  const { turn } = v;
  if (rig.y < CEILING + 0.4) return {};
  // A person leaves more room between them and a tooth.
  const dodge = (): Keys => flyTo(g, clearHeight(view.rows, rig.y, style.spread > 0 ? 0.32 : 0.12) + miss.y, style.stopsWell);
  const wait = { floor: FLOOR - RIG.halfHeight, air: CEILING + 7, here: rig.y }[style.waits];
  const hover = wait >= FLOOR - 1 ? {} : flyTo(g, wait, style.stopsWell);
  const own = style.lastAct !== null && wholeSides(v).length === 1 ? inLastAct(g, v, style, view) : null;
  // They hold the key of the charge until they are at the hinge.
  if (view.isInside && turn.kind === 'hinge') {
    if (!style.drills) return {};
    const isLeft = turn.side === 0;
    const isIn = across(turn.side, rig.x) < v.jaws[turn.side].out;
    // A tooth comes through the lower half of the hole, so they press against the top of it. With gravity turned over, it is the other way around.
    const top = slotTop(turn.bite, turn.bite.crack);
    // The heat threw them out, so they fly back into the hole.
    if (!isIn) {
      const isInFront = rig.y > top + RIG.halfHeight && rig.y < top + VISE.slotRows - RIG.halfHeight;
      return { ...flyTo(g, clearHeight(sees(style, 'holeTooth') ? view.rows : [], top + 1)), left: isInFront && isLeft, right: isInFront && !isLeft };
    }
    if (view.isHot && sees(style, 'heat')) {
      const far = across(turn.side, rig.x) - RIG.halfWidth - backOf(v.jaws[turn.side]);
      const back = far < VISE.heatReach + 0.25 + (style.spread > 0 ? 0.15 + miss.x : 0);
      return { left: back && !isLeft, right: back && isLeft };
    }
    return { left: isLeft, right: !isLeft, up: sees(style, 'holeTooth') && view.rows.some((row) => (g.flip.pull > 0 ? row > top + 1 && row < top + 2 : row > top && row < top + 1)) };
  }
  if (rig.action.kind === 'charging') return rig.action.dir < 0 ? { left: true } : { right: true };
  const { light } = view;
  if (light && !slip) {
    const isInGapNow = light.gap !== null && Math.abs(rig.y - light.gap) < VISE.slotRows / 2;
    // The orange light came on, but the teeth are too close to go there now. While it is new, the jaws wait, so there is time.
    const isTooLate = isInGapNow && light.crack !== null && !light.isNew && sees(style, 'arrows') && view.tips.some((tip) => tip !== null && Math.abs(tip - rig.x) < 1.5 * Math.abs(rig.y - (light.crack ?? 0)) + 1.5);
    const canAttack = light.crack !== null && (g.cut.wait < 1 || style.always) && !isTooLate;
    const row = canAttack ? light.crack : light.gap;
    // A tooth takes one half of the row, so they go to the other one.
    const tooth = row === null || !sees(style, 'guard') ? undefined : view.rows.find((at) => Math.abs(at - row) < 1);
    // The teeth pull the rig in from half a slot away, but nobody counts on that.
    const slack = tooth === undefined && style.isLazy ? VISE.slotRows / 2 - RIG.halfHeight - 0.15 : 0;
    const goal = row === null ? null : clamp(rig.y, row - slack, row + slack) + miss.y + (tooth === undefined ? 0 : tooth < row ? 0.5 : -0.5);
    if (goal === null) return sees(style, 'rows') ? dodge() : hover;
    if (canAttack) {
      const isInRow = row !== null && Math.abs(rig.y - row) < VISE.slotRows / 2 - 0.05;
      for (const side of sees(style, 'arrows') ? [light.side] : guessed(g, view, style)) {
        const tip = view.tips[side];
        if (tip === null || tip === undefined || turn.kind !== 'close') continue;
        // What they see is a moment old. A jaw that moved then has come closer, or has stopped by now. It never comes further than one crank.
        const far = Math.abs(tip - rig.x) + miss.x - (view.isStopped ? 0 : Math.min(VISE.speed * style.reaction, VISE.crankTiles[1]) * style.trust);
        const toward = { left: side === 0, right: side === 1 };
        const isClear = !sees(style, 'guard') || view.rows.every((at) => Math.abs(at - rig.y) > RIG.halfHeight + VISE.toothRadius);
        if (isInRow && isClear && far < chargeReach(g)) return { ...flyTo(g, goal, style.stopsWell), ...toward, cut: true };
        // It stopped a bit too far away, so they go closer.
        if (style.closesIn && view.isStopped && far < chargeReach(g) + 3) return { ...flyTo(g, goal, style.stopsWell), ...toward };
      }
    }
    if (own) return { ...flyTo(g, goal, style.stopsWell), ...own };
    if (style.column !== null) return { ...flyTo(g, goal, style.stopsWell), ...toColumn(g, style.column) };
    return { ...flyTo(g, goal, style.stopsWell), ...(canAttack && sees(style, 'arrows') ? toSide(g, v, light.side, miss.home) : inward(g, style)) };
  }
  return { ...(sees(style, 'rows') && view.rows.length > 0 ? dodge() : hover), ...(own ?? (style.column === null ? inward(g, style) : toColumn(g, style.column))) };
}

