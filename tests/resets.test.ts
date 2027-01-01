import { describe, expect, it } from 'vitest';
import { BURN, WORLD } from '../src/config';
import { FOR_ECHOES } from '../src/data/augments';
import { BOSS_KINDS, bossPay, ROUNDS } from '../src/data/bosses';
import { betterEchoes, ECHO, echoesAt } from '../src/data/echoes';
import { OUTPOST } from '../src/data/outposts';
import { JOB_KINDS, JOB_PAY } from '../src/data/jobs';
import { ORES } from '../src/data/ores';
import { NO_PERKS, PERK_IDS, PERKS, type PerkId } from '../src/data/perks';
import { buyItem, cargoValue, itemPrice, orePrice, sellAll, tremor, useItem } from '../src/sim/game';
import { rollJob } from '../src/sim/jobs';
import { buyPerk, cashIn, dropEndedSave, loadProfile, perkPrice } from '../src/sim/profile';
import { hasSave, loadGame, saveGame, serialize, type SaveStore } from '../src/sim/save';
import { baySize, createGame, damageRig, type Controls, type Game } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { getCell, scatterEchoes, setCell } from '../src/sim/world';
import { makeStore, plainGame, putInCell, run } from './helpers';

/** Ends a run that found some echoes. */
function endRun(store: SaveStore, seed: number, echoes: number): Game {
  const g = createGame(seed);
  g.echoes = echoes;
  saveGame(store, g);
  expect(cashIn(store, g)).toBe(true);
  return g;
}

/** A row of Saltglass, so there is something to deliver. */
const withOre = (g: Game): Game => {
  for (let x = 0; x < g.world.width; x++) setCell(g.world, x, 10, oreCell(1));
  return g;
};

const withPerk = (id: PerkId, level: number, seed = 1): Game => {
  const g = createGame(seed, { ...NO_PERKS, [id]: level });
  for (let i = 0; i < g.world.cells.length; i++) if (i < g.world.width * g.world.soilRows) g.world.cells[i] = CELL.soil;
  return g;
};

