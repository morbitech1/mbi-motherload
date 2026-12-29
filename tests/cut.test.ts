import { describe, expect, it } from 'vitest';
import { CUT, RIG, WORLD } from '../src/config';
import { ROCKS } from '../src/data/rocks';
import { CEILING, FLOOR } from '../src/sim/arena';
import { chargeBoss } from '../src/sim/boss';
import { CHOIR } from '../src/sim/choir';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { KEEPER } from '../src/sim/keeper';
import { LISTENER, SIDES, type Act, type Side, type Spot } from '../src/sim/listener';
import { buildOutpost, gateAt } from '../src/sim/outposts';
import { digFuel, isInGround, placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, createGame, damageTaken, hitRig, maxFuel, maxHull, NO_INPUT, win, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, choirOf, DT, keeperOf, listenerOf, plainGame, putInCell, run, until } from './helpers';

const [COLUMN, ROW] = [15, 200];

/** A rig that stands in a hole in plain soil, with the move. */
function ready(drill = 1, bossNumber = 3): Game {
  const g = plainGame(1, bossNumber);
  Object.assign(g.upgrades, { drill, hull: 5, tank: 5 });
  putInCell(g, COLUMN, ROW);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.tremorIn = 1e9;
  g.radioLog.push('d20', 'd45', 'd60', 'd80', 'd100', 'd195', 'd255', 'dark');
  g.deepestRow = ROW;
  run(g, 2 * DT);
  return g;
}

const isCharging = (g: Game): boolean => g.rig.action.kind === 'charging';

/** Steps until the charge is over, and checks that the rig never gets into the ground. */
function finish(g: Game, input: Partial<Controls> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < 1; t += DT) {
    step(g, { ...NO_INPUT, ...input }, DT);
    events.push(...g.events.splice(0));
    expect(isInGround(g, g.rig.x, g.rig.y)).toBe(false);
    if (!isCharging(g)) return events;
  }
  throw new Error('the charge never ended');
}
function cut(g: Game, input: Partial<Controls> = { right: true }): GameEvent[] {
  askCut(g);
  const events = g.events.splice(0);
  return [...events, ...finish(g, input)];
}

