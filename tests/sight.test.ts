import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { LAMP_ROWS, PARTS, PART_IDS } from '../src/data/parts';
import { radioFor } from '../src/data/radio';
import { ROCKS } from '../src/data/rocks';
import { travel } from '../src/sim/outposts';
import { loadGame, serialize } from '../src/sim/save';
import { inChamber, lampColumns, lightOf, sightAt, type Sight } from '../src/sim/sight';
import { createGame, type Game } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { DT, plainGame, putInCell, run } from './helpers';

/** The columns of a row that are in this state. */
const columns = (g: Game, y: number, state: Sight): number[] =>
  Array.from({ length: WORLD.width }, (_, x) => x).filter((x) => sightAt(g, x, y) === state);

/** Puts the rig in a cell and lets it look around. */
function lookFrom(g: Game, x: number, y: number): void {
  putInCell(g, x, y);
  run(g, 0.02);
}

/** Saves a game, changes the text the way an older or a damaged save has it, and loads it. */
function reload(g: Game, change: (data: Record<string, unknown>) => void = () => {}): ReturnType<typeof loadGame> {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  change(data);
  return loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
}
function reloaded(...args: Parameters<typeof reload>): Game {
  const result = reload(...args);
  if (result.kind !== 'loaded') throw new Error(`expected a loaded game, got ${result.kind}`);
  return result.game;
}

describe('the lamp', () => {
  it.each(PARTS.lamp.tiers.map((tier, i) => [tier.name, i, tier.value] as const))('lights as many tiles to each side as the Works says: %s', (_, tier, tiles) => {
    const g = plainGame();
    g.upgrades.lamp = tier;
    lookFrom(g, 20, 30);
    const lit = columns(g, 30, 'lit');
    expect([lit[0], lit.at(-1), lit.length]).toEqual([Math.max(0, 20 - tiles), Math.min(39, 20 + tiles), Math.min(40, 2 * tiles + 1)]);
  });

  it('starts at 6.5 tiles up and down, and grows to 10', () => {
    const g = plainGame();
    const heights = PARTS.lamp.tiers.map((_, tier) => { g.upgrades.lamp = tier; return lightOf(g).upDown; });
    expect(heights[0]).toBe(6.5);
    expect(heights.at(-1)).toBe(10);
    expect(heights.every((h, i) => i === 0 || h > (heights[i - 1] ?? 0))).toBe(true);
    g.upgrades.lamp = 0;
    lookFrom(g, 20, 30);
    const lit = Array.from({ length: 40 }, (_, i) => 10 + i).filter((y) => sightAt(g, 20, y) === 'lit');
    expect([lit[0], lit.at(-1)]).toEqual([24, 36]);
  });

  it('lights an ellipse, so the corners stay dark', () => {
    const g = plainGame();
    lookFrom(g, 20, 30);
    expect(sightAt(g, 14, 30)).toBe('lit');
    expect(sightAt(g, 14, 25)).toBe('unseen');
    expect(sightAt(g, 26, 35)).toBe('unseen');
  });

  it('goes with the rig, on both sides of the map', () => {
    const g = plainGame();
    for (const x of [0, 39]) {
      lookFrom(g, x, 30);
      expect(sightAt(g, x, 30)).toBe('lit');
      expect(columns(g, 30, 'lit')).toHaveLength(7);
    }
  });
});