describe('echoes', () => {
  it('come from drilling, take no cargo space, and give more further down with a better drill', () => {
    for (const [row, drill, worth] of [[120, 0, 1], [120, 5, 1], [160, 2, 1], [160, 3, 3], [300, 3, 3], [300, 4, 18], [450, 1, 1], [450, 4, 18], [450, 5, 60]] as const) {
      const g = plainGame();
      g.upgrades.drill = drill;
      putInCell(g, 10, row);
      setCell(g.world, 10, row + 1, CELL.echo);
      const events = run(g, 6, { down: true });
      expect(g.echoes).toBe(worth);
      expect(events).toContainEqual(expect.objectContaining({ kind: 'echo', amount: worth, better: betterEchoes(row + 1, drill) }));
      expect(g.cargo.every((units) => units === 0)).toBe(true);
    }
    expect([120, 200, 300, 450].map((row) => echoesAt(row, 5))).toEqual([1, 3, 18, 60]);
  });

  it('are collected with a full cargo bay too', () => {
    const g = plainGame();
    g.cargo[0] = baySize(g);
    putInCell(g, 10, 120);
    setCell(g.world, 10, 121, CELL.echo);
    run(g, 6, { down: true });
    expect(g.echoes).toBe(1);
  });

  it('are lost in a blast, so charges cannot collect them', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    setCell(g.world, 11, 50, CELL.echo);
    g.items.breach = 1;
    useItem(g, 'breach');
    run(g, 4);
    expect(getCell(g.world, 11, 50)).toBe(CELL.empty);
    expect(g.echoes).toBe(0);
  });

  it('lie too deep for a new rig that never turns back, even with every upgrade', () => {
    const levels = Object.fromEntries(PERK_IDS.map((id) => [id, PERKS[id].levels.length]));
    const g = createGame(1, { ...NO_PERKS, ...levels });
    g.world.cells.fill(CELL.soil, 0, g.world.width * g.world.soilRows);
    run(g, 200, { down: true });
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
    expect(g.deepestRow).toBeGreaterThan(60);
    expect(g.deepestRow).toBeLessThan(ECHO.firstRow);
  });

  it('are spread over the whole map below that in every world, and a tremor never adds any', () => {
    let crystals = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = createGame(seed);
      const rows = [...g.world.cells.keys()].filter((i) => g.world.cells[i] === CELL.echo).map((i) => Math.floor(i / g.world.width));
      expect(Math.min(...rows)).toBeGreaterThanOrEqual(ECHO.firstRow);
      expect(Math.max(...rows), 'the last two rows stay plain').toBeLessThan(WORLD.soilRows - 2);
      for (let from = ECHO.firstRow; from < 500; from += 100) {
        expect(rows.filter((row) => row >= from && row < from + 100).length, `seed ${seed}, from row ${from}`).toBeGreaterThan(4);
      }
      const before = rows.length;
      crystals += before;
      for (let i = 0; i < 5; i++) tremor(g);
      expect(g.world.cells.filter((code) => code === CELL.echo).length).toBeLessThanOrEqual(before);
    }
    // More crystals would make the pay for a run larger, and the prices are set for this many.
    expect(crystals / 20).toBeGreaterThan(125);
    expect(crystals / 20).toBeLessThan(160);
  });

  it('take the place of plain ground only', () => {
    const { world } = createGame(1);
    const before = world.cells.slice();
    for (let seed = 0; seed < 40; seed++) scatterEchoes(world, seed);
    const replaced = new Set([...before].filter((code, i) => world.cells[i] !== code));
    expect([...replaced]).toEqual([CELL.soil]);
  });

  it('bring a message about what they are for, once', () => {
    const g = plainGame();
    g.echoes = 1;
    const heard = run(g, 1).filter((e) => e.kind === 'radio' && e.message.id === 'echo');
    expect(heard).toHaveLength(1);
  });
});

describe('ending a run', () => {
  it('adds the echoes to what the driver already keeps, and erases the save', () => {
    const store = makeStore();
    endRun(store, 5, 12);
    endRun(store, 6, 8);
    expect(loadProfile(store)).toMatchObject({ echoes: 20, runsEnded: 2 });
    expect(hasSave(store)).toBe(false);
  });

  it('counts each run once, and never opens its save again', () => {
    const store = makeStore();
    const g = endRun(store, 5, 12);
    // Another tab still has the run open and saves it.
    saveGame(store, g);
    cashIn(store, g);
    expect(loadProfile(store).echoes).toBe(12);
    saveGame(store, g);
    dropEndedSave(store);
    expect(hasSave(store)).toBe(false);
  });

  it('counts each run once, also after you buy an upgrade', () => {
    const store = makeStore();
    const runs = [endRun(store, 5, 12), endRun(store, 6, 3)];
    expect(buyPerk(store, 'fuel')).toBe(true);
    const { echoes } = loadProfile(store);
    for (const g of runs) {
      saveGame(store, g);
      cashIn(store, g);
    }
    expect(loadProfile(store)).toMatchObject({ echoes, runsEnded: 2 });
  });

  it('counts each run once, also after thirty other runs have ended', () => {
    const store = makeStore();
    const first = endRun(store, 5, 12);
    for (let seed = 100; seed < 130; seed++) endRun(store, seed, 1);
    saveGame(store, first);
    cashIn(store, first);
    expect(loadProfile(store)).toMatchObject({ echoes: 42, runsEnded: 31 });
    saveGame(store, first);
    dropEndedSave(store);
    expect(hasSave(store)).toBe(false);
  });

  it('erases only the save of the run that ends', () => {
    const store = makeStore();
    const g = createGame(5);
    g.echoes = 9;
    // Another tab started a new run since.
    saveGame(store, createGame(6));
    expect(cashIn(store, g)).toBe(true);
    expect(loadProfile(store).echoes).toBe(9);
    expect(loadGame(store)).toMatchObject({ kind: 'loaded', game: { seed: 6 } });
  });

  it('leaves the save of any other run alone', () => {
    const store = makeStore();
    endRun(store, 5, 12);
    saveGame(store, createGame(6));
    dropEndedSave(store);
    expect(hasSave(store)).toBe(true);
  });

  it('erases nothing if the browser cannot store the echoes', () => {
    const store = makeStore();
    const g = createGame(5);
    g.echoes = 9;
    saveGame(store, g);
    store.full = true;
    expect(cashIn(store, g)).toBe(false);
    expect(hasSave(store)).toBe(true);
    expect(loadProfile(store).echoes).toBe(0);
  });
});

