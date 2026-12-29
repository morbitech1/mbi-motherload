import { describe, expect, it } from 'vitest';
import { DIG, FLIP, RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { dangerAt } from '../src/sim/boss';
import { askFlip } from '../src/sim/flip';
import { step, useItem } from '../src/sim/game';
import { KEEPER } from '../src/sim/keeper';
import { LISTENER, type Side, type Spot } from '../src/sim/listener';
import { isInGround, soilSeconds } from '../src/sim/rig';
import { maxFuel, maxHull, NO_INPUT, type Controls, type Game, type Pull } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { slotTop, VISE, type Bite, type Vise } from '../src/sim/vise';
import { setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { bossAt, choirOf, DT, keeperOf, listenerOf, plainGame, run, until, viseOf } from './helpers';
import { enterKeeper, simulateKeeper, STYLES as KEEPER_STYLES } from './keeperPilot';
import { enterChamber, hasWayOut, simulate as simulateListener, STYLES as LISTENER_STYLES } from './listenerPilot';
import { giveFlip } from './turned';
import { asPerson, enterVise, simulate as simulateVise, STYLES as VISE_STYLES } from './visePilot';

/** Gravity is turned over by the driver, for so many seconds more. */
const turned = (g: Game, left: number = FLIP.seconds): Game => { giveFlip(g); Object.assign(g.flip, { pull: -1, left, by: 'driver', wait: FLIP.wait }); return g; };

// ---- The Listener ------------------------------------------------------------

/** Chamber full of loose ground, except for one shaft of one column. The rig is in it, and the Listener is awake. */
function inShaft(top: number, bottom: number, y: number, drill = 4): Game {
  const g = plainGame(1, bossAt('listener'));
  Object.assign(g.upgrades, { drill, hull: 4, tank: 4, engine: 4, cooling: 4, lamp: 4 });
  g.world.cells.fill(CELL.loose, CEILING * WORLD.width);
  for (let row = top; row <= bottom; row++) setCell(g.world, 15, row, CELL.empty);
  g.radioLog.push('d470', 'wake', 'half');
  Object.assign(g.rig, { x: 15.5, y, vx: 0, vy: 0, hull: maxHull(g), fuel: maxFuel(g), grounded: false });
  listenerOf(g).mode = 'fighting';
  listenerOf(g).act = { kind: 'roam', left: 1e6 };
  return g;
}
const spot = (floor: number, side: Side, column = 15): Spot => ({ side, column, floor, top: floor - (side === 'left' || side === 'right' ? LISTENER.tall : LISTENER.rows) });
/** The seconds that the sign of this attack lasts, if it shows with the next step. */
function signOf(g: Game, at: Spot, held: Partial<Controls> = {}): number {
  const l = listenerOf(g);
  l.act = { kind: 'feint', left: DT / 2, lie: spot(FLOOR, 'below', 30), spot: at, blind: true };
  run(g, DT, held);
  expect(l.act).toMatchObject({ kind: 'rise', spot: { side: at.side } });
  return l.act.left;
}

describe('the Listener, for a rig that falls up', () => {
  const MIDDLE = CEILING + 7;
  /** The same row as seen from the other end of the chamber. */
  const over = (row: number): number => 2 * MIDDLE - row;

  it.each(['below', 'left', 'right', 'above'] as const)('shows its sign for as long as if the chamber was upside down, and leaves a way out: from %s', (side) => {
    for (const drill of [3, 4]) for (const [top, bottom, y] of [[MIDDLE - 3, MIDDLE + 3, MIDDLE + 2.5], [MIDDLE - 2, MIDDLE, MIDDLE - 1.5], [MIDDLE - 1, MIDDLE - 1, MIDDLE - 1 + RIG.halfHeight]] as const) {
      const row = Math.floor(y);
      const at = side === 'left' || side === 'right' ? spot(row + 2, side) : spot(bottom + 1, side);
      const g = turned(inShaft(top, bottom, y, drill));
      const seconds = signOf(g, at);
      expect(hasWayOut(g, {}), `row ${row - CEILING}, drill ${drill}`).toBe(true);

      const same = inShaft(over(bottom) - 1, over(top) - 1, over(y), drill);
      const flipped = side === 'below' ? 'above' : side === 'above' ? 'below' : side;
      expect(seconds).toBeCloseTo(signOf(same, { side: flipped, column: 15, floor: over(at.top), top: over(at.floor) }), 5);
    }
  });

  it('counts that the rig falls back, with the way out after that', () => {
    // On the ceiling of the shaft, the drill is above the attack at once. But then gravity turns, and the rig falls into it.
    for (const left of [0.1, 0.5, 0.9]) {
      const g = turned(inShaft(MIDDLE - 3, MIDDLE + 3, MIDDLE - 3 + RIG.halfHeight), left);
      const seconds = signOf(g, spot(MIDDLE + 4, 'below'));
      expect(hasWayOut(g, {}), `${left} s left`).toBe(true);
      expect(seconds).toBeGreaterThan(left + LISTENER.seeSeconds);
    }
  });

  it('counts the dig into the ceiling that still goes on when the turn ends', () => {
    for (const drill of [2, 3]) {
      const g = turned(inShaft(MIDDLE - 1, MIDDLE + 3, MIDDLE - 1 + RIG.halfHeight, drill), 0.2);
      until(g, () => g.rig.action.kind === 'digging', { down: true }, 0.2);
      const { left } = g.flip;
      const seconds = signOf(g, spot(MIDDLE + 4, 'below'), { down: true });
      // After that, it falls to the floor of the shaft and digs to the side.
      const back = signOf(inShaft(MIDDLE - 1, MIDDLE + 3, MIDDLE - 1 + RIG.halfHeight, drill), spot(MIDDLE + 4, 'below'));
      expect(seconds).toBeGreaterThan(left + back + soilSeconds(g, MIDDLE) * DIG.looseShare - 0.1);
      expect(hasWayOut(g, { down: true }), `drill ${drill}`).toBe(true);
    }
  });

  it('counts that also if the rig is out of its way in time, but falls back while the Listener is still there', () => {
    const at = spot(MIDDLE + 4, 'below');
    const signWith = (left: number): number => signOf(turned(inShaft(MIDDLE - 3, MIDDLE + 3, MIDDLE - 3 + RIG.halfHeight), left), at);
    const seconds = signWith(FLIP.seconds);
    expect(signWith(seconds + LISTENER.burstSeconds / 2)).toBeGreaterThan(seconds + LISTENER.burstSeconds / 2);
  });

  it('knows that there is no way out under the floor, whatever is open above the chamber', () => {
    // As long as for a rig that falls down right under the roof of the chamber, because that is no way out either.
    const same = signOf(inShaft(CEILING, CEILING + 1, CEILING + 1.5, 3), { side: 'left', column: 15, floor: CEILING + LISTENER.tall, top: CEILING });
    for (const isOpen of [false, true]) {
      const g = turned(inShaft(FLOOR - 2, FLOOR - 1, FLOOR - 1.5, 3));
      if (isOpen) for (let row = CEILING - 8; row < CEILING; row++) setCell(g.world, 15, row, CELL.empty);
      expect(signOf(g, spot(FLOOR, 'left')), isOpen ? 'open' : 'closed').toBeCloseTo(same, 5);
      expect(hasWayOut(g, {})).toBe(true);
    }
  });

  it('counts a turn that the driver has asked for already, because it comes as soon as the dig ends', () => {
    const digging = (asks: boolean): Game => {
      const g = inShaft(MIDDLE - 5, MIDDLE, MIDDLE + 1 - RIG.halfHeight);
      giveFlip(g);
      until(g, () => g.rig.action.kind === 'digging', { left: true }, 2);
      const { action } = g.rig;
      if (action.kind !== 'digging') throw new Error('it does not dig');
      action.elapsed = action.duration - 0.2;
      if (asks) askFlip(g);
      return g;
    };
    const at = spot(MIDDLE + 1, 'left', 14);
    const g = digging(true);
    expect(signOf(g, at)).toBeGreaterThanOrEqual(signOf(digging(false), at));
    until(g, () => g.flip.pull < 0);
    const asked = digging(true);
    signOf(asked, at);
    expect(hasWayOut(asked, {})).toBe(true);
  });

  it.each([1, -1] as const)('counts the dig that begins with the landing, if the driver holds Down in the air: gravity %d', (pull) => {
    const g = inShaft(MIDDLE - 3, MIDDLE + 3, MIDDLE + pull * 1.5 + 0.5);
    if (pull < 0) turned(g);
    Object.assign(g.rig, { vy: 5 * pull, press: 'old' });
    signOf(g, spot(MIDDLE + 4, 'below'), { down: true });
    expect(hasWayOut(g, { down: true })).toBe(true);
  });

  it('hears a dig into the ceiling, but not one out of the chamber', () => {
    const heard = (row: number): boolean => {
      const g = turned(inShaft(row, row + 2, row + RIG.halfHeight));
      Object.assign(g.rig, { grounded: true });
      Object.assign(g, { rng: Object.assign(() => 0, { state: 1 }) });
      until(g, () => g.rig.action.kind === 'digging', { down: true }, 2);
      run(g, DT);
      return listenerOf(g).act.kind === 'come';
    };
    expect([heard(CEILING + 5), heard(CEILING)]).toEqual([true, false]);
  });
});

describe('the open throat of the Listener', () => {
  /** The throat is open in the floor of a low room. The rig is on its ceiling, or in a hole beside the throat. */
  const gaping = (y: number, pull: Pull): Game => {
    const floor = CEILING + 8;
    const g = inShaft(floor - 3, floor - 1, y);
    for (let x = 11; x < 20; x++) for (let row = floor - 3; row < floor; row++) setCell(g.world, x, row, CELL.empty);
    setCell(g.world, 17, floor, CELL.empty);
    listenerOf(g).act = { kind: 'gape', left: 60, spot: spot(floor, 'below'), shakeAt: 0 };
    g.rig.x = 17.5;
    if (pull < 0) turned(g);
    return g;
  };

  it('is nothing that a driver on the ceiling drills at, or that takes in a rig that falls up', () => {
    const floor = CEILING + 8;
    const above = gaping(floor - 3 + RIG.halfHeight, -1);
    until(above, () => above.rig.action.kind === 'digging', { down: true }, 1);
    expect(above.rig.action).toMatchObject({ dir: 'up', tx: 17, ty: floor - 4 });

    const [falls, taken] = ([-1, 1] as const).map((pull) => {
      const g = gaping(floor + 1 - RIG.halfHeight, pull);
      run(g, 0.5, { down: true });
      return g;
    });
    expect(taken!.rig).toMatchObject({ grounded: true, y: expect.closeTo(floor - RIG.halfHeight, 1) });
    expect(falls!.rig.y).toBeLessThan(floor - 0.9);
  });
});

// ---- The others ---------------------------------------------------------------

/** An empty chamber with this boss, and the rig in the middle of it. */
function inRoom(kind: 'keeper' | 'choir' | 'vise', y = CEILING + 5): Game {
  const g = plainGame(1, bossAt(kind));
  Object.assign(g.upgrades, { drill: 4, hull: 4, tank: 4, engine: 4, cooling: 4 });
  g.world.cells.fill(CELL.empty, CEILING * WORLD.width);
  Object.assign(g.rig, { x: 20.5, y, vx: 0, vy: 0, grounded: false, hull: maxHull(g), fuel: maxFuel(g) });
  g.boss.mode = 'fighting';
  g.radioLog.push('wake', 'half');
  return g;
}

describe('the Keeper, for a rig that falls up', () => {
  it('has no spines to point at while the rig hangs over them for longer than they are out', () => {
    const soon = (pull: Pull, left: number): number => {
      const g = inRoom('keeper', CEILING + RIG.halfHeight);
      const k = keeperOf(g);
      if (pull < 0) turned(g, left);
      Object.assign(k, { x: 20.5, attack: { kind: 'windup', next: 'spines', left: 0.5 }, lastMove: 'spines' });
      return dangerAt(g)?.soon ?? Infinity;
    };
    const falls = soon(1, 0);
    expect(soon(-1, 3)).toBeCloseTo(3 + falls, 5);
    expect(soon(-1, 0.2)).toBeCloseTo(0.2 + falls, 5);
  });

  it('holds neither a rig nor a charge on its back that falls up through it', () => {
    const g = inRoom('keeper');
    const k = keeperOf(g);
    turned(g);
    Object.assign(k, { x: 20.5, attack: { kind: 'stalk', left: 60 } });
    const back = k.y - KEEPER.halfHeight;
    // Right after a hit, the rig can be in its body.
    Object.assign(g.rig, { y: back + 0.8, vy: 0, mercy: 5 });
    g.items.cap = 1;
    useItem(g, 'cap');
    run(g, 0.6);
    expect([g.rig.onBoss, g.rig.y < back - 1, g.charges[0]!.on, g.charges[0]!.y < back - 1]).toEqual([false, true, null, true]);
  });

  it('jumps into a rig right above its back, and does not take it along', () => {
    const g = inRoom('keeper');
    const k = keeperOf(g);
    turned(g);
    k.x = 20.5;
    const back = k.y - KEEPER.halfHeight;
    Object.assign(k, { attack: { kind: 'windup', next: 'leap', left: DT / 2 }, lastMove: 'spines' });
    Object.assign(g.rig, { y: back - RIG.halfHeight - 0.3, vy: 0.5 });
    run(g, 0.3, { up: true });
    expect(g.rig.onBoss).toBe(false);
    expect(g.rig.hull).toBeLessThan(maxHull(g));
  });
});

describe('the Choir, for a rig that falls up', () => {
  it('follows it, also while the driver holds Down, because that aims at the ceiling', () => {
    const far = (pull: Pull): number => {
      const g = inRoom('choir', CEILING + 9);
      const c = choirOf(g);
      c.turn = { kind: 'rest', left: 1e6 };
      Object.assign(c, { center: 14 });
      const before = c.bells.map(({ x }) => x);
      if (pull < 0) turned(g);
      Object.assign(g.rig, { press: 'new' });
      run(g, 0.2, { down: true });
      return Math.max(...c.bells.map(({ x }, i) => Math.abs(x - (before[i] ?? NaN))));
    };
    expect(far(1)).toBe(0);
    expect(far(-1)).toBeGreaterThan(0.3);
  });
});

describe('the Vise, for a rig that falls up', () => {
  /** How the teeth hit a driver who does nothing but get out of their way, and turns over whenever they can. */
  function hitsOn(seed: number, load: number): readonly string[] {
    const g = enterVise(seed, 4);
    const v = viseOf(g);
    const hits: string[] = [];
    giveFlip(g);
    simulateVise(g, { ...VISE_STYLES.hider, slips: 0, stopsWell: true, turns: seed % 2 === 0 ? 'signs' : 'ready' }, 60, () => {
      if (v.turn.kind === 'rest') v.turn.left = Math.min(v.turn.left, 0.3);
      g.flip.wait = Math.min(g.flip.wait, 3);
      g.cargo[0] = load;
      for (const e of g.events) if (e.kind === 'hurt' && e.cause !== 'fall') hits.push(`${e.cause} at ${g.playTime.toFixed(1)} s, seed ${seed}`);
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
    });
    return hits;
  }

  it('leaves time to get to the light for a driver who sees each sign after 0.3 seconds, also with a full bay', () => {
    for (const [seed, load] of [[1, 0], [2, 0], [3, 60], [4, 60]] as const) expect(hitsOn(seed, load)).toEqual([]);
  }, 30_000);

  /** Both jaws are out, and the left one covers every column up to 13. */
  function withJaws(over: Partial<Bite> = {}): { readonly g: Game; readonly v: Vise; readonly bite: Bite } {
    const g = turned(inRoom('vise'));
    const v = viseOf(g);
    const bite: Bite = { first: 0, meet: 20, gap: 1, cracked: 0, crack: 4, shows: 0, guard: null, lag: 4, way: 13 - VISE.rest, crank: 5, stop: 0, grind: null, caught: false, opened: null, ...over };
    v.jaws[0].out = v.jaws[1].out = 13;
    v.turn = { kind: 'close', bite };
    return { g, v, bite };
  }

  it('holds it under the roof of the rooms in its jaws', () => {
    for (const isAtHinge of [false, true]) {
      const { g, v, bite } = withJaws({ opened: isAtHinge ? 0 : null });
      if (isAtHinge) v.turn = { kind: 'hinge', left: VISE.hingeSeconds, side: 0, bite, next: 99, last: null, heat: 0 };
      const top = slotTop(bite, isAtHinge ? bite.crack : bite.gap);
      Object.assign(g.rig, { x: 13 - (isAtHinge ? VISE.roomDepth : VISE.gapDepth) + RIG.halfWidth + 0.1, y: top + VISE.slotRows - RIG.halfHeight, vy: 0 });
      const events = run(g, 0.7);
      expect(g.rig, isAtHinge ? 'at the hinge' : 'in the gap').toMatchObject({ grounded: true, onBoss: true });
      expect(g.rig.y).toBeCloseTo(top + RIG.halfHeight, 5);
      expect(events.some(({ kind }) => kind === 'hurt')).toBe(false);
    }
  });

  it('lets it go on up into its shaft over a jaw', () => {
    const { g } = withJaws();
    for (let row = CEILING - 6; row < CEILING; row++) setCell(g.world, 5, row, CELL.empty);
    Object.assign(g.rig, { x: 5.5, y: CEILING + 0.2, vy: -3 });
    const events = run(g, 0.4);
    expect(g.rig.y).toBeLessThan(CEILING - 1);
    expect(events.some(({ kind }) => kind === 'hurt')).toBe(false);
  });

  it('counts how far a rig still falls up before its driver can stop it', () => {
    // A full bay leaves the engine too weak to stop it below the ceiling.
    for (let seed = 1; seed <= 20; seed++) {
      const g = turned(inRoom('vise', FLOOR - 2));
      Object.assign(g.rng, { state: seed * 7919 });
      g.cargo[0] = 400;
      g.rig.vy = -10;
      const v = viseOf(g);
      Object.assign(v, { turn: { kind: 'rest', left: DT / 2 }, plan: ['bite'], led: { side: 0, times: 1 } });
      run(g, DT);
      expect(v.turn).toMatchObject({ kind: 'sign', bite: { gap: 0 } });
    }
  });

  it('never puts a light where the rig would need its engine for longer than there is time', () => {
    // From the ceiling, the engine has to push a heavy rig down. A rig that falls down would be there much sooner.
    const farthest = (pull: Pull): number => {
      let most = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const g = inRoom('vise', CEILING + RIG.halfHeight);
        Object.assign(g.rng, { state: seed * 7919 });
        g.upgrades.engine = 0;
        g.cargo[0] = 400;
        if (pull < 0) turned(g);
        const v = viseOf(g);
        Object.assign(v, { turn: { kind: 'rest', left: DT / 2 }, plan: ['bite'], led: { side: 0, times: 1 } });
        run(g, DT);
        if (v.turn.kind === 'sign') most = Math.max(most, v.turn.bite.gap * VISE.slotRows);
      }
      return most;
    };
    expect(farthest(-1)).toBeLessThan(farthest(1));
  });
});

// ---- All of them ---------------------------------------------------------------

describe('a driver who turns over in a fight', () => {
  const KEYS = [{}, { left: true }, { right: true }, { up: true }, { down: true }, { up: true, left: true }, { up: true, right: true }] as const satisfies readonly Partial<Controls>[];

  it.each(['keeper', 'choir', 'listener', 'vise'] as const)('never ends up in the ground, whatever they press, and comes down again: %s', (kind) => {
    for (let seed = 1; seed <= 3; seed++) {
      const g = enterChamber(seed, 4, bossAt(kind));
      giveFlip(g);
      const rng = makeRng(seed);
      let [held, left]: [Partial<Controls>, number] = [{}, 0];
      let turns = 0;
      for (let t = 0; t < 60; t += DT) {
        Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
        g.flip.wait = Math.min(g.flip.wait, 1);
        if ((left -= DT) <= 0) { held = KEYS[Math.floor(rng() * KEYS.length)] ?? {}; left = 0.1 + rng(); }
        if (g.rig.y < CEILING) held = g.flip.pull > 0 ? {} : { up: true };
        if (g.flip.pull > 0 && g.flip.wait === 0 && g.rig.y > CEILING) { askFlip(g); turns += 1; }
        step(g, { ...NO_INPUT, ...held }, DT);
        g.events.length = 0;
        if (g.rig.action.kind === 'free' && isInGround(g, g.rig.x, g.rig.y)) throw new Error(`in the ground after ${t.toFixed(2)} s, seed ${seed}`);
      }
      expect(turns).toBeGreaterThan(5);
      // Nothing holds the rig up there.
      g.flip.left = 0;
      run(g, 3);
      expect(g.rig.grounded || g.rig.onBoss || g.boss.mode === 'fighting').toBe(true);
      expect(g.flip.pull).toBe(1);
      expect(g.rig.y).toBeLessThanOrEqual(FLOOR - RIG.halfHeight + 1e-6);
    }
  }, 30_000);

  it('does not win without a look at the signs: hanging on the ceiling, or a turn at every sign', () => {
    for (const turns of ['ready', 'signs'] as const) for (const seed of [1, 2, 3]) {
      const lost = { won: false, lost: true };
      expect(simulateKeeper(enterKeeper(seed, 4), { ...KEEPER_STYLES.highHop, turns }), `keeper, ${turns}`).toMatchObject(lost);
      expect(simulateListener(enterChamber(seed, 4), { ...LISTENER_STYLES.loopReads, turns }, 300), `listener, ${turns}`).toMatchObject({ won: false });
      expect(simulateVise(enterVise(seed, 4), asPerson({ ...VISE_STYLES.loop, turns }), 300), `vise, ${turns}`).toMatchObject(lost);
    }
  }, 30_000);
});
