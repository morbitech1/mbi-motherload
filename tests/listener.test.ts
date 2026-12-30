import { describe, expect, it } from 'vitest';
import { CUT, FUSE_SECONDS, RIG, SIGHT, WORLD } from '../src/config';
import { bossStrength } from '../src/data/bosses';
import { CAP_DAMAGE, ITEMS, type ItemId } from '../src/data/items';
import { PARTS } from '../src/data/parts';
import { radioFor } from '../src/data/radio';
import { BRACE_SECONDS, CEILING, FLOOR } from '../src/sim/arena';
import { BLAST_FADE } from '../src/sim/blasts';
import { bossHealth, dangerAt, makeNoise } from '../src/sim/boss';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { boxOf, hurtListener, isRumbling, LISTENER, listenerBody, listenerHealth, listenerPlatforms, neckOf, throatOf, type Act, type Listener, type Noise, type Side, type Spot } from '../src/sim/listener';
import { loadGame, serialize } from '../src/sim/save';
import { driveSpeed, isInGround } from '../src/sim/rig';
import { lightOf, look, sightAt } from '../src/sim/sight';
import { maxFuel, maxHull, NO_INPUT, partValue, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, DT, listenerOf, plainGame, putInCell, run, until } from './helpers';
import { enterChamber, FULL, hasWayOut, simulate, simulateHiding, simulateRunning, STYLES, type Style } from './listenerPilot';

/** The rows of the hollow in most of these tests, and the floor under it. */
const [TOP, FLOOR_ROW] = [CEILING + 4, CEILING + 9];
const ON_FLOOR = FLOOR_ROW - RIG.halfHeight;

const open = (g: Game, from: number, to: number, top = TOP, bottom = FLOOR_ROW - 1): void => {
  for (let y = top; y <= bottom; y++) for (let x = from; x <= to; x++) setCell(g.world, x, y, CELL.empty);
};
const pack = (g: Game): void => { g.world.cells.fill(CELL.loose, CEILING * WORLD.width); };

/** Packs the chamber again, with a hollow of 7 by 3 around column 15. So there is ground on every side of it. */
function small(g: Game): Game {
  pack(g);
  open(g, 12, 18, FLOOR_ROW - 3);
  return g;
}

/** A packed chamber with one long hollow, from column 5 to column 25. The rig stands in it, and the Listener is awake. */
function inFight(x = 15.5, bossNumber = 2, seed = 1): Game {
  const g = plainGame(seed, bossNumber);
  Object.assign(g.upgrades, { drill: 4, hull: 4, tank: 4, engine: 4, cooling: 4, lamp: 4 });
  pack(g);
  open(g, 5, 25);
  Object.assign(g.rig, { x, y: ON_FLOOR, vx: 0, vy: 0, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
  g.deepestRow = WORLD.soilRows;
  g.radioLog.push('d470', 'wake', 'half');
  run(g, 2 * DT);
  expect(g.boss.mode).toBe('fighting');
  act(g, { kind: 'roam', left: 1e6 });
  return g;
}

/**
 * Fixes the dice. With 0, the Listener answers the first noise, from below, and does all that it only does sometimes.
 * With 0.99, it answers the third one, from the last side that it can take, and does none of that.
 */
function fixDice(g: Game, value: 0 | 0.99): Game {
  return Object.assign(g, { rng: Object.assign(() => value, { state: 1 }) });
}

/** Makes the Listener do this now. */
function act(g: Game, next: Act): Listener {
  const l = listenerOf(g);
  l.act = next;
  return l;
}

/** Drives at the ground beside the rig until the drill is in it. */
const startDig = (g: Game, input: Partial<Controls>): number => until(g, () => g.rig.action.kind === 'digging', input, 2);

const SIDES: readonly Side[] = ['below', 'left', 'right', 'above'];

/** How long it listens in these tests. In the game, that changes each time. */
const LISTENS = 2;
const spot = (column: number, floor = FLOOR_ROW, side: Side = 'below'): Spot => ({ side, column, floor, top: floor - (side === 'left' || side === 'right' ? LISTENER.tall : LISTENER.rows) });
const kindOf = (g: Game): string => listenerOf(g).act.kind;
const spotOf = (g: Game): Spot => {
  const { act: now } = listenerOf(g);
  if (!('spot' in now)) throw new Error(`it has no place while it does ${now.kind}`);
  return now.spot;
};
const hits = (events: readonly GameEvent[]): number => events.filter(({ kind }) => kind === 'caught').length;
const kinds = (events: readonly GameEvent[]): readonly string[] => events.map(({ kind }) => kind);
const load = (text: string): Game => {
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`the save did not load: ${JSON.stringify(loaded)}`);
  return loaded.game;
};
function use(g: Game, id: ItemId): void {
  g.items[id] = 1;
  expect(useItem(g, id)).toBe(true);
}

describe('the chamber of the Listener', () => {
  it('is packed with loose ground and has six hollows, each in its own part of the map', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { world } = plainGame(seed, 2);
      const cells = [...world.cells.slice(CEILING * WORLD.width)];
      expect(new Set(cells)).toEqual(new Set([CELL.loose, CELL.empty]));
      const empty = cells.filter((cell) => cell === CELL.empty).length;
      expect(empty).toBeGreaterThanOrEqual(6 * 3 * 4);
      expect(empty).toBeLessThanOrEqual(6 * 3 * 7);
      // Every quarter of the map has one, so the way to one is never long.
      for (let from = 0; from < WORLD.width; from += WORLD.width / 4) {
        expect(cells.some((cell, i) => cell === CELL.empty && i % WORLD.width >= from && i % WORLD.width < from + WORLD.width / 4), `seed ${seed}`).toBe(true);
      }
      // The rows at the top stay packed, so nobody falls into a hollow from the shaft.
      expect(cells.slice(0, 2 * WORLD.width).every((cell) => cell === CELL.loose)).toBe(true);
    }
  });

  it('takes the drill less time than the soil above it, and gives nothing', () => {
    const time = (cell: number): number => {
      const g = inFight(25.5);
      setCell(g.world, 26, FLOOR_ROW - 1, cell);
      startDig(g, { right: true });
      return until(g, () => g.rig.action.kind !== 'digging', {}, 5);
    };
    expect(time(CELL.loose)).toBeLessThan(time(CELL.soil) * 0.6);
    const g = inFight(25.5);
    const { cash } = g;
    run(g, 1, { right: true });
    expect(g.stats.tilesDug).toBeGreaterThan(0);
    expect([g.cash, g.cargo.reduce((sum, units) => sum + (units ?? 0), 0)]).toEqual([cash, 0]);
  });

  it('is dark: the best lamp shows 3 tiles to each side there, and no lamp shows more', () => {
    for (const lamp of PARTS.lamp.tiers.keys()) {
      const g = inFight(15.5);
      g.upgrades.lamp = lamp;
      g.seen.fill(0);
      look(g);
      const row = Math.floor(g.rig.y);
      const lit = Array.from({ length: WORLD.width }, (_, x) => x).filter((x) => sightAt(g, x, row) === 'lit');
      if (lamp === PARTS.lamp.tiers.length - 1) expect([lit[0], lit.at(-1)]).toEqual([12, 18]);
      else expect([lit[0]! >= 12, lit.at(-1)! <= 18], `lamp ${lamp}`).toEqual([true, true]);
      expect(sightAt(g, 15, row - 4)).toBe('unseen');
    }
    // The other bosses live in a room that a rig sees all of.
    expect(sightAt(inOtherChamber(0), 39, 533)).toBe('lit');
  });

  it('gets dark over the last rows of the shaft, not at once', () => {
    const reach = (y: number): number => {
      const g = plainGame(1, 2);
      g.upgrades.lamp = 5;
      putInCell(g, 20, y);
      return Math.round(lightOf(g).across * 10);
    };
    const far = [CEILING - SIGHT.dustRows - 1, CEILING - 5, CEILING - 4, CEILING - 3, CEILING - 2, CEILING - 1].map(reach);
    expect(far).toEqual([...far].sort((a, b) => b - a));
    expect(new Set(far).size).toBeGreaterThan(4);
    expect(far.at(-1)).toBeGreaterThanOrEqual(SIGHT.dustReach * 10);
  });

  it('shows the Listener wherever it is out of the ground, and what is around it stays on the map', () => {
    const g = inFight(6.5);
    open(g, 28, 36);
    g.seen.fill(0);
    for (const next of [{ kind: 'burst', left: 1e6, spot: spot(32), stuck: true, blind: false }, { kind: 'gape', left: 1e6, spot: spot(32), shakeAt: 0 }] satisfies Act[]) {
      act(g, next);
      run(g, DT);
      for (const [x, y] of [[31, FLOOR_ROW - 1], [33, TOP + 1], [32, FLOOR_ROW]] as const) expect(sightAt(g, x, y), `${next.kind} ${x}`).toBe('lit');
      expect(sightAt(g, 38, FLOOR_ROW - 1)).toBe('unseen');
    }
    act(g, { kind: 'roam', left: 1e6 });
    run(g, DT);
    expect(sightAt(g, 32, FLOOR_ROW - 1)).toBe('remembered');
  });

  it('is lit once it has fallen', () => {
    const g = inFight();
    hurtListener(g, listenerOf(g), 1e6);
    expect(sightAt(g, 39, 533)).toBe('lit');
  });
});

function inOtherChamber(bossNumber: number): Game {
  const g = plainGame(1, bossNumber);
  Object.assign(g.rig, { x: 20, y: FLOOR - RIG.halfHeight, grounded: true });
  run(g, DT);
  return g;
}

