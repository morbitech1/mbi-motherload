import { describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BURST_SOUND } from '../src/audio/augments/burst';
import { BOSS_KINDS } from '../src/data/bosses';
import { ORES } from '../src/data/ores';
import { CEILING } from '../src/sim/arena';
import { BURST_RULES, type BurstCue } from '../src/sim/augments/burst';
import { baySize, damageRig, hitRig, maxFuel, maxHull, pastShield, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, counterFor, DT, listenerOf, plainGame, putInCell, run, until, withAugment } from './helpers';

const [X, Y] = [20, 60];

/** A rig in a hole of its own, with the best hull, so it takes many hits. */
function burster(tier: number, x = X, y = Y, bossNumber = 0): Game {
  const g = withAugment(plainGame(1, bossNumber), 'burst', tier);
  putInCell(g, x, y);
  g.upgrades.hull = 5;
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), fallFrom: g.rig.y });
  return g;
}

/** Hits the rig, and says which tiles are open now that were not before, seen from the tile of the rig. */
function hit(g: Game, how = (): void => damageRig(g, 1, 'bomb')): string[] {
  const before = g.world.cells.slice();
  const [cx, cy] = [Math.floor(g.rig.x), Math.floor(g.rig.y)];
  how();
  const open: string[] = [];
  before.forEach((code, i) => {
    if (code !== CELL.empty && g.world.cells[i] === CELL.empty) open.push(`${i % WORLD.width - cx},${Math.floor(i / WORLD.width) - cy}`);
  });
  return open;
}

/** All tiles around the one in the middle. */
function around(reach: number): string[] {
  const tiles: string[] = [];
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (x !== 0 || y !== 0) tiles.push(`${x},${y}`);
  return tiles;
}

const cuesOf = (events: readonly GameEvent[]): readonly BurstCue[] => events.flatMap((event) => (event.kind === 'augment' && event.id === 'burst' ? [event.cue] : []));
const countOf = (g: Game, kind: GameEvent['kind']): number => g.events.filter((event) => event.kind === kind).length;

/** The fight with the Listener, whose chamber is full of loose ground. The rig stands in this row, in a hole of its own. */
function inFight(row: number, tier = 6): Game {
  const g = burster(tier, 15, row, bossAt('listener'));
  g.world.cells.fill(CELL.loose, CEILING * WORLD.width);
  putInCell(g, 15, row);
  Object.assign(g.upgrades, { tank: 4 });
  g.rig.fuel = maxFuel(g);
  g.deepestRow = WORLD.soilRows;
  g.radioLog.push('d470', 'wake', 'half');
  run(g, 2 * DT);
  expect(g.boss.mode).toBe('fighting');
  listenerOf(g).act = { kind: 'roam', left: 1e6 };
  return g;
}

