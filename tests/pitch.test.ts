// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { ORES } from '../src/data/ores';
import { layPointers, type Area, type Places, type Target } from '../src/render/pointerPlaces';
import { drawPointers, pitchTarget, pointerTargets } from '../src/render/pointers';
import { CEILING, FLOOR } from '../src/sim/arena';
import { dangerAt } from '../src/sim/boss';
import { CHOIR } from '../src/sim/choir';
import { step } from '../src/sim/game';
import { KEEPER, type Attack, type Keeper, type Shard } from '../src/sim/keeper';
import { isRich, newPitch, nextFind, PITCH, type Find } from '../src/sim/pitch';
import { loadGame, serialize } from '../src/sim/save';
import { look, sightAt } from '../src/sim/sight';
import { maxFuel, maxHull, NO_INPUT, type Game } from '../src/sim/state';
import { CELL, isKnownCell, tileOf } from '../src/sim/tiles';
import { generateWorld, getCell, oreValueAt, setCell } from '../src/sim/world';
import { choirOf, DT, keeperOf, plainGame, putInCell, run, until } from './helpers';
import { makeContext, recordDrawing } from './recorder';

recordDrawing();

const ROW = 300;
/** The rig of a driver with this many wins stands in a cell of plain ground, and can only see what is around it. */
function inMine(wins = 2, row = ROW, x = 20): Game {
  const g = plainGame();
  g.bossesBeaten = wins;
  g.upgrades.lamp = 0;
  g.upgrades.tank = 5;
  putInCell(g, x, row);
  g.rig.fuel = maxFuel(g);
  g.deepestRow = row;
  g.tremorIn = 1e6;
  run(g, DT);
  g.pitch.wait = 4;
  return g;
}
const CELLS = Array.from({ length: 256 }, (_, cell) => cell).filter(isKnownCell);
const cellOf = (kind: 'relic' | 'echo' | 'ore' | 'gas' | 'magma', index = 0): number => {
  const cell = CELLS.find((it) => { const tile = tileOf(it); return tile.kind === kind && (!('index' in tile) || tile.index === index); });
  if (cell === undefined) throw new Error(`no cell for ${kind} ${index}`);
  return cell;
};
const BEST = ORES.length - 1;
const put = (g: Game, x: number, y: number, ...what: Parameters<typeof cellOf>): void => setCell(g.world, x, y, cellOf(...what));
const load = (text: string): Game => {
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`the save did not load: ${JSON.stringify(loaded)}`);
  return loaded.game;
};
/** The light of an outpost reaches 3 tiles, also where the lamp does not. */
const light = (g: Game, x: number, row: number): void => { g.outposts.push({ x, row }); };
const isShowing = (g: Game): boolean => pitchTarget(g).length > 0;