describe('the Listener as it wakes up', () => {
  const enter = (edit: (g: Game) => void = () => {}): Game => {
    const g = plainGame(1, 2);
    Object.assign(g.upgrades, { drill: 4, hull: 4, tank: 4 });
    open(g, 5, 25);
    Object.assign(g.rig, { x: 15.5, y: ON_FLOOR, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
    edit(g);
    run(g, 2 * DT);
    return g;
  };

  it('hears nothing until the driver has read what comes over the radio', () => {
    for (const number of [2, 5]) {
      const text = radioFor(number).find(({ id }) => id === 'wake')?.text ?? '';
      // That is about 250 words a minute.
      expect(LISTENER.wakeSeconds, text).toBeGreaterThanOrEqual(text.length / 25);
    }
    const g = enter();
    expect(g.boss.mode).toBe('fighting');
    expect(g.radioLog).toContain('wake');
    use(g, 'cap');
    const events: GameEvent[] = [];
    let t = 0;
    for (; kindOf(g) === 'wake'; t += DT) {
      step(g, { ...NO_INPUT, right: t > 3 }, DT);
      events.push(...g.events.splice(0));
      expect(listenerOf(g).heard).toBeNull();
      expect(dangerAt(g)).toBeNull();
    }
    expect(t).toBeCloseTo(LISTENER.wakeSeconds, 1);
    expect(kinds(events)).toEqual(expect.arrayContaining(['explosion', 'dug']));
    expect(kinds(events)).not.toContain('bossWindup');
    expect(kindOf(g)).toBe('roam');
  });

  it('takes a moment only when the driver has met it before in this run', () => {
    const g = enter((it) => { it.radioLog.push('wake'); });
    expect(until(g, () => kindOf(g) !== 'wake')).toBeCloseTo(LISTENER.againSeconds, 1);
  });

  it('goes on where it was after a reload', () => {
    const g = enter();
    run(g, 4);
    const copy = load(serialize(g));
    expect(copy.boss).toEqual(g.boss);
    expect(until(copy, () => kindOf(copy) !== 'wake')).toBeCloseTo(LISTENER.wakeSeconds - 4, 1);
  });
});

describe('what the Listener hears', () => {
  const heardBy = (g: Game, seconds: number, input: Partial<Controls> = {}): Noise | undefined => {
    run(g, seconds, input);
    return listenerOf(g).heard?.what;
  };

  it('is the drill, the ballast, a charge, and its blast', () => {
    const drill = fixDice(inFight(25.5), 0);
    startDig(drill, { right: true });
    expect(heardBy(drill, DT)).toBe('drill');
    expect([kindOf(drill), listenerOf(drill).heard]).toEqual(['come', { x: expect.closeTo(25.6, 1), floor: FLOOR_ROW, what: 'drill' }]);

    const slam = inFight();
    slam.bossesBeaten = 2;
    pack(slam);
    open(slam, 15, 15, CEILING + 1);
    Object.assign(slam.rig, { x: 15.5, y: CEILING + 2, grounded: false, fallFrom: CEILING + 1, press: 'none' });
    run(slam, DT);
    until(slam, () => slam.rig.grounded || slam.boss.kind === 'listener' && listenerOf(slam).heard !== null, { down: true });
    expect(listenerOf(slam).heard).toMatchObject({ what: 'slam', x: 15.5 });

    const charge = inFight();
    use(charge, 'cap');
    expect(listenerOf(charge).heard).toEqual({ x: 15.5, floor: FLOOR_ROW, what: 'charge' });

    const blast = inFight();
    use(blast, 'cap');
    // As if the charge had been set before the Listener could hear it.
    act(blast, { kind: 'roam', left: 1e6 }).heard = null;
    until(blast, () => blast.charges.length === 0);
    expect(listenerOf(blast).heard).toMatchObject({ what: 'blast', x: 15.5 });
  });

  it('is not the engine: driving, flying, and landing are quiet', () => {
    const g = inFight(8.5);
    for (const [input, seconds] of [[{ right: true }, 1], [{ up: true }, 0.6], [{}, 1.5], [{ left: true, up: true }, 0.5], [{}, 1.5]] as const) {
      expect(heardBy(g, seconds, input)).toBeUndefined();
    }
    expect(g.rig.grounded).toBe(true);
    expect(kindOf(g)).toBe('roam');
  });

  it('is the last loud thing: a new noise draws it away until it shows where it comes up', () => {
    const g = fixDice(inFight(25.5), 0);
    listenerOf(g).x = 2;
    startDig(g, { right: true });
    until(g, () => g.rig.action.kind !== 'digging');
    expect(kindOf(g)).toBe('come');
    Object.assign(g.rig, { x: 10.5, y: ON_FLOOR, grounded: true });
    use(g, 'cap');
    expect(listenerOf(g).heard).toMatchObject({ what: 'charge', x: 10.5 });
    until(g, () => kindOf(g) === 'rise');
    expect(spotOf(g)).toEqual(spot(10));
    // Now it has made up its mind.
    Object.assign(g.rig, { x: 5.4 });
    startDig(g, { left: true });
    run(g, 2 * DT);
    expect([kindOf(g), spotOf(g).column]).toEqual(['rise', 10]);
  });

  it('is nothing from the shaft above, so nobody calls it from where it cannot hit back', () => {
    const g = inFight();
    putInCell(g, 30, CEILING - 1);
    use(g, 'cap');
    run(g, DT);
    expect([kindOf(g), listenerOf(g).heard]).toEqual(['roam', null]);
  });
});

describe('where and when it comes up', () => {
  it('shows its sign at the noise, and the arrow points there from below', () => {
    const g = fixDice(inFight(25.5), 0);
    listenerOf(g).x = 20;
    startDig(g, { right: true });
    run(g, DT);
    expect(dangerAt(g)).toBeNull();
    until(g, () => kindOf(g) === 'rise');
    expect(spotOf(g)).toEqual(spot(25));
    const danger = dangerAt(g);
    expect(danger).toMatchObject({ x: 25.5 });
    expect(danger?.y).toBeGreaterThan(FLOOR_ROW);
    expect(until(g, () => kindOf(g) === 'burst')).toBeGreaterThanOrEqual(LISTENER.riseSeconds - 2 * DT);
  });

  it('never shows a sign for less than 0.85 seconds, however often it was beaten', () => {
    for (const round of [0, 1, 2, 3, 9]) for (const share of [1, 0.1]) {
      const g = inFight(15.5, bossAt('listener', round));
      const l = act(g, { kind: 'listen', left: LISTENS - LISTENER.settleSeconds, of: LISTENS });
      l.hp = listenerHealth(g.bossNumber) * share;
      use(g, 'cap');
      expect(kindOf(g)).toBe('rise');
      expect(until(g, () => kindOf(g) === 'burst'), `round ${round}, ${share}`).toBeGreaterThanOrEqual(LISTENER.minSign - 2 * DT);
    }
    expect(LISTENER.minSign).toBe(0.85);
    expect(bossStrength(bossAt('listener', 9)).pace * LISTENER.riseSeconds).toBeLessThan(LISTENER.minSign);
  });

  it.each([[13.5, 0], [14.2, 1], [15.5, 1], [16.8, 1], [17.5, 0]])('hits a rig at column %d %d times, from the place in columns 14 to 16', (x, times) => {
    const g = inFight(x);
    const { hull } = g.rig;
    act(g, { kind: 'rise', left: DT, spot: spot(15), blind: true });
    expect(hits(run(g, LISTENER.burstSeconds + 0.1))).toBe(times);
    expect(hull - g.rig.hull).toBeCloseTo(times * LISTENER.damage, 0);
    // The first hit never breaks a rig with parts of the middle tier.
    expect(LISTENER.damage * 3).toBeLessThan(PARTS.hull.tiers[3]!.value);
  });

  it.each([
    ['below', [{ left: true }, { right: true }]], ['above', [{ left: true }, { right: true }]],
    ['left', [{ up: true }, { down: true }]], ['right', [{ up: true }, { down: true }]],
  ] as const)('goes through the whole chamber: from %s, the ways out are these two: %o', (side, ways) => {
    const safe = ([{}, { left: true }, { right: true }, { up: true }, { down: true }] as const).filter((input) => {
      const g = inFight(15.5);
      act(g, { kind: 'rise', left: 0.9, spot: spot(15, FLOOR_ROW, side), blind: true });
      return hits(run(g, 0.9 + LISTENER.burstSeconds, input)) === 0;
    });
    expect(safe).toEqual(ways);
  });

  it('opens three columns and four rows, and leaves the ground above the chamber alone', () => {
    const g = inFight(8.5);
    act(g, { kind: 'rise', left: DT, spot: { side: 'below', column: 33, floor: CEILING + 2, top: CEILING }, blind: false });
    run(g, 0.05);
    const { left, right } = boxOf(spot(33));
    expect(right - left).toBe(3);
    for (let x = left - 1; x <= right; x++) for (let y = CEILING - 1; y <= CEILING + 2; y++) {
      expect(getCell(g.world, x, y) === CELL.empty, `${x} ${y}`).toBe(x >= left && x < right && y >= CEILING && y < CEILING + 2);
    }
    act(g, { kind: 'rise', left: DT, spot: spot(33, FLOOR), blind: false });
    run(g, 0.05);
    for (let y = FLOOR - 5; y < FLOOR; y++) expect(getCell(g.world, 33, y) === CELL.empty, `row ${y}`).toBe(y >= FLOOR - LISTENER.rows);
  });

  it('gets to both edges of the map', () => {
    for (const x of [0.5, WORLD.width - 0.5]) {
      const g = fixDice(inFight(), 0);
      open(g, 0, WORLD.width - 1);
      Object.assign(g.rig, { x, y: ON_FLOOR });
      use(g, 'cap');
      until(g, () => kindOf(g) === 'burst');
      const { left, right } = boxOf(spotOf(g));
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(WORLD.width);
      expect(x > left && x < right).toBe(true);
    }
  });
});

describe('what a hit costs', () => {
  type At = readonly [x: number, y: number];
  /** A burst from this side around column 15 has just begun, and the rig is here. There is a hole of two rows in the floor there. */
  function bursts(side: Side, [x, y]: At, blind = false, bossNumber = 2): Game {
    const g = inFight(15.5, bossNumber);
    open(g, 15, 15, FLOOR_ROW, FLOOR_ROW + 1);
    act(g, { kind: 'burst', left: LISTENER.burstSeconds, spot: spot(15, FLOOR_ROW, side), stuck: false, blind });
    Object.assign(g.rig, { x, y, grounded: false });
    return g;
  }
  /** What each of its hits costs from here on. */
  const costs = (events: readonly GameEvent[]): readonly number[] =>
    events.flatMap((event) => (event.kind === 'hurt' && event.cause !== 'fall' ? [Number(event.amount.toFixed(6))] : []));
  const costOf = (side: Side, at: At, blind = false, bossNumber = 2): readonly number[] => costs(run(bursts(side, at, blind, bossNumber), LISTENER.burstSeconds + 0.1));
  const { damage, shockwaveDamage } = LISTENER;

  const MIDDLE: At = [15.5, CEILING + 7];
  /** Ahead of its body, and on its neck behind the place that it breaks open. */
  const PLACES = {
    below: { ahead: [15.5, CEILING + 4.5], behind: [15.5, FLOOR_ROW + 1.5] }, above: { ahead: [15.5, FLOOR_ROW + 1.5], behind: [15.5, CEILING + 4.5] },
    left: { ahead: [21, CEILING + 7], behind: [9, CEILING + 7] }, right: { ahead: [9, CEILING + 7], behind: [21, CEILING + 7] },
  } as const satisfies Readonly<Record<Side, { readonly ahead: At; readonly behind: At }>>;

  it.each(SIDES)('is all of it from its body, and half from the shockwave ahead of that: from %s', (side) => {
    const { ahead, behind } = PLACES[side];
    expect([damage, shockwaveDamage]).toEqual([30, 15]);
    for (const [blind, cause] of [[false, 'listener'], [true, 'hum']] as const) {
      expect([MIDDLE, behind, ahead].map((at) => costOf(side, at, blind))).toEqual([[damage], [damage], [shockwaveDamage]]);
      // It is still a hit, also for the achievement that asks for none, and it says why the Listener came.
      expect(run(bursts(side, ahead, blind), 0.05)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'hurt', cause }), { kind: 'caught', isUnderRoof: false }]));
    }
  });

  // What counts of the rig is a bit less wide than the rig, and just as high.
  it.each([
    ['below', [15.5, CEILING + 5 - RIG.halfHeight + 0.02], [15.5, CEILING + 5 - RIG.halfHeight - 0.02]],
    ['above', [15.5, FLOOR_ROW + RIG.halfHeight - 0.02], [15.5, FLOOR_ROW + RIG.halfHeight + 0.02]],
    ['left', [17 + RIG.halfWidth * 0.6 - 0.02, CEILING + 7], [17 + RIG.halfWidth * 0.6 + 0.02, CEILING + 7]],
    ['right', [14 - RIG.halfWidth * 0.6 + 0.02, CEILING + 7], [14 - RIG.halfWidth * 0.6 - 0.02, CEILING + 7]],
  ] as const satisfies readonly (readonly [Side, At, At])[])('is all of it as soon as any part of the rig is in the place of its body: from %s', (side, inside, outside) => {
    expect([costOf(side, inside), costOf(side, outside)]).toEqual([[damage], [shockwaveDamage]]);
  });

  describe('is only paid once for each burst, and what touches the rig first counts', () => {
    it('also if a dig goes on from the shockwave into its body', () => {
      const g = bursts('left', [17.5, ON_FLOOR]);
      pack(g);
      open(g, 17, 19, FLOOR_ROW - 1);
      Object.assign(g.rig, { grounded: true });
      listenerOf(g).act = { kind: 'roam', left: 1e6 };
      startDig(g, { left: true });
      act(g, { kind: 'burst', left: LISTENER.burstSeconds, spot: spot(15, FLOOR_ROW, 'left'), stuck: false, blind: false });
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return g.rig.x < 16.8; }, { left: true });
      expect(kindOf(g)).toBe('burst');
      expect(costs([...events, ...run(g, 0.5)])).toEqual([shockwaveDamage]);
    });

    it('also if its body throws the rig into the shockwave', () => {
      const g = bursts('left', [16.8, CEILING + 7]);
      const events = run(g, LISTENER.burstSeconds - 0.05);
      expect(g.rig.x).toBeGreaterThan(17.5);
      expect(kindOf(g)).toBe('burst');
      expect(costs([...events, ...run(g, 0.5)])).toEqual([damage]);
    });

    it.each(SIDES.flatMap((side) => [[side, 1], [side, -1]] as const))('and the shockwave throws the rig away from its body: from %s, with gravity %d', (side, pull) => {
      const { left, right, top, bottom } = neckOf(spot(15, FLOOR_ROW, side));
      // So close to its body that a throw the wrong way gets there within the burst, and with room to fly up over the one from below.
      const near = { below: PLACES.below.ahead, above: [15.5, FLOOR_ROW + 1 - RIG.halfHeight], left: [right + 0.4, CEILING + 7], right: [left - 0.4, CEILING + 7] } as const satisfies Readonly<Record<Side, At>>;
      const g = bursts(side, near[side]);
      Object.assign(g.flip, { pull, left: pull > 0 ? 0 : 5 });
      open(g, 12, 19, CEILING + 2);
      const awayFrom = (): number => (side === 'left' ? g.rig.x - right : side === 'right' ? left - g.rig.x : 0);
      const before = awayFrom();
      const isInBody = (): boolean => g.rig.x + RIG.halfWidth > left && g.rig.x - RIG.halfWidth < right && g.rig.y + RIG.halfHeight > top && g.rig.y - RIG.halfHeight < bottom;
      const seen: boolean[] = [];
      until(g, () => { seen.push(isInBody()); return kindOf(g) !== 'burst'; });
      expect(g.rig.mercy).toBeGreaterThan(0);
      expect(seen).not.toContain(true);
      if (side === 'left' || side === 'right') expect(awayFrom()).toBeGreaterThan(before + 1);
    });
  });

  it.each(SIDES)('is all of it when it bites or shakes its head, wherever it came from: %s', (side) => {
    const throatHits = (x: number, left: number, shakeAt: number): readonly number[] => {
      const g = inFight(x);
      act(g, { kind: 'gape', left, spot: spot(15, FLOOR_ROW, side), shakeAt });
      return costs(run(g, 0.5));
    };
    expect([throatHits(15.5, 0.1, 0), throatHits(17.4, 2.5, 2.4), throatHits(13.6, 2.5, 2.4)]).toEqual([[damage], [damage], [damage]]);
  });

  it('is less with a better shield and more with a worse one, for both alike', () => {
    const { tiers } = PARTS.cooling;
    for (const [tier, { value }] of tiers.entries()) {
      const [body, ahead] = [MIDDLE, PLACES.left.ahead].map((at) => {
        const g = bursts('left', at);
        g.upgrades.cooling = tier;
        return costs(run(g, 0.1));
      });
      const share = (1 - value) / (1 - tiers[4]!.value);
      expect([body, ahead], `tier ${tier + 1}`).toEqual([[expect.closeTo(damage * share, 4)], [expect.closeTo(shockwaveDamage * share, 4)]]);
    }
  });

  it('is the same at every strength', () => {
    for (const round of [0, 1, 2, 3, 9]) expect([MIDDLE, PLACES.right.ahead].map((at) => costOf('right', at, true, bossAt('listener', round))), `round ${round}`).toEqual([[damage], [shockwaveDamage]]);
  });
});

describe('its throat', () => {
  const hang = (x = 15.5): Game => {
    const g = fixDice(inFight(x), 0.99);
    act(g, { kind: 'rise', left: DT, spot: spot(15), blind: false });
    g.rig.mercy = LISTENER.burstSeconds + 0.1;
    run(g, LISTENER.burstSeconds + 0.05);
    return g;
  };

  it('opens for 3.5 seconds in a hollow, and not in packed ground', () => {
    const g = hang(8.5);
    expect(kindOf(g)).toBe('gape');
    expect(LISTENER.gapeSeconds).toBe(3.5);
    expect(until(g, () => kindOf(g) !== 'gape')).toBeCloseTo(LISTENER.gapeSeconds, 1);
    const packed = inFight(8.5);
    act(packed, { kind: 'rise', left: DT, spot: spot(32), blind: false });
    expect(run(packed, LISTENER.burstSeconds + 0.05)).toContainEqual({ kind: 'burst', x: 32.5, y: FLOOR_ROW, stuck: false, isNew: true });
    expect(kindOf(packed)).toBe('sink');
  });

  it.each([[6, 'gape'], [5, 'sink']])('needs %d of the 9 cells over the floor to be open: then it goes on to %s', (cells, next) => {
    const g = inFight(8.5);
    for (let i = 0; i < cells; i++) setCell(g.world, 31 + (i % 3), FLOOR_ROW - 1 - Math.floor(i / 3), CELL.empty);
    act(g, { kind: 'rise', left: DT, spot: spot(32), blind: false });
    run(g, LISTENER.burstSeconds + 0.05);
    expect(kindOf(g)).toBe(next);
  });

  it('opens at the second noise in the hole that it made itself, so a driver without a hollow can make one', () => {
    const g = inFight(8.5);
    act(g, { kind: 'rise', left: DT, spot: spot(32), blind: false });
    run(g, LISTENER.burstSeconds + LISTENER.sinkSeconds + 0.1);
    expect(kindOf(g)).toBe('roam');
    fixDice(g, 0);
    // At the edge of the hole, where the drill can call it.
    Object.assign(g.rig, { x: 33.5, y: ON_FLOOR, vx: 0, grounded: true });
    listenerOf(g).act.left = 1e6;
    startDig(g, { right: true });
    until(g, () => kindOf(g) === 'burst');
    expect(listenerOf(g).act).toMatchObject({ stuck: true });
  });

  it('stays shut if it catches the rig on its way out, and the game says why', () => {
    const comes = (x: number, mercy = 0, side: Side = 'below'): readonly [string, number, readonly GameEvent[]] => {
      const g = inFight(x);
      act(g, { kind: 'rise', left: DT, spot: spot(15, FLOOR_ROW, side), blind: false });
      g.rig.mercy = mercy;
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return kindOf(g) === 'gape' || kindOf(g) === 'sink'; });
      return [kindOf(g), hits(events), events.filter(({ kind }) => kind === 'hitWasted')];
    };
    expect(comes(15.5)).toEqual(['sink', 1, [{ kind: 'hitWasted', why: 'It caught you, so its throat stays shut' }]]);
    expect(comes(18.5)).toEqual(['gape', 0, []]);
    // The shockwave is enough. Otherwise a driver could wait right ahead of it, and pay half for each open throat.
    expect(comes(21, 0, 'left')).toEqual(comes(15.5));
    // Right after another hit, nothing hits the rig.
    expect(comes(15.5, 2)).toEqual(['gape', 0, []]);
  });

  it('takes damage until it snaps shut, and a bite heals three quarters of what it lost since it came', () => {
    const closes = (stays: boolean, hp: number, lost: number): readonly [number, readonly GameEvent[]] => {
      const g = inFight();
      const l = act(g, { kind: 'gape', left: LISTENER.closeSeconds, spot: spot(15), shakeAt: 0 });
      Object.assign(l, { hp, lost });
      Object.assign(g.rig, { x: stays ? 15.5 : 18.5 });
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return kindOf(g) === 'sink'; });
      events.push(...g.events.splice(0));
      return [l.hp, events.filter(({ kind }) => kind === 'hitWasted')];
    };
    const healed = [{ kind: 'hitWasted', why: 'It bit you, and that heals it' }];
    expect(closes(true, 600, 300)).toEqual([825, healed]);
    expect(closes(false, 600, 300)).toEqual([600, []]);
    expect(closes(true, 1290, 300)).toEqual([listenerHealth(2), healed]);
    // Without a loss there is nothing to give back, and nothing to say.
    expect(closes(true, 600, 0)).toEqual([600, []]);
    const g = inFight();
    const l = act(g, { kind: 'gape', left: LISTENER.closeSeconds, spot: spot(15), shakeAt: 0 });
    const { hp } = l;
    run(g, LISTENER.closeSeconds - 0.1, { down: true });
    expect(l.hp).toBeLessThan(hp - 0.7 * LISTENER.drillDamagePerSecond * partValue(g, 'drill'));
  });

  it('stays shut for a rig that went up into the shaft, and the game says why', () => {
    const bursts = (isAway: boolean, isHollow = true): readonly [string, readonly GameEvent[]] => {
      const g = inFight();
      if (!isHollow) pack(g);
      act(g, { kind: 'rise', left: DT, spot: spot(15), blind: false });
      Object.assign(g.rig, { mercy: 1e9 });
      if (isAway) putInCell(g, 30, CEILING - 2);
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return kindOf(g) === 'gape' || kindOf(g) === 'sink'; });
      return [kindOf(g), events.filter(({ kind }) => kind === 'hitWasted')];
    };
    expect(bursts(false)).toEqual(['gape', []]);
    expect(bursts(true)).toEqual(['sink', [{ kind: 'hitWasted', why: 'You left, so its throat stays shut' }]]);
    // In packed ground, it stays shut anyway.
    expect(bursts(true, false)).toEqual(['sink', []]);
  });

  it('is the only place where the drill hurts it, and only while it is open', () => {
    const hurt = (g: Game, seconds: number, input: Partial<Controls>): number => {
      const { hp } = listenerOf(g);
      run(g, seconds, input);
      return hp - listenerOf(g).hp;
    };
    const g = hang();
    run(g, 0.3);
    expect(g.rig.onBoss).toBe(true);
    expect(hurt(g, 1, { down: true }) / (LISTENER.drillDamagePerSecond * PARTS.drill.tiers[4]!.value)).toBeCloseTo(1, 1);
    expect(hurt(g, 0.5, {})).toBe(0);
    expect(hurt(hang(8.5), 1, { down: true })).toBe(0);
  });

  it.each([1, 2, 3, 4])('opens for a driver who goes by the first words over the radio in the first row, in world %d', (seed) => {
    const g = enterChamber(seed, 4);
    until(g, () => kindOf(g) === 'roam');
    fixDice(g, 0);
    // Makes a noise, moves away, comes back once it is gone, and makes the next noise in the hole.
    startDig(g, { right: true });
    until(g, () => kindOf(g) === 'come');
    until(g, () => kindOf(g) === 'rise', { right: true });
    const { column } = spotOf(g);
    expect(dangerAt(g)).toMatchObject({ x: column + 0.5 });
    const first: GameEvent[] = [];
    for (let t = 0; t < 3 && kindOf(g) !== 'sink'; t += DT) { step(g, { ...NO_INPUT, right: g.rig.x < column + 3 }, DT); first.push(...g.events.splice(0)); }
    expect(first).toContainEqual(expect.objectContaining({ kind: 'burst', isNew: true, stuck: false }));
    expect(hits(first)).toBe(0);
    until(g, () => kindOf(g) === 'roam');
    listenerOf(g).act.left = 1e6;
    until(g, () => g.rig.action.kind === 'digging', { left: true });
    const second: GameEvent[] = [];
    for (let t = 0; t < 4 && kindOf(g) !== 'gape'; t += DT) { step(g, { ...NO_INPUT, right: kindOf(g) !== 'roam' && g.rig.x < column + 3 }, DT); second.push(...g.events.splice(0)); }
    expect(second).toContainEqual(expect.objectContaining({ kind: 'burst', isNew: false, stuck: true }));
    expect(kindOf(g)).toBe('gape');
  });

  it('makes a hole that is a hollow wherever it comes up, and says "new" for no other place', () => {
    for (let floor = CEILING; floor <= FLOOR; floor++) {
      const g = inFight(8.5);
      pack(g);
      Object.assign(listenerOf(g), { act: { kind: 'come', left: DT }, heard: { x: 32.5, floor, what: 'drill' }, x: 32.5 });
      const events = run(g, 2 * DT);
      until(g, () => kindOf(g) === 'rise');
      const place = spotOf(g);
      for (let t = 0; t < 2 && kindOf(g) !== 'sink'; t += DT) { step(g, NO_INPUT, DT); events.push(...g.events.splice(0)); }
      expect(events, `floor ${floor}`).toContainEqual(expect.objectContaining({ kind: 'burst', isNew: true, stuck: false }));
      // The same place again: now it hangs there.
      act(g, { kind: 'rise', left: DT, spot: place, blind: false });
      expect(run(g, 0.1), `floor ${floor}`).toContainEqual(expect.objectContaining({ kind: 'burst', isNew: false, stuck: true }));
    }
    // A hole that is too low is no hollow, like one in a save from before this rule.
    const g = inFight(8.5);
    pack(g);
    act(g, { kind: 'rise', left: DT, spot: { side: 'below', column: 32, floor: CEILING + 1, top: CEILING }, blind: false });
    expect(run(g, 0.1)).toContainEqual(expect.objectContaining({ kind: 'burst', isNew: false, stuck: false }));
  });

  it('snaps shut on a rig that stays, warns before that, and lets go of one that leaves in time', () => {
    const stays = hang();
    until(stays, () => dangerAt(stays) !== null);
    const { act: now } = listenerOf(stays);
    expect(now.kind).toBe('gape');
    expect(now.left).toBeCloseTo(LISTENER.closeSeconds, 1);
    expect(now.left).toBeGreaterThanOrEqual(LISTENER.minSign);
    const events = run(stays, LISTENER.closeSeconds + 0.1);
    expect(kinds(events)).toContain('snap');
    expect(hits(events)).toBe(1);

    const leaves = hang();
    until(leaves, () => dangerAt(leaves) !== null);
    const after = run(leaves, LISTENER.closeSeconds + 0.1, { left: true });
    expect(kinds(after)).toContain('snap');
    expect(hits(after)).toBe(0);
  });

  it.each([-3, -2, 2, 3])('buries the hollow when it goes, but not the only way up from a rig %d columns beside it', (beside) => {
    const g = inFight(15.5 + beside);
    pack(g);
    // The shaft comes down in the middle of the hollow, and there is no other way out.
    open(g, 12, 18, CEILING, CEILING + 4);
    open(g, 15, 15, CEILING - 3, CEILING - 1);
    Object.assign(g.rig, { y: CEILING + 5 - RIG.halfHeight });
    act(g, { kind: 'gape', left: DT, spot: spot(15, CEILING + 5), shakeAt: 0 });
    expect(kinds(run(g, 2 * DT))).toContain('caveIn');
    const reached = new Set<number>([Math.floor(g.rig.y) * WORLD.width + Math.floor(g.rig.x)]);
    for (const cell of reached) for (const next of [cell - 1, cell + 1, cell - WORLD.width, cell + WORLD.width]) if (g.world.cells[next] === CELL.empty) reached.add(next);
    expect(reached.has((CEILING - 1) * WORLD.width + 15)).toBe(true);
    // The rest of the hollow is gone.
    const filled = [...g.world.cells.slice((CEILING + 1) * WORLD.width, (CEILING + 5) * WORLD.width)].filter((cell) => cell === CELL.loose).length - 4 * (WORLD.width - 7);
    expect(filled).toBeGreaterThanOrEqual(10);
  });

  it('does not bury a rig that is in the hollow', () => {
    const inside = hang();
    inside.rig.mercy = 1e9;
    run(inside, LISTENER.gapeSeconds + 0.2);
    expect(getCell(inside.world, 15, FLOOR_ROW - 1)).toBe(CELL.empty);
  });
});