describe('the ground in the dark', () => {
  it('has the ground under the town lit before the first step, for the title screen', () => {
    const g = createGame(1);
    expect(sightAt(g, 20, 3)).toBe('lit');
    expect(g.seen[3 * WORLD.width + 20]).toBe(1);
  });

  it('is unseen at first, except for what the lamp shows from town and the first two rows', () => {
    const g = createGame(3);
    expect(columns(g, 0, 'lit')).toHaveLength(WORLD.width);
    expect(columns(g, 1, 'lit')).toHaveLength(WORLD.width);
    expect(columns(g, 2, 'unseen').length).toBeGreaterThan(20);
    expect(sightAt(g, 19, 2)).toBe('lit');
    expect(columns(g, 10, 'unseen')).toHaveLength(WORLD.width);
    expect(columns(g, -5, 'lit')).toHaveLength(WORLD.width);
  });

  it('is remembered once the lamp has been there, and lit again when it comes back', () => {
    const g = plainGame();
    lookFrom(g, 10, 30);
    lookFrom(g, 30, 30);
    expect(columns(g, 30, 'remembered')).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(columns(g, 30, 'unseen')).toEqual([0, 1, 2, 3, 17, 18, 19, 20, 21, 22, 23, 37, 38, 39]);
    lookFrom(g, 10, 30);
    expect(sightAt(g, 10, 30)).toBe('lit');
  });

  it('remembers exactly what was lit', () => {
    const g = plainGame();
    for (const [x, y, tier] of [[20, 60, 0], [3, 100, 3], [37, 200, 5], [20, 300, 4], [20, 250, 0], [0, 250, 1], [39, 400, 2], [20, 383, 3]] as const) {
      g.upgrades.lamp = tier;
      // A shaft under the rig, and magma around it.
      for (let row = y + 1; row < y + 5; row++) setCell(g.world, x, row, CELL.empty);
      for (const [dx, dy] of [[-4, 1], [3, -3], [5, 0], [2, 7], [-1, -5]] as const) setCell(g.world, x + dx, y + dy, CELL.magma);
      Object.assign(g.rig, { x: x + 0.5, y: y + 0.5, vy: 0 });
      g.seen.fill(0);
      run(g, 0.001);
      for (let row = 2; row < 520; row++) for (let col = 0; col < WORLD.width; col++) {
        expect(g.seen[row * WORLD.width + col] === 1, `${col}, ${row}`).toBe(sightAt(g, col, row) === 'lit');
      }
    }
  });

  it('is seen on the way while the rig falls, digs, and flies', () => {
    const g = plainGame();
    for (let y = 20; y < 60; y++) setCell(g.world, 20, y, CELL.empty);
    g.rig.hull = 1_000;
    Object.assign(g.rig, { x: 20.5, y: 20.5, grounded: false });
    run(g, 6);
    expect(g.rig.y).toBeGreaterThan(59);
    for (let y = 20; y < 60; y++) expect(sightAt(g, 16, y), `row ${y}`).not.toBe('unseen');
  });

  it('is always lit around an outpost', () => {
    const g = plainGame();
    g.outposts.push({ x: 10, row: 60 });
    expect(columns(g, 60, 'lit')).toEqual([7, 8, 9, 10, 11, 12, 13]);
    expect([56, 57, 63, 64].map((y) => sightAt(g, 10, y))).toEqual(['unseen', 'lit', 'lit', 'unseen']);
  });

  it('is lit where the rig arrives when it travels', () => {
    const g = plainGame();
    putInCell(g, 10, 60);
    g.outposts.push({ x: 10, row: 60 });
    setCell(g.world, 10, 61, CELL.foundation);
    Object.assign(g.rig, { x: WORLD.spawnX, y: -RIG.halfHeight, grounded: true });
    expect(travel(g, { x: 10, row: 60 })).toBe(false);
    const [outpost] = g.outposts;
    if (!outpost) throw new Error('no outpost');
    expect(travel(g, outpost)).toBe(true);
    run(g, 0.02);
    expect(g.rig.y).toBeGreaterThan(60);
    expect(sightAt(g, 6, 60)).toBe('lit');
  });
});

/** The light at a depth, without a world around it. */
function lightAt(tier: number, row: number): ReturnType<typeof lightOf> {
  const g = quiet;
  g.upgrades.lamp = tier;
  g.rig.y = row;
  return lightOf(g);
}
const quiet = plainGame();
const FULL = PARTS.lamp.tiers.map(({ value }) => ({ across: value + 0.5, upDown: Math.max(6.5, 5 + value / 4) }));