describe('what Perfect pitch finds', () => {
  /** A square of 3 by 3 with this ore, around a cell. */
  const vein = (g: Game, x: number, y: number, index: number): void => { for (let i = 0; i < 9; i++) put(g, x - 1 + (i % 3), y - 1 + Math.floor(i / 3), 'ore', index); };
  /** The ore that is most common at row 300, and a cheap one. */
  const [COMMON, CHEAP] = [5, 3];

  it('is a relic, an echo, or a place with a lot of ore for its depth, and nothing else', () => {
    for (const [name, place, what] of [
      ['a relic', (g: Game) => put(g, 28, ROW + 2, 'relic'), 'relic'],
      ['an echo', (g: Game) => put(g, 28, ROW + 2, 'echo'), 'echo'],
      ['a vein', (g: Game) => vein(g, 28, ROW + 2, COMMON + 1), 'ore'],
      ['one ore that is worth as much as a vein', (g: Game) => put(g, 28, ROW + 2, 'ore', BEST), 'ore'],
      ['one good ore', (g: Game) => put(g, 28, ROW + 2, 'ore', COMMON + 1), null],
      ['a vein of cheap ore', (g: Game) => vein(g, 28, ROW + 2, CHEAP), null],
      ['gas', (g: Game) => put(g, 28, ROW + 2, 'gas'), null],
      ['magma', (g: Game) => put(g, 28, ROW + 2, 'magma'), null],
    ] as const) {
      const g = inMine();
      place(g);
      expect(nextFind(g)?.what ?? null, name).toBe(what);
    }
  });

  it('is never cheap ore, also not in the middle of a lot of good ore', () => {
    const g = inMine();
    vein(g, 28, ROW + 2, COMMON + 1);
    put(g, 28, ROW + 2, 'ore', CHEAP);
    const find = nextFind(g);
    expect(find?.what).toBe('ore');
    expect(tileOf(g.world.cells[find!.y * WORLD.width + find!.x]!)).toMatchObject({ index: COMMON + 1 });
  });

  it('works in the first rows, where there is only one kind of ore', () => {
    for (const row of [4, 7]) {
      expect(oreValueAt(row), `row ${row}`).toBeCloseTo(ORES[0]!.value, 9);
      const g = inMine(2, row);
      for (let y = row; y <= row + 2; y++) for (let x = 27; x <= 29; x++) put(g, x, y, 'ore', 0);
      expect(nextFind(g)?.what, `row ${row}`).toBe('ore');
    }
  });

  it('is a small part of all ore at every depth, down to the last row, and there is always some', () => {
    const worlds = Array.from({ length: 40 }, (_, i) => generateWorld(i + 1));
    const rows = Array.from({ length: WORLD.soilRows }, (_, row) => {
      let [rich, all] = [0, 0];
      for (const world of worlds) for (let x = 0; x < WORLD.width; x++) {
        if (tileOf(getCell(world, x, row)).kind !== 'ore') continue;
        all += 1;
        if (isRich(world, x, row)) rich += 1;
      }
      return { rich, all };
    });
    // Three rows together, so that one lucky vein does not decide.
    const shares = rows.slice(1, -2).map((_, i) => {
      const [rich, all] = [0, 1, 2].reduce(([r, a], by) => [r + rows[i + 1 + by]!.rich, a + rows[i + 1 + by]!.all], [0, 0]);
      return rich / all;
    });
    expect(shares).toHaveLength(WORLD.soilRows - 3);
    const worst = Math.max(...shares);
    expect(worst, `from row ${shares.indexOf(worst) + 1}`).toBeLessThan(0.35);
    for (let from = 1; from + 20 < WORLD.soilRows; from += 20) {
      const rich = rows.slice(from, from + 20).reduce((sum, row) => sum + row.rich, 0);
      expect(rich / worlds.length, `from row ${from}`).toBeGreaterThan(1);
    }
  });

  it('is within 15 tiles, in every direction', () => {
    expect(PITCH.reach).toBe(15);
    for (const [dx, dy, isFound] of [[15, 0, true], [16, 0, false], [-15, 0, true], [0, 15, true], [0, 16, false], [0, -15, true], [12, 11, false], [10, 10, true]] as const) {
      const g = inMine();
      put(g, 20 + dx, ROW + dy, 'relic');
      expect(nextFind(g) !== null, `${dx} ${dy}`).toBe(isFound);
    }
  });

  it('is a relic first, and otherwise what is worth the most for the way there', () => {
    const g = inMine();
    put(g, 26, ROW, 'echo');
    // Just enough ore for a rich place, twice as far away.
    for (const [x, y] of [[8, ROW], [9, ROW], [8, ROW + 1], [9, ROW + 1]] as const) put(g, x, y, 'ore', COMMON + 1);
    expect(nextFind(g)).toMatchObject({ what: 'echo' });
    setCell(g.world, 26, ROW, CELL.soil);
    expect(nextFind(g)).toMatchObject({ what: 'ore' });
    put(g, 26, ROW, 'echo');
    // A lot of ore, not much further away than the echo.
    for (let y = ROW - 1; y <= ROW + 3; y++) for (let x = 9; x <= 13; x++) put(g, x, y, 'ore', COMMON + 1);
    expect(nextFind(g)).toMatchObject({ what: 'ore' });
    put(g, 20, ROW + 14, 'relic');
    expect(nextFind(g)).toMatchObject({ what: 'relic', x: 20, y: ROW + 14 });
  });

  it('goes past an echo nearby for a place that is worth much more, three times as far away', () => {
    const g = inMine();
    put(g, 24, ROW, 'echo');
    expect(nextFind(g)).toMatchObject({ what: 'echo', x: 24 });
    // Together they are worth about as much as 24 ores of the usual kind, and the echo counts as 10.
    for (const [x, index] of [[8, 8], [7, 8], [6, 7]] as const) put(g, x, ROW, 'ore', index);
    expect(nextFind(g)).toMatchObject({ what: 'ore', x: 8 });
  });

  it('takes the way down for half as long as the way to the side', () => {
    const g = inMine();
    put(g, 29, ROW, 'echo');
    put(g, 20, ROW + 12, 'echo');
    expect(nextFind(g)).toMatchObject({ x: 20 });
    setCell(g.world, 20, ROW + 12, CELL.soil);
    put(g, 11, ROW, 'echo');
    put(g, 25, ROW, 'echo');
    expect(nextFind(g)).toMatchObject({ x: 25 });
  });

  it('is no ore and no echo above the rig, because the drill does not get there', () => {
    const g = inMine();
    put(g, 24, ROW - 8, 'echo');
    vein(g, 14, ROW - 8, COMMON + 1);
    expect(nextFind(g)).toBeNull();
    put(g, 26, ROW - 8, 'relic');
    expect(nextFind(g)).toMatchObject({ what: 'relic' });
  });

  it('waits while something good is in sight nearby, but not with a relic', () => {
    const litAt = (dx: number, dy: number, ...what: Parameters<typeof cellOf>): Game => {
      const g = inMine();
      put(g, 28, ROW, 'echo');
      put(g, 20 + dx, ROW + dy, ...what);
      light(g, 20 + dx, ROW + dy);
      return g;
    };
    expect(nextFind(litAt(2, 1, 'ore', COMMON + 1))).toBeNull();
    expect(nextFind(litAt(5, 2, 'echo'))).toBeNull();
    expect(nextFind(litAt(9, 4, 'relic'))).toBeNull();
    // Too far away for what it is worth, or already behind the rig.
    for (const g of [litAt(9, 4, 'ore', COMMON + 1), litAt(4, 0, 'ore', CHEAP), litAt(8, 8, 'echo'), litAt(2, -3, 'ore', COMMON + 1), litAt(9, -4, 'relic')]) {
      expect(nextFind(g)).toMatchObject({ what: 'echo', x: 28 });
    }
    const g = litAt(2, 1, 'ore', COMMON + 1);
    put(g, 30, ROW, 'relic');
    expect(nextFind(g)).toMatchObject({ what: 'relic', x: 30 });
    // It looks again right after the ore is gone.
    setCell(g.world, 30, ROW, CELL.soil);
    run(g, 6);
    expect(isShowing(g)).toBe(false);
    setCell(g.world, 22, ROW + 1, CELL.empty);
    expect(until(g, () => isShowing(g))).toBeLessThanOrEqual(1 + DT);
  });

  it('does not wait for something good that is dark again, although the driver has seen it', () => {
    const g = inMine();
    put(g, 28, ROW, 'echo');
    // One ore is no rich place, so this one is never a find itself.
    put(g, 23, ROW + 1, 'ore', COMMON + 1);
    g.seen[(ROW + 1) * WORLD.width + 23] = 1;
    expect(sightAt(g, 23, ROW + 1)).toBe('remembered');
    expect(nextFind(g)).toMatchObject({ what: 'echo', x: 28 });
    light(g, 23, ROW + 1);
    expect(nextFind(g)).toBeNull();
  });

  it('is something else the next time, if there is anything else', () => {
    const g = inMine();
    put(g, 26, ROW, 'echo');
    const first = nextFind(g);
    g.pitch.find = first;
    expect(nextFind(g)).toEqual(first);
    put(g, 13, ROW, 'ore', BEST);
    const best = nextFind(g);
    expect(best).toMatchObject({ what: 'ore' });
    // Also if that is worth less.
    g.pitch.find = best;
    expect(nextFind(g)).toEqual(first);
  });

  it('is never something in the light, but anything that is dark again', () => {
    const half = inMine();
    vein(half, 28, ROW + 2, COMMON + 1);
    expect(nextFind(half)?.what).toBe('ore');
    half.seen.fill(1);
    expect(nextFind(half)?.what).toBe('ore');
    // Most of the ore has light now, so what is left is not much.
    light(half, 26, ROW + 2);
    expect(nextFind(half)).toBeNull();
    const g = inMine();
    put(g, 21, ROW, 'relic');
    expect(nextFind(g)).toBeNull();
    put(g, 30, ROW, 'relic');
    putInCell(g, 30, ROW - 1);
    look(g);
    expect(nextFind(g)).toMatchObject({ x: 21 });
    putInCell(g, 20, ROW);
    expect(sightAt(g, 30, ROW)).toBe('remembered');
    expect(nextFind(g)).toMatchObject({ x: 30 });
  });
});

