import { RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { across, biteOf, CHARGE_REACH, SIDES, slotTop, tipsOf, VISE, wholeSides, type Vise } from '../src/sim/vise';
import { makeRng } from '../src/util';
import { bossAt, DT, viseOf } from './helpers';
import { enterChamber } from './listenerPilot';

/** How many tiles a screen shows from its middle to each side, and up and down. The rig is in the middle. */
export const SCREENS = {
  desktop: { across: 11.5, upDown: 6.5 },
  flat: { across: 11.5, upDown: 5.3 },
  upright: { across: 4.75, upDown: 10.2 },
} as const;

/** How a simulated driver goes about the fight. They know only what the screen shows, and only after their reaction time. */
export interface Style {
  readonly reaction: number;
  readonly screen: { readonly across: number; readonly upDown: number };
  /** Goes for the cracked tooth when Short cut is ready, or never. */
  readonly attacks: boolean;
  /** How much they count on it that a jaw which moves goes on, from 0 to 1. */
  readonly trust: number;
  /** Drives toward a jaw that stops out of reach. */
  readonly closesIn: boolean;
  /** Gets into the gap or to the crack. */
  readonly dodges: boolean;
  /** Gets out of the way of teeth. */
  readonly avoids: boolean;
  /** Goes to the crack even if Short cut is not ready. */
  readonly always: boolean;
  /** Reacts to what happens at the hinge. */
  readonly answers: boolean;
  /** How often they do not see a sign at all. */
  readonly slips: number;
  /** Drills the hinge. */
  readonly drills: boolean;
  readonly charges: number;
  /** Where they wait: on the floor, or in the air at half height. */
  readonly waits: 'floor' | 'air';
}

const careful: Style = { reaction: 0.3, screen: SCREENS.flat, attacks: true, trust: 0.5, closesIn: true, dodges: true, avoids: true, always: false, answers: true, slips: 0.03, drills: true, charges: 0, waits: 'air' };
export const STYLES = {
  careful,
  quick: { ...careful, reaction: 0.2, slips: 0 },
  upright: { ...careful, screen: SCREENS.upright },
  bomber: { ...careful, charges: 6 },
  onlyCharges: { ...careful, drills: false, charges: 99 },
  hider: { ...careful, attacks: false },
  still: { ...careful, attacks: false, dodges: false, avoids: false, waits: 'floor' },
  /** One answer to every sign: to the crack, charge as soon as a jaw is near, hold on to the hinge. */
  loop: { ...careful, trust: 0, answers: false, avoids: false, always: true },
  /** Knows the bites and the teeth, but holds on to the hinge whatever it does. */
  holds: { ...careful, answers: false },
  /** Stays where it is until a jaw comes close, and never drives toward one. */
  patient: { ...careful, closesIn: false },
  /** The same with one answer to every sign. */
  patientLoop: { ...careful, trust: 0, answers: false, avoids: false, always: true, closesIn: false },
  grounded: { ...careful, waits: 'floor' },
} as const satisfies Record<string, Style>;

/** What they press. `cut` is the key for Short cut. */
export type Keys = Partial<Controls> & { readonly cut?: boolean };

/** What the screen shows at one moment. */
export interface View {
  readonly light: { readonly gap: number | null; readonly crack: number | null; readonly key: object } | null;
  /** The column of the tips of each jaw, if they are on the screen. */
  readonly tips: readonly (number | null)[];
  readonly isStopped: boolean;
  readonly isInside: boolean;
  readonly isHot: boolean;
  readonly rows: readonly number[];
}

export function look(g: Game, v: Vise, { screen }: Style): View {
  const { rig } = g;
  const bite = biteOf(v);
  const isLit = bite && v.turn.kind !== 'part' && v.turn.kind !== 'hinge';
  // The camera stops at the floor and shows a bit of it, so the whole screen is above that.
  const middle = Math.min(rig.y, FLOOR + 1.5 - screen.upDown);
  const seen = (slot: number): number | null => {
    if (!bite) return null;
    const y = slotTop(bite, slot) + VISE.slotRows / 2;
    return Math.abs(y - middle) < screen.upDown + 0.5 ? y : null;
  };
  return {
    light: isLit ? { gap: seen(bite.gap), crack: seen(bite.crack), key: bite } : null,
    tips: SIDES.map((side) => (wholeSides(v).includes(side) && Math.abs(tipsOf(v, side) - rig.x) < screen.across ? tipsOf(v, side) : null)),
    isStopped: (bite?.stop ?? 0) > 0 || (bite?.grind?.left ?? VISE.grindSeconds) < VISE.grindSeconds,
    isInside: v.turn.kind === 'hinge',
    isHot: v.turn.kind === 'hinge' && v.turn.heat > 0,
    rows: v.shots.filter(({ row }) => Math.abs(row + 0.5 - middle) < screen.upDown).map(({ row }) => row + 0.5),
  };
}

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

/** `watch` sees the game after every step. */
export function simulate(g: Game, style: Style, limit = 400, watch: (g: Game) => void = () => {}): Fight {
  const v = viseOf(g);
  const { rig } = g;
  const rng = makeRng(g.seed ^ 0x51f15e);
  const views: View[] = [];
  const late = Math.round(style.reaction / DT);
  const count = { bites: 0, bitten: 0, tooth: 0, burned: 0, opened: 0 };
  let [seconds, planIn, charges, slip] = [0, 0, style.charges, false];
  let last: object | null = null;
  let input: Partial<Controls> = {};
  for (; seconds < limit && g.status.kind === 'active' && v.mode !== 'fallen'; seconds += DT) {
    views.push(look(g, v, style));
    const view = views.length > late ? views.shift() : undefined;
    if (view?.light && view.light.key !== last) { last = view.light.key; slip = rng() < style.slips; }
    planIn -= DT;
    if (planIn <= 0 && view) {
      planIn = 0.04;
      const { cut, ...keys } = plan(g, v, style, view, slip);
      input = keys;
      if (cut) askCut(g);
      if (view.isInside && charges > 0 && v.braced <= 0 && g.charges.length === 0) { charges -= 1; g.items.breach = 1; useItem(g, 'breach'); }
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
function flyTo(g: Game, y: number): Partial<Controls> {
  const { rig } = g;
  // It drops for a moment after the key is up, and rises for one after it is down.
  return { up: rig.y + rig.vy * (rig.vy > 0 ? 0.2 : 0.08) > y + 0.08 };
}

/** The nearest height that no tooth flies at. */
function clearHeight(rows: readonly number[], y: number): number {
  const isClear = (at: number): boolean => rows.every((row) => Math.abs(row - at) > RIG.halfHeight + VISE.toothRadius + 0.12);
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

export function plan(g: Game, v: Vise, style: Style, view: View, slip: boolean): Keys {
  const { rig } = g;
  const { turn } = v;
  if (rig.y < CEILING + 0.4) return {};
  const wait = style.waits === 'floor' ? FLOOR - RIG.halfHeight : CEILING + 7;
  // They hold the key of the charge until they are at the hinge.
  if (view.isInside && turn.kind === 'hinge') {
    if (!style.drills) return {};
    const isLeft = turn.side === 0;
    const isIn = across(turn.side, rig.x) < v.jaws[turn.side].out;
    // A tooth comes through the lower half of the hole, so they press against the top of it.
    const top = slotTop(turn.bite, turn.bite.crack);
    if (!isIn) return {};
    if (view.isHot && style.answers) {
      const far = across(turn.side, rig.x) - RIG.halfWidth - (v.jaws[turn.side].out - VISE.roomDepth);
      const back = far < VISE.heatReach + 0.25;
      return { left: back && !isLeft, right: back && isLeft };
    }
    return { left: isLeft, right: !isLeft, up: style.answers && view.rows.some((row) => row > top + 1 && row < top + 2) };
  }
  if (rig.action.kind === 'charging') return rig.action.dir < 0 ? { left: true } : { right: true };
  const { light } = view;
  if (light && !slip && style.dodges) {
    const canAttack = style.attacks && light.crack !== null && (g.cut.wait < 1 || style.always);
    const goal = canAttack ? light.crack : light.gap;
    if (goal === null) return flyTo(g, clearHeight(view.rows, rig.y));
    if (canAttack) {
      const isInRow = Math.abs(rig.y - goal) < VISE.slotRows / 2 - 0.05;
      for (const side of SIDES) {
        const tip = view.tips[side];
        if (tip === null || tip === undefined || turn.kind !== 'close') continue;
        // What they see is a moment old. A jaw that moved then has come closer, or has stopped by now.
        const far = Math.abs(tip - rig.x) - (view.isStopped ? 0 : VISE.speed * style.reaction * style.trust);
        const toward = { left: side === 0, right: side === 1 };
        if (isInRow && far < CHARGE_REACH) return { ...flyTo(g, goal), ...toward, cut: true };
        // It stopped a bit too far away, so they go closer.
        if (style.closesIn && view.isStopped && far < CHARGE_REACH + 3) return { ...flyTo(g, goal), ...toward };
      }
    }
    return { ...flyTo(g, goal), ...inward(g, style) };
  }
  if (style.avoids && view.rows.length > 0) return flyTo(g, clearHeight(view.rows, rig.y));
  return { ...(wait >= FLOOR - 1 ? {} : flyTo(g, wait)), ...inward(g, style) };
}