describe('permanent upgrades', () => {
  it('cost echoes, one level at a time, up to the last level', () => {
    const store = makeStore();
    const total = PERKS.fuel.levels.reduce((sum, level) => sum + level.price, 0);
    endRun(store, 5, total + 3);
    PERKS.fuel.levels.forEach((level, i) => {
      expect(perkPrice(loadProfile(store), 'fuel')).toBe(level.price);
      expect(buyPerk(store, 'fuel')).toBe(true);
      expect(loadProfile(store).perks.fuel).toBe(i + 1);
    });
    expect(loadProfile(store).echoes).toBe(3);
    expect(perkPrice(loadProfile(store), 'fuel')).toBeNull();
    expect(buyPerk(store, 'fuel')).toBe(false);
    expect(buyPerk(store, 'jobs')).toBe(false);
    expect(loadProfile(store).echoes).toBe(3);
  });

  it('start cheap, so the first run that ends already helps', () => {
    const firsts = PERK_IDS.filter((id) => id !== 'kit').map((id) => PERKS[id].levels[0]?.price);
    expect(firsts).toEqual([12, 12, 8, 8, 12]);
    expect(PERKS.kit.levels.map((level) => level.price)).toEqual([40, 300, 900]);
  });

  it('are full, next to all augments, only after more than 80% of the wins in the game', () => {
    const price = PERK_IDS.flatMap((id) => PERKS[id].levels).reduce((sum, level) => sum + level.price, 0) + FOR_ECHOES.reduce((sum, own) => sum + own.price, 0);
    // A driver who beats every boss at one strength before the next, and finds so many more echoes in each of these runs.
    const pays = Array.from({ length: ROUNDS }, (_, strength) => BOSS_KINDS.map((kind) => bossPay(kind, strength))).flat();
    const winsFor = (found: number): number => { let sum = 0; return pays.findIndex((pay) => { sum += pay + found; return sum >= price; }) + 1; };
    expect(pays).toHaveLength(20);
    expect(winsFor(700)).toBe(17);
    expect(winsFor(850)).toBeGreaterThanOrEqual(16);
    // Who fights as soon as every part has tier 5 finds about 110, and still has something to buy after the last one.
    expect(winsFor(110)).toBe(0);
  });

  it('keep what the first five levels did when there were no more of them', () => {
    const values = Object.fromEntries(PERK_IDS.map((id) => [id, PERKS[id].levels.slice(0, 5).map(({ value }) => value)]));
    expect(values).toMatchObject({
      jobs: [0.2, 0.4, 0.6, 0.8, 1], dig: [0.1, 0.2, 0.3, 0.4, 0.5], fuel: [0.07, 0.14, 0.21, 0.28, 0.35],
      armor: [0.08, 0.16, 0.24, 0.32, 0.4], price: [0.08, 0.16, 0.24, 0.32, 0.4],
    });
    for (const id of PERK_IDS) expect(PERKS[id].levels, id).toHaveLength(id === 'kit' ? 3 : 8);
  });

  it('get dearer and better with every level', () => {
    for (const id of PERK_IDS) {
      const { levels } = PERKS[id];
      levels.slice(1).forEach((level, i) => {
        expect(level.price, id).toBeGreaterThan(levels[i]?.price ?? 0);
        expect(level.value, id).toBeGreaterThan(levels[i]?.value ?? 0);
      });
    }
  });

  it('survive a damaged profile as far as possible', () => {
    const store = makeStore();
    store.data.set('gravelheart.profile', '{"echoes":-4,"perks":{"fuel":99,"dig":"x"},"runsEnded":2,"endedSeeds":"x"}');
    expect(loadProfile(store)).toMatchObject({ echoes: 0, perks: { ...NO_PERKS, fuel: 8 }, runsEnded: 2, endedSeeds: [] });
    store.data.set('gravelheart.profile', '{broken');
    expect(loadProfile(store).echoes).toBe(0);
  });

  it('give a new run an outpost kit on top of those in the store', () => {
    const g = withPerk('kit', 1);
    expect(g.items.outpost).toBe(1);
    g.cash = 1e9;
    OUTPOST.prices.forEach((price, i) => {
      putInCell(g, 10, 40 + i * 40);
      expect(useItem(g, 'outpost')).toBe(true);
      expect(itemPrice(g, 'outpost')).toBe(price);
      expect(buyItem(g, 'outpost')).toBe(true);
    });
    putInCell(g, 10, 200);
    expect(useItem(g, 'outpost')).toBe(true);
    expect(itemPrice(g, 'outpost')).toBeNull();
  });

  it('add a slingshot and a recall line to the kit, and no fuel', () => {
    const held = (level: number): object => Object.fromEntries(Object.entries(withPerk('kit', level).items).filter(([, count]) => count > 0));
    expect([0, 1, 2, 3].map(held)).toEqual([{}, { outpost: 1 }, { outpost: 1, slingshot: 1 }, { outpost: 1, slingshot: 1, recall: 1 }]);
    expect(PERKS.kit.levels.map(({ value }) => PERKS.kit.describe(value))).toEqual([
      'Start with an outpost kit', 'Start with an outpost kit and a slingshot', 'Start with an outpost kit, a slingshot, and a recall line',
    ]);
    // More levels do not make more kits, so the next one in the store costs as much as the first.
    expect(itemPrice(withPerk('kit', 3), 'outpost')).toBeNull();
    const g = withPerk('kit', 3);
    putInCell(g, 10, 40);
    expect(useItem(g, 'outpost')).toBe(true);
    expect(itemPrice(g, 'outpost')).toBe(OUTPOST.prices[0]);
  });

  it('raise what every kind of job pays', () => {
    for (const kind of JOB_KINDS) {
      const [plain, better] = [0, 5].map((level) => rollJob(withOre(withPerk('jobs', level)), kind).pay);
      expect((better ?? 0) / (plain ?? 1), kind).toBeCloseTo(2, 1);
    }
  });

  it('raise the pay for a delivery with the price of its ore', () => {
    const [plain, better] = [0, 5].map((level) => rollJob(withOre(withPerk('price', level)), 'delivery'));
    if (plain?.kind !== 'delivery' || better?.kind !== 'delivery') throw new Error('rolled another job');
    const { value } = ORES[plain.ore] ?? { value: 0 };
    expect((better.pay - plain.pay) / (value * plain.units * JOB_PAY.delivery.priceFactor)).toBeCloseTo(0.4, 1);
  });

  it('count for the ore you sell while a delivery holds some back', () => {
    const g = withPerk('price', 5);
    g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: 3, units: 2, pay: 100, accepted: true });
    g.cargo[3] = 5;
    expect(sellAll(g)).toBe(orePrice(g, 3) * 3);
    expect(g.cargo[3]).toBe(2);
  });

  it('make digging faster by the promised amount', () => {
    const tilesIn = (g: Game): number => { putInCell(g, 10, 50); run(g, 60, { down: true }); return g.stats.tilesDug; };
    const ratio = tilesIn(withPerk('dig', 5)) / tilesIn(withPerk('dig', 0));
    expect(ratio).toBeGreaterThan(1.3);
    expect(ratio).toBeLessThan(1.55);
  });

  it('save fuel by the promised amount, whatever the rig does', () => {
    const burned = (level: number, input: Partial<Controls>): number => {
      const g = withPerk('fuel', level);
      putInCell(g, 10, 50); // Standing still in town burns nothing.
      const { fuel } = g.rig;
      run(g, 10, input);
      return fuel - g.rig.fuel;
    };
    expect(burned(0, {})).toBeCloseTo(BURN.idle * 10, 1);
    expect(burned(0, { up: true })).toBeCloseTo((BURN.idle + BURN.thrust) * 10, 1);
    for (const input of [{}, { up: true }, { right: true }, { down: true }]) {
      expect(burned(5, input) / burned(0, input), JSON.stringify(input)).toBeCloseTo(0.65, 2);
    }
  });

  it('reduce every kind of damage', () => {
    const g = withPerk('armor', 5);
    damageRig(g, 10, 'fall');
    expect(g.rig.hull).toBeCloseTo(createGame(1).rig.hull - 6);
    expect(g.events).toContainEqual({ kind: 'hurt', amount: 6, cause: 'fall' });
  });

  it('raise what ore sells for, but not relics', () => {
    const g = withPerk('price', 5);
    g.cargo[3] = 2;
    g.relics[0] = 1;
    const plain = createGame(1);
    plain.relics[0] = 1;
    const expected = Math.round((ORES[3]?.value ?? 0) * 1.4) * 2 + cargoValue(plain);
    expect(sellAll(g)).toBe(expected);
  });
});