describe('the time of Perfect pitch', () => {
  it('comes soon after the start, for 3 seconds, and then every 20', () => {
    const g = inMine();
    put(g, 28, ROW, 'relic');
    expect(until(g, () => isShowing(g))).toBeCloseTo(4, 1);
    expect(until(g, () => !isShowing(g))).toBeCloseTo(3, 1);
    expect(until(g, () => isShowing(g))).toBeCloseTo(17, 1);
    expect([PITCH.every, PITCH.shows]).toEqual([20, 3]);
  });

  it('chimes once for each find', () => {
    const g = inMine();
    put(g, 28, ROW, 'relic');
    expect(run(g, 25).filter(({ kind }) => kind === 'pitch')).toHaveLength(2);
  });

  it('is there for everyone who has beaten the Choir, and for nobody else', () => {
    for (const [wins, isThere] of [[0, false], [1, false], [2, true], [7, true]] as const) {
      const g = inMine(wins);
      put(g, 28, ROW, 'relic');
      // No sound either for a driver who does not know what it means.
      expect(run(g, 5).some(({ kind }) => kind === 'pitch'), `${wins} wins`).toBe(isThere);
      expect(isShowing(g), `${wins} wins`).toBe(isThere);
    }
  });

  it('does not run in town, where there is nothing to dig', () => {
    const g = inMine(2, 5);
    put(g, 28, 6, 'relic');
    Object.assign(g.rig, { x: 20, y: -0.36, grounded: true });
    const { wait } = g.pitch;
    run(g, 5);
    expect([g.pitch.wait, isShowing(g)]).toEqual([wait, false]);
  });

  it('looks again every second while there is nothing, so a find shows soon after it is in reach', () => {
    const g = inMine();
    run(g, 6);
    expect(isShowing(g)).toBe(false);
    put(g, 28, ROW, 'relic');
    expect(until(g, () => isShowing(g))).toBeLessThanOrEqual(1 + DT);
  });

  it('ends at once when the lamp shows the find, or the find is gone', () => {
    for (const end of [(g: Game) => light(g, 28, ROW), (g: Game) => { setCell(g.world, 28, ROW, CELL.empty); }]) {
      const g = inMine();
      put(g, 28, ROW, 'relic');
      until(g, () => isShowing(g));
      run(g, 0.5);
      end(g);
      run(g, 2 * DT);
      expect(isShowing(g)).toBe(false);
    }
  });
});