const kinds = (events: readonly GameEvent[]): readonly string[] => events.map(({ kind }) => kind);
const kindOf = (g: Game): string => listenerOf(g).act.kind;
const reasons = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'cutStopped' ? [e.why] : []));
/** The columns of this row that are open. */
const openIn = (g: Game, row = ROW): readonly number[] => [...Array(WORLD.width).keys()].filter((x) => getCell(g.world, x, row) === CELL.empty);
const reload = (g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game => {
  const data = JSON.parse(serialize(g));
  edit(data);
  const text = JSON.stringify(data);
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error('save did not load');
  loaded.game.bossesBeaten = g.bossesBeaten; // The page takes this from the profile.
  return loaded.game;
};

describe('a charge', () => {
  it.each([['left', -1], ['right', 1]] as const)('to the %s cuts four tiles of one row in a third of a second', (key, dir) => {
    const g = ready();
    askCut(g);
    const from = g.playTime;
    const events = finish(g, { [key]: true });
    expect(g.playTime - from).toBeCloseTo(CUT.tiles / CUT.speed, 1);
    expect(openIn(g)).toEqual([0, 1, 2, 3, 4].map((i) => COLUMN + dir * i).sort((a, b) => a - b));
    expect([openIn(g, ROW - 1), openIn(g, ROW + 1)]).toEqual([[], []]);
    expect([g.rig.x, g.rig.facing]).toEqual([COLUMN + dir * 4 + 0.5, dir]);
    expect(kinds(events).filter((kind) => kind === 'dug')).toHaveLength(4);
    expect(reasons(events)).toEqual([]);
    // It stands again at once, and nothing of this hurts.
    run(g, 0.05);
    expect([g.rig.grounded, g.rig.vx, g.rig.hull]).toEqual([true, 0, maxHull(g)]);
    expect(g.rig.y).toBeCloseTo(ROW + 1 - RIG.halfHeight, 5);
  });

  it('goes where the rig faces, unless one direction is held', () => {
    for (const facing of [-1, 1] as const) {
      for (const input of [{}, { left: true, right: true }]) {
        const g = ready();
        g.rig.facing = facing;
        cut(g, input);
        expect(g.rig.x).toBe(COLUMN + facing * 4 + 0.5);
      }
      const g = ready();
      g.rig.facing = facing;
      cut(g, facing > 0 ? { left: true } : { right: true });
      expect(g.rig.x).toBe(COLUMN - facing * 4 + 0.5);
    }
  });

  it('takes along what the drill would, and counts for everything that a dig counts for', () => {
    const cells = [oreCell(2), relicCell(1), CELL.echo, rockCell(0)];
    const tryOut = (go: (g: Game) => void): Game => {
      const g = ready(4);
      cells.forEach((cell, i) => setCell(g.world, COLUMN + 1 + i, ROW, cell));
      const gallery = g.jobs.find((job) => job.kind === 'gallery');
      if (gallery?.kind !== 'gallery') throw new Error('no gallery');
      Object.assign(gallery, { accepted: true, fromRow: 10, width: 9, columns: [] });
      go(g);
      return g;
    };
    const drilled = tryOut((g) => { until(g, () => g.stats.tilesDug === 4, { right: true }); });
    const charged = tryOut((g) => { cut(g); });
    const seen = ({ cargo, relics, echoes, stats, trip, jobs, rocksCut, gear }: Game): unknown => structuredClone({ cargo, relics, echoes, stats, trip, jobs, rocksCut, gear });
    expect(seen(charged)).toEqual(seen(drilled));
    expect([charged.cargo[2], charged.relics[1], charged.stats.tilesDug, charged.rocksCut[0], charged.trip.tiles]).toEqual([1, 1, 4, 1, 4]);
    expect(charged.echoes).toBeGreaterThan(0);
  });

  it('loses ore when the bay is full, as the drill does', () => {
    const g = ready();
    g.cargo[0] = baySize(g);
    setCell(g.world, COLUMN + 1, ROW, oreCell(2));
    expect(kinds(cut(g))).toContain('bayFull');
    expect([g.cargo[2], getCell(g.world, COLUMN + 1, ROW)]).toEqual([0, CELL.empty]);
  });

  it.each([['soil', CELL.soil], ['rock', rockCell(0)]])('burns half as much fuel as drilling the same tiles of %s', (_, cell) => {
    const g = ready(2);
    for (let i = 1; i <= 4; i++) setCell(g.world, COLUMN + i, ROW, cell);
    const before = g.rig.fuel;
    const liters = 4 * digFuel(g, ROW, tileOf(cell)) / 2;
    cut(g);
    // The engine idles for a third of a second.
    expect(before - g.rig.fuel).toBeGreaterThan(liters);
    expect(before - g.rig.fuel).toBeLessThan(liters + 0.02);
  });

  it('never takes the last fuel, and says why it stops', () => {
    for (const row of [3, ROW]) {
      const g = ready();
      putInCell(g, COLUMN, row);
      const liters = digFuel(g, row, tileOf(CELL.soil)) / 2;
      g.rig.fuel = 2.5 * liters;
      expect(reasons(cut(g))).toEqual(['Not enough fuel to cut it']);
      expect(openIn(g, row)).toEqual([COLUMN, COLUMN + 1, COLUMN + 2]);
      expect([g.status.kind, g.rig.fuel > 0]).toEqual(['active', true]);
      g.rig.fuel = liters;
      g.cut.wait = 0;
      expect(reasons(cut(g))).toEqual(['Not enough fuel to cut it']);
      expect([openIn(g, row).length, g.cut.wait]).toEqual([3, 0]);
    }
  });

  it.each([['magma', CELL.magma, 46], ['gas', CELL.gas, 30 + ROW * 0.16]] as const)('opens %s, which hurts and stops it', (kind, cell, damage) => {
    const g = ready();
    setCell(g.world, COLUMN + 2, ROW, cell);
    expect(kinds(cut(g))).toEqual(expect.arrayContaining([kind, 'hurt']));
    expect(openIn(g)).toEqual([COLUMN, COLUMN + 1, COLUMN + 2]);
    expect(g.rig.x).toBeCloseTo(COLUMN + 2 - RIG.halfWidth, 5);
    expect(maxHull(g) - g.rig.hull).toBeCloseTo(damageTaken(g, damage), 0);
    expect(g.cut.wait).toBe(CUT.wait);
  });

  it('costs the wait if the first tile is gas or magma, because it did open that', () => {
    for (const cell of [CELL.magma, CELL.gas]) {
      const g = ready();
      setCell(g.world, COLUMN + 1, ROW, cell);
      cut(g);
      expect([openIn(g).length, g.cut.wait]).toEqual([2, CUT.wait]);
    }
  });

  it('stops at rock that the drill does not cut, and only a drill for it gets through', () => {
    for (const [i, { minDrill, name }] of ROCKS.entries()) {
      for (const drill of [minDrill - 1, minDrill]) {
        const g = ready(drill);
        setCell(g.world, COLUMN + 3, ROW, rockCell(i));
        const [why] = reasons(cut(g));
        if (drill < minDrill) expect(why).toContain(`${name} needs`);
        else expect(why).toBeUndefined();
        expect(openIn(g).length).toBe(drill < minDrill ? 3 : 5);
        expect(g.cut.wait).toBe(CUT.wait);
      }
    }
  });

  it('that stops at the first tile costs no wait, says why, and does not stop a fall', () => {
    const g = ready();
    for (let y = ROW - 20; y < ROW; y++) setCell(g.world, COLUMN, y, CELL.empty);
    for (let y = ROW - 20; y <= ROW; y++) setCell(g.world, COLUMN + 1, y, rockCell(3));
    placeRig(g, COLUMN + 0.5, ROW - 15);
    run(g, 0.4);
    const { vy } = g.rig;
    expect(vy).toBeGreaterThan(5);
    expect(reasons(cut(g))).toEqual([expect.stringContaining('Crownrock needs')]);
    expect([g.cut.wait, g.rig.vy > vy, Math.floor(g.rig.x)]).toEqual([0, true, COLUMN]);
  });

  it('stops at the edges of the claim, at a foundation, and in the chamber at the walls', () => {
    const g = ready();
    putInCell(g, 2, ROW);
    expect(reasons(cut(g, { left: true }))).toEqual(['The claim ends here']);
    expect(g.rig.x).toBeCloseTo(RIG.halfWidth, 5);
    g.cut.wait = 0;
    setCell(g.world, 2, ROW, CELL.foundation);
    expect(reasons(cut(g))).toEqual(['This ground does not break']);
    expect(getCell(g.world, 2, ROW)).toBe(CELL.foundation);
    putInCell(g, WORLD.width - 2, ROW);
    g.cut.wait = 0;
    cut(g);
    expect(g.rig.x).toBeCloseTo(WORLD.width - RIG.halfWidth, 5);
  });

  it('stops in an outpost, so the driver can go home from there', () => {
    const g = ready();
    for (const x of [COLUMN + 1, COLUMN + 2]) setCell(g.world, x, ROW, CELL.empty);
    putInCell(g, COLUMN + 2, ROW);
    buildOutpost(g);
    putInCell(g, COLUMN, ROW);
    cut(g);
    run(g, 0.05);
    expect(g.rig.x).toBe(COLUMN + 2.5);
    expect(gateAt(g)?.kind).toBe('outpost');
    // The one that it starts in does not hold it.
    g.cut.wait = 0;
    cut(g);
    expect(g.rig.x).toBe(COLUMN + 6.5);
  });

  it('flies level through the air, from any height, and gets into its row before it cuts', () => {
    for (let high = 0; high < 1; high += 0.05) {
      const g = ready();
      for (let y = ROW - 8; y < ROW; y++) for (let x = COLUMN; x < COLUMN + 1; x++) setCell(g.world, x, y, CELL.empty);
      // Right beside the wall, so there is no way to get level on the way there.
      placeRig(g, COLUMN + 1 - RIG.halfWidth, ROW - 6 + high, 0, 9);
      const row = Math.floor(g.rig.y);
      cut(g);
      expect(openIn(g, row)).toEqual([COLUMN, COLUMN + 1, COLUMN + 2, COLUMN + 3, COLUMN + 4]);
      for (const other of [row - 1, row + 1]) expect(openIn(g, other)).toEqual([COLUMN]);
      expect(g.rig.vy).toBeLessThan(0.2);
    }
  });

  it('is a dash in the air that burns next to nothing', () => {
    const g = ready();
    for (let x = COLUMN; x < COLUMN + 9; x++) for (let y = ROW - 5; y <= ROW; y++) setCell(g.world, x, y, CELL.empty);
    placeRig(g, COLUMN + 0.5, ROW - 3);
    const { fuel, y } = g.rig;
    expect(kinds(cut(g))).toEqual(['cut']);
    expect(g.rig.x).toBe(COLUMN + 4.5);
    expect(g.rig.y).toBeCloseTo(y, 0);
    expect(fuel - g.rig.fuel).toBeLessThan(0.02);
    expect(g.cut.wait).toBe(CUT.wait);
  });

  it('calls off a slam, and the fall begins anew after it', () => {
    const g = ready(1);
    for (let y = ROW - 20; y <= ROW; y++) for (let x = COLUMN; x < COLUMN + 9; x++) setCell(g.world, x, y, CELL.empty);
    placeRig(g, COLUMN + 0.5, ROW - 19);
    until(g, () => g.rig.slamming, { down: true });
    run(g, 0.2, { down: true });
    cut(g, { right: true, down: true });
    expect([g.rig.slamming, g.rig.press]).toEqual([false, 'old']);
    expect(g.rig.fallFrom).toBeCloseTo(g.rig.y, 1);
    // The same press of down does not start another one.
    run(g, 0.7, { down: true });
    expect(g.rig.slamming).toBe(false);
    run(g, DT);
    run(g, DT, { down: true });
    expect(g.rig.slamming).toBe(true);
  });

  it('gives no protection from a hit, and is not pushed off its way by one', () => {
    const g = ready(1, bossAt('keeper', 1));
    askCut(g);
    run(g, 0.1, { right: true });
    expect(isCharging(g)).toBe(true);
    expect(hitRig(g, 'keeper', 20, -7, -5)).toBe(true);
    expect(g.rig.hull).toBeLessThan(maxHull(g));
    finish(g);
    expect([g.rig.x, Math.floor(g.rig.y)]).toEqual([COLUMN + 4.5, ROW]);
  });

  it('ends with the fall of the boss', () => {
    const g = ready();
    askCut(g);
    run(g, 0.1, { right: true });
    win(g, 5, 5);
    expect(g.rig.action.kind).toBe('free');
    run(g, 1);
    askCut(g);
    run(g, 0.1);
    expect(g.rig.action.kind).toBe('free');
  });
});

describe('the press for a charge', () => {
  it.each([[0, false], [1, false], [2, false], [3, true], [4, true]])('does something after %i bosses: %s', (wins, isOn) => {
    const g = ready();
    g.bossesBeaten = wins;
    cut(g);
    expect(openIn(g).length).toBe(isOn ? 5 : 1);
    // A press that comes from a save does not count for a driver without the move either.
    g.cut.asked = CUT.remember;
    g.cut.wait = 0;
    run(g, 0.5, { right: true });
    expect(g.rig.x > COLUMN + 4.6).toBe(isOn);
  });

  it('does nothing in town', () => {
    const g = plainGame(1, 3);
    askCut(g);
    run(g, 0.5, { right: true });
    expect([g.cut.wait, g.cut.asked, isCharging(g)]).toEqual([0, 0, false]);
  });

  it('during a dig counts if the dig ends within half a second', () => {
    for (const [before, counts] of [[0.4, true], [0.6, false]] as const) {
      const g = ready(0);
      setCell(g.world, COLUMN, ROW + 1, CELL.soil);
      until(g, () => g.rig.action.kind === 'digging', { down: true });
      const { action } = g.rig;
      if (action.kind !== 'digging') throw new Error('no dig');
      expect(action.duration).toBeGreaterThan(1);
      until(g, () => action.duration - action.elapsed <= before);
      askCut(g);
      until(g, () => g.rig.action.kind !== 'digging');
      run(g, 0.5);
      // It goes on in the row that the dig has opened.
      expect(openIn(g, ROW + 1).length).toBe(counts ? 5 : 1);
      expect(g.cut.wait > 0).toBe(counts);
    }
  });

  it('counts again after eight seconds, and says before that how long it takes', () => {
    const g = ready();
    cut(g);
    expect(g.cut.wait).toBe(CUT.wait);
    run(g, 2.5);
    expect(reasons(cut(g))).toEqual(['Ready in 6 s']);
    run(g, 5.1);
    // Close to the end, it waits for that.
    askCut(g);
    expect(until(g, () => openIn(g).length > 5)).toBeCloseTo(0.4, 1);
  });

  it('tells when it is ready again, but only a driver who can use it there', () => {
    const readyIn = (g: Game): number => {
      const events: GameEvent[] = [];
      for (let t = 0; t < CUT.wait + 0.1; t += DT) {
        step(g, NO_INPUT, DT);
        events.push(...g.events.splice(0));
      }
      return kinds(events).filter((kind) => kind === 'cutReady').length;
    };
    const g = ready();
    cut(g);
    expect([readyIn(g), readyIn(g)]).toEqual([1, 0]);
    cut(g);
    placeRig(g, WORLD.spawnX, -RIG.halfHeight);
    expect([readyIn(g), g.cut.wait]).toEqual([0, 0]);
  });

  it('does nothing while the rig charges, and one press is one charge', () => {
    const g = ready();
    askCut(g);
    run(g, 0.1, { right: true });
    askCut(g);
    finish(g);
    expect(g.cut.asked).toBe(0);
    run(g, CUT.wait + 1);
    expect(openIn(g)).toHaveLength(5);
  });

  it('has the same wait after something took the rig out of a charge', () => {
    const g = ready();
    g.items.recall = 1;
    askCut(g);
    run(g, 0.2, { right: true });
    expect(useItem(g, 'recall')).toBe(true);
    run(g, DT);
    expect(g.rig.action.kind).toBe('free');
    expect(g.cut.wait).toBeCloseTo(CUT.wait, 1);
  });
});

describe('a save and a charge', () => {
  it('go on the same after a reload at any step', () => {
    const start = (): Game => {
      const g = ready();
      [oreCell(1), CELL.soil, CELL.gas, CELL.soil].forEach((cell, i) => setCell(g.world, COLUMN + 1 + i, ROW, cell));
      askCut(g);
      return g;
    };
    const after = (g: Game): unknown => ({ rig: { ...g.rig }, cut: { ...g.cut }, cargo: [...g.cargo], stats: { ...g.stats }, open: openIn(g) });
    const plain = start();
    run(plain, 0.5, { right: true });
    for (let at = 0; at < 60; at++) {
      const g = start();
      run(g, at * DT, { right: true });
      const loaded = reload(g);
      const steps = Math.round((plain.playTime - loaded.playTime) / DT);
      for (let i = 0; i < steps; i++) step(loaded, { ...NO_INPUT, right: true }, DT);
      expect(after(loaded), `after ${at} steps`).toEqual(after(plain));
    }
  });

  it('keep the wait, and the press that is still to count', () => {
    const g = ready();
    Object.assign(g.cut, { wait: 3.25, asked: 0.25 });
    expect(reload(g).cut).toEqual({ wait: 3.25, asked: 0.25 });
  });

  it('from before the move load the same, and have it ready', () => {
    const g = ready();
    const old = reload(g, (data) => { delete data['cut']; });
    expect(old.cut).toEqual({ wait: 0, asked: 0 });
    expect(old.rig).toEqual(g.rig);
  });

  it.each([
    ['a wait that is not a number', { wait: 'soon', asked: 0 }], ['no wait', { asked: 0.2 }], ['a list', []], ['nothing', null], ['a wait below 0', { wait: -5, asked: 0 }],
    ['a press that never ends', { wait: 8, asked: 1e9 }], ['a wait without end', { wait: 1e9, asked: 0 }],
  ])('with %s never crash, and never make it wait for longer than after a charge', (name, value) => {
    const loaded = reload(ready(), (data) => { data['cut'] = value; });
    expect(loaded.cut.wait).toBe(name === 'a wait below 0' ? 0 : CUT.wait);
    expect(loaded.cut.asked).toBeLessThanOrEqual(CUT.remember);
  });

  it('with a broken charge neither go further nor skip the wait', () => {
    const during = (edit: Record<string, unknown>): Game => {
      const g = ready();
      askCut(g);
      run(g, 0.1, { right: true });
      return reload(g, (data) => {
        Object.assign((data['rig'] as { action: object }).action, edit);
        data['cut'] = { wait: 0, asked: 0 };
      });
    };
    const far = during({ left: 99 });
    const from = far.rig.x;
    finish(far);
    expect(far.rig.x - from).toBeLessThanOrEqual(CUT.tiles + 1);
    expect(far.cut.wait).toBe(CUT.wait);
    const odd = during({ left: 1.3, counts: 'no', elapsed: -4 });
    expect(odd.rig.action).toMatchObject({ counts: true });
    finish(odd);
    expect(odd.cut.wait).toBe(CUT.wait);
    // Like any other broken action, these cost the trip.
    for (const edit of [{ dir: 'left' }, { dir: 0 }, { left: 'x' }, { elapsed: null }]) expect(during(edit).rig).toMatchObject({ x: WORLD.spawnX, action: { kind: 'free' } });
    expect(during({ kind: 'free' }).rig.action).toEqual({ kind: 'free' });
  });
});

describe('a charge at a boss', () => {
  const inChamber = (bossNumber: number): Game => {
    const g = createGame(1, undefined, bossNumber);
    Object.assign(g.upgrades, { drill: 4, hull: 5, tank: 5 });
    g.bossesBeaten = 3;
    Object.assign(g.rig, { x: 6.5, y: FLOOR - RIG.halfHeight, fuel: maxFuel(g), hull: maxHull(g) });
    g.radioLog.push('wake');
    g.tremorIn = 1e9;
    return g;
  };

  it('ends at the Keeper and does nothing to it', () => {
    const g = inChamber(bossAt('keeper'));
    run(g, 2 * DT);
    const k = keeperOf(g);
    Object.assign(k, { x: 12, attack: { kind: 'stalk', left: 1e6 } });
    const { hp } = k;
    expect(reasons(cut(g))).toEqual(['The Keeper does not give way']);
    expect(k.x - KEEPER.halfWidth - g.rig.x - RIG.halfWidth).toBeGreaterThanOrEqual(0);
    expect(k.x - KEEPER.halfWidth - g.rig.x - RIG.halfWidth).toBeLessThan(0.15);
    expect([k.hp, g.rig.hull, g.cut.wait]).toEqual([hp, maxHull(g), CUT.wait]);
    // Right beside it, there is nothing that a charge could do, so it costs nothing.
    g.cut.wait = 0;
    expect(reasons(cut(g))).toEqual(['The Keeper does not give way']);
    expect(g.cut.wait).toBe(0);
    // Its back is free, and so is the way out from under it.
    placeRig(g, k.x - 1, k.y - KEEPER.halfHeight - RIG.halfHeight);
    expect(reasons(cut(g))).toEqual([]);
    expect(chargeBoss(g, k.x - 1, k.y, -1)).toBeNull();
    expect(chargeBoss(g, k.x - 1, k.y, 1)).toBe('stop');
  });

  it.each([['slam', { kind: 'slam', vy: -11 }], ['leap', { kind: 'leap', vy: -18, ridden: true }]] as const)('ends when the Keeper jumps under it, which carries the rig up in a %s', (_, attack) => {
    const g = inChamber(bossAt('keeper'));
    run(g, 2 * DT);
    const k = keeperOf(g);
    Object.assign(k, { x: 12, attack: { kind: 'stalk', left: 1e6 } });
    placeRig(g, k.x - 1.8, k.y - KEEPER.halfHeight - RIG.halfHeight);
    run(g, DT);
    const { hp } = k;
    askCut(g);
    run(g, 0.12, { right: true });
    expect(g.rig.action.kind).toBe('charging');
    k.attack = { ...attack };
    g.events.length = 0;
    step(g, { ...NO_INPUT, right: true }, DT);
    expect(reasons(g.events)).toEqual(['The Keeper jumped']);
    for (let t = 0; t < 0.3; t += DT) {
      expect(g.rig).toMatchObject({ onBoss: true, action: { kind: 'free' } });
      expect(g.rig.y + RIG.halfHeight).toBeCloseTo(k.y - KEEPER.halfHeight, 5);
      run(g, DT);
    }
    expect([k.hp, g.rig.hull]).toEqual([hp, maxHull(g)]);
  });

  it('leaves the back of the Keeper while that only crouches or comes down', () => {
    for (const attack of [{ kind: 'windup', next: 'leap', left: 1 }, { kind: 'leap', vy: 4, ridden: true }] as const) {
      const g = inChamber(bossAt('keeper'));
      run(g, 2 * DT);
      const k = keeperOf(g);
      Object.assign(k, { x: 12, y: attack.kind === 'leap' ? k.y - 4 : k.y, attack: { ...attack } });
      placeRig(g, k.x - 1, k.y - KEEPER.halfHeight - RIG.halfHeight);
      expect(reasons(cut(g, { left: true }))).toEqual([]);
      expect(g.rig.x).toBeLessThan(k.x - KEEPER.halfWidth - 1);
    }
  });

  it.each([['high above its back', 0, 3], ['beside it', -4, 0]])('goes on %s when the Keeper jumps', (_, aside, up) => {
    const g = inChamber(bossAt('keeper'));
    run(g, 2 * DT);
    const k = keeperOf(g);
    Object.assign(k, { x: 12, attack: { kind: 'stalk', left: 1e6 } });
    placeRig(g, k.x + aside, k.y - KEEPER.halfHeight - RIG.halfHeight - up);
    askCut(g);
    run(g, 0.1, { left: true });
    k.attack = { kind: 'slam', vy: -11 };
    step(g, NO_INPUT, DT);
    expect(g.rig).toMatchObject({ onBoss: false, action: { kind: 'charging' } });
  });

  it('goes on where a boss lies that has fallen', () => {
    const g = inChamber(bossAt('keeper'));
    run(g, 2 * DT);
    Object.assign(keeperOf(g), { x: 8, attack: { kind: 'stalk', left: 1e6 } });
    expect(chargeBoss(g, 7, g.rig.y, 1)).toBe('stop');
    g.boss.mode = 'fallen';
    expect(chargeBoss(g, 7, g.rig.y, 1)).toBeNull();
  });

  it('ends at a bell and does nothing to it, whether that hangs or stands', () => {
    for (const y of [CHOIR.hangY, CHOIR.stuckY]) {
      const g = inChamber(bossAt('choir'));
      run(g, 2 * DT);
      const c = choirOf(g);
      c.turn = { kind: 'rest', left: 1e6 };
      c.bells.forEach((bell, i) => Object.assign(bell, { x: 10 + i * CHOIR.spacing, y, place: y === CHOIR.hangY ? { kind: 'hang' } : { kind: 'stuck', left: 1e6, forked: false, slammed: false } }));
      const health = c.bells.map(({ hp }) => hp);
      placeRig(g, 6.5, y - 1);
      expect(reasons(cut(g))).toEqual(['The bell does not give way']);
      const beside = Math.min(...c.bells.map(({ x }) => x)) - CHOIR.halfWidth - RIG.halfWidth;
      expect(g.rig.x).toBeGreaterThan(beside - 0.2);
      expect(g.rig.x).toBeLessThan(beside + 0.05);
      expect(c.bells.map(({ hp }) => hp)).toEqual(health);
      // A broken bell is not there anymore.
      expect(chargeBoss(g, beside + 0.3, y - 1, 1)).toBe('stop');
      for (const bell of c.bells) bell.hp = 0;
      expect(chargeBoss(g, beside + 0.3, y - 1, 1)).toBeNull();
    }
  });

  describe('that is the Listener', () => {
    const [MIDDLE, GROUND] = [17, CEILING + 9];
    const spot = (side: Side): Spot => ({ side, column: MIDDLE, floor: GROUND, top: GROUND - (side === 'left' || side === 'right' ? LISTENER.tall : LISTENER.rows) });
    /** The rig stands in a long hollow, or in a hole under it if that is deep, and the Listener does this. */
    const meets = (act: Act, x: number, deep = 0): Game => {
      const g = inChamber(bossAt('listener'));
      g.world.cells.fill(CELL.loose, CEILING * WORLD.width);
      for (let y = GROUND - 5; y < GROUND; y++) for (let column = 6; column < 30; column++) setCell(g.world, column, y, CELL.empty);
      putInCell(g, Math.floor(x), GROUND - 1 + deep);
      g.rig.x = x;
      run(g, 2 * DT);
      Object.assign(listenerOf(g), { act, more: 0 });
      return g;
    };
    const WAYS = [{ left: true }, { right: true }] as const;

    it.each([['below', true, true], ['above', true, true], ['left', false, true], ['right', true, false]] as const)('goes out between its jaws, but not into its neck, if that came from %s', (side, toLeft, toRight) => {
      for (const [i, isFree] of [toLeft, toRight].entries()) {
        const g = meets({ kind: 'gape', left: 3, spot: spot(side), shakeAt: 0 }, MIDDLE + 0.5);
        const { hp } = listenerOf(g);
        expect(reasons(cut(g, WAYS[i]))).toEqual(isFree ? [] : ['The Listener does not give way']);
        expect(Math.abs(g.rig.x - MIDDLE - 0.5) > CUT.tiles - 0.2).toBe(isFree);
        expect([listenerOf(g).hp, g.rig.hull]).toEqual([hp, maxHull(g)]);
      }
    });

    it.each(['below', 'above'] as const)('goes in at one side of its jaws and out at the other if that came from %s', (side) => {
      for (const [i, from] of [1, -1].entries()) {
        const g = meets({ kind: 'gape', left: 3, spot: spot(side), shakeAt: 0 }, MIDDLE + 0.5 + from * 2);
        expect(reasons(cut(g, WAYS[i]))).toEqual([]);
        expect(g.rig.x).toBe(MIDDLE + 0.5 - from * 2);
      }
    });

    it.each([['left', 1], ['right', -1]] as const)('ends in its open throat if the rig comes from the front of one from %s', (side, from) => {
      const g = meets({ kind: 'gape', left: 3, spot: spot(side), shakeAt: 0 }, MIDDLE + 0.5 + from * 2.5);
      expect(reasons(cut(g, WAYS[from > 0 ? 0 : 1]))).toEqual(['The Listener does not give way']);
      expect(Math.abs(g.rig.x - MIDDLE - 0.5)).toBeLessThan(LISTENER.throat);
      const { hp } = listenerOf(g);
      run(g, 0.3, { down: true });
      expect(g.rig.onBoss).toBe(true);
      expect(listenerOf(g).hp).toBeLessThan(hp);
    });

    it('ends at a neck in the ground, also while the rig stands beside it in a hole', () => {
      const act: Act = { kind: 'gape', left: 3, spot: spot('below'), shakeAt: 0 };
      const g = meets(act, MIDDLE - 2.5, 1);
      expect(reasons(cut(g))).toEqual(['The Listener does not give way']);
      expect(g.rig.x + RIG.halfWidth).toBeLessThanOrEqual(MIDDLE - LISTENER.side);
      // Without the neck, the ground there gives way.
      expect(reasons(cut(meets({ ...act, spot: spot('left') }, MIDDLE - 2.5, 1)))).toEqual([]);
    });

    it.each(SIDES)('ends at all of it while it bursts out from %s, and goes through the red before that', (side) => {
      const [mouth, behind] = [GROUND - 0.5, side === 'above' ? CEILING + 1.5 : side === 'below' ? FLOOR - 0.5 : GROUND - 0.5];
      const g = meets({ kind: 'roam', left: 9 }, 8);
      const at = (act: Act): readonly unknown[] => {
        listenerOf(g).act = act;
        const [left, right] = [MIDDLE - (side === 'left' ? 12 : 1.2), MIDDLE + 1 + (side === 'right' ? 12 : 1.2)];
        return [chargeBoss(g, left, behind, 1), chargeBoss(g, right, mouth, -1)];
      };
      expect(at({ kind: 'burst', left: 0.2, spot: spot(side), stuck: true, blind: false })).toEqual(['stop', 'stop']);
      expect(at({ kind: 'rise', left: 1, spot: spot(side), blind: false })).toEqual([null, null]);
      expect(at({ kind: 'sink', left: 0.1, spot: spot(side) })).toEqual([null, null]);
    });

    const start = (act: Act, dice = 0): Game => {
      const g = inChamber(bossAt('listener'));
      g.world.cells.fill(CELL.loose, CEILING * WORLD.width);
      putInCell(g, 10, CEILING + 6);
      run(g, 2 * DT);
      Object.assign(g, { rng: Object.assign(() => dice, { state: 1 }) });
      listenerOf(g).act = act;
      return g;
    };

    it.each([[0, 1], [0.99, 3]])('hears each tile that it cuts as it hears the drill, so it comes at the third one at the latest: dice at %d', (dice, tiles) => {
      const g = start({ kind: 'roam', left: 1e6 }, dice);
      askCut(g);
      until(g, () => kindOf(g) === 'come', { right: true });
      expect(g.stats.tilesDug).toBe(tiles);
      expect(listenerOf(g).heard).toEqual({ x: 10.5 + tiles, floor: CEILING + 7, what: 'drill' });
      // The last tile is the last loud thing, and that is where the rig stops.
      finish(g, { right: true });
      expect([listenerOf(g).heard?.x, g.rig.x]).toEqual([14.5, 14.5]);
    });

    it('hears nothing on a way through open air', () => {
      const g = start({ kind: 'roam', left: 1e6 });
      for (let x = 11; x < 16; x++) setCell(g.world, x, CEILING + 6, CELL.empty);
      cut(g);
      expect([g.rig.x, kindOf(g)]).toEqual([14.5, 'roam']);
    });

    it.each([[0.45, 'listen'], [0.55, 'rise']])('forgives it to its end if it began before the driver could know that it listens: after %d s, it goes on to %s', (listened, next) => {
      const g = start({ kind: 'listen', left: 2 - listened, of: 2 });
      cut(g);
      expect([g.stats.tilesDug, kindOf(g)]).toEqual([CUT.tiles, next]);
    });
  });
});

describe('a charge in a real world', () => {
  it('never gets the rig into the ground, whatever is there', () => {
    let state = 7;
    const dice = (): number => { state = (state * 16807) % 2147483647; return state / 2147483647; };
    let tiles = 0;
    for (let i = 0; i < 300; i++) {
      const g = createGame(1 + Math.floor(dice() * 5), undefined, 3);
      Object.assign(g.upgrades, { drill: Math.floor(dice() * 6), hull: 6, tank: 6, cooling: 6 });
      Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
      const [x, y] = [dice() * (WORLD.width - 1) + 0.5, 20 + dice() * 480];
      for (const cx of [Math.floor(x - RIG.halfWidth), Math.floor(x + RIG.halfWidth)]) for (const cy of [Math.floor(y - RIG.halfHeight), Math.floor(y + RIG.halfHeight)]) setCell(g.world, cx, cy, CELL.empty);
      if (isInGround(g, x, y)) continue;
      placeRig(g, x, y, 0, dice() * 10);
      cut(g, dice() < 0.5 ? { left: true } : { right: true });
      expect(isInGround(g, g.rig.x, g.rig.y)).toBe(false);
      tiles += g.stats.tilesDug;
    }
    expect(tiles).toBeGreaterThan(500);
  });
});