describe('Down next to its open throat', () => {
  /** From the middle of its throat to 3 tiles away, on both sides. */
  const PLACES = Array.from({ length: 25 }, (_, i) => i / 4 - 3);
  const isNear = (dx: number): boolean => Math.abs(dx) <= LISTENER.beside;
  /** Its neck lies in the hollow there, on the way to its side of the map. */
  const isOnNeck = (side: Side, dx: number): boolean => (side === 'left' && dx < 0) || (side === 'right' && dx > 0);
  const dugIn = (g: Game): number => Array.from({ length: 21 }, (_, i) => getCell(g.world, 5 + i, FLOOR_ROW)).filter((cell) => cell === CELL.empty).length;

  /** It hangs in the hollow with its throat open, and the rig stands so many tiles from the middle of that. */
  function beside(side: Side, dx: number, left = 3.9, shakeAt = 0): Game {
    const g = inFight(15.5 + dx);
    act(g, { kind: 'gape', left, spot: spot(15, FLOOR_ROW, side), shakeAt });
    return g;
  }

  describe.each(SIDES)('from %s', (side) => {
    it.each(PLACES)('drills the throat, and no ground, from %d tiles beside its middle', (dx) => {
      const g = beside(side, dx);
      const { hp } = listenerOf(g);
      const events = run(g, 1, { down: true });
      if (isNear(dx) || isOnNeck(side, dx)) {
        expect(listenerOf(g).hp).toBeLessThan(hp);
        expect(g.rig).toMatchObject({ onBoss: true, y: ON_FLOOR, action: { kind: 'free' } });
        expect(kinds(events)).not.toContain('digStart');
        expect(dugIn(g)).toBe(0);
      } else {
        expect(listenerOf(g).hp).toBe(hp);
        expect(kinds(events)).toContain('digStart');
      }
    });

    it('draws the rig away from the edge of the throat, but only as fast as the back of the Keeper does', () => {
      for (const dx of [-1.25, 1.25]) {
        const g = beside(side, dx);
        run(g, 0.1);
        expect(Math.abs(g.rig.x - 15.5)).toBeGreaterThan(0.9);
        run(g, 0.4);
        expect(Math.abs(g.rig.x - 15.5)).toBeCloseTo(0.9);
      }
    });

    it.each([1.75, 2, 2.4, -1.75, -2.4])('ends a dig straight down that is under way when it opens, %d tiles beside its middle', (dx) => {
      for (const [input, isHeld] of [[{ down: true }, true], [{}, false]] as const) {
        const g = inFight(15.5 + dx);
        g.upgrades.drill = 1;
        act(g, { kind: 'burst', left: 0.2, spot: spot(15, FLOOR_ROW, side), stuck: true, blind: false });
        g.rig.mercy = 1;
        run(g, 0.1, { down: true });
        expect(g.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
        const { hp } = listenerOf(g);
        run(g, 0.9, input);
        expect(kindOf(g)).toBe('gape');
        expect(g.rig).toMatchObject({ y: ON_FLOOR, action: { kind: 'free' }, onBoss: isHeld });
        expect(listenerOf(g).hp < hp).toBe(isHeld);
        expect(dugIn(g)).toBe(0);
      }
    });

    it('lifts the rig out of a hole of one row next to it, and into the throat', () => {
      for (const dx of [-2, 2]) {
        const g = beside(side, dx);
        setCell(g.world, 15 + dx, FLOOR_ROW, CELL.empty);
        g.rig.y = ON_FLOOR + 1;
        const { hp } = listenerOf(g);
        run(g, 1, { down: true });
        expect(g.rig).toMatchObject({ onBoss: true, y: ON_FLOOR });
        expect(listenerOf(g).hp).toBeLessThan(hp);
      }
    });

    it('does nothing at all beside it once that snaps shut, so the drill does not hold the rig there', () => {
      for (const dx of [-2.25, -1.5, 1.5, 2.25]) {
        const g = beside(side, dx, LISTENER.closeSeconds - 0.05);
        const events = run(g, LISTENER.closeSeconds - 0.1, { down: true });
        expect(g.rig.x).toBe(15.5 + dx);
        expect(kinds(events)).not.toContain('digStart');
        expect(dugIn(g)).toBe(0);
      }
    });

    it('takes the rig in while it is about to shake its head, because that is where it is safe', () => {
      for (const dx of [-2, 2]) {
        const g = beside(side, dx, 3, 3 - LISTENER.shakeSign);
        const { hull } = g.rig;
        run(g, LISTENER.shakeSign + LISTENER.shakeSeconds + 0.1, { down: true });
        expect(g.rig).toMatchObject({ onBoss: true, hull });
      }
    });

    it('lets a driver who also steers away get away, and does not dig then', () => {
      for (const dx of [-2, 2]) {
        const g = beside(side, dx);
        expect(until(g, () => Math.abs(g.rig.x - 15.5) > 2.4, { down: true, [dx < 0 ? 'left' : 'right']: true }, 1)).toBeLessThan(0.5);
        expect(g.rig.action.kind).toBe('free');
      }
    });
  });

  it('digs first if there is ground between the rig and the throat', () => {
    const g = beside('below', 2.4);
    for (let y = TOP; y < FLOOR_ROW; y++) setCell(g.world, 16, y, CELL.loose);
    expect(kinds(run(g, 0.3, { down: true }))).toContain('digStart');
  });

  it('takes the rig down from a ledge beside it', () => {
    const g = beside('below', 2);
    setCell(g.world, 17, FLOOR_ROW - 1, CELL.loose);
    g.rig.y = ON_FLOOR - 1;
    run(g, 1, { down: true });
    expect(g.rig).toMatchObject({ onBoss: true, y: ON_FLOOR });
    expect(getCell(g.world, 17, FLOOR_ROW - 1)).toBe(CELL.loose);
  });

  it('digs as always once it is gone', () => {
    const g = beside('below', 2);
    act(g, { kind: 'sink', left: 1e6, spot: spot(15) });
    expect(kinds(run(g, 0.3, { down: true }))).toContain('digStart');
  });
});

describe('when the rumble stops', () => {
  const listening = (): Game => {
    const g = inFight();
    act(g, { kind: 'roam', left: DT });
    run(g, 1.5 * DT);
    expect(kindOf(g)).toBe('listen');
    return g;
  };

  it('listens for 1.5 to 3 seconds, and never says how long', () => {
    const times = Array.from({ length: 40 }, (_, i) => {
      const g = inFight();
      g.rng.state = i * 7919;
      act(g, { kind: 'roam', left: DT });
      run(g, 1.5 * DT);
      expect(isRumbling(listenerOf(g))).toBe(false);
      const took = until(g, () => kindOf(g) !== 'listen');
      expect(isRumbling(listenerOf(g))).toBe(true);
      return took;
    });
    expect(LISTENER.listenSeconds).toEqual([1.5, 3]);
    expect(Math.min(...times)).toBeGreaterThan(1.4);
    expect(Math.min(...times)).toBeLessThan(1.8);
    expect(Math.max(...times)).toBeGreaterThan(2.7);
    expect(Math.max(...times)).toBeLessThan(3.1);
  });

  it('comes up right under the rig at any noise then, not at the noise', () => {
    const g = listening();
    use(g, 'cap');
    run(g, LISTENER.settleSeconds + 0.1);
    expect(kindOf(g)).toBe('listen');
    // The rig has driven away from its charge, but the blast is loud.
    Object.assign(g.rig, { x: 9.5 });
    until(g, () => kindOf(g) !== 'listen', {}, 2);
    expect(kindOf(g)).toBe('rise');
    expect(spotOf(g).column).toBe(9);
    expect(until(g, () => kindOf(g) === 'burst')).toBeLessThan(1);
  });

  describe.each([[1, 'a slow drill'], [2, 'a better drill'], [4, 'a fast drill']] as const)('with drill %d, %s', (drill, _) => {
    const digAt = (listened: number): Game => {
      const g = inFight(25.5);
      g.upgrades.drill = drill;
      act(g, { kind: 'listen', left: LISTENS - listened, of: LISTENS });
      startDig(g, { right: true });
      return g;
    };

    it('forgives a dig from before the rumble stopped, or from the first half second, to its end', () => {
      for (const listened of [0, LISTENER.settleSeconds - 0.1]) {
        const g = digAt(listened);
        // Without this, only a fast drill is done before the Listener hears again.
        if (g.rig.action.kind === 'digging' && drill < 4) expect(g.rig.action.duration).toBeGreaterThan(LISTENER.settleSeconds + 0.2);
        until(g, () => g.rig.action.kind !== 'digging' || kindOf(g) !== 'listen');
        expect([kindOf(g), g.rig.action.kind], `${listened}`).toEqual(['listen', 'free']);
        // The next dig counts.
        listenerOf(g).act.left = 1;
        startDig(g, { right: true });
        run(g, 2 * DT);
        expect(kindOf(g)).toBe('rise');
      }
    });

    it('hears a dig that starts later, at once', () => {
      const g = digAt(LISTENER.settleSeconds + 0.05);
      run(g, 2 * DT);
      expect(kindOf(g)).toBe('rise');
    });
  });

  it('forgives a dig that lasts longer than it listens, and counts only the next one', () => {
    const g = inFight(25.5);
    g.upgrades.drill = 0;
    startDig(g, { right: true });
    if (g.rig.action.kind === 'digging') g.rig.action = { ...g.rig.action, duration: 5 };
    act(g, { kind: 'listen', left: LISTENS, of: LISTENS }).heard = null;
    expect(until(g, () => kindOf(g) !== 'listen')).toBeCloseTo(LISTENS, 1);
    fixDice(g, 0);
    run(g, 0.5);
    expect([kindOf(g), g.rig.action.kind, listenerOf(g).heard]).toEqual(['roam', 'digging', null]);
    until(g, () => g.rig.action.kind !== 'digging', {}, 6);
    startDig(g, { right: true });
    run(g, DT);
    expect([kindOf(g), listenerOf(g).heard?.what]).toEqual(['come', 'drill']);
  });

  it('does not wait forever: a rig that makes no sound twice in a row has it under its wheels, with its throat shut', () => {
    const g = inFight();
    g.rig.mercy = 1e9;
    act(g, { kind: 'roam', left: DT });
    let listened = 0;
    let was = 'roam';
    const took = until(g, () => {
      const now = kindOf(g);
      if (now === 'listen' && was !== 'listen') listened += 1;
      was = now;
      return now === 'rise';
    });
    expect([listened, spotOf(g).column]).toEqual([LISTENER.patience, 15]);
    expect(took).toBeLessThan(12);
    until(g, () => kindOf(g) === 'burst');
    until(g, () => kindOf(g) !== 'burst');
    expect(kindOf(g)).toBe('sink');
  });

  it('says of each hit whether it came for a noise or for the engine, also after a reload', () => {
    for (const [blind, cause] of [[false, 'listener'], [true, 'hum']] as const) {
      const g = inFight();
      act(g, { kind: 'rise', left: DT, spot: spot(15), blind });
      Object.assign(g.rig, { mercy: 0.1, hull: 1 });
      run(g, 0.05);
      expect(kindOf(g)).toBe('burst');
      const copy = load(serialize(g));
      expect(run(copy, 0.2)).toContainEqual({ kind: 'wrecked', cause });
      expect(run(g, 0.2)).toContainEqual({ kind: 'wrecked', cause });
    }
  });

  it('goes to a blast that it hears then, and not under a rig in the shaft', () => {
    for (const [isInShaft, kind, column] of [[true, 'come', 10], [false, 'rise', 15]] as const) {
      const g = inFight();
      if (isInShaft) putInCell(g, 30, CEILING - 2);
      act(g, { kind: 'listen', left: 1, of: LISTENS });
      makeNoise(g, 'blast', 10.5, FLOOR_ROW);
      expect(kindOf(g)).toBe(kind);
      until(g, () => kindOf(g) === 'rise');
      expect(spotOf(g).column).toBe(column);
    }
  });

  it('does not come for a rig in the shaft, however long that is quiet', () => {
    const g = inFight();
    putInCell(g, 30, CEILING - 2);
    act(g, { kind: 'roam', left: 0.1 });
    let listened = 0;
    let was = '';
    for (let t = 0; t < 40; t += DT) {
      step(g, NO_INPUT, DT);
      const now = kindOf(g);
      if (now === 'listen' && was !== 'listen') listened += 1;
      expect(now === 'roam' || now === 'listen', now).toBe(true);
      was = now;
    }
    expect(listened).toBeGreaterThan(LISTENER.patience + 1);
    // Once it is back in the chamber, the silence counts.
    Object.assign(g.rig, { x: 15.5, y: ON_FLOOR });
    until(g, () => kindOf(g) === 'rise');
  });

  it('reaches a rig that hides in the air', () => {
    const g = inFight();
    open(g, 10, 20, CEILING);
    Object.assign(g.rig, { y: CEILING + 1.5, grounded: false });
    const l = act(g, { kind: 'listen', left: DT, of: LISTENS });
    l.quiet = LISTENER.patience - 1;
    run(g, 2 * DT);
    expect(kindOf(g)).toBe('rise');
    expect(spotOf(g).top).toBeLessThan(g.rig.y);
  });
});

describe('a charge as bait', () => {
  const swallowed = (id: ItemId, edit: (g: Game) => void = () => {}): readonly [damage: number, events: readonly GameEvent[]] => {
    const g = inFight();
    edit(g);
    use(g, id);
    Object.assign(g.rig, { x: 8.5 });
    const events: GameEvent[] = [];
    const { hp } = listenerOf(g);
    for (let t = 0; t < 8 && kindOf(g) !== 'sink'; t += DT) events.push(...run(g, DT / 2));
    return [hp - listenerOf(g).hp, events];
  };

  it.each(['cap', 'breach'] as const)('is swallowed, and a %s does its damage in there', (id) => {
    const { effect } = ITEMS[id];
    const damage = effect.kind === 'blast' ? effect.bossDamage : 0;
    // Also when the Listener has the whole map to cross, which takes longer than the fuse.
    for (const x of [15, 39]) {
      const [lost, events] = swallowed(id, (g) => { listenerOf(g).x = x; });
      expect(lost).toBeCloseTo(damage);
      expect(events).toContainEqual(expect.objectContaining({ kind: 'swallowed', isBait: true }));
      expect(kinds(events)).not.toContain('explosion');
    }
    expect((WORLD.width - 16) / LISTENER.speed + LISTENER.riseSeconds).toBeGreaterThan(FUSE_SECONDS);
  });

  it('only waits for the Listener while that is on its way to it', () => {
    const g = inFight();
    listenerOf(g).x = 39;
    use(g, 'cap');
    run(g, 0.2);
    expect(g.charges[0]?.fuse).toBeCloseTo(FUSE_SECONDS, 5);
    // Another noise draws the Listener away.
    Object.assign(g.rig, { x: 25.6 });
    startDig(g, { right: true });
    run(g, 2 * DT);
    const before = g.charges[0]?.fuse ?? 0;
    run(g, 0.2);
    expect(g.charges[0]?.fuse).toBeLessThan(before);
    until(g, () => g.charges.length === 0, {}, 5);
  });

  it.each(['feint', 'rise'] as const)('waits during a %s if the Listener comes out there, and only then', (kind) => {
    const waits = (column: number): boolean => {
      const g = inFight();
      use(g, 'cap');
      Object.assign(g.rig, { x: 8.5 });
      act(g, kind === 'feint' ? { kind, left: 0.8, lie: spot(15, FLOOR_ROW, 'above'), spot: spot(column), blind: false } : { kind, left: 0.8, spot: spot(column), blind: false });
      const { hp } = listenerOf(g);
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return kindOf(g) === 'burst'; });
      events.push(...g.events.splice(0));
      // One that waits is swallowed and does its damage. The other one goes off for nothing.
      expect([kinds(events).includes('swallowed'), kinds(events).includes('explosion')]).toEqual(hp > listenerOf(g).hp ? [true, false] : [false, true]);
      return hp > listenerOf(g).hp;
    };
    expect(0.8 + LISTENER.minSign).toBeGreaterThan(FUSE_SECONDS);
    expect([waits(15), waits(24)]).toEqual([true, false]);
  });

  it('does not wait if it lies somewhere else than the one that the Listener heard', () => {
    const g = inFight();
    listenerOf(g).x = 39;
    use(g, 'cap');
    // Several can lie there from before the fight. In a fight there is only one at a time.
    g.charges.push(...g.charges.map((charge) => ({ ...charge, x: 25.5 })));
    run(g, 0.2);
    const [heard, other] = g.charges.map(({ fuse }) => fuse);
    expect(heard).toBeCloseTo(FUSE_SECONDS, 5);
    expect(other).toBeLessThan(FUSE_SECONDS - 0.15);
  });

  it('does nothing if the Listener has just swallowed one', () => {
    const [damage, events] = swallowed('cap', (g) => { listenerOf(g).braced = 0; });
    expect(damage).toBeCloseTo(CAP_DAMAGE);
    expect(kinds(events)).not.toContain('hitWasted');
    const g = inFight();
    use(g, 'cap');
    act(g, { kind: 'rise', left: DT, spot: spot(15), blind: false }).braced = BRACE_SECONDS;
    const { hp } = listenerOf(g);
    const after = run(g, 0.05);
    expect(after).toContainEqual({ kind: 'hitWasted', why: 'The Listener is braced' });
    expect(listenerOf(g).hp).toBe(hp);
  });

  it('braces it, so a second charge in the same throat only wastes itself', () => {
    const g = inFight();
    const { hp } = listenerOf(g);
    act(g, { kind: 'gape', left: 1e6, spot: spot(15), shakeAt: 0 });
    run(g, 0.1);
    use(g, 'breach');
    until(g, () => g.charges.length === 0);
    const one = hp - listenerOf(g).hp;
    expect(one).toBeGreaterThan(0);
    // Tries all the time, for as long as the blast of the first one lasts.
    let sets = 0;
    g.items.breach = 9;
    for (let t = 0; t < BRACE_SECONDS - 0.1; t += DT) { if (useItem(g, 'breach')) sets++; step(g, NO_INPUT, DT); }
    expect(kindOf(g)).toBe('gape');
    expect([sets, hp - listenerOf(g).hp]).toEqual([0, one]);
    // A driver who waits can use the next one.
    run(g, 0.2);
    expect(useItem(g, 'breach')).toBe(true);
  });

  it.each([['swallowed', () => {}], ['wasted', (g: Game) => { listenerOf(g).braced = 9; }], ['spat out', (g: Game) => { g.charges.splice(0, 1, ...g.charges.map((charge) => ({ ...charge, seenBelow: CEILING }))); }]] as const)(
    'keeps its throat shut in a hollow, also when it is %s, and the next dig opens it again', (_, edit) => {
      // From below, so it does not hit the rig on its way.
      const g = fixDice(inFight(), 0);
      use(g, 'cap');
      edit(g);
      Object.assign(g.rig, { x: 8.5 });
      const seen = new Set<string>();
      until(g, () => { seen.add(kindOf(g)); return kindOf(g) === 'sink'; });
      expect(seen).toContain('burst');
      expect(seen).not.toContain('gape');
      expect(g.charges).toEqual([]);
      Object.assign(act(g, { kind: 'come', left: DT }), { more: 0, x: 15.5, heard: { x: 15.5, floor: FLOOR_ROW, what: 'drill' } });
      until(g, () => kindOf(g) === 'gape');
    });

  it('also keeps it shut if only its blast was heard, because it was set while the Listener was deaf, and the game says why', () => {
    const comeFor = (what: Noise): readonly [next: string, events: readonly GameEvent[]] => {
      // From below, so it does not hit the rig on its way.
      const g = fixDice(inFight(), 0);
      Object.assign(act(g, { kind: 'sink', left: 0.3, spot: spot(30) }), { more: 0 });
      if (what === 'blast') use(g, 'cap');
      else { until(g, () => kindOf(g) === 'roam'); makeNoise(g, what, 15.5, FLOOR_ROW); }
      Object.assign(g.rig, { x: 8.5 });
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return kindOf(g) === 'burst'; });
      until(g, () => { events.push(...g.events.splice(0)); return kindOf(g) !== 'burst'; });
      // The blast is over with that. It says nothing about the next attack.
      expect(listenerOf(g).heard).toBeNull();
      return [kindOf(g), events];
    };
    const [next, events] = comeFor('blast');
    expect(next).toBe('sink');
    expect(kinds(events)).not.toContain('swallowed');
    expect(kinds(events)).toContain('explosion');
    expect(events).toContainEqual({ kind: 'hitWasted', why: 'A blast keeps its throat shut' });
    expect(comeFor('slam')[0]).toBe('gape');
  });

  it('does not bring it back more often. Only the open throat does that', () => {
    const g = inFight();
    use(g, 'breach');
    Object.assign(g.rig, { x: 8.5 });
    Object.assign(act(g, { kind: 'rise', left: DT / 2, spot: spot(15), blind: false }), { more: 1 });
    until(g, () => kindOf(g) === 'sink');
    expect(listenerOf(g).hp).toBeLessThan(LISTENER.hp);
    expect(listenerOf(g).more).toBe(1);
  });

  it('is not enough to win on its own: however many a driver sets, they leave more than half of it for the drill', () => {
    const { effect } = ITEMS.breach;
    const damage = effect.kind === 'blast' ? effect.bossDamage * LISTENER.inside : 0;
    // Each one does so much of the one before. This is what they add up to without an end.
    expect(damage / (1 - BLAST_FADE)).toBeLessThan(LISTENER.hp / 2);
    // It is worth the most in there.
    expect(LISTENER.inside).toBeGreaterThan(1);
  });

  it('hurts it a fifth more in its open throat than beside it', () => {
    const blastAt = (x: number): number => {
      const g = inFight(x);
      act(g, { kind: 'gape', left: 1e6, spot: spot(15), shakeAt: 0 });
      run(g, 0.1);
      use(g, 'cap');
      const { hp } = listenerOf(g);
      const events: GameEvent[] = [];
      until(g, () => { events.push(...g.events.splice(0)); return g.charges.length === 0; }, {}, 5);
      expect([...events, ...g.events].flatMap((event) => (event.kind === 'swallowed' ? [event.isBait] : []))).toEqual(x === 15.5 ? [false] : []);
      return hp - listenerOf(g).hp;
    };
    expect(blastAt(15.5)).toBeCloseTo(1.2 * CAP_DAMAGE);
    expect(blastAt(17.5)).toBe(CAP_DAMAGE);
    expect(blastAt(23.5)).toBe(0);
  });

  it('lies on the open throat, and on nothing while the Listener moves', () => {
    const g = inFight();
    const top = (next: Act): readonly number[] => listenerPlatforms(act(g, next), false).map((platform) => platform.top);
    expect(top({ kind: 'gape', left: 1, spot: spot(15), shakeAt: 0 })).toEqual([FLOOR_ROW]);
    expect(top({ kind: 'rise', left: 1, spot: spot(15), blind: false })).toEqual([]);
    expect(top({ kind: 'burst', left: 0.1, spot: spot(15), stuck: true, blind: false })).toEqual([]);
    expect(top({ kind: 'sink', left: 1, spot: spot(15) })).toEqual([]);
  });

  it('does nothing if it falls in from the shaft, and the Listener says why', () => {
    const g = inFight();
    open(g, 15, 15, CEILING - 3, TOP);
    Object.assign(g.rig, { x: 15.5, y: CEILING - 0.6, grounded: false });
    act(g, { kind: 'rise', left: 1, spot: spot(15), blind: false });
    use(g, 'breach');
    const { hp } = listenerOf(g);
    const events = run(g, 1.2, { up: true });
    expect(kinds(events)).toContain('blastSeen');
    expect(listenerOf(g).hp).toBe(hp);
  });

  it('is not the only weight that counts: the ballast on its throat hits like one blast cap', () => {
    const g = inFight();
    g.bossesBeaten = 2;
    open(g, 15, 15, CEILING, TOP);
    act(g, { kind: 'gape', left: 1e6, spot: spot(15), shakeAt: 0 });
    Object.assign(g.rig, { x: 15.5, y: CEILING + 1, vy: 0, grounded: false, fallFrom: CEILING + 1, press: 'none' });
    const { hp } = listenerOf(g);
    const events: GameEvent[] = [];
    run(g, DT);
    for (let t = 0; t < 2 && !events.some(({ kind }) => kind === 'bossSlammed'); t += DT) { step(g, { ...NO_INPUT, down: true }, DT); events.push(...g.events.splice(0)); }
    expect(kinds(events)).toContain('bossSlammed');
    // The drill has already begun.
    expect((hp - listenerOf(g).hp) / CAP_DAMAGE).toBeCloseTo(1, 1);
  });
});

