import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ITEM_IDS, ITEMS } from '../src/data/items';
import { ORES } from '../src/data/ores';
import { PART_IDS, PARTS } from '../src/data/parts';
import { radioFor } from '../src/data/radio';
import { ROCKS, SHELF_ROWS } from '../src/data/rocks';
import { buyFuel, buyItem, buyPart, buyRepair, sellAll, step, takeCharity, tremor, useItem } from '../src/sim/game';
import { BLAST_FADE } from '../src/sim/blasts';
import { blastBoss } from '../src/sim/boss';
import { KEEPER } from '../src/sim/keeper';
import { loadGame, saveGame, type SaveStore } from '../src/sim/save';
import { cargoUnits, createGame, maxFuel, maxHull, NO_INPUT, type Game, type GameEvent } from '../src/sim/state';
import { CELL, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { DT, oldWin, plainGame, putInCell, run, keeperOf, hurtKeeper } from './helpers';

function memoryStore(): SaveStore {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

describe('trade', () => {
  it('pays the listed price and empties the bay', () => {
    const g = createGame(1);
    g.cash = 0;
    g.cargo[0] = 3;
    g.cargo[2] = 2;
    const expected = 3 * (ORES[0]?.value ?? 0) + 2 * (ORES[2]?.value ?? 0);
    expect(sellAll(g)).toBe(expected);
    expect(g.cash).toBe(expected);
    expect(cargoUnits(g)).toBe(0);
  });

  it('never sells more fuel or repair than the driver can pay for', () => {
    const g = createGame(1);
    g.cash = 7;
    g.rig.fuel = 1;
    buyFuel(g, Infinity);
    expect(g.rig.fuel).toBeCloseTo(4.5);
    expect(g.cash).toBe(0);
    g.rig.hull = 5;
    buyRepair(g);
    expect(g.rig.hull).toBe(5);
  });

  it('gives a broke driver enough fuel to earn again', () => {
    const g = createGame(1);
    g.cash = 0;
    g.rig.fuel = 0.5;
    takeCharity(g);
    expect(g.rig.fuel).toBe(4);
    g.cash = 1_000;
    g.rig.fuel = 1;
    takeCharity(g);
    expect(g.rig.fuel).toBe(1);
  });

  it.each(PART_IDS)('sells the tiers of a part one after the other, each once and for its price: %s', (id) => {
    const g = createGame(1);
    const others = (): object => ({ ...g.upgrades, [id]: 0 });
    const before = others();
    for (const [i, { price }] of PARTS[id].tiers.slice(1).entries()) {
      g.cash = price - 1;
      expect(buyPart(g, id), `tier ${i + 2}`).toBe(false);
      expect([g.upgrades[id], g.cash]).toEqual([i, price - 1]);
      g.cash = price;
      expect(buyPart(g, id), `tier ${i + 2}`).toBe(true);
      expect([g.upgrades[id], g.cash]).toEqual([i + 1, 0]);
    }
    g.cash = 1e9;
    expect(buyPart(g, id)).toBe(false);
    expect([g.upgrades[id], g.cash]).toEqual([PARTS[id].tiers.length - 1, 1e9]);
    expect(others()).toEqual(before);
  });

  it('skips no tier for a driver who could pay for a better one', () => {
    const g = createGame(1);
    g.cash = 1e9;
    for (const tier of [1, 2, 3]) {
      expect(buyPart(g, 'drill')).toBe(true);
      expect(g.upgrades.drill).toBe(tier);
    }
    expect(g.cash).toBe(1e9 - 900 - 3_600 - 16_000);
  });

  it('sells every hull undamaged and every tank full, and no other part repairs or fills anything', () => {
    for (const id of PART_IDS) {
      const g = createGame(1);
      g.cash = 1e9;
      for (let tier = 2; tier <= PARTS[id].tiers.length; tier++) {
        Object.assign(g.rig, { hull: 3, fuel: 2 });
        expect(buyPart(g, id)).toBe(true);
        expect([g.rig.hull, g.rig.fuel], `${id}, tier ${tier}`).toEqual([id === 'hull' ? maxHull(g) : 3, id === 'tank' ? maxFuel(g) : 2]);
      }
    }
  });

  it('repairs and fills nothing for a driver who cannot pay for the part', () => {
    const g = createGame(1);
    g.cash = 0;
    Object.assign(g.rig, { hull: 3, fuel: 2 });
    for (const id of ['hull', 'tank'] as const) expect(buyPart(g, id)).toBe(false);
    expect([g.rig.hull, g.rig.fuel]).toEqual([3, 2]);
  });

  it('goes on from the tiers in a save, whichever they are', () => {
    const g = createGame(1);
    Object.assign(g.upgrades, { drill: 4, bay: 2 });
    g.cash = 900_000;
    const store = memoryStore();
    saveGame(store, g);
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
    expect(loaded.game.upgrades).toEqual(g.upgrades);
    expect(buyPart(loaded.game, 'drill')).toBe(true);
    expect(loaded.game).toMatchObject({ cash: 0, upgrades: { ...g.upgrades, drill: 5 } });
  });

  it('makes every part tier cost more and do more than the one before', () => {
    for (const id of PART_IDS) {
      PARTS[id].tiers.forEach((tier, i, all) => {
        const before = all[i - 1];
        if (!before) return;
        expect(tier.price).toBeGreaterThan(before.price);
        expect(tier.value).toBeGreaterThan(before.value);
      });
    }
  });
});

describe('items', () => {
  it('clears boulders with a blast cap and leaves the rig unharmed', () => {
    const g = plainGame();
    putInCell(g, 10, 60);
    setCell(g.world, 11, 60, rockCell(0));
    g.items.cap = 1;
    expect(useItem(g, 'cap')).toBe(true);
    run(g, 1);
    expect(getCell(g.world, 11, 60)).toBe(CELL.empty);
    expect(getCell(g.world, 12, 60)).toBe(CELL.soil);
    expect(g.rig.hull).toBe(20);
    expect(g.items.cap).toBe(0);
  });

  it('breaks hard rock with a breaching charge but not with a blast cap', () => {
    const left = (item: 'cap' | 'breach'): number[] => {
      const g = plainGame();
      putInCell(g, 10, 60);
      ROCKS.forEach((_, i) => setCell(g.world, 9 + (i % 3), i < 3 ? 59 : 61, rockCell(i)));
      g.items[item] = 1;
      useItem(g, item);
      run(g, 1);
      return ROCKS.map((_, i) => i).filter((i) => getCell(g.world, 9 + (i % 3), i < 3 ? 59 : 61) !== CELL.empty);
    };
    expect(left('cap')).toEqual([2, 3]);
    expect(left('breach')).toEqual([]);
  });

  it('opens a whole shelf with one blast cap', () => {
    for (const kind of [0, 1]) {
      const g = plainGame();
      for (let x = 0; x < g.world.width; x++) for (let dy = 1; dy <= SHELF_ROWS; dy++) setCell(g.world, x, 60 + dy, rockCell(kind));
      putInCell(g, 10, 60);
      g.items.cap = 1;
      useItem(g, 'cap');
      run(g, 6, { down: true });
      expect(g.rig.y).toBeGreaterThan(60 + SHELF_ROWS + 1);
    }
  });

  it.each([['cap', 1], ['breach', 2]] as const)('clears a square and one tile below it with the %s, but no foundation', (id, radius) => {
    const g = plainGame();
    putInCell(g, 10, 60);
    setCell(g.world, 10 + radius, 60, CELL.foundation);
    g.items[id] = 1;
    useItem(g, id);
    run(g, 1);
    const open: string[] = [];
    for (let y = 55; y <= 66; y++) for (let x = 5; x <= 15; x++) if (getCell(g.world, x, y) === CELL.empty) open.push(`${x - 10},${y - 60}`);
    const size = 2 * radius + 1;
    expect(open).toHaveLength(size * size);
    expect(open).toContain(`0,${radius + 1}`);
    expect(open).not.toContain(`${radius},0`);
  });

  it('says which rock a charge was too weak for', () => {
    const g = plainGame();
    putInCell(g, 10, 60);
    setCell(g.world, 11, 60, rockCell(2));
    g.items.cap = 2;
    useItem(g, 'cap');
    expect(run(g, 1)).toContainEqual(expect.objectContaining({ kind: 'rockHeld', rock: ROCKS[2] }));
    setCell(g.world, 11, 60, rockCell(0));
    useItem(g, 'cap');
    expect(run(g, 1).some((e) => e.kind === 'rockHeld')).toBe(false);
  });

  it('brings the rig home with either return item', () => {
    for (const id of ['slingshot', 'recall'] as const) {
      const g = plainGame();
      putInCell(g, 10, 200);
      g.items[id] = 1;
      expect(useItem(g, id)).toBe(true);
      expect(g.rig.y).toBeLessThan(0);
    }
  });

  it('recalls the rig onto solid ground even if the player dug at the start point', () => {
    const g = createGame(4);
    g.items.recall = 1;
    g.rig.fuel = 12;
    run(g, 4, { down: true });
    putInCell(g, 19, 200);
    g.rig.fuel = 12;
    expect(useItem(g, 'recall')).toBe(true);
    run(g, 2);
    expect(g.rig.grounded).toBe(true);
    expect(g.rig.y).toBeCloseTo(-RIG.halfHeight, 2);
    expect(g.rig.hull).toBe(20);
  });

  it('keeps the item when it would do nothing', () => {
    const g = createGame(1);
    for (const id of ITEM_IDS) g.items[id] = 1;
    for (const id of ITEM_IDS) expect(useItem(g, id), ITEMS[id].name).toBe(false);
    for (const id of ITEM_IDS) expect(g.items[id]).toBe(1);
  });

  it('stops selling at ten of a kind', () => {
    const g = createGame(1);
    g.cash = 1_000_000;
    for (let i = 0; i < 12; i++) buyItem(g, 'jerrycan');
    expect(g.items.jerrycan).toBe(10);
  });
});

describe('tremors', () => {
  it('closes some tunnels but never the space around the rig', () => {
    const g = plainGame();
    for (let y = 0; y <= 100; y++) for (let x = 5; x < 35; x++) setCell(g.world, x, y, CELL.empty);
    g.deepestRow = 100;
    g.rig.x = 20.5;
    g.rig.y = 50.5;
    tremor(g);
    let filled = 0;
    for (let y = 0; y <= 100; y++) {
      for (let x = 5; x < 35; x++) {
        if (getCell(g.world, x, y) === CELL.empty) continue;
        filled += 1;
        expect(Math.hypot(x + 0.5 - 20.5, y + 0.5 - 50.5)).toBeGreaterThan(4);
      }
    }
    expect(filled).toBeGreaterThan(50);
  });
});

describe('a tremor with the rig underground', () => {
  it('leaves the rig a way to fly home, and still closes side tunnels', () => {
    let closed = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = plainGame(seed);
      g.deepestRow = 90;
      for (let y = 0; y <= 80; y++) setCell(g.world, 16, y, CELL.empty);
      for (let x = 17; x < 35; x++) setCell(g.world, x, 40, CELL.empty);
      putInCell(g, 16, 80);
      tremor(g);
      for (let x = 17; x < 35; x++) if (getCell(g.world, x, 40) !== CELL.empty) closed += 1;
      for (let t = 0; t < 60 && g.rig.y > 0; t++) {
        g.rig.fuel = 10;
        run(g, 1, { up: true });
      }
      expect(g.rig.y, `seed ${seed}`).toBeLessThanOrEqual(0);
    }
    expect(closed).toBeGreaterThan(0);
  });

  it('keeps a winding way home open too', () => {
    const g = plainGame(3);
    g.deepestRow = 90;
    const route: (readonly [number, number])[] = [];
    for (let y = 0; y <= 30; y++) route.push([5, y]);
    for (let x = 5; x <= 30; x++) route.push([x, 30]);
    for (let y = 30; y <= 70; y++) route.push([30, y]);
    for (const [x, y] of route) setCell(g.world, x, y, CELL.empty);
    putInCell(g, 30, 70);
    tremor(g);
    for (const [x, y] of route) expect(getCell(g.world, x, y), `${x}, ${y}`).toBe(CELL.empty);
  });

  /** A rig at the bottom of a winding shaft, with a straight cave from its bend to the surface. That is the shorter way. */
  function belowTheCave(seed: number): { g: Game; shaft: [number, number][]; cave: [number, number][] } {
    const g = plainGame(seed);
    g.deepestRow = 90;
    const shaft: [number, number][] = [];
    for (let y = 0; y <= 30; y++) shaft.push([5, y]);
    for (let x = 6; x <= 30; x++) shaft.push([x, 30]);
    for (let y = 31; y <= 70; y++) shaft.push([30, y]);
    const cave = Array.from({ length: 30 }, (_, y): [number, number] => [30, y]);
    for (const [x, y] of [...shaft, ...cave]) setCell(g.world, x, y, CELL.empty);
    putInCell(g, 30, 70);
    return { g, shaft, cave };
  }
  const see = (g: Game, cells: [number, number][]): void => { for (const [x, y] of cells) g.seen[y * g.world.width + x] = 1; };
  const closedIn = (g: Game, cells: [number, number][]): number => cells.filter(([x, y]) => getCell(g.world, x, y) !== CELL.empty).length;

  it('keeps the way home that the driver has seen, also where a cave in the dark is shorter', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { g, shaft, cave } = belowTheCave(seed);
      see(g, shaft);
      for (let i = 0; i < 5; i++) tremor(g);
      expect(closedIn(g, shaft), `seed ${seed}`).toBe(0);
      expect(closedIn(g, cave), `seed ${seed}`).toBe(0);
    }
  });

  it('keeps only the shortest way once the driver has seen that one', () => {
    let closed = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { g, shaft, cave } = belowTheCave(seed);
      see(g, [...shaft, ...cave]);
      tremor(g);
      expect(closedIn(g, cave), `seed ${seed}`).toBe(0);
      closed += closedIn(g, shaft);
    }
    expect(closed).toBeGreaterThan(20);
  });

  it('keeps the shortest way when the driver has seen no whole way, for example after a landing pad', () => {
    let closed = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { g, shaft, cave } = belowTheCave(seed);
      see(g, shaft.filter(([, y]) => y !== 10));
      tremor(g);
      expect(closedIn(g, [...cave, ...shaft.filter(([x]) => x === 30)]), `seed ${seed}`).toBe(0);
      closed += closedIn(g, shaft);
    }
    expect(closed).toBeGreaterThan(20);
  });

  it('keeps the seen way to an outpost, also where a cave in the dark is shorter', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const g = plainGame(seed);
      g.deepestRow = 110;
      g.outposts.push({ x: 19, row: 60 });
      const known: [number, number][] = [];
      for (let x = 10; x <= 20; x++) known.push([x, 60], [x, 100]);
      for (let y = 61; y < 100; y++) known.push([10, y]);
      for (const [x, y] of known) setCell(g.world, x, y, CELL.empty);
      for (let y = 61; y < 100; y++) setCell(g.world, 20, y, CELL.empty);
      putInCell(g, 20, 100);
      see(g, known);
      tremor(g);
      expect(closedIn(g, known.filter(([x]) => x < 20)), `seed ${seed}`).toBe(0);
    }
  });

  it('keeps the seen shaft over a rig in the chamber, also where another one is closer', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const g = plainGame(seed);
      g.deepestRow = 525;
      const column = (x: number): [number, number][] => Array.from({ length: 520 }, (_, y) => [x, y]);
      for (const [x, y] of [...column(8), ...column(20)]) setCell(g.world, x, y, CELL.empty);
      see(g, column(8));
      Object.assign(g.rig, { x: 20.5, y: 530 });
      tremor(g);
      expect(closedIn(g, column(8)), `seed ${seed}`).toBe(0);
    }
  });
});

