import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { CEILING } from '../src/sim/arena';
import { SAW_RULES } from '../src/sim/augments/saw';
import { askFlip } from '../src/sim/flip';
import { baySize, maxFuel, type Controls, type Game } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, counterFor, deliveryJob, plainGame, putInCell, run, setJobs, until, withAugment } from './helpers';

const [X, Y] = [20, 60];

function sawyer(tier: number, facing: -1 | 1 = 1): Game {
  const g = withAugment(plainGame(), 'saw', tier);
  putInCell(g, X, Y);
  g.rig.fuel = maxFuel(g);
  g.rig.facing = facing;
  return g;
}

/** Digs one tile, and says which tiles are open now that were not before. */
function dig(g: Game, input: Partial<Controls>): string[] {
  const before = g.world.cells.slice();
  until(g, () => g.rig.action.kind === 'digging', input);
  until(g, () => g.rig.action.kind === 'free', input);
  const open: string[] = [];
  before.forEach((code, i) => {
    if (code !== CELL.empty && g.world.cells[i] === CELL.empty) open.push(`${i % WORLD.width - X},${Math.floor(i / WORLD.width) - Y}`);
  });
  return open;
}

describe('the Saw', () => {
  it('makes a shaft 2, 3, and 5 tiles wide', () => {
    expect(dig(sawyer(2), { down: true })).toEqual(['0,1']);
    expect(dig(sawyer(3), { down: true })).toEqual(['0,1', '1,1']);
    expect(dig(sawyer(4), { down: true })).toEqual(['0,1', '1,1']);
    expect(dig(sawyer(5), { down: true })).toEqual(['-1,1', '0,1', '1,1']);
    expect(dig(sawyer(6), { down: true })).toEqual(['-2,1', '-1,1', '0,1', '1,1', '2,1']);
  });

  it('goes on behind a hole', () => {
    const g = sawyer(6);
    setCell(g.world, X + 1, Y + 1, CELL.empty);
    setCell(g.world, X - 2, Y + 1, CELL.empty);
    expect(dig(g, { down: true })).toEqual(['-1,1', '0,1', '2,1']);
  });

  it('cuts the second tile in front of the rig, so the shaft stays straight', () => {
    const g = sawyer(3, -1);
    expect(dig(g, { down: true })).toEqual(['-1,1', '0,1']);
    expect(dig(g, { down: true })).toEqual(['-1,2', '0,2']);
  });

  it('makes a tunnel higher and leaves its floor alone', () => {
    expect(dig(sawyer(3), { right: true })).toEqual(['1,-1', '1,0']);
    expect(dig(sawyer(5), { left: true })).toEqual(['-1,-2', '-1,-1', '-1,0']);
    const g = sawyer(6);
    expect(dig(g, { right: true })).toEqual(['1,-4', '1,-3', '1,-2', '1,-1', '1,0']);
    expect(g.rig.y).toBeCloseTo(Y + 1 - RIG.halfHeight, 5);
  });

  it('does the same upside down, where the floor is the ceiling', () => {
    const g = withAugment(sawyer(5), 'flip', 3);
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    expect(dig(g, { down: true })).toEqual(['-1,-1', '0,-1', '1,-1']);
    const sideways = withAugment(sawyer(3), 'flip', 3);
    askFlip(sideways);
    until(sideways, () => sideways.flip.pull < 0 && sideways.rig.grounded);
    expect(dig(sideways, { right: true })).toEqual(['1,0', '1,1']);
  });

  it('brings home everything that it cuts, and it counts like any other dig', () => {
    const g = sawyer(6);
    const drill = counterFor(g, 'drill', 1);
    setCell(g.world, X - 2, Y + 1, oreCell(0));
    setCell(g.world, X + 1, Y + 1, oreCell(1));
    setCell(g.world, X + 2, Y + 1, relicCell(0));
    dig(g, { down: true });
    expect([g.cargo[0], g.cargo[1], g.relics[0], g.stats.tilesDug, drill.count]).toEqual([1, 1, 1, 5, 5]);
  });

  it('cuts ore that no longer fits in the bay too, so nothing stays behind in the shaft or the tunnel', () => {
    for (const [tier, shaft, tunnel] of [
      [3, ['0,1', '1,1'], ['1,-1', '1,0']],
      [5, ['-1,1', '0,1', '1,1'], ['1,-2', '1,-1', '1,0']],
      [6, ['-2,1', '-1,1', '0,1', '1,1', '2,1'], ['1,-4', '1,-3', '1,-2', '1,-1', '1,0']],
    ] as const) {
      for (const [input, tiles] of [[{ down: true }, shaft], [{ right: true }, tunnel]] as const) {
        const g = sawyer(tier);
        g.cargo[0] = baySize(g);
        const delivery = deliveryJob({ ore: 1 });
        setJobs(g, delivery);
        for (let y = Y - 4; y <= Y + 1; y++) for (let x = X - 2; x <= X + 2; x++) if (y > Y || x > X) setCell(g.world, x, y, oreCell(1));
        expect(dig(g, input)).toEqual(tiles);
        expect([g.cargo[0], g.cargo[1], delivery.found[0]]).toEqual([baySize(g), 0, 0]);
      }
    }
  });

  it('fills the bay first, and only the ore after that is lost', () => {
    const g = sawyer(6);
    g.cargo[0] = baySize(g) - 2;
    for (let x = X - 2; x <= X + 2; x++) setCell(g.world, x, Y + 1, oreCell(1));
    expect(dig(g, { down: true })).toHaveLength(5);
    expect(g.cargo[1]).toBe(2);
  });

  it('says only once for each dig that the bay is full', () => {
    const g = sawyer(6);
    g.cargo[0] = baySize(g);
    for (let y = Y + 1; y <= Y + 2; y++) for (let x = X - 2; x <= X + 2; x++) setCell(g.world, x, y, oreCell(1));
    for (const dug of [5, 10]) {
      until(g, () => g.stats.tilesDug === dug, { down: true });
      expect(g.events.splice(0).filter(({ kind }) => kind === 'bayFull')).toHaveLength(1);
    }
  });

  it.each([['magma', CELL.magma], ['gas', CELL.gas], ['rock that is too hard', rockCell(3)], ['a foundation', CELL.foundation]])('stops at %s, which costs nothing', (_, code) => {
    const g = sawyer(5);
    g.upgrades.drill = 5;
    // Tier 6 cuts every rock, so this one is as if the drill were worse.
    if (code === rockCell(3)) Object.assign(g.upgrades, { drill: 4 });
    setCell(g.world, X + 1, Y + 1, code);
    const { hull } = g.rig;
    expect(dig(g, { down: true })).not.toContain('1,1');
    expect(getCell(g.world, X + 1, Y + 1)).toBe(code);
    expect(getCell(g.world, X + 2, Y + 1)).toBe(CELL.soil);
    expect(getCell(g.world, X - 1, Y + 1)).toBe(CELL.empty);
    expect(g.rig.hull).toBe(hull);
  });

  it('cuts rock that the drill can take', () => {
    const g = sawyer(5);
    const drill = counterFor(g, 'drill', 3);
    setCell(g.world, X + 1, Y + 1, rockCell(0));
    expect(dig(g, { down: true })).toContain('1,1');
    expect(drill.count).toBe(1);
  });

  it('stays inside the map', () => {
    const g = sawyer(6);
    putInCell(g, 0, Y);
    until(g, () => g.stats.tilesDug > 0, { down: true });
    expect(g.stats.tilesDug).toBe(3);
  });

  it('takes no more time and fuel than the drill alone', () => {
    const cost = (tier: number, hasSaw: boolean): [number, number] => {
      const g = sawyer(tier);
      if (!hasSaw) g.augments = null;
      const fuel = g.rig.fuel;
      const seconds = until(g, () => g.stats.tilesDug > 0, { down: true });
      return [seconds, fuel - g.rig.fuel];
    };
    for (const tier of [3, 5, 6]) expect(cost(tier, true)).toEqual(cost(tier, false));
  });

  it('is as wide in the chamber of a boss as anywhere else', () => {
    for (const [tier, tiles] of [[3, 2], [5, 3], [6, 5]] as const) {
      const g = withAugment(plainGame(1, bossAt('listener')), 'saw', tier);
      const row = CEILING + 4;
      for (let y = row; y <= row + 1; y++) for (let x = X - 3; x <= X + 3; x++) setCell(g.world, x, y, CELL.loose);
      putInCell(g, X, row);
      g.rig.fuel = maxFuel(g);
      until(g, () => g.stats.tilesDug > 0, { down: true });
      expect(g.stats.tilesDug, `tier ${tier}`).toBe(tiles);
    }
  });

  it('says once for each dig which tiles it has cut, and nothing when it has cut none', () => {
    const g = sawyer(5);
    const cues = (seconds: number) => run(g, seconds, { down: true }).filter(({ kind }) => kind === 'augment' || kind === 'dug');
    const first = cues(0.01);
    expect(first).toEqual([]);
    const seen: unknown[] = [];
    while (g.stats.tilesDug === 0) seen.push(...cues(0.01));
    expect(seen).toEqual([{ kind: 'dug', x: X + 0.5, y: Y + 1.5 }, { kind: 'augment', id: 'saw', cue: { tiles: [[X - 1, Y + 1], [X + 1, Y + 1]] } }]);
    for (const x of [X - 1, X + 1]) setCell(g.world, x, Y + 2, CELL.empty);
    seen.length = 0;
    while (g.stats.tilesDug === 3) seen.push(...cues(0.01));
    expect(seen).toEqual([{ kind: 'dug', x: X + 0.5, y: Y + 2.5 }]);
    // One tile is enough.
    setCell(g.world, X + 1, Y + 3, CELL.empty);
    seen.length = 0;
    while (g.stats.tilesDug === 4) seen.push(...cues(0.01));
    expect(seen).toContainEqual({ kind: 'augment', id: 'saw', cue: { tiles: [[X - 1, Y + 3]] } });
  });

  it('has all of its levels', () => {
    expect(SAW_RULES.built).toBe(3);
  });
});