it.each([[0, 1], [1.2, 1], [2.4, 1], [2.7, 0]])('the ballast hits its open throat from %d columns beside the middle %d times, so its jaws count too', (aside, times) => {
  const g = inFight();
  g.bossesBeaten = 1;
  open(g, 8, 23, CEILING);
  act(g, { kind: 'gape', left: 4, spot: spot(15), shakeAt: 0 });
  Object.assign(g.rig, { x: 15.5 + aside, y: CEILING + 0.5, vx: 0, vy: 0, grounded: false, fallFrom: CEILING + 0.5, press: 'none' });
  run(g, DT);
  const events: GameEvent[] = [];
  until(g, () => { events.push(...g.events.splice(0)); return g.rig.grounded; }, { down: true });
  events.push(...g.events.splice(0));
  expect(events.filter(({ kind }) => kind === 'bossSlammed')).toHaveLength(times);
});

describe('after it came for a noise', () => {
  /** Lets it come up at column 32, far from the rig, as if a noise there had called it, and stops as it goes back into the ground. */
  function called(share: number, more: number, x = 15.5): Game {
    const g = small(inFight(x));
    g.rig.mercy = 1e9;
    const l = act(g, { kind: 'rise', left: DT, spot: spot(32), blind: false });
    Object.assign(l, { hp: listenerHealth(g.bossNumber) * share, more, sides: ['below'] });
    until(g, () => kindOf(g) === 'sink');
    return g;
  }
  /** The sides of all attacks from now on, until it roams again. */
  function rest(g: Game): readonly Side[] {
    const sides: Side[] = [];
    let last: Act | null = null;
    until(g, () => {
      const { act: now } = listenerOf(g);
      // It opens a lot of ground on its way, and then it could only come from below.
      if (now.kind === 'sink' && now !== last) small(g);
      if (now.kind === 'rise' && now !== last) { sides.push(now.spot.side); expect(now.blind).toBe(true); }
      last = now;
      return now.kind === 'roam';
    }, {}, 60);
    return sides;
  }

  it('comes for the rig itself as often as it has planned, and each time from another side than before', () => {
    for (const more of [0, 1, 2, 5]) for (const share of [1, 0.4]) {
      const sides = ['below', ...rest(called(share, more))];
      expect(sides, `${more} times at ${share}`).toHaveLength(more + 1);
      for (const [i, side] of sides.entries()) expect(side, `${i} of ${sides.join()}`).not.toBe(sides[i + 1]);
    }
  });

  it('goes to where the rig is then, and waits for one in the shaft', () => {
    const g = called(1, 3, 17.5);
    until(g, () => kindOf(g) === 'rise');
    expect(spotOf(g).column).toBe(17);
    const away = called(1, 3);
    putInCell(away, 30, CEILING - 2);
    until(away, () => kindOf(away) !== 'sink');
    // It hears nothing and does not listen, but it has not forgotten the rig.
    use(away, 'cap');
    for (let t = 0; t < 12; t += DT) {
      Object.assign(away.rig, { y: CEILING - 1.5, vy: 0 });
      step(away, NO_INPUT, DT);
      expect(kindOf(away)).toBe('roam');
    }
    small(away);
    putInCell(away, 15, FLOOR_ROW - 1);
    use(away, 'cap');
    until(away, () => kindOf(away) !== 'roam');
    expect(listenerOf(away)).toMatchObject({ more: 2, act: { kind: 'rise', blind: true, spot: { column: 15 } } });
  });

  it('does not count a time that the rig sat out in the shaft', () => {
    const after = (isAway: boolean, more: number): number => {
      const g = small(inFight());
      g.rig.mercy = 1e9;
      const l = act(g, { kind: 'rise', left: DT, spot: spot(15), blind: true });
      l.more = more;
      if (isAway) putInCell(g, 30, CEILING - 2);
      until(g, () => kindOf(g) === 'burst');
      return l.more;
    };
    expect([after(false, 2), after(true, 2)]).toEqual([2, 3]);
    // Also when it came because nothing was loud.
    expect([after(false, 0), after(true, 0)]).toEqual([0, 1]);
  });

  it('plans one or two of these while it has more than half of its health, and two or three below that', () => {
    const plans = (share: number): ReadonlySet<number> => new Set(Array.from({ length: 40 }, (_, seed) => {
      const g = inFight(15.5, 2, seed + 1);
      const l = listenerOf(g);
      Object.assign(l, { hp: listenerHealth(g.bossNumber) * share, lost: 400 });
      use(g, 'cap');
      until(g, () => kindOf(g) === 'rise' || kindOf(g) === 'feint');
      expect(l.lost).toBe(0);
      return l.more;
    }));
    expect(plans(0.6)).toEqual(new Set([1, 2]));
    expect(plans(0.4)).toEqual(new Set([2, 3]));
  });

  it('comes once more for each 50 health that it lost in its throat, but never more than 7 times', () => {
    const after = (lost: number): number => {
      const g = inFight(8.5);
      const l = act(g, { kind: 'gape', left: 0.05, spot: spot(15), shakeAt: 0 });
      Object.assign(l, { more: 1, lost });
      until(g, () => kindOf(g) === 'sink');
      return l.more;
    };
    expect([49, 50, 200, 1e4].map(after)).toEqual([1, 2, 5, 7]);
    // All that hurts it counts.
    const g = inFight();
    const { lost } = listenerOf(g);
    hurtListener(g, listenerOf(g), 60);
    expect(listenerOf(g).lost).toBe(lost + 60);
  });

  it('comes for the engine only once, because nothing was loud', () => {
    const g = inFight();
    g.rig.mercy = 1e9;
    listenerOf(g).hp = listenerHealth(g.bossNumber) * 0.4;
    act(g, { kind: 'listen', left: DT, of: LISTENS }).quiet = LISTENER.patience - 1;
    until(g, () => kindOf(g) === 'rise');
    expect(rest(g).slice(1)).toEqual([]);
  });
});