describe('radio', () => {
  it.each([
    [320, 3, 30_000],
    [400, 4, 120_000],
  ])('pays the bonus at row %i only while a rig with the right drill is down there', (row, drill, bonus) => {
    const g = plainGame();
    const id = `d${row}`;
    const visit = (y: number): number => {
      putInCell(g, 10, y);
      const before = g.cash;
      run(g, 0.1);
      return g.cash - before;
    };
    g.upgrades.drill = drill - 1;
    visit(row + 5);
    expect(g.radioLog).toContain('d255');
    expect(g.radioLog).not.toContain(id);
    expect(g.deepestRow).toBe(row + 6);
    g.upgrades.drill = drill;
    expect(visit(20)).toBe(0);
    expect(g.deepestRow).toBe(row + 6);
    expect(visit(row + 5)).toBe(bonus);
    expect(g.radioLog).toContain(id);
    expect(visit(row + 5)).toBe(0);
  });

  it('warns every rig about magma, gas, and the Keeper, and pays the small bonuses', () => {
    const g = plainGame();
    g.cash = 0;
    putInCell(g, 10, 470);
    run(g, 0.1);
    expect(g.radioLog).toEqual(expect.arrayContaining(['d195', 'd255', 'd470']));
    expect(radioFor(0).filter((m) => m.trigger.kind === 'depth' && !g.radioLog.includes(m.id)).map((m) => m.id)).toEqual(['d320', 'd400']);
    expect(g.cash).toBe(250 + 1_500 + 6_000);
  });

  it.each([4, 5])('pays everything in one visit far below the rows, with drill tier %i', (drill) => {
    const g = plainGame();
    g.cash = 0;
    g.upgrades.drill = drill;
    putInCell(g, 10, 475);
    run(g, 0.1);
    expect(g.cash).toBe(250 + 1_500 + 6_000 + 30_000 + 120_000);
  });

  it.each([
    ['d320', 319],
    ['d400', 399],
    ['d470', 469],
  ])('sends %s when the rig enters cell %i, and not one cell higher', (id, cell) => {
    const g = plainGame();
    g.upgrades.drill = 4;
    putInCell(g, 10, cell - 1);
    run(g, 0.1);
    expect(g.radioLog).not.toContain(id);
    putInCell(g, 10, cell);
    run(g, 0.1);
    expect(g.radioLog).toContain(id);
  });

  it('does not send Quill down again in an old run that goes on after the ending', () => {
    const g = oldWin(plainGame());
    g.upgrades.drill = 4;
    putInCell(g, 10, 450);
    run(g, 0.1);
    expect(g.radioLog).toContain('d255');
    expect(g.radioLog).not.toContain('d320');
    expect(g.radioLog).not.toContain('d400');
  });

  it('sends each message once and pays its bonus once', () => {
    const g = plainGame();
    g.cash = 0;
    putInCell(g, 10, 24);
    const first = run(g, 0.1).filter((e) => e.kind === 'radio');
    expect(first).toHaveLength(1);
    expect(g.cash).toBe(250);
    expect(run(g, 0.5).filter((e) => e.kind === 'radio')).toHaveLength(0);
  });
});