describe('the light further down', () => {
  it('is as bright as ever for a new rig, down to 200 m', () => {
    for (let row = 0; row <= 40; row++) expect(lightAt(0, row), `row ${row}`).toMatchObject({ across: 6.5, upDown: 6.5 });
    expect(lightAt(0, 41).across).toBeLessThan(6.5);
  });

  it.each(PARTS.lamp.tiers.map((tier, i) => [tier.name, i] as const))('fades bit by bit below the depth of the lamp, and never grows back: %s', (_, tier) => {
    const { bright, dark } = LAMP_ROWS[tier] ?? { bright: 0, dark: 0 };
    expect(lightAt(tier, bright)).toMatchObject(FULL[tier] ?? {});
    let before = lightAt(tier, 0);
    for (let row = 0; row <= WORLD.soilRows; row += 0.25) {
      const now = lightAt(tier, row);
      for (const side of ['across', 'upDown'] as const) {
        expect(now[side], `row ${row}`).toBeLessThanOrEqual(before[side]);
        expect(before[side] - now[side], `row ${row}`).toBeLessThan(0.05);
      }
      before = now;
    }
    for (const row of [dark, dark + 1, dark + 100]) expect(lightAt(tier, row), `row ${row}`).toMatchObject({ across: 2, upDown: 2 });
  });

  it('needs the lamp that fits the depth: one tier less is not much, and two tiers less are almost nothing', () => {
    for (let tier = 1; tier < LAMP_ROWS.length; tier++) {
      const from = LAMP_ROWS[tier - 1]?.bright ?? 0;
      const to = LAMP_ROWS[tier]?.bright ?? 0;
      expect(lightAt(tier, to)).toMatchObject(FULL[tier] ?? {});
      expect(lightAt(tier - 1, to).across, `one less than ${tier}`).toBeLessThan(5.5);
      expect(lightAt(tier - 1, to).across, `one less than ${tier}`).toBeGreaterThan(3);
      if (tier > 1) expect(lightAt(tier - 2, (from + to) / 2).across, `two less than ${tier}`).toBeLessThan(3);
    }
  });

  it('is almost gone where the lamp two tiers better starts to fade, and lasts to the bottom without such a lamp', () => {
    LAMP_ROWS.forEach(({ dark }, tier) => {
      const better = LAMP_ROWS[tier + 2];
      if (better) expect(dark, `tier ${tier}`).toBe(better.bright);
      else expect(dark, `tier ${tier}`).toBeGreaterThan(WORLD.soilRows);
    });
  });

  it('costs about 60 percent of the other parts of its tier, because every depth needs one', () => {
    const others = PART_IDS.filter((id) => id !== 'lamp');
    PARTS.lamp.tiers.forEach(({ name, price }, tier) => {
      const average = others.reduce((sum, id) => sum + (PARTS[id].tiers[tier]?.price ?? 0), 0) / others.length;
      if (tier === 0) return expect(price).toBe(0);
      expect(price / average, name).toBeGreaterThan(0.55);
      expect(price / average, name).toBeLessThan(0.65);
    });
  });

  it('is bright down to the rock that the drill of the same tier does not cut', () => {
    for (const { minDrill, firstRow } of ROCKS.slice(1)) expect(LAMP_ROWS[minDrill - 1]?.bright).toBe(firstRow);
    expect(LAMP_ROWS.at(-1)?.bright).toBe(WORLD.soilRows);
    expect(LAMP_ROWS).toHaveLength(PARTS.lamp.tiers.length);
  });

  it('leaves the number of columns alone that the zoom goes by', () => {
    const g = plainGame();
    for (const { value } of PARTS.lamp.tiers) {
      g.upgrades.lamp = PARTS.lamp.tiers.findIndex((tier) => tier.value === value);
      for (const row of [0, 100, 519]) { g.rig.y = row; expect(lampColumns(g)).toBe(2 * value + 1); }
    }
  });

  it('shows only the cells next to the rig when almost nothing is left', () => {
    const g = plainGame();
    lookFrom(g, 20, 300);
    expect([298, 299, 300, 301, 302, 303].map((y) => columns(g, y, 'lit'))).toEqual([[], [19, 20, 21], [19, 20, 21], [19, 20, 21], [20], []]);
  });
});

describe('an open shaft under the rig', () => {
  /** A rig with the first lamp in the middle of a hole that is this wide and goes down this many rows. */
  function overHole(left: number, right: number, rows: number): Game {
    const g = plainGame();
    for (let y = 300; y < 300 + rows; y++) for (let x = left; x <= right; x++) setCell(g.world, x, y, CELL.empty);
    Object.assign(g.rig, { x: (left + right + 1) / 2, y: 300.6, grounded: false });
    return g;
  }
  const litBelow = (g: Game, x: number): number[] => Array.from({ length: 12 }, (_, i) => 300 + i).filter((y) => sightAt(g, x, y) === 'lit');

  it('is lit down to its floor, with its walls, and no further', () => {
    const g = overHole(20, 20, 4);
    for (const x of [19, 20, 21]) expect(litBelow(g, x), `column ${x}`).toEqual([300, 301, 302, 303, 304]);
    for (const x of [18, 22]) expect(litBelow(g, x), `column ${x}`).toEqual([]);
  });

  it('is lit for as many rows as a bright lamp lights, but not to the end of a deep one', () => {
    expect(litBelow(overHole(20, 20, 30), 20)).toEqual([300, 301, 302, 303, 304, 305, 306]);
  });

  it('ends at the higher floor when the rig is over two columns', () => {
    const g = overHole(20, 21, 6);
    setCell(g.world, 21, 302, CELL.soil);
    expect(litBelow(g, 20)).toEqual([300, 301, 302]);
    g.rig.x = 20.5;
    expect(litBelow(g, 20)).toEqual([300, 301, 302, 303, 304, 305, 306]);
  });

  it('lets a driver brake as well with the first lamp as with the best one', () => {
    /** Falls into a hole nobody has seen, and brakes from a quarter of a second after its floor shows. */
    const hullLost = (lamp: number): number => {
      const g = overHole(20, 20, 25);
      g.upgrades.lamp = lamp;
      g.seen.fill(0);
      let seenFor = 0;
      for (let t = 0; t < 8 && !g.rig.grounded; t += DT) {
        if (g.seen[325 * WORLD.width + 20] === 1) seenFor += DT;
        run(g, DT / 2, { up: seenFor > 0.25 && g.rig.vy > 5 });
      }
      expect(g.rig.y).toBeGreaterThan(324);
      return 20 - g.rig.hull;
    };
    expect(hullLost(0)).toBeLessThan(2);
    expect(hullLost(0)).toBeLessThanOrEqual(hullLost(5) + 2);
  });
});