describe('saves', () => {
  const reload = (g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game => {
    const store = makeStore();
    const data: Record<string, unknown> = JSON.parse(serialize(g));
    edit(data);
    store.data.set('gravelheart.save', JSON.stringify(data));
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${loaded.kind}`);
    return loaded.game;
  };

  it('keep the echoes and the upgrades a run started with', () => {
    const g = withPerk('dig', 3);
    g.echoes = 17;
    const loaded = reload(g);
    expect(loaded.echoes).toBe(17);
    expect(loaded.perks).toEqual({ ...NO_PERKS, dig: 3 });
    expect(loaded.cash).toBe(g.cash);
  });

  it('cannot hold a level that does not exist', () => {
    const loaded = reload(createGame(4), (data) => { data['perks'] = { ...NO_PERKS, dig: 99 }; });
    expect(loaded.perks).toEqual({ ...NO_PERKS, dig: PERKS.dig.levels.length });
  });

  it('get no new echoes, also where a tremor filled a dug one with soil', () => {
    const g = createGame(4);
    const dug = g.world.cells.indexOf(CELL.echo);
    g.world.cells[dug] = CELL.soil;
    const loaded = reload(reload(g));
    expect(loaded.world.cells).toEqual(g.world.cells);
  });

  it('from before echoes still load, and get echoes in untouched ground only', () => {
    const old = createGame(4);
    for (let i = 0; i < old.world.cells.length; i++) if (old.world.cells[i] === CELL.echo) old.world.cells[i] = CELL.soil;
    for (let y = 1; y < 60; y++) setCell(old.world, 12, y, CELL.empty);
    const loaded = reload(old, (data) => { delete data['echoes']; delete data['perks']; });
    expect(loaded.echoes).toBe(0);
    expect(loaded.perks).toEqual(NO_PERKS);
    expect(loaded.world.cells.filter((code) => code === CELL.echo).length).toBeGreaterThan(100);
    loaded.world.cells.forEach((code, i) => {
      if (code !== CELL.echo) expect(code).toBe(old.world.cells[i]);
      else expect(old.world.cells[i]).toBe(CELL.soil);
    });
  });
});