describe('the Keeper', () => {
  const inChamber = () => {
    const g = plainGame();
    g.upgrades.hull = 5;
    g.upgrades.tank = 5;
    g.upgrades.drill = 5;
    g.rig.hull = 260;
    g.rig.fuel = 150;
    g.deepestRow = WORLD.soilRows;
    Object.assign(g.rig, { x: 20, y: WORLD.soilRows + 3 });
    return g;
  };

  const climbOn = (g: Game): void => {
    Object.assign(g.rig, { x: keeperOf(g).x, y: keeperOf(g).y - KEEPER.halfHeight - 0.5, vx: 0, vy: 0 });
  };

  it('wakes when the rig drops in, and loses health to drilling on its back', () => {
    const g = inChamber();
    run(g, 3, { down: true });
    expect(g.boss.mode).toBe('fighting');
    expect(keeperOf(g).hp).toBeLessThan(KEEPER.maxHp);
  });

  it('takes damage from one blast only, when many go off as it wakes', () => {
    const g = inChamber();
    g.items.breach = 10;
    climbOn(g);
    for (let i = 0; i < 10; i++) expect(useItem(g, 'breach')).toBe(true);
    const events = run(g, 1);
    expect(events.filter((e) => e.kind === 'explosion')).toHaveLength(10);
    expect(keeperOf(g).hp).toBe(KEEPER.maxHp - 140);
    expect(events.filter((e) => e.kind === 'bossHurt')).toHaveLength(1);
  });

  it('makes every charge count in a fight, however often you press the key', () => {
    const g = inChamber();
    g.items.breach = 10;
    g.rig.hull = 1e6;
    run(g, 0.1);
    const hits: number[] = [];
    let refused = 0;
    for (let i = 0; i < 12 * 120; i++) {
      climbOn(g);
      useItem(g, 'breach');
      step(g, NO_INPUT, 1 / 120);
      if (g.events.some((e) => e.kind === 'bossHurt')) hits.push(i / 120);
      if (g.events.some((e) => e.kind === 'itemRefused' && e.reason.includes('braced'))) refused++;
      g.events.length = 0;
    }
    const used = 10 - g.items.breach;
    expect(hits).toHaveLength(4);
    expect(used - g.charges.length).toBe(4);
    expect(keeperOf(g).hp).toBeCloseTo(KEEPER.maxHp - 140 * (1 + BLAST_FADE + BLAST_FADE ** 2 + BLAST_FADE ** 3));
    expect(refused).toBe(12 * 120 - used);
    hits.slice(1).forEach((at, i) => expect(at - (hits[i] ?? 0)).toBeGreaterThan(3));
  });

  it.each(['cap', 'breach'] as const)('refuses a %s while a charge burns and while it is braced, and takes one after its fall in an old run', (id) => {
    const g = inChamber();
    g.rig.hull = 1e6;
    g.items[id] = 4;
    run(g, 0.1);
    climbOn(g);
    expect(useItem(g, id)).toBe(true);
    expect(useItem(g, id)).toBe(false);
    run(g, 1);
    expect(g.charges).toHaveLength(0);
    expect(g.boss.braced).toBeGreaterThan(0);
    expect(useItem(g, id)).toBe(false);
    expect(g.items[id]).toBe(3);
    oldWin(g);
    expect(useItem(g, id)).toBe(true);
    expect(useItem(g, id)).toBe(true);
  });

  it.each([['is soft on its back', 0, 0], ['hurts on the floor beside it', 8, 1]])('a hard landing %s', (_, side, hurts) => {
    const g = inChamber();
    const k = keeperOf(g);
    k.attack = { kind: 'stalk', left: 1e6 };
    Object.assign(g.rig, { x: k.x + side, y: WORLD.soilRows + 1, vy: RIG.terminalFall, mercy: 1e9, grounded: false });
    const events: GameEvent[] = [];
    while (!g.rig.grounded) events.push(...run(g, DT));
    expect(g.rig.onBoss).toBe(side === 0);
    expect(events.filter((e) => e.kind === 'hurt')).toHaveLength(hurts);
  });

  it('does not brace for a blast out of reach', () => {
    const g = inChamber();
    run(g, 0.1);
    blastBoss(g, keeperOf(g).x, keeperOf(g).y - KEEPER.halfHeight - 2.1, 1, 50);
    expect(keeperOf(g).hp).toBe(KEEPER.maxHp);
    blastBoss(g, keeperOf(g).x, keeperOf(g).y, 1, 50);
    expect(keeperOf(g).hp).toBe(KEEPER.maxHp - 50);
  });

  it('leaves charges alone while it sleeps', () => {
    const g = plainGame();
    g.items.cap = 2;
    putInCell(g, 10, 50);
    expect(useItem(g, 'cap')).toBe(true);
    expect(useItem(g, 'cap')).toBe(true);
  });

  it('takes a blast right after drilling', () => {
    const g = inChamber();
    run(g, 0.1);
    climbOn(g);
    run(g, 0.5, { down: true });
    const before = keeperOf(g).hp;
    expect(before).toBeLessThan(KEEPER.maxHp);
    blastBoss(g, keeperOf(g).x, keeperOf(g).y, 1, 50);
    expect(keeperOf(g).hp).toBe(before - 50);
  });

  it('is not hurt by a blast after its fall', () => {
    const g = inChamber();
    run(g, 0.1);
    hurtKeeper(g, KEEPER.maxHp);
    g.events.length = 0;
    blastBoss(g, keeperOf(g).x, keeperOf(g).y, 1, 50);
    expect(g.events).toEqual([]);
  });

  it('takes the next blast three seconds later, and drilling at any time', () => {
    const g = inChamber();
    g.rig.hull = 1e6;
    run(g, 0.1);
    const blast = (): number => {
      const before = keeperOf(g).hp;
      blastBoss(g, keeperOf(g).x, keeperOf(g).y, 1, 50);
      return before - keeperOf(g).hp;
    };
    expect(blast()).toBe(50);
    run(g, 2.9);
    expect(blast()).toBe(0);
    run(g, 0.2);
    expect(blast()).toBeCloseTo(50 * BLAST_FADE ** (50 / 140));
    const before = keeperOf(g).hp;
    climbOn(g);
    run(g, 0.5, { down: true });
    expect(keeperOf(g).hp).toBeLessThan(before);
    expect(blast()).toBe(0);
  });

  it('heals if the rig runs away', () => {
    const g = inChamber();
    run(g, 0.1);
    hurtKeeper(g, 500);
    g.rig.y = WORLD.soilRows - 30;
    run(g, 0.1);
    expect(g.boss.mode).toBe('asleep');
    expect(keeperOf(g).hp).toBe(KEEPER.maxHp);
  });

});