describe('magma in the dark', () => {
  it('shows within 5 tiles however weak the lamp is, and nothing else does', () => {
    const g = plainGame();
    const around = [[16, 300], [24, 303], [20, 296], [23, 304]] as const;
    for (const [x, y] of around) setCell(g.world, x, y, CELL.magma);
    setCell(g.world, 15, 299, CELL.magma);
    for (const [x, code] of [[17, CELL.gas], [23, oreCell(0)], [24, CELL.echo]] as const) setCell(g.world, x, 300, code);
    lookFrom(g, 20, 300);
    for (const [x, y] of around) expect(sightAt(g, x, y), `${x}, ${y}`).toBe('lit');
    expect(sightAt(g, 15, 299)).toBe('unseen');
    for (const x of [17, 23, 24]) expect(sightAt(g, x, 300), `column ${x}`).toBe('unseen');
    lookFrom(g, 30, 330);
    for (const [x, y] of around) expect(sightAt(g, x, y), `${x}, ${y}`).toBe('remembered');
  });
});

describe('the message about the dark', () => {
  const heard = (g: Game): number => run(g, 0.02).filter((e) => e.kind === 'radio' && e.message.id === 'dark').length;
  const goTo = (g: Game, row: number): number => { putInCell(g, 20, row); return heard(g); };

  it.each([0, 1, 2, 3])('comes once in a run with boss %i, soon after the lamp starts to fade', (bossNumber) => {
    const g = plainGame(1, bossNumber);
    expect(goTo(g, 40)).toBe(0);
    expect(goTo(g, 60)).toBe(1);
    expect(goTo(g, 100)).toBe(0);
    g.upgrades.lamp = 1;
    expect(goTo(g, 60)).toBe(0);
    expect(goTo(g, 300)).toBe(0);
    expect(heard(reloaded(g))).toBe(0);
  });

  it('does not come while the lamp fits the depth, nor in the chamber, which has its own light', () => {
    const g = plainGame();
    PARTS.lamp.tiers.forEach((_, tier) => { g.upgrades.lamp = tier; expect(goTo(g, (LAMP_ROWS[tier]?.bright ?? 0) - 1), `tier ${tier}`).toBe(0); });
    g.upgrades.lamp = 0;
    Object.assign(g.rig, { x: 20.5, y: 525 });
    expect(heard(g)).toBe(0);
  });

  it('comes at once in a deep save from before lamps had a depth, and the way up is still known', () => {
    const g = plainGame();
    for (let y = 1; y <= 300; y++) { setCell(g.world, 20, y, CELL.empty); g.seen.fill(1, y * 40 + 14, y * 40 + 27); }
    putInCell(g, 20, 300);
    g.radioLog.push(...radioFor(0).map((m) => m.id).filter((id) => id !== 'dark'));
    const copy = reloaded(g);
    expect(heard(copy)).toBe(1);
    for (let y = 1; y <= 300; y++) expect(sightAt(copy, 20, y), `row ${y}`).not.toBe('unseen');
  });
});