describe('the side that it comes from', () => {
  it.each([['left', 5 + RIG.halfWidth], ['right', 26 - RIG.halfWidth]] as const)('counts the ground under a rig that flies along a wall on its %s, and not the wall', (_, x) => {
    const g = fixDice(inFight(), 0);
    Object.assign(g.rig, { x, y: TOP + 1.5, grounded: false });
    act(g, { kind: 'listen', left: 1, of: 2 });
    makeNoise(g, 'charge', x, FLOOR_ROW);
    expect(spotOf(g)).toMatchObject({ side: 'below', floor: FLOOR_ROW });
  });

  /** Calls it with a charge at the rig, and gives the place that it picks. */
  function comes(g: Game): Spot {
    act(g, { kind: 'roam', left: 1e6 }).more = 0;
    g.charges.length = 0;
    use(g, 'cap');
    until(g, () => 'spot' in listenerOf(g).act);
    return spotOf(g);
  }

  it('is any of the four, and never the same more than twice in a row', () => {
    const g = small(inFight());
    g.rig.mercy = 1e9;
    const sides = Array.from({ length: 200 }, () => comes(g).side);
    for (const side of ['below', 'left', 'right', 'above'] as const) {
      expect(sides.filter((it) => it === side).length, side).toBeGreaterThan(25);
    }
    expect(sides.some((side, i) => side === sides[i + 1])).toBe(true);
    expect(sides.some((side, i) => side === sides[i + 1] && side === sides[i + 2])).toBe(false);
  });

  /** All sides that it takes for a charge at the rig, with the ground as it is. */
  const sidesAt = (g: Game): readonly Side[] => {
    const found = new Set(Array.from({ length: 60 }, () => comes(g).side));
    return (['below', 'left', 'right', 'above'] as const).filter((side) => found.has(side));
  };

  it('has ground to come out of: not the air above a high hollow, and not a side of the map', () => {
    expect(sidesAt(small(inFight()))).toEqual(['below', 'left', 'right', 'above']);
    const high = small(inFight());
    open(high, 14, 16, CEILING);
    expect(sidesAt(high)).toEqual(['below', 'left', 'right']);
    const corner = inFight();
    pack(corner);
    open(corner, 0, 2, FLOOR_ROW - 3);
    Object.assign(corner.rig, { x: 0.5 });
    expect(sidesAt(corner)).toEqual(['below', 'right', 'above']);
  });

  it('is only the left or the right if there is a way out over or under that', () => {
    /** The rig in a hollow of so many rows over this floor. */
    const inHollow = (floor: number, rows: number): Game => {
      const g = inFight();
      pack(g);
      open(g, 12, 18, floor - rows, floor - 1);
      g.rig.y = floor - RIG.halfHeight;
      return g;
    };
    // Nobody drills through the bottom of the world, and the drill never goes up.
    expect(sidesAt(inHollow(FLOOR, 3))).toEqual(['below', 'above']);
    expect(sidesAt(inHollow(FLOOR, 4))).toEqual(['below', 'left', 'right', 'above']);
    expect(sidesAt(inHollow(FLOOR - 1, 3))).toEqual(['below', 'left', 'right', 'above']);
  });

  it('is also the left or the right under a low roof in the bottom row, but only if the rig can drive out from under that', () => {
    const underRoof = (shaft: number): Game => {
      const g = inFight();
      pack(g);
      open(g, 15, 18, FLOOR - 1, FLOOR - 1);
      open(g, shaft, shaft, FLOOR - 6, FLOOR - 1);
      g.rig.y = FLOOR - RIG.halfHeight;
      return g;
    };
    expect(sidesAt(underRoof(18))).toEqual(['below', 'left', 'right', 'above']);
    // Ground is between the rig and this one.
    expect(sidesAt(underRoof(20))).toEqual(['below', 'above']);
  });

  /** The rig in a tunnel of three rows, between these columns. */
  const tunnel = (from: number, to: number, x: number): Game => {
    const g = inFight(x);
    pack(g);
    open(g, from, to);
    return g;
  };

  it('can be on the other side of a hollow, but not at the end of a long tunnel, as long as there is ground on the other side', () => {
    // From the right, it needs room for itself first.
    const far = 8 + LISTENER.rows - LISTENER.past - 1;
    expect(sidesAt(tunnel(7, far + LISTENER.crosses, 8.5))).toEqual(['below', 'left', 'right']);
    expect(sidesAt(tunnel(7, far + LISTENER.crosses + 1, 8.5))).toEqual(['below', 'left']);
  });

  it('is also the left or the right in the middle of a long tunnel, through all of the open air', () => {
    const g = tunnel(3, 36, 20.5);
    expect(sidesAt(g)).toEqual(['below', 'left', 'right']);
    // It hits a rig that is still in the tunnel by then, however far away.
    act(g, { kind: 'rise', left: DT, spot: spot(20, FLOOR_ROW, 'left'), blind: true });
    g.rig.x = 35.5;
    expect(hits(run(g, 2 * DT))).toBe(1);
  });

  it('is below, the left, or the right if there is no ground anywhere, but not a side of the map with no room for it', () => {
    const hall = (x: number): Game => {
      const g = inFight(x);
      open(g, 0, WORLD.width - 1, CEILING, FLOOR - 1);
      g.rig.y = FLOOR - RIG.halfHeight;
      return g;
    };
    expect(sidesAt(hall(20.5))).toEqual(['below', 'left', 'right']);
    expect(sidesAt(hall(0.5))).toEqual(['below', 'right']);
    expect(sidesAt(hall(WORLD.width - 0.5))).toEqual(['below', 'left']);
  });

  it.each([
    ['below', { left: 14, right: 17, top: CEILING, bottom: FLOOR }],
    ['above', { left: 14, right: 17, top: CEILING, bottom: FLOOR }],
    ['left', { left: 0, right: WORLD.width, top: FLOOR_ROW - 3, bottom: FLOOR_ROW }],
    ['right', { left: 0, right: WORLD.width, top: FLOOR_ROW - 3, bottom: FLOOR_ROW }],
  ] as const)('from %s, it hits all of its way, and nothing beside that', (side, way) => {
    const at = (x: number, y: number): number => {
      const g = inFight();
      open(g, 0, WORLD.width - 1, CEILING, FLOOR - 1);
      act(g, { kind: 'rise', left: DT, spot: spot(15, FLOOR_ROW, side), blind: true });
      Object.assign(g.rig, { x, y, vx: 0, vy: 0, grounded: false });
      return hits(run(g, 2 * DT));
    };
    const [x, y] = [(way.left + way.right) / 2, (way.top + way.bottom) / 2];
    const inside = [[x, y], [way.left + 0.3, y], [way.right - 0.3, y], [x, way.top + 0.2], [x, way.bottom - 0.4]] as const;
    expect(inside.map(([a, b]) => at(a, b))).toEqual([1, 1, 1, 1, 1]);
    const outside = [
      ...(way.left > 0 ? [[way.left - 0.5, y]] : []), ...(way.right < WORLD.width ? [[way.right + 0.5, y]] : []),
      ...(way.top > CEILING ? [[x, way.top - 0.5]] : []), ...(way.bottom < FLOOR ? [[x, way.bottom + 0.5]] : []),
    ].filter(([a = 0]) => a > 0.4 && a < WORLD.width - 0.4);
    expect(outside).toHaveLength(2);
    expect(outside.map(([a = 0, b = 0]) => at(a, b))).toEqual(outside.map(() => 0));
  });

  it.each(['below', 'left', 'right', 'above'] as const)('is where the red arrow points from the moment that the sign shows: %s', (side) => {
    const g = inFight(15.9);
    act(g, { kind: 'rise', left: 1, spot: spot(15, FLOOR_ROW, side), blind: false });
    const danger = dangerAt(g);
    const [dx, dy] = [(danger?.x ?? 0) - g.rig.x, (danger?.y ?? 0) - g.rig.y];
    const points = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'above' : 'below';
    expect(points).toBe(side);
  });
});

describe('the word of Quill about a low roof', () => {
  /** An attack that hits the rig, and what comes over the radio with it. */
  const hitBy = (g: Game, side: Side, floor: number): readonly string[] => {
    Object.assign(g.rig, { x: 15.5, y: floor - RIG.halfHeight, vx: 0, vy: 0, grounded: true, mercy: 0, hull: maxHull(g) });
    act(g, { kind: 'rise', left: DT, spot: spot(15, floor, side), blind: true });
    const events = run(g, LISTENER.burstSeconds);
    expect(hits(events)).toBe(1);
    return events.flatMap((event) => (event.kind === 'radio' ? [event.message.text] : []));
  };
  /** The rig in the bottom row, with so many open rows over it. */
  const under = (rows: number): Game => {
    const g = inFight();
    pack(g);
    open(g, 13, 20, FLOOR - 1 - rows, FLOOR - 1);
    return g;
  };

  it('comes once in a run, with the first hit there', () => {
    const g = under(0);
    expect(hitBy(g, 'left', FLOOR)).toEqual(['Drive out from under the roof first, then fly up.']);
    pack(g);
    open(g, 13, 20, FLOOR - 1, FLOOR - 1);
    expect(hitBy(g, 'right', FLOOR)).toEqual([]);
    const loaded = load(serialize(g));
    pack(loaded);
    open(loaded, 13, 20, FLOOR - 1, FLOOR - 1);
    expect(hitBy(loaded, 'left', FLOOR)).toEqual([]);
  });

  it('waits for a hit that the rig survives, because nobody reads it in the summary', () => {
    const g = under(0);
    g.rig.hull = 1;
    act(g, { kind: 'rise', left: DT, spot: spot(15, FLOOR, 'left'), blind: true });
    Object.assign(g.rig, { x: 15.5, y: FLOOR - RIG.halfHeight, mercy: 0 });
    run(g, LISTENER.burstSeconds);
    expect([g.status.kind, g.radioLog.includes('roof')]).toEqual(['wrecked', false]);
  });

  it('does not come if the rig could have flown up or drilled down, or if the attack was not from a side', () => {
    expect(hitBy(under(3), 'left', FLOOR)).toEqual([]);
    expect(hitBy(under(0), 'below', FLOOR)).toEqual([]);
    const g = inFight();
    pack(g);
    open(g, 13, 20, FLOOR_ROW - 1, FLOOR_ROW - 1);
    expect(hitBy(g, 'left', FLOOR_ROW)).toEqual([]);
  });
});

describe('how many noises it takes', () => {
  /** Digs tile after tile until it comes, and counts them. */
  function noises(seed: number, prepare: (g: Game) => void = () => {}): { readonly count: number; readonly stirs: readonly number[] } {
    const g = inFight(15.5, 2, seed);
    prepare(g);
    const stirs: number[] = [];
    for (let count = 1; count <= 5; count++) {
      Object.assign(g.rig, { x: 25.5, y: ON_FLOOR, vx: 0, vy: 0, grounded: true, action: { kind: 'free' } });
      setCell(g.world, 26, FLOOR_ROW - 1, CELL.loose);
      const events = run(g, 0.5, { right: true });
      for (const event of events) if (event.kind === 'stirred') stirs.push(event.times);
      if (kindOf(g) !== 'roam') return { count, stirs };
      run(g, 0.6);
    }
    throw new Error('it never came');
  }

  it('is one, two, or three for the drill, about as often each, and each one that it lets pass stirs it', () => {
    const all = Array.from({ length: 90 }, (_, i) => noises(i + 1));
    for (const count of [1, 2, 3]) expect(all.filter((it) => it.count === count).length, `${count}`).toBeGreaterThan(15);
    for (const { count, stirs } of all) expect(stirs).toEqual([1, 2].slice(0, count - 1));
  });

  it('is always one for all that is louder', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = inFight(15.5, 2, seed);
      use(g, 'cap');
      expect(kindOf(g)).toBe('come');
    }
  });

  it('does not come at once: it takes a moment that is not always the same', () => {
    const waits = Array.from({ length: 40 }, (_, seed) => {
      const g = inFight(15.5, 2, seed + 1);
      listenerOf(g).x = 15.5;
      use(g, 'cap');
      return until(g, () => kindOf(g) !== 'come');
    });
    expect(Math.min(...waits)).toBeGreaterThan(0.28);
    expect(Math.min(...waits)).toBeLessThan(0.4);
    expect(Math.max(...waits)).toBeGreaterThan(0.6);
    expect(Math.max(...waits)).toBeLessThan(0.75);
  });

  it('wanders to a noise that it let pass, so the next one is closer to it', () => {
    const g = fixDice(inFight(25.5), 0.99);
    Object.assign(listenerOf(g), { x: 8, goal: 5 });
    startDig(g, { right: true });
    expect(listenerOf(g).passed).toBe(1);
    run(g, 1);
    expect(listenerOf(g).x).toBeCloseTo(8 + LISTENER.wander, 0);
    until(g, () => Math.abs(listenerOf(g).x - 25.5) < 0.1);
  });

  it('starts from the beginning after each time that it came', () => {
    const g = fixDice(inFight(25.5), 0.99);
    listenerOf(g).passed = 2;
    startDig(g, { right: true });
    until(g, () => 'spot' in listenerOf(g).act);
    expect(listenerOf(g).passed).toBe(0);
  });

  it('leaves time to make the next noise, because it stays awake after one that it let pass', () => {
    const g = fixDice(inFight(25.5), 0.99);
    listenerOf(g).act.left = 0.2;
    startDig(g, { right: true });
    expect(listenerOf(g).passed).toBe(1);
    expect(until(g, () => kindOf(g) === 'listen')).toBeGreaterThan(LISTENER.stirSeconds - 0.1);
  });
});

describe('a false sign', () => {
  /** Below half of its health, with a charge that called it. */
  function lies(seed: number, share = 0.4): Game {
    const g = small(inFight(15.5, 2, seed));
    listenerOf(g).hp = listenerHealth(g.bossNumber) * share;
    use(g, 'cap');
    until(g, () => 'spot' in listenerOf(g).act);
    return g;
  }

  it('comes first in three of four attacks below half of its health, and never above that', () => {
    const share = (hp: number): number => Array.from({ length: 80 }, (_, i) => kindOf(lies(i + 1, hp))).filter((kind) => kind === 'feint').length / 80;
    expect(share(0.6)).toBe(0);
    expect(share(0.4)).toBeGreaterThan(0.6);
    expect(share(0.4)).toBeLessThan(0.9);
  });

  it('shows another side than the one that it comes from, for at least 0.85 s, and the real sign follows for as long', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = lies(seed);
      const { act: now } = listenerOf(g);
      if (now.kind !== 'feint') continue;
      expect(now.lie.side).not.toBe(now.spot.side);
      expect(until(g, () => kindOf(g) !== 'feint')).toBeGreaterThanOrEqual(LISTENER.minSign - 2 * DT);
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: now.spot });
      expect(until(g, () => kindOf(g) !== 'rise')).toBeCloseTo(LISTENER.minSign, 1);
    }
  });

  it('is followed by a longer real one if the rig needs longer to get out by then', () => {
    const after = (prepare: (g: Game) => void, real: Spot): Act => {
      const g = inFight();
      prepare(g);
      act(g, { kind: 'feint', left: DT, lie: spot(15, FLOOR_ROW, 'above'), spot: real, blind: false });
      until(g, () => kindOf(g) !== 'feint');
      return listenerOf(g).act;
    };
    expect(after(() => {}, spot(15)).left).toBeCloseTo(LISTENER.minSign, 1);
    // In a cell of its own, only the drill leads out.
    const inCell = after((g) => { pack(g); putInCell(g, 15, FLOOR_ROW - 1); }, spot(15));
    expect(inCell.left).toBeGreaterThan(LISTENER.minSign + 0.2);
    // Under a low roof at the bottom, nothing leads out of an attack from the side. It comes from below then.
    const atBottom = after((g) => { pack(g); putInCell(g, 15, FLOOR - 1); }, spot(15, FLOOR, 'left'));
    expect(atBottom).toMatchObject({ kind: 'rise', spot: { side: 'below', column: 15 } });
    expect(atBottom.left).toBeGreaterThan(LISTENER.minSign + 0.2);
  });

  it('never comes before an attack from the side at the bottom, because the rig may be under a low roof when that shows', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const g = inFight(15.5, 2, seed);
      pack(g);
      open(g, 12, 18, FLOOR - 4, FLOOR - 1);
      g.rig.y = FLOOR - RIG.halfHeight;
      listenerOf(g).hp = 100;
      use(g, 'cap');
      until(g, () => 'spot' in listenerOf(g).act);
      if (kindOf(g) === 'feint') expect(['below', 'above']).toContain(spotOf(g).side);
    }
  });

  it('does not fool the red arrow, which points to the real side from its first moment', () => {
    const g = inFight(15.9);
    act(g, { kind: 'feint', left: 0.8, lie: spot(15, FLOOR_ROW, 'above'), spot: spot(15, FLOOR_ROW, 'left'), blind: false });
    const danger = dangerAt(g);
    expect(danger?.x).toBeLessThan(g.rig.x - 3);
    expect(Math.abs((danger?.y ?? 0) - g.rig.y)).toBeLessThan(2);
    expect(danger?.soon).toBeCloseTo(0.8 + LISTENER.minSign);
  });

  it('hits nothing', () => {
    const g = inFight();
    act(g, { kind: 'feint', left: 0.3, lie: spot(15, FLOOR_ROW, 'above'), spot: spot(32), blind: false });
    expect(hits(run(g, 0.3 + LISTENER.minSign + LISTENER.burstSeconds))).toBe(0);
  });
});

