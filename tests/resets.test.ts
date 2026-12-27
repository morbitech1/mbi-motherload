import { describe, expect, it } from 'vitest';
import { BURN } from '../src/config';
import { ECHO, echoesAt } from '../src/data/echoes';
import { ORES } from '../src/data/ores';
import { NO_PERKS, PERK_IDS, PERKS, type PerkId } from '../src/data/perks';
import { cargoValue, sellAll, tremor, useItem } from '../src/sim/game';
import { buyPerk, cashIn, dropEndedSave, loadProfile, perkPrice } from '../src/sim/profile';
import { hasSave, loadGame, saveGame, serialize, type SaveStore } from '../src/sim/save';
import { createGame, damageRig, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { plainGame, putInCell, run } from './helpers';

interface TestStore extends SaveStore { readonly data: Map<string, string>; full: boolean }
function makeStore(): TestStore {
  const data = new Map<string, string>();
  return {
    data, full: false,
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) { if (this.full) throw new Error('storage is full'); data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

/** Ends a run that found some echoes. */
function endRun(store: SaveStore, seed: number, echoes: number): Game {
  const g = createGame(seed);
  g.echoes = echoes;
  saveGame(store, g);
  expect(cashIn(store, g)).toBe(true);
  return g;
}

const withPerk = (id: PerkId, level: number, seed = 1): Game => {
  const g = createGame(seed, { ...NO_PERKS, [id]: level });
  for (let i = 0; i < g.world.cells.length; i++) if (i < g.world.width * g.world.soilRows) g.world.cells[i] = CELL.soil;
  return g;
};

describe('echoes', () => {
  it('come from drilling, take no cargo space, and are worth more further down', () => {
    for (const row of [20, 120, 450]) {
      const g = plainGame();
      putInCell(g, 10, row);
      setCell(g.world, 10, row + 1, CELL.echo);
      const events = run(g, 6, { down: true });
      expect(g.echoes).toBe(echoesAt(row + 1));
      expect(events).toContainEqual(expect.objectContaining({ kind: 'echo', amount: echoesAt(row + 1) }));
      expect(g.cargo.every((units) => units === 0)).toBe(true);
    }
    expect([20, 120, 450].map(echoesAt)).toEqual([1, 2, 5]);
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

  it('are spread over the whole map in every world, and a tremor never adds any', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = createGame(seed);
      const rows = [...g.world.cells.keys()].filter((i) => g.world.cells[i] === CELL.echo).map((i) => Math.floor(i / g.world.width));
      expect(Math.min(...rows)).toBeGreaterThanOrEqual(ECHO.firstRow);
      expect(Math.max(...rows)).toBeLessThanOrEqual(ECHO.lastRow);
      for (let from = ECHO.firstRow; from < 500; from += 100) {
        expect(rows.filter((row) => row >= from && row < from + 100).length, `seed ${seed}, from row ${from}`).toBeGreaterThan(4);
      }
      const before = rows.length;
      for (let i = 0; i < 5; i++) tremor(g);
      expect(g.world.cells.filter((code) => code === CELL.echo).length).toBeLessThanOrEqual(before);
    }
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
    expect(buyPerk(store, 'savings')).toBe(false);
    expect(loadProfile(store).echoes).toBe(3);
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
    store.data.set('gravelheart.profile', '{"echoes":-4,"perks":{"fuel":99,"dig":"x"},"runsEnded":2}');
    expect(loadProfile(store)).toEqual({ echoes: 0, perks: { ...NO_PERKS, fuel: 5 }, runsEnded: 2, endedSeed: null });
    store.data.set('gravelheart.profile', '{broken');
    expect(loadProfile(store).echoes).toBe(0);
  });

  it('give a new run more cash and an outpost kit', () => {
    expect(withPerk('savings', 2).cash - createGame(1).cash).toBe(PERKS.savings.levels[1]?.value);
    expect(withPerk('kit', 1).items.outpost).toBe(1);
  });

  it('make digging faster by the promised amount', () => {
    const tilesIn = (g: Game): number => { putInCell(g, 10, 50); run(g, 60, { down: true }); return g.stats.tilesDug; };
    const ratio = tilesIn(withPerk('dig', 5)) / tilesIn(withPerk('dig', 0));
    expect(ratio).toBeGreaterThan(1.25);
    expect(ratio).toBeLessThan(1.45);
  });

  it('save fuel by the promised amount', () => {
    const burned = (g: Game): number => { const { fuel } = g.rig; run(g, 10); return fuel - g.rig.fuel; };
    expect(burned(withPerk('fuel', 0))).toBeCloseTo(BURN.idle * 10, 1);
    expect(burned(withPerk('fuel', 5)) / burned(withPerk('fuel', 0))).toBeCloseTo(0.7, 2);
  });

  it('reduce every kind of damage', () => {
    const g = withPerk('armor', 5);
    damageRig(g, 10, 'fall');
    expect(g.rig.hull).toBeCloseTo(createGame(1).rig.hull - 6);
  });

  it('raise what ore sells for, but not relics', () => {
    const g = withPerk('price', 5);
    g.cargo[3] = 2;
    g.relics[0] = 1;
    const plain = createGame(1);
    plain.relics[0] = 1;
    const expected = Math.round((ORES[3]?.value ?? 0) * 1.3) * 2 + cargoValue(plain);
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