describe('the chamber', () => {
  const corners = [[0, 520], [39, 520], [0, 533], [39, 533]] as const;
  const corner = (g: Game): Sight[] => corners.map(([x, y]) => sightAt(g, x, y));

  it('is lit as a whole while the rig is in it, and remembered after that', () => {
    const g = plainGame();
    g.rig.hull = 1_000;
    lookFrom(g, 20, 519);
    expect(inChamber(g)).toBe(false);
    expect(corner(g)).toEqual(['unseen', 'unseen', 'unseen', 'unseen']);
    Object.assign(g.rig, { x: 20.5, y: 520.1 });
    run(g, 0.02);
    expect(inChamber(g)).toBe(true);
    expect(corner(g)).toEqual(['lit', 'lit', 'lit', 'lit']);
    expect(sightAt(g, 0, 519)).toBe('unseen');
    lookFrom(g, 20, 480);
    expect(corner(g)).toEqual(['remembered', 'remembered', 'remembered', 'remembered']);
  });

  it.each([0, 1])('stays lit while the rig hides in the shaft above it, until boss %i goes back to sleep', (bossNumber) => {
    const g = plainGame(1, bossNumber);
    g.rig.hull = 1_000;
    for (let y = 500; y < 520; y++) setCell(g.world, 20, y, CELL.empty);
    Object.assign(g.rig, { x: 20.5, y: 520.5 });
    run(g, 0.02);
    expect(g.boss.mode).toBe('fighting');
    Object.assign(g.rig, { y: 515, vy: 0 });
    run(g, 0.02);
    expect(corner(g)).toEqual(['lit', 'lit', 'lit', 'lit']);
    Object.assign(g.rig, { y: 505, vy: 0 });
    run(g, 0.02);
    expect(g.boss.mode).toBe('asleep');
    expect(corner(g)).toEqual(['remembered', 'remembered', 'remembered', 'remembered']);
  });
});

describe('the memory in a save', () => {
  it('comes back as it was, together with the lamp', () => {
    const g = plainGame();
    g.upgrades.lamp = 1;
    lookFrom(g, 10, 60);
    lookFrom(g, 33, 97);
    const copy = reloaded(g);
    expect(copy.upgrades.lamp).toBe(1);
    expect(copy.seen).toEqual(g.seen);
  });

  it('is the same when the game starts again halfway, also in the dark', () => {
    const trip = (restart: boolean): Game => {
      let g = createGame(5);
      for (let y = 280; y < 292; y++) setCell(g.world, 20, y, CELL.empty);
      g.rig.hull = 1_000;
      Object.assign(g.rig, { x: 20.5, y: 280.5, grounded: false });
      g.seen.fill(0);
      for (const input of [{}, { right: true }, { down: true }, { left: true }]) {
        run(g, 1.5, input);
        if (restart) g = reloaded(g);
      }
      return g;
    };
    const whole = trip(false);
    expect(whole.stats.tilesDug).toBeGreaterThan(0);
    expect(trip(true).seen).toEqual(whole.seen);
  });

  it('takes one bit for each cell', () => {
    const size = (g: Game): number => JSON.parse(serialize(g)).seen.length;
    expect(size(createGame(1))).toBe(Math.ceil(WORLD.width * 534 / 8 / 3) * 4);
  });

  it('starts an older save with the third lamp and everything down to 6 rows below its deepest row', () => {
    const g = createGame(1);
    g.deepestRow = 100;
    const copy = reloaded(g, (data) => {
      delete data['seen'];
      data['upgrades'] = { drill: 1, hull: 1, engine: 1, tank: 1, cooling: 0, bay: 2 };
    });
    expect(copy.upgrades).toEqual({ drill: 1, hull: 1, engine: 1, tank: 1, cooling: 0, bay: 2, lamp: 2 });
    expect(columns(copy, 106, 'remembered')).toHaveLength(WORLD.width);
    expect(columns(copy, 107, 'unseen')).toHaveLength(WORLD.width);
  });

  it('opens an older save that has been in the chamber', () => {
    const g = createGame(1);
    g.deepestRow = 534;
    expect(columns(reloaded(g, (data) => { delete data['seen']; }), 533, 'remembered')).toHaveLength(WORLD.width);
  });

  it.each([['a number', 5], ['nothing', null], ['too short', 'AAAA'], ['no base64', '%']])('opens a save whose memory is %s like an older one, and keeps the run', (_, seen) => {
    const g = createGame(1);
    Object.assign(g, { cash: 700, deepestRow: 100 });
    putInCell(g, 10, 60);
    const copy = reloaded(g, (data) => { data['seen'] = seen; });
    expect(copy.seen).toEqual(reloaded(g, (data) => { delete data['seen']; }).seen);
    expect(columns(copy, 106, 'remembered')).toHaveLength(WORLD.width);
    expect(columns(copy, 107, 'unseen')).toHaveLength(WORLD.width);
    expect(copy).toMatchObject({ cash: 700, rig: { x: g.rig.x, y: g.rig.y } });
  });

  it('keeps the lamp of a save within the tiers there are', () => {
    const g = createGame(1);
    g.upgrades.lamp = 99;
    expect(reloaded(g).upgrades.lamp).toBe(5);
  });
});