describe('a save with Perfect pitch', () => {
  it('goes on with the same find at the same time', () => {
    const g = inMine();
    put(g, 28, ROW, 'echo');
    until(g, () => isShowing(g));
    run(g, 1);
    // The page puts the wins of the driver into a run, not the save.
    const copy = Object.assign(load(serialize(g)), { bossesBeaten: 2 });
    expect(copy.pitch).toEqual(g.pitch);
    expect(until(copy, () => !isShowing(copy))).toBeCloseTo(2, 1);
    expect(load(serialize(copy)).pitch).toEqual(copy.pitch);
  });

  it('starts anew when it says nothing about it, or nonsense', () => {
    const data = JSON.parse(serialize(inMine()));
    for (const pitch of [undefined, null, 7, [], {}, { wait: 'x', left: 0, find: null }, { wait: 1, left: 1, find: { what: 'nothing', x: 1, y: 1 } }, { wait: 1, left: 1, find: 3 }]) {
      expect(load(JSON.stringify({ ...data, pitch })).pitch, JSON.stringify(pitch)).toEqual(newPitch());
    }
    // A number that is far too large must not keep it quiet for the rest of the run.
    const { pitch } = load(JSON.stringify({ ...data, pitch: { wait: 1e9, left: 1e9, find: { what: 'relic', x: 28, y: ROW } } }));
    expect([pitch.wait <= PITCH.every, pitch.left <= PITCH.shows]).toEqual([true, true]);
  });
});