describe('saves', () => {
  it('restores everything that matters', () => {
    const store = memoryStore();
    const g = createGame(77);
    run(g, 2, { down: true });
    g.rig.y = -0.36;
    g.cash = 4_321;
    g.upgrades.tank = 2;
    g.rig.fuel = 30;
    g.items.recall = 3;
    g.cargo[1] = 4;
    g.relics[0] = 1;
    expect(saveGame(store, g)).toBe(true);
    const result = loadGame(store);
    if (result.kind !== 'loaded') throw new Error(`expected a loaded game, got ${result.kind}`);
    const copy = result.game;
    expect(copy.world.cells).toEqual(g.world.cells);
    expect(copy.cash).toBe(4_321);
    expect(copy.upgrades).toEqual(g.upgrades);
    expect(copy.items).toEqual(g.items);
    expect(copy.cargo).toEqual(g.cargo);
    expect(copy.relics).toEqual(g.relics);
    expect(copy.rig.fuel).toBeCloseTo(30);
    expect(maxFuel(copy)).toBe(34);
  });

  it('reports a damaged save instead of loading it', () => {
    const store = memoryStore();
    expect(loadGame(store).kind).toBe('none');
    for (const text of ['', '{', '[]', '{"version":99}', '{"version":1,"seed":1,"world":"AAAA"}']) {
      store.setItem('gravelheart.save', text);
      expect(loadGame(store).kind, text).toBe('broken');
    }
  });
});