describe('a sign for a rig that has to drill its way out', () => {
  /** The rig in a cell of its own, and it is about to come for that from this side. */
  function boxedIn(drill: number, side: Side, prepare: (g: Game) => void = () => {}): number {
    const g = inFight();
    Object.assign(g.upgrades, { drill });
    pack(g);
    putInCell(g, 15, FLOOR_ROW - 1);
    prepare(g);
    const l = act(g, { kind: 'sink', left: DT, spot: spot(32, FLOOR_ROW, side === 'below' ? 'above' : 'below') });
    const others = (['below', 'left', 'right', 'above'] as const).filter((it) => it !== side);
    // The dice only leave this side.
    for (let seed = 0; seed < 200; seed++) {
      const copy = load(serialize(g));
      Object.assign(copy.rng, { state: seed * 7919 + 1 });
      Object.assign(listenerOf(copy), { more: 1, sides: [side === 'below' ? 'above' : 'below'] });
      run(copy, 2 * DT);
      const { act: now } = listenerOf(copy);
      if (now.kind === 'rise' && now.spot.side === side) return now.left;
    }
    throw new Error(`it never came from ${side}, only from ${others.join()} (${l.act.kind})`);
  }

  it('lasts as long as its drill needs, so a slower drill gets a longer one', () => {
    const [slow, fast] = [boxedIn(3, 'below'), boxedIn(5, 'below')];
    expect(slow).toBeGreaterThan(fast + 0.2);
    expect(fast).toBeGreaterThanOrEqual(LISTENER.climbSeconds - 2 * DT);
  });

  it('also counts the rest of a dig, because that cannot stop halfway', () => {
    const signOf = (elapsed: number | null): number => {
      const g = inFight(25.5);
      const l = act(g, { kind: 'listen', left: 0.5, of: 3 });
      if (elapsed === null) { g.items.cap = 1; useItem(g, 'cap'); }
      else {
        startDig(g, { right: true });
        const { action } = g.rig;
        if (action.kind !== 'digging') throw new Error('it does not dig');
        Object.assign(action, { duration: 1.6, elapsed: 1.6 * elapsed });
        Object.assign(l, { act: { kind: 'listen', left: 0.5, of: 3 }, more: 0 });
        g.events.length = 0;
      }
      run(g, DT);
      return listenerOf(g).act.left;
    };
    // The same place, with open air to the side of it.
    expect(signOf(null)).toBeCloseTo(LISTENER.minSign, 1);
    expect(signOf(0.05)).toBeGreaterThan(signOf(0.4) + 0.5);
  });

  it('leaves a way out for a rig that still digs into the next tile before its driver sees the sign', () => {
    const g = inFight();
    pack(g);
    open(g, 20, 27, FLOOR - 5, FLOOR - 1);
    setCell(g.world, 27, FLOOR - 1, CELL.loose);
    Object.assign(g.rig, { x: 26.6, y: FLOOR - RIG.halfHeight });
    startDig(g, { right: true });
    const { action } = g.rig;
    if (action.kind !== 'digging') throw new Error('it does not dig');
    // Only the next tile has a low roof, so there is no way up from there.
    action.elapsed = action.duration - 0.09;
    act(g, { kind: 'feint', left: DT / 2, lie: spot(10), spot: spot(27, FLOOR, 'right'), blind: true });
    run(g, DT, { right: true });
    expect(kindOf(g)).toBe('rise');
    expect(hasWayOut(g, { right: true })).toBe(true);
  });

  it.each([3, 4])('counts the fall in a narrow shaft before the dig out of it, because the drill only cuts sideways from the ground: drill %d', (drill) => {
    const g = inFight();
    pack(g);
    g.upgrades.drill = drill;
    open(g, 15, 15, FLOOR_ROW - 5, FLOOR_ROW - 1);
    Object.assign(g.rig, { y: FLOOR_ROW - 4.5, vy: 0, grounded: false });
    act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15), blind: true });
    run(g, DT);
    expect(kindOf(g)).toBe('rise');
    for (const late of [0.3, 0.45]) expect(hasWayOut(g, {}, late), `${late} s`).toBe(true);
  });

  describe('or that is in the middle of Short cut', () => {
    /** The rig shoots to the right, and has so many tiles left when it hears that. */
    const shooting = (g: Game, left: number, held: Partial<Controls> = { right: true }): Game => {
      g.bossesBeaten = 3;
      askCut(g);
      until(g, () => g.rig.action.kind === 'charging' && g.rig.action.left < left, held);
      return g;
    };

    it.each(['below', 'left', 'right', 'above'] as const)('comes where Short cut ends, and leaves a way out there: from %s', (side) => {
      for (let seed = 1; seed < 40; seed++) {
        const g = small(inFight(16.5));
        shooting(g, 3);
        act(g, { kind: 'sink', left: DT / 2, spot: spot(32) });
        Object.assign(listenerOf(g), { more: 1, sides: [side === 'above' ? 'below' : 'above'] });
        Object.assign(g.rng, { state: seed * 7919 });
        run(g, DT);
        if (spotOf(g).side !== side) continue;
        expect(spotOf(g).column).toBe(20);
        expect(hasWayOut(g, {})).toBe(true);
        until(g, () => g.rig.action.kind === 'free');
        expect(g.rig.x).toBe(20.5);
        return;
      }
      throw new Error(`it never came from ${side}`);
    });

    it('does not come from a side if that ends under a low roof at the bottom, because the rig has no time to get out from there', () => {
      const sideOf = (shoots: boolean): Side => {
        const g = inFight();
        pack(g);
        open(g, 5, 16, FLOOR - 6, FLOOR - 1);
        Object.assign(g.rig, { x: 16.5, y: FLOOR - RIG.halfHeight });
        if (shoots) shooting(g, 3);
        act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(shoots ? 20 : 16, FLOOR, 'left'), blind: true });
        run(g, DT);
        expect(kindOf(g)).toBe('rise');
        expect(hasWayOut(g, {})).toBe(true);
        return spotOf(g).side;
      };
      expect([sideOf(false), sideOf(true)]).toEqual(['left', 'below']);
    });

    it.each([
      ['left', 3], ['right', 3], ['below', 3], ['above', 3], ['left', 4], ['right', 4], ['below', 4], ['above', 4],
    ] as const)('leaves a way out if the driver holds the direction, so the rig digs on after that: from %s, drill %d', (side, drill) => {
      for (const way of [-1, 1] as const) for (const left of [3.9, 3, 1.5, 0.3]) {
        const g = inFight(18.5);
        pack(g);
        open(g, way > 0 ? 14 : 18, way > 0 ? 18 : 22, FLOOR_ROW - 1, FLOOR_ROW - 1);
        g.upgrades.drill = drill;
        const held = way > 0 ? { right: true } : { left: true };
        shooting(g, left, held);
        act(g, { kind: 'feint', left: DT / 2, lie: spot(5), spot: spot(18 + way * CUT.tiles, FLOOR_ROW, side), blind: true });
        run(g, DT, held);
        expect(spotOf(g).side).toBe(side);
        for (const late of [0.3, 0.45]) expect(hasWayOut(g, held, late), `${left} tiles left, ${late} s`).toBe(true);
      }
    });

    it.each([[-1, 1], [1, WORLD.width - 2]] as const)('comes where the rig stops if the edge of the map ends it: direction %d', (way, column) => {
      const edge = way < 0 ? 0.5 : WORLD.width - 0.5;
      const g = fixDice(inFight(), 0);
      pack(g);
      open(g, way < 0 ? 0 : WORLD.width - 8, way < 0 ? 7 : WORLD.width - 1);
      // In the air, so the ground there is further down than the rig.
      Object.assign(g.rig, { x: edge - way * 2, y: TOP + 0.5, grounded: false });
      shooting(g, 3.5, way < 0 ? { left: true } : { right: true });
      act(g, { kind: 'listen', left: 0.5, of: 2 });
      makeNoise(g, 'charge', g.rig.x, FLOOR_ROW);
      expect(kindOf(g)).toBe('rise');
      expect(spotOf(g)).toMatchObject({ side: 'below', column, floor: FLOOR_ROW });
      expect(hasWayOut(g, {})).toBe(true);
      until(g, () => g.rig.action.kind === 'free');
      expect(Math.abs(g.rig.x - edge)).toBeLessThan(0.5);
    });

    it('counts the fall and the dig after it if that ends in a pocket, even with a tunnel beside it further up', () => {
      for (const left of [3, 2, 1, 0.3]) for (const held of [{ right: true }, {}]) {
        const g = inFight(18.5);
        pack(g);
        g.upgrades.drill = 3;
        open(g, 14, 18, FLOOR_ROW - 3, FLOOR_ROW - 3);
        open(g, 21, 23, FLOOR_ROW - 3, FLOOR_ROW - 1);
        g.rig.y = FLOOR_ROW - 2 - RIG.halfHeight;
        shooting(g, left);
        act(g, { kind: 'feint', left: DT / 2, lie: spot(5), spot: spot(22), blind: true });
        run(g, DT, held);
        expect(kindOf(g)).toBe('rise');
        for (const late of [0.3, 0.45]) expect(hasWayOut(g, held, late), `${left} tiles left, ${late} s`).toBe(true);
      }
    });

    it('counts the fall if that ends in the air', () => {
      const signOf = (floor: number): number => {
        const g = inFight(12.5);
        pack(g);
        open(g, 10, 18, CEILING + 1, floor - 1);
        Object.assign(g.rig, { y: CEILING + 4.5, vy: 0 });
        // With a slow engine, no sign is as short as it can be.
        g.upgrades.engine = 0;
        shooting(g, 1);
        Object.assign(listenerOf(g), { more: 1 });
        act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: { ...spot(16, floor), top: CEILING + 3 }, blind: true });
        run(g, DT);
        expect(kindOf(g)).toBe('rise');
        expect(hasWayOut(g, {})).toBe(true);
        return listenerOf(g).act.left;
      };
      // In the air, a rig needs longer to get to the side than on the ground.
      expect(signOf(CEILING + 9)).toBeGreaterThan(signOf(CEILING + 5) + 0.05);
    });
  });

  it('lasts longer the farther a rig has to drive out from under a low roof, and always long enough', () => {
    const signOf = (far: number, held: Partial<Controls>): number => {
      const g = inFight();
      pack(g);
      open(g, 13, 15 + far, FLOOR - 1, FLOOR - 1);
      open(g, 15 + far, 15 + far, FLOOR - 6, FLOOR - 1);
      g.rig.y = FLOOR - RIG.halfHeight;
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, FLOOR, 'left'), blind: true });
      run(g, DT, held);
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'left' } });
      expect(hasWayOut(g, held), `${far} columns to drive`).toBe(true);
      return listenerOf(g).act.left;
    };
    const signs = [1, 3, 6, 12].map((far) => signOf(far, {}));
    expect(signs).toEqual([...signs].sort((a, b) => a - b));
    expect(signs[3]).toBeGreaterThan((signs[0] ?? Infinity) + 1);
    // A driver who first drives the wrong way has to come back.
    expect(signOf(6, { left: true })).toBeGreaterThan(signOf(6, { right: true }) + 0.3);
  });

  it.each([['stands', 0], ['drives away from the way out', -1], ['drives to the way out', 1]] as const)('gives a rig that %s under a low roof the time to stop, to drive out, and to look around first', (_, way) => {
    const g = inFight();
    pack(g);
    open(g, 6, 20, FLOOR - 1, FLOOR - 1);
    open(g, 20, 20, FLOOR - 6, FLOOR - 1);
    Object.assign(g.rig, { x: 15.5, y: FLOOR - RIG.halfHeight, vx: way * driveSpeed(g) });
    const held = { left: way < 0, right: way > 0 };
    run(g, DT, held);
    const { top } = spot(15, FLOOR, 'left');
    act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, FLOOR, 'left'), blind: true });
    run(g, DT, held);
    expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'left' } });
    const { left } = listenerOf(g).act;
    // The driver goes on for as long as they need to see the sign. Then they lose no time at all.
    const { rig } = g;
    let seconds = LISTENER.lateSeconds;
    run(g, seconds, held);
    act(g, { kind: 'roam', left: 1e6 });
    for (; rig.y + RIG.halfHeight > top && seconds < 9; seconds += DT) {
      const [gap, stop] = [20.5 - rig.x, (rig.vx * Math.abs(rig.vx)) / (2 * RIG.groundAccel)];
      run(g, DT, Math.abs(gap) < 0.1 && Math.abs(rig.vx) < 1 ? { up: true } : rig.grounded ? { left: gap < stop, right: gap > stop } : { up: true });
    }
    expect(left - seconds).toBeGreaterThan(0.4);
    expect(left - seconds).toBeLessThan(0.7);
  });

  it.each([[9.4, 0], [9.4, -4.3], [11.8, -7], [12.1, -7]])('counts how far a rig rolls under a low roof before it can stop: from column %d, at a speed of %d', (x, vx) => {
    const g = inFight();
    pack(g);
    open(g, 5, 10, FLOOR - 1, FLOOR - 1);
    open(g, 9, 15, FLOOR - 5, FLOOR - 1);
    Object.assign(g.rig, { x, y: FLOOR - RIG.halfHeight, vx, driving: true, facing: -1 });
    act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(Math.floor(x), FLOOR, 'left'), blind: true });
    run(g, DT, { left: true });
    expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'left' } });
    expect(hasWayOut(g, { left: true })).toBe(true);
  });

  it.each([1, 2, 4])('counts the way back down for a rig that is about to fly up into a narrow hole, %d rows high', (rows) => {
    const g = inFight();
    pack(g);
    open(g, 20, 23, FLOOR - 5, FLOOR - 1);
    open(g, 22, 22, FLOOR - 5 - rows, FLOOR - 6);
    Object.assign(g.rig, { x: 22.5, y: FLOOR - 2.26, vy: -6.4, grounded: false, thrusting: true });
    act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(22, FLOOR), blind: true });
    run(g, DT, { up: true });
    expect(kindOf(g)).toBe('rise');
    expect(hasWayOut(g, { up: true })).toBe(true);
  });

  it('counts one more dig if this one ends before the driver sees the sign, with more ground behind it', () => {
    const signOf = (isOpenBehind: boolean): number => {
      const g = inFight();
      pack(g);
      putInCell(g, 15, FLOOR_ROW - 4);
      startDig(g, { right: true });
      const { action } = g.rig;
      if (action.kind !== 'digging') throw new Error('it does not dig');
      Object.assign(action, { elapsed: action.duration - 0.1 });
      if (isOpenBehind) setCell(g.world, action.tx + 1, action.ty, CELL.empty);
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(16, FLOOR_ROW - 3, 'left'), blind: true });
      run(g, DT, { right: true });
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'left' } });
      return listenerOf(g).act.left;
    };
    expect(signOf(false)).toBeGreaterThan(signOf(true) + 0.15);
  });

  it.each([['above', 1], ['above', 3], ['left', 2], ['right', 2]] as const)('leaves a way out in a narrow hole for a driver who holds Down and sees it late: from %s, %d rows deep', (side, deep) => {
    for (const before of [0, 0.05, 0.15, 0.25]) {
      const g = inFight();
      pack(g);
      open(g, 12, 18, FLOOR_ROW - 7, FLOOR_ROW - 5);
      open(g, 15, 15, FLOOR_ROW - 4, FLOOR_ROW - 5 + deep);
      Object.assign(g.rig, { x: 15.5, y: FLOOR_ROW - 4 + deep - RIG.halfHeight });
      startDig(g, { down: true });
      const { action } = g.rig;
      if (action.kind !== 'digging') throw new Error('it does not dig');
      Object.assign(action, { elapsed: action.duration - before - DT / 2 });
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, action.ty + 1, side), blind: true });
      run(g, DT, { down: true });
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side } });
      expect(hasWayOut(g, { down: true }), `${before} s before the end of the dig`).toBe(true);
    }
  });

  it('does not count that next dig down twice when it is on the way out under an attack from the side', () => {
    const signOf = (before: number): number => {
      const g = inFight();
      pack(g);
      open(g, 15, 15, FLOOR_ROW - 3, FLOOR_ROW - 3);
      Object.assign(g.rig, { x: 15.5, y: FLOOR_ROW - 2 - RIG.halfHeight });
      startDig(g, { down: true });
      const { action } = g.rig;
      if (action.kind !== 'digging') throw new Error('it does not dig');
      Object.assign(action, { duration: 0.5, elapsed: 0.5 - before });
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, action.ty + 2, 'left'), blind: true });
      run(g, DT, { down: true });
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'left' } });
      return listenerOf(g).act.left;
    };
    // The driver sees the sign after 0.3 s: right before the end of the dig, or right after it.
    expect(signOf(0.33)).toBeGreaterThan(LISTENER.minSign + 0.05);
    expect(Math.abs(signOf(0.33) - signOf(0.29))).toBeLessThan(0.08);
  });

  it('counts no next dig below the last row of the chamber', () => {
    const signOf = (before: number): number => {
      const g = inFight();
      g.upgrades.drill = 2;
      pack(g);
      open(g, 15, 15, FLOOR - 2, FLOOR - 2);
      Object.assign(g.rig, { x: 15.5, y: FLOOR - 1 - RIG.halfHeight });
      startDig(g, { down: true });
      const { action } = g.rig;
      if (action.kind !== 'digging') throw new Error('it does not dig');
      Object.assign(action, { duration: 0.5, elapsed: 0.5 - before });
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, FLOOR), blind: true });
      run(g, DT, { down: true });
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'below' } });
      return listenerOf(g).act.left;
    };
    expect(signOf(0.1)).toBeGreaterThan(LISTENER.minSign + 0.05);
    expect(Math.abs(signOf(0.1) - signOf(0.31))).toBeLessThan(0.05);
  });

  it('is as long at a wall on the right as at one on the left, also with a hole at the foot of it', () => {
    const signOf = (facing: 1 | -1): number => {
      const g = inFight();
      pack(g);
      const mirror = (x: number): number => (facing === 1 ? x : 31 - x);
      const dig = (from: number, to: number, top: number, bottom: number): void => open(g, Math.min(mirror(from), mirror(to)), Math.max(mirror(from), mirror(to)), top, bottom);
      dig(12, 18, FLOOR_ROW - 6, FLOOR_ROW - 4);
      dig(18, 18, FLOOR_ROW - 3, FLOOR_ROW - 1);
      Object.assign(g.rig, { x: 16 + facing * 2.1, y: FLOOR_ROW - 3 - RIG.halfHeight, vx: facing * 4, vy: 0, grounded: false, driving: true, facing });
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(mirror(17), FLOOR_ROW - 3, facing === 1 ? 'left' : 'right'), blind: true });
      run(g, DT, { right: facing === 1, left: facing === -1 });
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: facing === 1 ? 'left' : 'right' } });
      return listenerOf(g).act.left;
    };
    expect(signOf(1)).toBeCloseTo(signOf(-1), 2);
  });

  it('leaves time to fall for a rig that climbs, when the only way out is under the attack', () => {
    const g = inFight(15.5);
    pack(g);
    open(g, 12, 18, FLOOR_ROW - 6, FLOOR_ROW - 3);
    Object.assign(g.rig, { y: FLOOR_ROW - 4, vy: -1, grounded: false, thrusting: true });
    const copy = load(serialize(g));
    Object.assign(copy.rig, { vy: -1, grounded: false });
    act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, FLOOR_ROW - 3, 'left'), blind: true });
    run(g, DT, { up: true });
    expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'left' } });
    // Three tenths of a second go by before the driver lets go.
    let needs = 0.3;
    run(copy, needs, { up: true });
    for (; copy.rig.y - 0.36 < FLOOR_ROW - 3 && needs < 3; needs += DT) run(copy, DT);
    expect(listenerOf(g).act.left).toBeGreaterThanOrEqual(needs);
  });

  it('is longer for a rig with its wheels in a narrow hole, although the row over the hole is open', () => {
    const signOf = (isHole: boolean): number => {
      const g = inFight();
      pack(g);
      open(g, 11, 15, FLOOR_ROW - 6, FLOOR_ROW - 4);
      if (isHole) open(g, 15, 15, FLOOR_ROW - 3, FLOOR_ROW - 2);
      Object.assign(g.rig, { x: 15.53, y: FLOOR_ROW - 3 - (isHole ? 0.29 : 0.36), vx: -0.8, vy: isHole ? -0.9 : 0, grounded: !isHole, driving: true, facing: -1 });
      act(g, { kind: 'feint', left: DT / 2, lie: spot(30), spot: spot(15, FLOOR_ROW, 'above'), blind: true });
      run(g, DT, { left: true });
      expect(listenerOf(g).act).toMatchObject({ kind: 'rise', spot: { side: 'above' } });
      return listenerOf(g).act.left;
    };
    expect(signOf(false)).toBeLessThan(1);
    expect(signOf(true)).toBeGreaterThan(signOf(false) + 0.2);
  });

  it('is longer at a side of the map, where only one way leads out', () => {
    const at = (column: number): number => boxedIn(3, 'below', (g) => { Object.assign(g.rig, { x: column + 0.5 }); open(g, column, column, FLOOR_ROW - 1); });
    expect(at(0)).toBeGreaterThan(at(15) + 0.2);
  });

  it('is as short as they get with open air next to the rig', () => {
    expect(boxedIn(3, 'below', (g) => { open(g, 12, 15, FLOOR_ROW - 1); })).toBeCloseTo(LISTENER.minSign, 1);
    expect(boxedIn(3, 'below', (g) => { open(g, 14, 15, FLOOR_ROW - 1); })).toBeGreaterThan(1.2);
    // From a side, only the ground below counts, and what is open next to the rig does not help.
    expect(boxedIn(3, 'left', (g) => { open(g, 12, 18, FLOOR_ROW - 1); })).toBeCloseTo(boxedIn(3, 'left'), 5);
    expect(boxedIn(3, 'left')).toBeGreaterThan(boxedIn(5, 'left') + 0.1);
  });

  it('is longer for a rig that flies, or that drives away from its only way out', () => {
    const moving = (state: Partial<Game['rig']>, to = 25): number => {
      const g = inFight(15.5);
      pack(g);
      open(g, 5, to, CEILING);
      Object.assign(g.rig, state);
      act(g, { kind: 'feint', left: DT / 2, lie: spot(15), spot: spot(15), blind: true });
      run(g, DT);
      return listenerOf(g).act.left;
    };
    const still = moving({});
    expect(still).toBeCloseTo(LISTENER.minSign, 1);
    expect(moving({ y: CEILING + 2, grounded: false })).toBeGreaterThanOrEqual(0.9);
    expect(moving({ y: CEILING + 6, vy: -4, mercy: 0.3, grounded: false })).toBeGreaterThanOrEqual(0.9);
    expect(moving({}, 16)).toBeCloseTo(LISTENER.minSign, 1);
    expect(moving({ vx: 5 }, 16)).toBeGreaterThanOrEqual(0.9);
  });

  it('leaves time to stop first for a rig that drives fast to the right, when only the left is open', () => {
    const g = inFight(14.05);
    pack(g);
    open(g, 5, 16, CEILING);
    g.rig.vx = 6;
    const copy = load(serialize(g));
    copy.rig.vx = 6;
    act(g, { kind: 'feint', left: DT / 2, lie: spot(15), spot: spot(15), blind: true });
    run(g, DT, { right: true });
    // Three tenths of a second go by before the driver turns around.
    let needs = 0.3;
    run(copy, needs, { right: true });
    for (; copy.rig.x + 0.36 > 14 && needs < 3; needs += DT) run(copy, DT, { left: true });
    expect(listenerOf(g).act.left).toBeGreaterThanOrEqual(needs);
  });

  it.each([3, 4, 5])('is long enough to get out with parts of tier index %d, from every side', (tier) => {
    for (const side of ['below', 'left', 'right', 'above'] as const) {
      const seconds = boxedIn(tier, side);
      const g = inFight();
      for (const part of ['drill', 'engine'] as const) g.upgrades[part] = tier;
      pack(g);
      putInCell(g, 15, FLOOR_ROW - 1);
      const escapes = ([{ left: true }, { right: true }, { down: true }] as const).some((input) => {
        const copy = load(serialize(g));
        act(copy, { kind: 'rise', left: seconds, spot: spot(15, FLOOR_ROW, side), blind: true });
        // Three tenths of a second go by before the driver does anything.
        run(copy, 0.3);
        return hits(run(copy, seconds + LISTENER.burstSeconds, input)) === 0;
      });
      expect(escapes, side).toBe(true);
    }
  });
});