describe('Burst', () => {
  it.each([[3, 1], [4, 1], [5, 2], [6, 3], [7, 3]])('blasts the ground around the rig at tier %i, %i tiles to each side', (tier, reach) => {
    expect(hit(burster(tier))).toEqual(around(reach));
  });

  it('does nothing before tier 3', () => {
    expect(hit(burster(2))).toEqual([]);
  });

  it('comes from a hard landing too', () => {
    const g = burster(3);
    for (let y = Y - 12; y < Y; y++) setCell(g.world, X, y, CELL.empty);
    Object.assign(g.rig, { y: Y - 11.5, fallFrom: Y - 11.5, grounded: false });
    const { hull } = g.rig;
    until(g, () => g.rig.hull < hull);
    for (const [x, y] of [[X - 1, Y - 1], [X + 1, Y], [X - 1, Y + 1], [X, Y + 1], [X + 1, Y + 1]] as const) expect(getCell(g.world, x, y), `${x},${y}`).toBe(CELL.empty);
    expect([getCell(g.world, X - 2, Y), getCell(g.world, X, Y + 2)]).toEqual([CELL.soil, CELL.soil]);
  });

  it('counts like any other dig, but takes no fuel', () => {
    const g = burster(3);
    const { fuel } = g.rig;
    const drill = counterFor(g, 'drill', 1);
    hit(g);
    expect([g.stats.tilesDug, drill.count, g.trip.away, g.rig.fuel]).toEqual([8, 8, true, fuel]);
  });

  describe('and what is worth something', () => {
    const TREASURE = [['-1,0', X - 1, Y, oreCell(0)], ['1,0', X + 1, Y, relicCell(0)], ['0,-1', X, Y - 1, CELL.echo]] as const;
    const buried = (tier: number): Game => {
      const g = burster(tier);
      for (const [, x, y, code] of TREASURE) setCell(g.world, x, y, code);
      return g;
    };

    it.each([[3, 1], [5, 2]])('is taken out like all other tiles at tier %i: the ore is lost, and the rest comes home', (tier, reach) => {
      const g = buried(tier);
      expect(hit(g)).toEqual(around(reach));
      expect([g.cargo[0] ?? 0, g.relics[0]]).toEqual([0, 1]);
      expect(g.echoes).toBeGreaterThan(0);
      expect(g.events.filter(({ kind }) => kind === 'lost')).toEqual([{ kind: 'lost', what: ORES[0]?.name, x: X + 0.5, y: Y - 0.5 }]);
    });

    it('is named once if much of it is lost', () => {
      const g = buried(3);
      setCell(g.world, X + 1, Y + 1, oreCell(1));
      hit(g);
      expect(g.events.filter(({ kind }) => kind === 'lost')).toEqual([expect.objectContaining({ what: '2 ores' })]);
    });

    it('comes home at tier 6, also the ore', () => {
      const g = buried(6);
      expect(hit(g)).toEqual(around(3));
      expect([g.cargo[0], g.relics[0]]).toEqual([1, 1]);
      expect(g.echoes).toBeGreaterThan(0);
      expect(countOf(g, 'lost')).toBe(0);
    });

    it('does not stay behind if the bay is full: that ore is lost, and a label says why', () => {
      const g = buried(6);
      setCell(g.world, X + 1, Y + 1, oreCell(1));
      g.cargo[2] = baySize(g) - 1;
      expect(hit(g)).toEqual(around(3));
      expect([g.cargo[0], g.cargo[1] ?? 0, g.relics[0]]).toEqual([1, 0, 1]);
      expect(countOf(g, 'bayFull')).toBe(1);
    });
  });

  it('breaks only the rock that the drill could cut', () => {
    const g = burster(3);
    setCell(g.world, X - 1, Y, rockCell(0));
    setCell(g.world, X + 1, Y, rockCell(1));
    g.upgrades.drill = 2;
    const drill = counterFor(g, 'drill', 3);
    const open = hit(g);
    expect(open).toContain('-1,0');
    expect(open).not.toContain('1,0');
    expect(drill.count).toBe(1);
  });

  it('leaves foundations alone, and stays inside the map', () => {
    const g = burster(3, 0);
    setCell(g.world, 0, Y + 1, CELL.foundation);
    expect(hit(g)).toEqual(['0,-1', '1,-1', '1,0', '1,1']);
    expect(getCell(g.world, 0, Y + 1)).toBe(CELL.foundation);
  });

  it('makes no crater in town', () => {
    const g = burster(6, 5, 0);
    Object.assign(g.rig, { y: -RIG.halfHeight });
    setCell(g.world, 5, 0, CELL.soil);
    expect(hit(g, () => damageRig(g, 1, 'fall'))).toEqual([]);
    expect(cuesOf(g.events)).toEqual([]);
  });

  describe('and magma or gas', () => {
    it('hits the rig if it is right next to it', () => {
      const g = burster(3);
      setCell(g.world, X + 1, Y, CELL.magma);
      setCell(g.world, X - 1, Y + 1, CELL.gas);
      const { hull } = g.rig;
      expect(hit(g)).toEqual(around(1));
      const [magma, gas] = [46 * pastShield(g), (30 + (Y + 1) * 0.16) * pastShield(g)];
      expect(hull - g.rig.hull).toBeCloseTo(1 + magma + gas, 5);
      expect([countOf(g, 'magma'), countOf(g, 'gas')]).toEqual([1, 1]);
    });

    it('burns out without a hit if it is farther away', () => {
      const g = burster(5);
      setCell(g.world, X + 2, Y, CELL.magma);
      setCell(g.world, X, Y + 2, CELL.gas);
      const { hull } = g.rig;
      expect(hit(g)).toEqual(around(2));
      expect(hull - g.rig.hull).toBe(1);
      expect(cuesOf(g.events)[0]?.fires).toEqual([[X + 2, Y], [X, Y + 2]]);
    });

    it('ends by itself, also with magma on every side', () => {
      const g = burster(6);
      for (let y = Y - 5; y <= Y + 5; y++) for (let x = X - 5; x <= X + 5; x++) if (x !== X || y !== Y) setCell(g.world, x, y, CELL.magma);
      const { hull } = g.rig;
      expect(hit(g)).toEqual(around(3));
      // Each of the eight next to the rig hits it once, and none of these hits opens more.
      expect(hull - g.rig.hull).toBeCloseTo(1 + 8 * 46 * pastShield(g), 5);
      expect(countOf(g, 'hurt')).toBe(9);
      expect(cuesOf(g.events)).toHaveLength(1);
      expect(getCell(g.world, X + 4, Y)).toBe(CELL.magma);
    });

    it('can end the run, and does so once', () => {
      const g = burster(3);
      for (const [x, y] of [[X - 1, Y], [X + 1, Y], [X, Y + 1]] as const) setCell(g.world, x, y, CELL.magma);
      g.rig.hull = 40;
      hit(g);
      expect(g.status).toEqual({ kind: 'wrecked', cause: 'magma' });
      expect(countOf(g, 'wrecked')).toBe(1);
    });
  });

  describe('with a boss', () => {
    it.each([[3, 1], [5, 2], [6, 3]])('blasts as far in the chamber as anywhere else: at tier %i, %i tiles to each side', (tier, reach) => {
      const g = inFight(CEILING + 7, tier);
      expect(hit(g, () => { hitRig(g, 'listener', 1, 0, 0); })).toEqual(around(reach));
    });

    it('does not open the ground above the chamber, from below or from above', () => {
      const g = inFight(CEILING);
      expect(hit(g)).toEqual(around(3).filter((tile) => !tile.includes(',-')));
      putInCell(g, 15, CEILING - 2);
      g.events.length = 0;
      expect(hit(g)).toEqual([]);
      expect(cuesOf(g.events)).toEqual([]);
      // Before the fight, it is ground like any other.
      g.boss.mode = 'asleep';
      expect(hit(g)).toContain('0,1');
    });

    it('damages none of them', () => {
      for (const kind of BOSS_KINDS) {
        const g = burster(6, 15, CEILING + 7, bossAt(kind));
        g.boss.mode = 'fighting';
        const before = JSON.stringify({ ...g.boss, heard: null, act: null });
        hit(g);
        expect(JSON.stringify({ ...g.boss, heard: null, act: null }), kind).toBe(before);
      }
    });

    it('is loud, so the Listener comes for it', () => {
      const g = inFight(CEILING + 7);
      hit(g);
      expect(listenerOf(g).heard).toMatchObject({ x: 15.5, what: 'blast' });
    });
  });

  it('says once which tiles have broken, and nothing if there is nothing left to break', () => {
    const g = burster(3);
    hit(g);
    const [cue, ...others] = cuesOf(g.events);
    expect(others).toEqual([]);
    expect(cue).toMatchObject({ x: X, y: Y, reach: 1, fires: [] });
    expect(cue?.tiles.map(([x, y]) => `${x - X},${y - Y}`)).toEqual(around(1));
    // Its own dust and sound take the place of those of each tile.
    expect(countOf(g, 'dug')).toBe(0);
    g.events.length = 0;
    hit(g);
    expect(cuesOf(g.events)).toEqual([]);
  });

  it('sounds deeper and longer the larger it is', () => {
    const blow = (reach: number) => {
      const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
      BURST_SOUND(sound, { x: X, y: Y, reach, tiles: [], fires: [] }, plainGame());
      const [from, , seconds] = sound.tone.mock.calls[0] ?? [];
      expect(sound.hiss).toHaveBeenCalledTimes(1);
      return { from: Number(from), seconds: Number(seconds) };
    };
    const [small, large] = [blow(1), blow(3)];
    expect(large.from).toBeLessThan(small.from);
    expect(large.seconds).toBeGreaterThan(small.seconds);
  });

  it('has all of its levels', () => {
    expect(BURST_RULES.built).toBe(3);
  });
});