describe('the red arrow in a fight', () => {
  function inFight(bossNumber: number, wins = 2): Game {
    const g = plainGame(3, bossNumber);
    g.bossesBeaten = wins;
    g.radioLog.push('wake'); // Or the boss gives the driver more time to read.
    Object.assign(g.upgrades, { drill: 4, hull: 4, tank: 4, engine: 4, cooling: 4 });
    Object.assign(g.rig, { x: 20, y: FLOOR - 0.36, vx: 0, vy: 0, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
    for (let row = FLOOR - 6; row < FLOOR; row++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, row, CELL.empty);
    run(g, 0.05);
    expect(g.boss.mode).toBe('fighting');
    return g;
  }

  it.each(BOSS_KINDS.map((kind, number) => [kind, number] as const))('shows before every hit of the %s on a rig that stands still, for more than half a second', (kind, number) => {
    let times = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const g = inFight(number);
      g.rng.state = seed * 7919;
      let [shown, warned] = [0, -Infinity];
      for (let t = 0; t < 60; t += DT) {
        Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
        step(g, NO_INPUT, DT);
        const danger = dangerAt(g);
        expect(isShowing(g)).toBe(danger !== null);
        shown = danger ? shown + DT : 0;
        if (shown > 0.5) warned = t;
        for (const event of g.events.splice(0)) {
          // The Keeper also bumps into the rig as it walks. That is no attack.
          if (event.kind !== 'hurt' || ![kind, 'hum', 'rocks', 'dash', 'bomb'].includes(event.cause) || event.amount === 12) continue;
          times += 1;
          // Shards, waves, and notes take a while to arrive.
          expect(t - warned, `${kind} at ${t.toFixed(1)}, ${event.amount}`).toBeLessThan(2.5);
        }
      }
    }
    expect(times).toBeGreaterThan(3);
  });

  it('points to where each hit comes from', () => {
    const keeper = inFight(0);
    const k = keeperOf(keeper);
    Object.assign(k, { x: 30, attack: { kind: 'windup', next: 'slam', left: 0.5 } });
    expect(dangerAt(keeper)).toMatchObject({ x: 30, y: k.y });
    // Once it is in the air, the ground below it counts.
    Object.assign(k, { attack: { kind: 'slam', vy: 0 } });
    expect(dangerAt(keeper)).toMatchObject({ x: 30, y: FLOOR });
    // But its body hits a rig under it, and one close beside it.
    for (const [away, y, aim] of [[0, FLOOR - 4, 'body'], [KEEPER.halfWidth + 1, FLOOR - 4, 'body'], [KEEPER.halfWidth + 1, FLOOR - 1.5, 'body'], [KEEPER.halfWidth + 2, FLOOR - 4, 'floor']] as const) {
      Object.assign(k, { x: keeper.rig.x + away, y, attack: { kind: 'slam', vy: 3 } });
      expect(dangerAt(keeper), `${away} ${y}`).toMatchObject({ x: k.x, y: aim === 'body' ? y : FLOOR });
    }
    Object.assign(k, { x: 30, y: FLOOR - KEEPER.halfHeight, attack: { kind: 'windup', next: 'rockfall', left: 0.5 } });
    expect(dangerAt(keeper)).toMatchObject({ x: keeper.rig.x, y: CEILING });
    Object.assign(k, { attack: { kind: 'stalk', left: 5 }, rocks: [] });
    expect(dangerAt(keeper)).toBeNull();

    const choir = inFight(1);
    const c = choirOf(choir);
    c.turn = { kind: 'rest', left: 9 };
    expect(dangerAt(choir)).toBeNull();
    Object.assign(c.bells[1]!, { x: 21, place: { kind: 'shake', left: 0.5, forked: false } });
    expect(dangerAt(choir)).toMatchObject({ x: 21, y: c.bells[1]!.y - CHOIR.height / 2 });
    Object.assign(c.bells[1]!, { place: { kind: 'hang' } });
    c.turn = { kind: 'hush', left: 0.5 };
    expect(dangerAt(choir)).toMatchObject({ x: choir.rig.x, y: FLOOR });
  });

  it('points down for the Listener, also when the rig is deeper than the noise', () => {
    const g = inFight(2);
    g.world.cells.fill(CELL.empty, CEILING * WORLD.width);
    const spot = { side: 'below' as const, column: 20, floor: CEILING + 5, top: CEILING + 1 };
    for (const act of [{ kind: 'rise', left: 0.5, spot, blind: false }, { kind: 'burst', left: 0.1, spot, stuck: false, again: false, blind: false }] as const) {
      for (const x of [20.5, 21.4, 24]) for (const y of [CEILING + 4, CEILING + 9, FLOOR - 0.4]) {
        Object.assign(g.rig, { x, y });
        Object.assign(g.boss, { act });
        expect(pitchTarget(g)[0]?.dy, `${act.kind} ${x} ${y}`).toBeGreaterThan(1);
      }
    }
  });

  describe('stays while something can still hit the rig, and goes once that has passed', () => {
    /** A Keeper that does nothing for a while, far away from the rig in column 20. */
    const calm = (edit: (g: Game, k: Keeper) => void): Game => {
      const g = inFight(0);
      const k = keeperOf(g);
      Object.assign(k, { x: 33, attack: { kind: 'stalk', left: 9 }, shards: [], waves: [], rocks: [] });
      edit(g, k);
      return g;
    };
    const Y = FLOOR - 0.36;

    it('for the spines while they are out, on its shell and over it', () => {
      const on = (x: number, y: number, attack: Attack): Game => calm((g, k) => { Object.assign(k, { x: 20, attack }); Object.assign(g.rig, { x, y, onBoss: x === 20, grounded: x === 20 }); });
      const shell = FLOOR - 2 * KEEPER.halfHeight;
      for (const attack of [{ kind: 'windup', next: 'spines', left: 0.5 }, { kind: 'spines', left: 0.5 }] as const) {
        expect(dangerAt(on(20, shell - 0.36, attack)), attack.kind).toMatchObject({ x: 20, y: shell });
        expect(dangerAt(on(21.5, shell - 1.5, attack)), attack.kind).toMatchObject({ x: 21.5, y: shell });
        // They do not reach a rig beside it.
        expect(dangerAt(on(24.5, Y, attack)), attack.kind).toBeNull();
      }
    });

    it('for shards and notes while they come closer', () => {
      const shards = (...list: readonly Partial<Shard>[]): Game => calm((_, k) => { k.shards.push(...list.map((shard) => ({ x: 26, y: Y - 1, vx: -7.5, vy: 0, left: 4, ...shard }))); });
      expect(dangerAt(shards({ y: Y - 0.3 }))).toMatchObject({ x: 26, y: Y - 0.3 });
      expect(dangerAt(shards({ x: 18.8, y: Y }))).toBeNull();
      expect(dangerAt(shards({ vx: 7.5 }))).toBeNull();
      // This one goes by far over the rig.
      expect(dangerAt(shards({ x: 21, y: Y - 9 }))).toBeNull();
      const choir = inFight(1);
      const c = choirOf(choir);
      c.turn = { kind: 'rest', left: 9 };
      const note = { x: 25, y: Y, vx: -5, vy: 0 };
      c.notes.push(note);
      expect(dangerAt(choir)).toMatchObject({ x: 25, y: Y });
      note.x = 19;
      expect(dangerAt(choir)).toBeNull();
    });

    it('for a wave while it runs toward the rig, unless the rig is too high up', () => {
      const wave = (x: number, up = 0): Game => calm((g, k) => { k.waves.push({ x, dir: -1, left: 3 }); g.rig.y -= up; });
      expect(dangerAt(wave(26))).toMatchObject({ x: 26 });
      expect(dangerAt(wave(19))).toBeNull();
      expect(dangerAt(wave(22, 5))).toBeNull();
      expect(dangerAt(wave(29, 1))).toMatchObject({ x: 29 });
    });

    it('for a rock over the rig, also while it falls', () => {
      const rock = (x: number, y: number, warn = 0): Game => calm((_, k) => { k.rocks.push({ x, y, vy: 5, warn }); });
      expect(dangerAt(rock(20.5, CEILING + 0.4, 0.5))).toMatchObject({ x: 20.5 });
      expect(dangerAt(rock(20.5, FLOOR - 5))).toMatchObject({ x: 20.5, y: FLOOR - 5 });
      expect(dangerAt(rock(27, FLOOR - 5))).toBeNull();
      const high = rock(20.5, FLOOR - 5);
      high.rig.y = FLOOR - 7;
      expect(dangerAt(high)).toBeNull();
    });

    it('for the Keeper itself, right beside the rig', () => {
      const beside = (gap: number): Game => calm((_, k) => { k.x = 20 + KEEPER.halfWidth + gap; });
      expect(dangerAt(beside(0.8))).toMatchObject({ x: expect.closeTo(23.2, 5) });
      expect(dangerAt(beside(2))).toBeNull();
    });

    it('for a bell only while it falls near the rig, and not while the rig rides on it', () => {
      const falling = (dx: number, ridden: boolean, kind: 'fall' | 'shake' = 'fall'): Game => {
        const g = inFight(1);
        const c = choirOf(g);
        c.turn = { kind: 'rest', left: 9 };
        Object.assign(c.bells[1]!, { x: 20 + dx, place: kind === 'fall' ? { kind, vy: 5, forked: false, ridden } : { kind, left: 0.5, forked: false } });
        return g;
      };
      expect(dangerAt(falling(0, false))).toMatchObject({ x: 20 });
      expect(dangerAt(falling(1.5, false))).toMatchObject({ x: 21.5 });
      expect(dangerAt(falling(8, false))).toBeNull();
      expect(dangerAt(falling(8, false, 'shake'))).toBeNull();
      expect(dangerAt(falling(0, true))).toBeNull();
    });

    it('points at what comes first, and does not switch back and forth between two', () => {
      const g = calm((_, k) => { k.shards.push({ x: 26, y: Y, vx: -7.5, vy: 0, left: 4 }, { x: 15, y: Y, vx: 7.5, vy: 0, left: 4 }); });
      const [right, left] = keeperOf(g).shards;
      const first = dangerAt(g);
      expect(first).toMatchObject({ x: 15, what: left });
      // Now the other one is a little closer.
      Object.assign(right!, { x: 24.9 });
      expect(dangerAt(g)).toMatchObject({ what: right });
      expect(dangerAt(g, first)).toMatchObject({ what: left });
      Object.assign(right!, { x: 22.5 });
      g.rig.mercy = 0;
      expect(dangerAt(g, first)).toMatchObject({ what: right });
    });

    it('stays for a third of a second with what it points at, also when that has passed, unless the next hit is very close', () => {
      const g = calm((_, k) => { k.shards.push({ x: 24, y: Y, vx: -7.5, vy: 0, left: 4 }); k.rocks.push({ x: 20.5, y: CEILING + 0.4, vy: 0, warn: 0.5 }); });
      const k = keeperOf(g);
      const [shard, rock] = [k.shards[0]!, k.rocks[0]!];
      g.rig.mercy = 0;
      const first = dangerAt(g);
      expect(first).toMatchObject({ what: shard });
      const later = (seconds: number, edit = (): void => {}): object | undefined => {
        const copy = { ...rock };
        edit();
        g.playTime += seconds;
        const now = dangerAt(g, first)?.what;
        g.playTime -= seconds;
        Object.assign(rock, copy);
        return now;
      };
      k.shards.length = 0;
      expect(later(0.3)).toBe(shard);
      expect(later(0.4)).toBe(rock);
      const isClose = (): void => { Object.assign(rock, { warn: 0, y: Y - 2, vy: 8 }); };
      expect(later(0.1, isClose)).toBe(rock);
      // For a moment after a hit, nothing can hit the rig.
      g.rig.mercy = 0.8;
      expect(later(0.1, isClose)).toBe(shard);
      k.rocks.length = 0;
      expect(dangerAt(g, first)).toBeNull();
    });

    it('prefers a shard that flies right at the rig to one that only comes close a bit earlier', () => {
      const g = calm((_, k) => { k.shards.push({ x: 23.9, y: Y - 1.6, vx: -7.5, vy: 0, left: 4 }, { x: 15.7, y: Y, vx: 7.5, vy: 0, left: 4 }); });
      expect(dangerAt(g)).toMatchObject({ what: keeperOf(g).shards[1] });
    });
  });

  it.each([['the Keeper', 0], ['the Choir', 1]] as const)('is there at 9 of 10 hits on a driver who stays near %s, and never jumps to and fro', (_, number) => {
    let [hits, unseen, jumps] = [0, 0, 0];
    for (let seed = 1; seed <= 4; seed++) {
      const g = inFight(number);
      g.rng.state = seed * 104729;
      const places: Places = new Map();
      const ctx = makeContext(100, 100);
      const aims: { readonly at: number; readonly key: object | undefined }[] = [];
      for (let t = 0; t < 45; t += DT) {
        Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
        if (g.boss.kind === 'keeper') g.boss.hp = seed % 2 ? 1300 : 400;
        drawPointers(ctx, g, 1, () => [], places, DT);
        ctx.calls.length = 0;
        const aim = places.get('pitch')?.target.danger?.what;
        if (aims.at(-1)?.key !== aim) aims.push({ at: t, key: aim });
        const middle = g.boss.kind === 'keeper' ? g.boss.x : choirOf(g).bells[1]!.x;
        step(g, { ...NO_INPUT, left: middle < g.rig.x - 0.1, right: middle > g.rig.x + 0.1 }, DT);
        for (const event of g.events.splice(0)) if (event.kind === 'hurt') { hits += 1; if (!aim) unseen += 1; }
      }
      // From one thing to another and back again within a quarter of a second.
      jumps += aims.filter(({ at, key }, i) => key && aims[i - 2]?.key === key && at - aims[i - 1]!.at < 0.25).length;
    }
    expect(hits).toBeGreaterThan(20);
    expect(unseen / hits).toBeLessThanOrEqual(0.1);
    expect(jumps).toBe(0);
  });

  it('turns to something else quickly no more than about 3 times a minute, also when many rocks fall', () => {
    let [turns, minutes] = [0, 0];
    for (let seed = 1; seed <= 6; seed++) {
      const g = inFight(0);
      g.rng.state = seed * 104729;
      let last = pitchTarget(g)[0];
      let since = 0;
      for (let t = 0; t < 60; t += DT) {
        Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
        keeperOf(g).hp = 400;
        const side = Math.sin(t * 2.1 + seed) + Math.sin(t * 5.3);
        step(g, { ...NO_INPUT, left: side < -0.5, right: side > 0.5 }, DT);
        const [next] = pitchTarget(g, last);
        if (next && next.danger?.what !== last?.danger?.what) {
          const turn = last ? Math.abs(Math.atan2(next.dy * last.dx - next.dx * last.dy, next.dx * last.dx + next.dy * last.dy)) : 0;
          if (turn > Math.PI / 3 && t - since < 0.35) turns += 1;
          since = t;
        }
        last = next;
      }
      minutes += 1;
    }
    expect(turns / minutes).toBeLessThanOrEqual(4);
  });

  it('is only for a driver with the move, and only while the fight lasts', () => {
    const windup = { kind: 'windup', next: 'slam', left: 0.5 } as const;
    for (const [wins, mode, isThere] of [[2, 'fighting', true], [1, 'fighting', false], [2, 'asleep', false], [2, 'fallen', false]] as const) {
      const g = inFight(0, wins);
      Object.assign(keeperOf(g), { attack: windup, mode });
      expect(isShowing(g), `${wins} ${mode}`).toBe(isThere);
    }
  });

  it('does not run the clock for finds, and hides one that is showing', () => {
    const g = inFight(0);
    g.pitch.left = 2;
    g.pitch.find = { what: 'relic', x: 20, y: 515 };
    const { wait } = g.pitch;
    run(g, 1);
    expect([g.pitch.left, g.pitch.wait]).toEqual([0, wait]);
  });

  it('is under the rig and points down when the hit comes from right below, and over it when it comes from above', () => {
    const drawn = (dx: number, dy: number, covers: readonly Area[] = [], scale = 1): readonly number[] => {
      const g = inFight(1);
      const c = choirOf(g);
      c.turn = { kind: 'rest', left: 9 };
      Object.assign(c.bells[1]!, { x: g.rig.x + dx, y: g.rig.y + dy + CHOIR.height / 2, place: { kind: 'aim', left: 0.5 } });
      const ctx = makeContext(100, 100);
      drawPointers(ctx, g, scale, () => covers);
      const [x = NaN, y = NaN] = ctx.calls.find(({ name }) => name === 'translate')?.args.map(Number) ?? [];
      const [turn = NaN] = ctx.calls.find(({ name }) => name === 'rotate')?.args.map(Number) ?? [];
      return [x - g.rig.x, y - g.rig.y, turn / Math.PI];
    };
    const free = { left: -99, right: 99, top: -99, bottom: 99 };
    for (const scale of [1, 1.6, 2.4]) for (const dx of [-1.8, 0, 1.8]) {
      const [x = NaN, y = NaN, turn] = drawn(dx, 3, [], scale);
      expect([x, turn], `${dx} at ${scale}`).toEqual([0, 0.5]);
      expect(y).toBeGreaterThan(0.36 + 0.5 * scale);
      expect(y).toBeLessThan(0.36 + 0.2 + 0.7 * scale);
      const over = drawn(dx, -8, [], scale);
      expect([over[0], over[2]]).toEqual([0, -0.5]);
      expect(over[1]).toBeCloseTo(-y, 9);
    }
    // A panel over the ground under the rig: the arrow goes over the rig, and still points down.
    const [x, y, turn] = drawn(0, 3, [{ ...free, top: 0.6 }]);
    expect([x, y! < -0.5, turn]).toEqual([0, true, 0.5]);
    // A hit from the side has its arrow at the side.
    const [aside = NaN, , around = NaN] = drawn(6, 1);
    expect(aside).toBeGreaterThan(1);
    expect(Math.abs(around)).toBeLessThan(0.2);
  });
});

describe('the arrow of Perfect pitch', () => {
  const show = (g: Game, find: Find): void => { Object.assign(g.pitch, { find, left: 1.5, wait: 10 }); };

  it('says what it found, in a color of its own for each', () => {
    const g = inMine();
    const looks = (['relic', 'echo', 'ore'] as const).map((what) => {
      put(g, 28, ROW, what, what === 'ore' ? BEST : 0);
      show(g, { what, x: 28, y: ROW });
      const [target] = pitchTarget(g);
      return [target?.label, target?.color] as const;
    });
    expect(looks.map(([label]) => label)).toEqual(['Relic', 'Echo', ORES[BEST]!.name]);
    const others = (() => {
      const it = inMine();
      it.jobs.splice(0, it.jobs.length, { kind: 'survey', markers: [{ x: 20, row: 330, reached: false }], pay: 1, accepted: true });
      it.outposts.push({ x: 20, row: 280 });
      return pointerTargets(it).map(({ color }) => color);
    })();
    expect(others).toHaveLength(2);
    expect(new Set([...looks.map(([, color]) => color), ...others]).size).toBe(5);
  });

  it('has another shape than the arrows to jobs: a drop with a hole, and its point ahead', () => {
    const shapeOf = (g: Game): { readonly arcs: number; readonly corners: number; readonly tip: number } => {
      const ctx = makeContext(100, 100);
      drawPointers(ctx, g, 1);
      const lines = ctx.calls.filter(({ name }) => name === 'lineTo' || name === 'moveTo').map(({ args }) => Number(args[0]));
      return { arcs: ctx.calls.filter(({ name }) => name === 'arc').length, corners: lines.length, tip: Math.max(...lines) };
    };
    const g = inMine();
    put(g, 28, ROW, 'relic');
    show(g, { what: 'relic', x: 28, y: ROW });
    expect(shapeOf(g)).toMatchObject({ arcs: 2, corners: 1 });
    expect(shapeOf(g).tip).toBeGreaterThan(0.3);
    const job = inMine();
    job.jobs.splice(0, job.jobs.length, { kind: 'survey', markers: [{ x: 20, row: 330, reached: false }], pay: 1, accepted: true });
    expect(shapeOf(job)).toMatchObject({ arcs: 0, corners: 4 });
  });

  it('is drawn after the arrows to jobs, so it takes only the room that they leave', () => {
    const g = inMine();
    g.jobs.splice(0, g.jobs.length, { kind: 'survey', markers: [{ x: 27, row: ROW - 1, reached: false }], pay: 1, accepted: true });
    const placeOfJob = (): readonly unknown[] => {
      const ctx = makeContext(100, 100);
      drawPointers(ctx, g, 1);
      return ctx.calls.find(({ name }) => name === 'translate')?.args ?? [];
    };
    const alone = placeOfJob();
    put(g, 32, ROW - 1, 'relic');
    show(g, { what: 'relic', x: 32, y: ROW - 1 });
    expect(placeOfJob()).toEqual(alone);
  });

  it('never moves the arrows to jobs, and covers neither them, nor their labels, nor the rig', () => {
    const jobs: readonly Target[] = [
      { key: 'a', dx: 6, dy: 1, cell: [0, 0], color: '#fff' }, { key: 'b', dx: -3, dy: 9, cell: [0, 0], color: '#fff', name: 'Gallery ' }, { key: 'c', dx: 2, dy: -30, cell: [0, 0], color: '#fff', name: 'Outpost ' },
    ];
    const half = (label: string): number => label.length * 0.065;
    for (const [dx, dy] of [[8, 1], [-4, 11], [1, -14], [0, 14], [-15, 0], [6, 3]] as const) for (const size of [0.48]) {
      const pitch: Target = { key: 'pitch', dx, dy, cell: [0, 0], color: '#fff', label: 'Amberlite', size };
      const places: Places = new Map();
      const alone = layPointers(jobs, 1, [], new Map(), Infinity);
      const all = layPointers([...jobs, pitch], 1, [], places, Infinity);
      expect(all.slice(0, 3).map(({ arrow, label }) => [arrow, label])).toEqual(alone.map(({ arrow, label }) => [arrow, label]));
      const mine = all[3];
      if (!mine) throw new Error('it has no place');
      const boxes = all.slice(0, 3).flatMap(({ target, arrow, label }) => [
        { x: arrow.x, y: arrow.y, w: 0.3, h: 0.3 }, { x: arrow.x + label.x, y: arrow.y + label.y, w: half(target.key === 'a' ? '32 m' : `${target.name}150 m`), h: 0.12 },
      ]);
      const own = [{ x: mine.arrow.x, y: mine.arrow.y, w: size, h: size }, { x: mine.arrow.x + mine.label.x, y: mine.arrow.y + mine.label.y, w: half('Amberlite'), h: 0.12 }];
      for (const box of own) {
        expect(Math.abs(box.x) < box.w + 0.36 && Math.abs(box.y) < box.h + 0.36, `on the rig, ${dx} ${dy}`).toBe(false);
        for (const other of boxes) expect(Math.abs(box.x - other.x) < box.w + other.w && Math.abs(box.y - other.y) < box.h + other.h, `${dx} ${dy}`).toBe(false);
      }
      // Its own label does not touch its point.
      expect(Math.abs(own[0]!.x - own[1]!.x) >= own[0]!.w + own[1]!.w || Math.abs(own[0]!.y - own[1]!.y) >= 0.5).toBe(true);
      // The middle of the screen stays free.
      expect(Math.hypot(mine.arrow.x, mine.arrow.y)).toBeGreaterThan(1.5);
    }
  });

  it('lies on the line from the rig to what it found, also when the arrows to jobs are there already', () => {
    let far = 0;
    for (let turn = 0; turn < 24; turn++) for (const off of [-0.25, 0, 0.25]) for (const reach of [7, 14]) {
      const at = (angle: number, long: number): { readonly dx: number; readonly dy: number } => ({ dx: Math.cos(angle) * long, dy: Math.sin(angle) * long });
      const angle = (turn / 24) * Math.PI * 2;
      const jobs: readonly Target[] = [
        { key: 'survey', ...at(angle + off, 12), cell: [0, 0], color: '#fff' }, { key: 'gallery', ...at(angle - off * 2, 20), cell: [0, 0], color: '#fff', name: 'Gallery ' },
      ];
      const pitch: Target = { key: 'pitch', ...at(angle, reach), cell: [0, 0], color: '#fff', label: 'Amberlite', size: 0.48, isOnLine: true };
      const places: Places = new Map();
      layPointers(jobs, 1, [], places, Infinity);
      const mine = layPointers([...jobs, pitch], 1, [], places, 1 / 60).find(({ target }) => target.key === 'pitch');
      if (!mine) throw new Error('it has no place');
      const aside = Math.abs(mine.arrow.x * Math.sin(angle) - mine.arrow.y * Math.cos(angle));
      expect(aside, `${turn} ${off} ${reach}`).toBeLessThan(0.01);
      far = Math.max(far, Math.hypot(mine.arrow.x, mine.arrow.y));
    }
    // It goes further out for that, but not out of a small screen.
    expect(far).toBeGreaterThan(2.6);
    expect(far).toBeLessThan(5.4);
    const g = inMine();
    put(g, 28, ROW, 'relic');
    show(g, { what: 'relic', x: 28, y: ROW });
    expect(pitchTarget(g)[0]).toMatchObject({ isOnLine: true });
  });
});