describe('the shaking of its head', () => {
  const shakes = (x: number, y = ON_FLOOR): number => {
    const g = inFight(x);
    act(g, { kind: 'gape', left: 2.5, spot: spot(15), shakeAt: 2.4 });
    Object.assign(g.rig, { y });
    return hits(run(g, 0.1 + LISTENER.shakeSeconds + 0.1, { up: y < ON_FLOOR }));
  };

  it('hits both sides of its throat, up to 3 tiles away, but not what stands in it', () => {
    expect([15.5, 14.6, 16.4].map((x) => shakes(x))).toEqual([0, 0, 0]);
    expect([17.4, 19, 13.6, 12].map((x) => shakes(x))).toEqual([1, 1, 1, 1]);
    expect([20.6, 10.4].map((x) => shakes(x))).toEqual([0, 0]);
  });

  it('happens in four of five throats, once, with a sign of more than 0.8 s and time before the snap', () => {
    let shaken = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const g = inFight(15.5, 2, seed);
      g.rig.mercy = 1e9;
      act(g, { kind: 'burst', left: DT, spot: spot(15), stuck: true, blind: false });
      const times: Record<string, number> = {};
      const throats: string[] = [];
      until(g, () => {
        const { act: now } = listenerOf(g);
        if (now.kind !== 'gape') return kindOf(g) === 'sink';
        const throat = throatOf(now);
        if (throats.at(-1) !== throat) throats.push(throat);
        times[throat] = (times[throat] ?? 0) + DT;
        return false;
      });
      const isShaken = throats.includes('shakes');
      if (isShaken) shaken++;
      expect(throats).toEqual(isShaken ? ['open', 'shaking', 'shakes', 'open', 'closing'] : ['open', 'closing']);
      expect(times['closing']).toBeGreaterThan(0.9);
      if (isShaken) expect(times['shaking']).toBeGreaterThan(0.8);
    }
    expect(shaken / 60).toBeGreaterThan(0.65);
    expect(shaken / 60).toBeLessThan(0.95);
  });

  it('has the red arrow point away from the place that is safe', () => {
    const g = inFight(18);
    act(g, { kind: 'gape', left: 2.5, spot: spot(15), shakeAt: 2 });
    expect(dangerAt(g)?.x).toBeGreaterThan(g.rig.x + 1);
    act(g, { kind: 'gape', left: 0.5, spot: spot(15), shakeAt: 0 });
    expect(dangerAt(g)?.y).toBeGreaterThan(g.rig.y + 1);
  });
});

describe('a fight that has no end in sight', () => {
  it('starts again with a full bar and a packed chamber when the rig leaves, and is over for a while', () => {
    const g = inFight();
    listenerOf(g).hp = 10;
    putInCell(g, 20, CEILING - 14);
    run(g, 2 * DT);
    expect([g.boss.mode, bossHealth(g)]).toEqual(['asleep', [1]]);
    expect([...g.world.cells.slice(CEILING * WORLD.width)]).toEqual([...plainGame(g.seed, 2).world.cells.slice(CEILING * WORLD.width)]);
  });

  it('has bait even without fuel for the drill to waste, without charges, and without any ground left: the ballast', () => {
    // From below, so it does not hit the rig on its way.
    const g = fixDice(inFight(15.5), 0);
    g.bossesBeaten = 2;
    g.items.cap = 0;
    g.items.breach = 0;
    open(g, 0, WORLD.width - 1, CEILING, FLOOR - 1);
    Object.assign(g.rig, { x: 15.5, y: FLOOR - 6, vy: 0, grounded: false, fallFrom: FLOOR - 6, press: 'none' });
    run(g, DT);
    until(g, () => g.rig.grounded, { down: true });
    expect(listenerOf(g).heard?.what).toBe('slam');
    Object.assign(g.rig, { x: 9.5 });
    until(g, () => kindOf(g) === 'gape');
    until(g, () => kindOf(g) === 'sink');
    // And there is ground for the drill again.
    expect([...g.world.cells.slice(CEILING * WORLD.width)].filter((cell) => cell === CELL.loose).length).toBeGreaterThan(10);
  });

  it('is won by the drill in its throat, and the run ends', () => {
    const g = inFight();
    act(g, { kind: 'gape', left: 1e6, spot: spot(15), shakeAt: 0 });
    listenerOf(g).hp = 20;
    const events = run(g, 1, { down: true });
    expect(kinds(events)).toContain('bossFell');
    expect([g.boss.mode, g.status.kind]).toEqual(['fallen', 'won']);
    expect(dangerAt(g)).toBeNull();
  });
});

describe('a save in the fight with the Listener', () => {
  it('goes on exactly as it was, from every act', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 6; seed++) {
      const g = enterChamber(seed, 4);
      listenerOf(g).hp = listenerHealth(g.bossNumber) * (seed % 2 === 0 ? 0.4 : 1);
      for (let i = 0; i < 40 / DT; i++) {
        Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
        const t = i * DT;
        // One of the drivers only sets charges, and two only wait.
        step(g, seed > 3 ? NO_INPUT : { ...NO_INPUT, left: t % 7 < 1.5, right: t % 7 > 3 && t % 7 < 4.5, down: t % 7 > 6.8 }, DT);
        g.events.length = 0;
        const { act: now, heard, more } = listenerOf(g);
        const names = [now.kind, ...(heard ? [`heard ${heard.what}`] : []), ...('stuck' in now ? [`stuck ${now.stuck}`] : []), ...(more > 0 ? ['more'] : []), ...('blind' in now ? [`blind ${now.blind}`] : [])];
        const fresh = names.filter((name) => !seen.has(name));
        if (seed < 5 && i % 900 === 0) { g.items.cap = 1; useItem(g, 'cap'); }
        if (fresh.length === 0) continue;
        for (const name of fresh) seen.add(name);
        const [one, two] = [load(serialize(g)), load(serialize(g))];
        expect(two.boss, fresh.join()).toEqual(g.boss);
        run(one, 1.5, { right: true });
        run(two, 1.5, { right: true });
        const three = load(serialize(two));
        run(one, 1.5, { left: true });
        run(three, 1.5, { left: true });
        expect(three.boss, fresh.join()).toEqual(one.boss);
        expect(three.rig, fresh.join()).toEqual(one.rig);
        expect([...three.world.cells], fresh.join()).toEqual([...one.world.cells]);
      }
    }
    for (const name of ['wake', 'roam', 'listen', 'come', 'rise', 'burst', 'gape', 'sink', 'stuck true', 'stuck false', 'more', 'feint', 'blind true', 'blind false', 'heard drill', 'heard charge']) {
      expect(seen, name).toContain(name);
    }
  });

  const ACTS: readonly Act[] = [
    { kind: 'wake', left: 7 },
    { kind: 'roam', left: 3 },
    { kind: 'listen', left: 1.2, of: LISTENS },
    { kind: 'come', left: 0.3 },
    ...[false, true].flatMap((is): readonly Act[] => [
      { kind: 'rise', left: 0.6, spot: spot(20), blind: is },
      { kind: 'burst', left: 0.2, spot: spot(20), stuck: !is, blind: is },
      { kind: 'feint', left: 0.4, lie: spot(20, FLOOR_ROW, 'left'), spot: spot(20, FLOOR_ROW, 'above'), blind: is },
    ]),
    { kind: 'sink', left: 0.2, spot: spot(20, FLOOR_ROW, 'right') },
    { kind: 'gape', left: 2, spot: spot(20), shakeAt: 0 },
    { kind: 'gape', left: 2, spot: spot(20, FLOOR_ROW, 'left'), shakeAt: 1.5 },
  ];
  it.each(ACTS)('brings back all that it knows in $kind', (now) => {
    const g = inFight();
    const all = { x: 11.5, hp: 700, braced: 1.5, quiet: 1, goal: 33, saidHalf: true, heard: { x: 9.5, floor: FLOOR_ROW, what: 'slam' }, passed: 2, more: 3, lost: 120.5, sides: ['left', 'above'] } as const;
    Object.assign(act(g, now), all);
    const { boss } = load(serialize(g));
    expect(boss).toMatchObject({ ...all, act: now });
    expect(boss).toEqual(g.boss);
  });

  describe('that the first version of the fight made', () => {
    // Each one is a real save of that version. It came only from below, at the first noise, and never told a lie.
    const at = '"spot":{"column":14,"floor":529,"top":525}';
    const saved = (now: string): string =>
      `{"kind":"listener","mode":"fighting","saidHalf":true,"hurtFlash":0,"braced":0,"x":14.5,"hp":631.7916666666567,"act":${now},"heard":null,"quiet":1,"goal":13.2111870162189}`;
    it.each([
      ['{"kind":"wake","left":10}', { kind: 'wake', left: 10 }, 0],
      ['{"kind":"roam","left":4.040031738951802}', { kind: 'roam', left: 4.040031738951802 }, 0],
      ['{"kind":"listen","left":1.4}', { kind: 'listen', left: 1.4, of: 2 }, 0],
      ['{"kind":"come","left":0.39166666666666666}', { kind: 'come', left: 0.39166666666666666 }, 0],
      [`{"kind":"rise","left":1.2,${at},"blind":false}`, { kind: 'rise', left: 1.2, spot: { side: 'below', column: 14, floor: 529, top: 525 }, blind: false }, 0],
      [`{"kind":"burst","left":0.3,${at},"stuck":true,"again":true,"blind":false}`, { kind: 'burst', stuck: true }, 0],
      [`{"kind":"burst","left":0.3,${at},"stuck":false,"again":true,"blind":false}`, { kind: 'burst', stuck: false }, 1],
      [`{"kind":"burst","left":0.3,${at},"stuck":false,"again":false,"blind":true}`, { kind: 'burst', blind: true }, 0],
      [`{"kind":"gape","left":4,${at}}`, { kind: 'gape', left: 4, shakeAt: 0 }, 0],
      [`{"kind":"sink","left":0.9,${at},"again":false}`, { kind: 'sink', left: 0.9 }, 0],
      [`{"kind":"sink","left":0.9,${at},"again":true}`, { kind: 'sink', left: 0.9 }, 1],
    ] as const)('loads and goes on: %s', (now, is, more) => {
      const data = JSON.parse(serialize(inFight()));
      data.fight = JSON.parse(saved(now));
      const g = load(JSON.stringify(data));
      expect(g.boss.mode).toBe('fighting');
      const l = listenerOf(g);
      expect(l).toMatchObject({ hp: 631.7916666666567, quiet: 1, passed: 0, lost: 0, sides: [], more });
      expect(l.act).toMatchObject(is);
      if ('spot' in l.act) expect(l.act.spot.side).toBe('below');
      // It comes again right away only if it was about to.
      if (is.kind === 'sink') {
        until(g, () => kindOf(g) !== 'sink');
        expect(kindOf(g) === 'roam').toBe(more === 0);
      }
      g.rig.mercy = 1e9;
      until(g, () => kindOf(g) !== is.kind);
      until(g, () => kindOf(g) === 'listen');
    });
  });

  it('loses only the trip when the fight in it makes no sense, and nothing at all over a small thing', () => {
    const g = inFight();
    act(g, { kind: 'rise', left: 1, spot: spot(20), blind: false });
    const after = (edit: (fight: Record<string, unknown>) => void): readonly [string, boolean, string] => {
      const data = JSON.parse(serialize(g));
      edit(data.fight);
      const loaded = load(JSON.stringify(data));
      return [loaded.boss.mode, loaded.rig.y < 0, kindOf(loaded)];
    };
    expect(after(() => {})).toEqual(['fighting', false, 'rise']);
    expect(after((fight) => { delete fight['quiet']; delete fight['heard']; })).toEqual(['fighting', false, 'rise']);
    for (const bad of [{ kind: 'nap', left: 1 }, { kind: 'rise', left: 1 }, { kind: 'roam', left: 'x' }, null, 7]) {
      expect(after((fight) => { fight['act'] = bad; }), JSON.stringify(bad)).toEqual(['asleep', true, 'wake']);
    }
    expect(after((fight) => { fight['heard'] = { x: 3, floor: 530, what: 'song' }; })).toEqual(['asleep', true, 'wake']);
  });

  it('keeps a place from a damaged save inside the chamber', () => {
    const g = inFight();
    act(g, { kind: 'rise', left: 0.1, spot: spot(20), blind: false });
    const data = JSON.parse(serialize(g));
    Object.assign(data.fight.act.spot, { column: 999, floor: 9999, top: -50 });
    const loaded = load(JSON.stringify(data));
    if (loaded.boss.mode === 'fighting') {
      const { column, floor, top } = spotOf(loaded);
      expect([column < WORLD.width - 1, floor <= FLOOR, top >= CEILING]).toEqual([true, true, true]);
      run(loaded, 1);
    }
    for (let x = 0; x < WORLD.width; x++) expect(getCell(loaded.world, x, CEILING - 1)).toBe(CELL.soil);
  });
});

describe('a simulated driver', () => {
  const SEEDS = 12;
  interface Fights { readonly won: number; readonly lost: number; readonly seconds: number; readonly hits: number; readonly clean: number }
  const known = new Map<string, Fights>();
  /** Some tests compare with the same driver. Their fights only have to run once. */
  const fights = (style: keyof typeof STYLES, tier: number, limit = 300, seeds = SEEDS, cuts?: Style['cuts']): Fights => {
    const key = [style, tier, limit, seeds, cuts].join();
    const found = known.get(key) ?? fightAll({ ...STYLES[style], cuts }, tier, limit, seeds);
    known.set(key, found);
    return found;
  };
  const fightAll = (style: Style, tier: number, limit: number, seeds: number): Fights => {
    const all = Array.from({ length: seeds }, (_, i) => simulate(enterChamber(i + 1, tier), style, limit));
    return {
      won: all.filter(({ won }) => won).length, lost: all.filter(({ lost }) => lost).length,
      seconds: all.reduce((sum, { seconds }) => sum + seconds, 0) / seeds, hits: all.reduce((sum, { hits: times }) => sum + times, 0) / seeds,
      clean: all.filter(({ won, hits: times }) => won && times === 0).length,
    };
  };

  it.each([0.25, 0.4])('sees each sign %d seconds late, also one that follows another at once', (reaction) => {
    const g = small(inFight());
    // The false sign is far away, so there is nothing to do before the real one shows.
    act(g, { kind: 'feint', left: 0.5, lie: spot(32), spot: spot(15), blind: true });
    let [time, moved] = [0, Infinity];
    simulate(g, { ...STYLES.careful, reaction, slips: 0 }, 1.5, (held) => {
      if (held.left || held.right) moved = Math.min(moved, time);
      time += DT;
    });
    expect(moved).toBeGreaterThanOrEqual(0.5 + reaction - 2 * DT);
    expect(moved).toBeLessThan(0.5 + reaction + 0.1);
  });

  it('who reads the signs and needs 0.3 seconds to react wins about half of the fights with good parts, in about two minutes', () => {
    // Over 96 fights, they won 62, and from 11 to 19 in each 24 of those.
    const { won, seconds } = fights('steady', 4, 300, 24);
    expect(won).toBeGreaterThanOrEqual(6);
    expect(won).toBeLessThanOrEqual(20);
    expect(seconds).toBeGreaterThan(60);
    expect(seconds).toBeLessThan(170);
  }, 30_000);

  it('who is quick and reads the signs has a chance with middling parts, and nearly always wins with the best', () => {
    const { won } = fights('careful', 3);
    expect(won).toBeGreaterThan(0);
    expect(won).toBeLessThan(SEEDS * 0.75);
    expect(fights('careful', 5).won).toBeGreaterThanOrEqual(SEEDS * 0.9);
  }, 30_000);

  it('who trusts the red arrow is hit much less, and sometimes not at all, as one of the achievements asks', () => {
    expect(fights('sharp', 4).won).toBeGreaterThanOrEqual(SEEDS * 0.65);
    const [arrow, signs] = [fights('sharp', 5), fights('careful', 5)];
    expect(arrow.won).toBeGreaterThanOrEqual(SEEDS * 0.9);
    expect(arrow.hits).toBeLessThan(signs.hits * 0.6);
    expect(arrow.clean).toBeGreaterThan(0);
  }, 30_000);

  it('who takes longer to react and misses one sign in ten mostly loses, but has a real chance with some foam and a few charges for its throat', () => {
    const [items, none] = [fights('ordinaryItems', 4), fights('ordinary', 4)];
    // Over 96 fights, they won 59 with those and 5 without. The foam alone is worth less than half of that.
    expect(items.won).toBeGreaterThanOrEqual(SEEDS / 3);
    expect(none.won).toBeLessThanOrEqual(SEEDS * 0.25);
  }, 60_000);

  it.each([
    ['believes the false signs', {}], ['follows the red arrow', { arrow: true }], ['waits for the real sign', { ignores: ['lies'] }],
  ] as const satisfies readonly (readonly [string, Partial<Style>])[])('who %s always has a way out of the real sign after a false one, and nearly always out of the others', (_, how) => {
    const all: Record<'after a lie' | 'other', boolean[]> = { 'after a lie': [], other: [] };
    for (let seed = 1; seed <= 5; seed++) {
      const g = enterChamber(seed, 4);
      const l = listenerOf(g);
      // From here on, it lies.
      l.hp *= 0.49;
      let last = l.act;
      simulate(g, { ...STYLES.careful, ...how }, 60, (held) => {
        if (l.act !== last && l.act.kind === 'rise') all[last.kind === 'feint' ? 'after a lie' : 'other'].push(hasWayOut(g, held));
        last = l.act;
      });
    }
    expect(all['after a lie'].length).toBeGreaterThan(12);
    expect(all['after a lie']).not.toContain(false);
    expect(all.other.filter((isOut) => !isOut).length).toBeLessThanOrEqual(all.other.length * 0.04);
  }, 60_000);

  it.each(['loopOut', 'loopIn', 'loopDown', 'loopUp', 'loopClock', 'loopReads'] as const)('who always does the same thing never wins: %s', (style) => {
    expect(fights(style, 4, 300, 10)).toMatchObject({ won: 0, lost: 10 });
  }, 30_000);

  it.each(['noise', 'follow', 'sides', 'columns', 'closing'] as const)('who reads all but one kind of sign mostly loses, so each of them counts: %s', (sign) => {
    const all = Array.from({ length: 10 }, (_, i) => simulate(enterChamber(i + 1, 4), { ...STYLES.careful, ignores: [sign] }, 300));
    expect(all.filter(({ won }) => won).length).toBeLessThanOrEqual(1);
  }, 30_000);

  it('who sits out each attack in the shaft never wins, also with the best parts', () => {
    for (const tier of [3, 4, 5]) {
      const all = Array.from({ length: 8 }, (_, i) => simulateHiding(enterChamber(i + 1, tier)));
      expect(all.filter(({ won }) => won), `tier ${tier}`).toEqual([]);
    }
  }, 30_000);

  it('who is slow and misses three signs in ten mostly loses, also with the best parts', () => {
    expect(fights('clumsy', 3).won).toBe(0);
    expect(fights('clumsy', 5).won).toBeLessThan(SEEDS * 0.5);
  }, 30_000);

  it('who is quick and brings four breaching charges as bait does not win in a minute', () => {
    expect(fights('bomber', 4).seconds).toBeGreaterThan(80);
  }, 30_000);

  it('who reads the signs and has the items of practice wins more often, but the charges do not make the fight much shorter', () => {
    const [items, none] = [fights('baiter', 4, 300, 24), fights('steady', 4, 300, 24)];
    expect(items.won).toBeGreaterThanOrEqual(none.won);
    expect(items.seconds).toBeGreaterThan(none.seconds * 0.75);
  }, 60_000);

  // Each charge makes the next ones weaker. If they all did full damage, each of these tests would fail.
  describe('with ten breaching charges', () => {
    const meanLeft = (all: readonly { readonly left: number }[]): number => all.reduce((sum, { left }) => sum + left, 0) / all.length;

    it.each([3, 10])('and %d cans of weld foam, who drives to and fro in a tunnel without a stop and never looks at a sign, does not win', (foam) => {
      const all = Array.from({ length: 8 }, (_, i) => simulateRunning(enterChamber(i + 1, 4), foam));
      expect(all.filter(({ won }) => won)).toEqual([]);
      expect(meanLeft(all)).toBeGreaterThan(1 / 2);
    }, 30_000);

    it('and all the rest that fits into the bay, who stands still and only sets bait, does not even get half of its health', () => {
      const all = Array.from({ length: 8 }, (_, i) => simulate(enterChamber(i + 1, 4), { ...STYLES.careless, noise: 'bait', items: FULL }));
      expect(all.filter(({ won }) => won)).toEqual([]);
      expect(meanLeft(all)).toBeGreaterThan(1 / 2);
    }, 30_000);

    // With charges that all do full damage, they won 48 of 48 fights and 38 of 48. Now they win 14 and none.
    it.each([['misses one sign in ten', 'ordinary', 0.6], ['is slow and misses three signs in ten', 'clumsy', 0.1]] as const)('and all the rest that fits, who has a charge make each noise and %s, still often loses', (_, style, most) => {
      const all = Array.from({ length: 8 }, (__, i) => simulate(enterChamber(i + 1, 4), { ...STYLES[style], items: FULL }, 300));
      expect(all.filter(({ won }) => won).length).toBeLessThanOrEqual(8 * most);
    }, 30_000);
  });

  it.each([['only the ballast', {}], ['the items of practice', STYLES.hider.items], ['a full bay', FULL]] as const)('who hides under a roof in the bottom row and makes a noise there loses nearly always, with %s', (_, items) => {
    const all = Array.from({ length: SEEDS }, (__, i) => simulate(Object.assign(enterChamber(i + 1, 4), { bossesBeaten: 2 }), { ...STYLES.hider, items }, 200));
    expect(all.filter(({ won }) => won).length).toBeLessThanOrEqual(1);
    // It is no place to wait either.
    expect(all.filter(({ lost }) => lost).length).toBeGreaterThanOrEqual(SEEDS * 0.75);
  }, 60_000);

  it('who stands and drills loses, also with the best parts, and does not win behind the best shields', () => {
    for (const [tier, shield] of [[3, 3], [5, 4], [5, 5], [5, 6]] as const) for (let seed = 1; seed <= 8; seed++) {
      const g = enterChamber(seed, tier);
      g.upgrades.cooling = shield;
      const { won, lost } = simulate(g, STYLES.careless, 300);
      expect(won, `tier ${tier}, shield ${shield}`).toBe(false);
      if (shield < 5) expect(lost, `tier ${tier}, shield ${shield}`).toBe(true);
    }
  }, 30_000);

  it.each(['silent', 'noisy'] as const)('who is always %s hardly ever wins, also with the best parts', (style) => {
    // Over 96 fights, the noisy one won none, and 3 with the best parts.
    expect(fights(style, 4, 300, 24).won).toBeLessThanOrEqual(1);
    expect(fights(style, 5, 300, 24).won).toBeLessThanOrEqual(3);
  }, 60_000);

  describe('who meets it again with Short cut', () => {
    it('wins no more often by pressing that key at every sign', () => {
      expect(fights('steady', 4, 300, 24, 'signs').won).toBeLessThanOrEqual(fights('steady', 4, 300, 24).won);
    }, 60_000);

    it('is hit less by using it only where it helps, but can still lose', () => {
      const [cuts, none] = [fights('steady', 4, 300, 24, 'helps'), fights('steady', 4, 300, 24)];
      expect(cuts.hits).toBeLessThan(none.hits);
      expect(cuts.won).toBeGreaterThanOrEqual(none.won);
      expect(cuts.won).toBeLessThanOrEqual(21);
    }, 60_000);

    it.each(['loopOut', 'loopClock', 'careless', 'hider'] as const)('does not win with that key alone: %s', (style) => {
      expect(fights(style, 4, 300, 8, 'signs')).toMatchObject({ won: 0, lost: 8 });
    }, 30_000);

    it.each(['signs', 'helps'] as const)('never ends up inside the ground or the neck: %s', (cuts) => {
      let shots = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const g = enterChamber(seed, 4);
        const { rig } = g;
        const isInNeck = (): boolean => listenerBody(listenerOf(g)).some(({ left, right, top, bottom }) =>
          rig.x > left && rig.x < right && rig.y > top && rig.y < bottom);
        let wasShooting = false;
        simulate(g, { ...STYLES.careful, cuts }, 120, () => {
          const isShooting = rig.action.kind === 'charging';
          if (wasShooting && !isShooting) {
            shots++;
            expect([isInGround(g, rig.x, rig.y), listenerOf(g).act.kind === 'gape' && isInNeck()], `seed ${seed}`).toEqual([false, false]);
          }
          wasShooting = isShooting;
        });
      }
      expect(shots).toBeGreaterThan(20);
    }, 30_000);
  });
});
