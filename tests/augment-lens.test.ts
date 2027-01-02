// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { LENS_SOUND } from '../src/audio/augments/lens';
import { TOWN_RESERVE } from '../src/config';
import type { ActiveLevel } from '../src/data/augments';
import { LENS_LOOK } from '../src/render/augments/lens';
import { Effects } from '../src/render/fx';
import { CEILING } from '../src/sim/arena';
import { LENS_RULES, MELT_SECONDS } from '../src/sim/augments/lens';
import { stateOf } from '../src/sim/augments/level';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { maxFuel, maxHull, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, counterFor, DT, plainGame, putInCell, run, until, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];

function burner(tier: number, x = X, y = Y): Game {
  const g = withAugment(plainGame(), 'lens', tier);
  putInCell(g, x, y);
  g.rig.fallFrom = g.rig.y;
  g.rig.fuel = maxFuel(g);
  g.rig.hull = maxHull(g);
  return g;
}

/** What the lens heats at once with these keys, as seen from the first tile of the rig. */
function heated(g: Game, input: Partial<Controls> = {}): string[] {
  run(g, DT / 2, input);
  return stateOf(g, 'lens').hot.map(({ x, y }) => `${x - X},${y - Y}`).sort();
}

/** The tiles that the Saw has cut. */
const cutsIn = (events: readonly GameEvent[]): readonly (readonly [number, number])[] =>
  events.flatMap((event) => (event.kind === 'augment' && event.id === 'saw' ? event.cue.tiles : []));

/** A rig that stands on the ceiling, because gravity has turned over. */
function turned(tier: number): Game {
  const g = withAugment(burner(2), 'flip', 3);
  askFlip(g);
  until(g, () => g.flip.pull < 0 && g.rig.grounded);
  return withAugment(g, 'lens', tier);
}

const AROUND = ['-1,-1', '-1,-2', '-1,0', '-2,-1', '-2,0', '0,-1', '0,-2', '1,-1', '1,-2', '1,0', '2,-1', '2,0'];

describe('the Burning lens', () => {
  it('melts 1 and then 3 tiles in front of the rig, and at last everything within 2 tiles', () => {
    expect(heated(burner(2), { right: true })).toEqual([]);
    for (const tier of [3, 4]) expect(heated(burner(tier), { right: true })).toEqual(['1,0']);
    expect(heated(burner(5), { left: true })).toEqual(['-1,0', '-2,0', '-3,0']);
    expect(heated(burner(6), { right: true })).toEqual([...AROUND, '3,0'].sort());
  });

  it('melts the ground under the rig only while the driver holds Down', () => {
    for (const tier of [3, 5]) expect(heated(burner(tier))).toEqual([]);
    expect(heated(burner(6))).toEqual(AROUND);
    expect(heated(burner(3), { down: true })).toEqual(['0,1']);
    expect(heated(burner(5), { down: true })).toEqual(['0,1', '0,2', '0,3']);
    expect(heated(burner(6), { down: true })).toEqual([...AROUND, '-2,1', '-1,1', '0,1', '1,1', '2,1', '-1,2', '0,2', '1,2', '0,3'].sort());
    expect(heated(burner(5), { down: true, up: true })).toEqual([]);
  });

  it('never drops a rig that stands still, or one that drives on', () => {
    const g = burner(6);
    const { x, y } = g.rig;
    run(g, 5);
    expect([g.rig.x, g.rig.y, g.rig.grounded, g.rig.hull]).toEqual([x, y, true, maxHull(g)]);
    // The tiles around it are gone, and the ones that it stands on are not.
    expect(getCell(g.world, X - 2, Y)).toBe(CELL.empty);
    run(g, 2, { right: true });
    expect(g.rig.x).toBeGreaterThan(X + 6);
    expect(g.rig.y).toBeCloseTo(y, 5);
    for (let column = X - 3; column < X + 12; column++) expect(getCell(g.world, column, Y + 1)).toBe(CELL.soil);
  });

  it('opens no fall that hurts in solid ground, however long the driver holds Down', () => {
    for (const tier of [3, 5, 6]) {
      const g = burner(tier);
      run(g, 5, { down: true });
      expect(g.rig.y).toBeGreaterThan(Y + 10);
      expect(g.rig.hull).toBe(maxHull(g));
    }
  });

  it('leaves the last tile over a cave to the drill, so the fall into it is no longer than without the lens', () => {
    const over = (tier: number, depth: number): Game => {
      const g = burner(tier);
      for (let y = Y + depth; y < Y + depth + 3; y++) for (let x = X - 3; x <= X + 3; x++) setCell(g.world, x, y, CELL.empty);
      return g;
    };
    expect(heated(over(5, 4), { down: true })).toEqual(['0,1', '0,2']);
    expect(heated(over(5, 3), { down: true })).toEqual(['0,1']);
    expect(heated(over(5, 2), { down: true })).toEqual(['0,1']);
    // Upside down, the caves over the rig count.
    const up = turned(5);
    for (let y = Y - 6; y < Y - 3; y++) setCell(up.world, X, y, CELL.empty);
    expect(heated(up, { down: true })).toEqual(['0,-1', '0,-2']);
    // To the side, it melts what is over a cave.
    expect(heated(over(5, 1), { right: true })).toEqual(['1,0', '2,0', '3,0']);
    // Beside the rig too, where the driver could slip into it.
    expect(heated(over(6, 3), { down: true }).filter((place) => place.endsWith(',2'))).toEqual([]);
    for (const tier of [3, 5, 6]) {
      const g = over(tier, 4);
      run(g, 5, { down: true });
      expect(g.rig.y).toBeGreaterThan(Y + 10);
      expect(g.rig.hull).toBe(maxHull(g));
    }
  });

  it('gets through hard soil at least twice as fast as the drill alone, for less fuel', () => {
    const deep = 360;
    const work = (tier: number, hasLens: boolean, input: Partial<Controls>): [seconds: number, fuel: number] => {
      const g = burner(tier, X, deep);
      g.upgrades.drill = tier - 1;
      if (!hasLens) g.augments = null;
      const fuel = g.rig.fuel;
      return [until(g, () => g.rig.x > X + 9 || g.rig.y > deep + 9, input), fuel - g.rig.fuel];
    };
    for (const tier of [3, 5, 6]) {
      for (const input of [{ right: true }, { down: true }]) {
        const [[alone, fuel], [seconds, less]] = [work(tier, false, input), work(tier, true, input)];
        expect(seconds).toBeLessThan(alone / 2);
        expect(less).toBeLessThan(fuel);
      }
    }
  });

  it('needs no fuel while the rig stands', () => {
    const [g, other] = [burner(6), burner(6)];
    other.augments = null;
    run(g, 3);
    run(other, 3);
    expect(g.rig.fuel).toBe(other.rig.fuel);
  });

  it.each([
    ['ore', oreCell(2)], ['a relic', relicCell(0)], ['echoes', CELL.echo], ['rock', rockCell(0)], ['magma', CELL.magma], ['gas', CELL.gas],
    ['a foundation', CELL.foundation], ['the loose ground of the Listener', CELL.loose],
  ])('leaves %s where it is, and melts what is behind it', (_, code) => {
    const g = burner(6);
    for (const [x, y] of [[X + 1, Y], [X, Y - 1], [X - 1, Y - 1]] as const) setCell(g.world, x, y, code);
    run(g, 1);
    for (const [x, y] of [[X + 1, Y], [X, Y - 1], [X - 1, Y - 1]] as const) expect(getCell(g.world, x, y)).toBe(code);
    expect(getCell(g.world, X + 2, Y)).toBe(CELL.empty);
    expect(getCell(g.world, X, Y - 2)).toBe(CELL.empty);
    expect(g.rig.hull).toBe(maxHull(g));
  });

  it('melts into the wall while the rig flies, over the whole height of the rig, and never down', () => {
    const fly = (tier: number, input: Partial<Controls>, up = 1): string[] => {
      const g = burner(tier);
      for (let y = Y - 4; y < Y; y++) setCell(g.world, X, y, CELL.empty);
      // The edge between two rows goes through the middle of the rig.
      Object.assign(g.rig, { y: Y - up, grounded: false });
      return heated(g, input);
    };
    expect(fly(3, { right: true })).toEqual(['1,-1', '1,-2']);
    expect(fly(5, { left: true, up: true })).toEqual(['-1,-1', '-1,-2', '-2,-1', '-2,-2', '-3,-1', '-3,-2']);
    expect(fly(5, { down: true })).toEqual([]);
    expect(fly(3, { right: true }, 0.5)).toEqual(['1,-1']);
  });

  it('turns over with the rig, where the floor is the ceiling', () => {
    expect(heated(turned(5), { down: true })).toEqual(['0,-1', '0,-2', '0,-3']);
    expect(heated(turned(5), { right: true })).toEqual(['1,0', '2,0', '3,0']);
    // The ground over its head is where it falls back to.
    expect(heated(turned(6))).toEqual(['-1,0', '-2,0', '1,0', '2,0']);
  });

  it('leaves the floor and the ceiling of a room alone, however often the rig turns over', () => {
    const g = withAugment(burner(6), 'flip', 3);
    for (let i = 0; i < 5; i++) {
      run(g, 0.5);
      g.flip.wait = 0;
      g.rig.fuel = maxFuel(g);
      askFlip(g);
      until(g, () => g.flip.pull < 0 && g.rig.grounded);
      until(g, () => g.flip.pull > 0 && g.rig.grounded);
    }
    expect(getCell(g.world, X, Y + 1)).toBe(CELL.soil);
    expect(getCell(g.world, X, Y - 3)).toBe(CELL.soil);
    expect(g.rig.hull).toBe(maxHull(g));
  });

  it('melts what is over the head of the rig while it stands or flies up, and not while it falls', () => {
    const inAir = (input: Partial<Controls>): string[] => {
      const g = burner(6);
      for (let y = Y - 3; y < Y; y++) setCell(g.world, X, y, CELL.empty);
      Object.assign(g.rig, { y: Y - 2.5, grounded: false });
      return heated(g, input);
    };
    expect(inAir({ up: true })).toContain('0,-4');
    expect(inAir({})).toEqual(['-1,-3', '-2,-3', '1,-3', '2,-3']);
  });

  it('lets a tile cool when the driver looks away', () => {
    const g = burner(5);
    run(g, 0.05, { right: true });
    expect(stateOf(g, 'lens').hot).not.toEqual([]);
    run(g, DT / 2);
    expect(stateOf(g, 'lens').hot).toEqual([]);
    expect(getCell(g.world, X + 2, Y)).toBe(CELL.soil);
  });

  it('leaves the end of each dig to the drill, so other augments go on', () => {
    const g = withAugment(burner(5), 'saw', 5);
    const events = run(g, 1, { down: true });
    expect(events).toContainEqual({ kind: 'dug', x: X + 0.5, y: Y + 1.5 });
    expect(events).toContainEqual({ kind: 'augment', id: 'lens', cue: { tiles: [[X, Y + 1]] } });
    for (const x of [X - 1, X + 1]) expect(getCell(g.world, x, Y + 1)).toBe(CELL.empty);
  });

  it('lets the Saw cut beside what melts in front of the rig, so a better lamp takes nothing from it', () => {
    const cut = (tier: number, input: Partial<Controls>): Game => {
      const g = withAugment(burner(tier), 'saw', tier);
      until(g, () => g.rig.x > X + 9 || g.rig.y > Y + 9, input);
      return g;
    };
    for (const [tier, more] of [[3, 1], [5, 2], [6, 4]] as const) {
      const g = cut(tier, { right: true });
      for (let x = X + 1; x <= X + 8; x++) {
        for (let y = Y - more; y <= Y; y++) expect(getCell(g.world, x, y), `tier ${tier}, ${x - X},${y - Y}`).toBe(CELL.empty);
        expect(getCell(g.world, x, Y + 1)).toBe(CELL.soil);
      }
    }
    for (const [tier, beside] of [[5, [-1, 1]], [6, [-2, -1, 1, 2]]] as const) {
      const g = cut(tier, { down: true });
      const edge = Math.max(...beside) + 1;
      for (let y = Y + 1; y <= Y + 8; y++) {
        for (const dx of beside) expect(getCell(g.world, X + dx, y), `tier ${tier}, ${dx},${y - Y}`).toBe(CELL.empty);
        for (const dx of [-edge, edge]) expect(getCell(g.world, X + dx, y), `tier ${tier}, ${dx},${y - Y}`).toBe(CELL.soil);
      }
    }
  });

  it('keeps the Saw away from the last tile over a cave beside the rig', () => {
    const g = withAugment(burner(5), 'saw', 5);
    for (let y = Y + 4; y < Y + 7; y++) setCell(g.world, X + 1, y, CELL.empty);
    const events: GameEvent[] = [];
    while (cutsIn(events).length === 0) events.push(...run(g, DT / 2, { down: true }));
    expect(cutsIn(events)).toEqual([[X - 1, Y + 2], [X + 1, Y + 2]]);
    expect(getCell(g.world, X, Y + 3)).toBe(CELL.empty);
    expect(getCell(g.world, X + 1, Y + 3)).toBe(CELL.soil);
  });

  it('lets the Saw cut to the side only from the ground, so a tunnel gets no higher with each turn', () => {
    const cut = (inAir: boolean): readonly (readonly [number, number])[] => {
      const g = withAugment(burner(5), 'saw', 5);
      for (let y = Y - 4; y < Y; y++) setCell(g.world, X, y, CELL.empty);
      if (inAir) Object.assign(g.rig, { y: Y - 2.5, grounded: false });
      const events: GameEvent[] = [];
      while (!events.some((event) => event.kind === 'augment' && event.id === 'lens')) events.push(...run(g, DT / 2, { right: true, up: inAir }));
      expect(g.rig.grounded).toBe(!inAir);
      return cutsIn(events);
    };
    expect(cut(true)).toEqual([]);
    expect(cut(false)).not.toEqual([]);
  });

  it('lets the Saw open no more of the ceiling of a chamber than it does without the lens', () => {
    const open = (hasLens: boolean): number => {
      const g = withAugment(withAugment(plainGame(), 'saw', 5), 'flip', 5);
      if (hasLens) withAugment(g, 'lens', 5);
      putInCell(g, X, CEILING - 3);
      g.rig.fuel = maxFuel(g);
      askFlip(g);
      until(g, () => g.flip.pull < 0 && g.rig.grounded);
      until(g, () => g.rig.x > X + 8, { right: true });
      expect(g.flip.pull).toBe(-1);
      return Array.from({ length: g.world.width }, (_, x) => x).filter((x) => getCell(g.world, x, CEILING - 1) === CELL.empty).length;
    };
    expect(open(false)).toBeGreaterThan(5);
    expect(open(true)).toBeLessThanOrEqual(open(false));
  });

  it('makes one cut of the Saw out of up to three', () => {
    const g = withAugment(burner(5), 'saw', 5);
    let events: GameEvent[] = [];
    while (cutsIn(events).length === 0) events = run(g, DT / 2, { down: true });
    expect(events.filter((event) => event.kind === 'augment' && event.id === 'saw')).toHaveLength(1);
    expect(cutsIn(events)).toEqual([[X - 1, Y + 2], [X + 1, Y + 2], [X - 1, Y + 3], [X + 1, Y + 3]]);
  });

  it('counts what it melts as dug, and says once which tiles that were', () => {
    const g = burner(6);
    const drill = counterFor(g, 'drill', 1);
    const events = run(g, 1).filter((event) => event.kind !== 'job');
    expect([g.stats.tilesDug, drill.count]).toEqual([AROUND.length, AROUND.length]);
    const cues = events.filter(({ kind }) => kind === 'augment' || kind === 'dug');
    expect(cues).toHaveLength(1);
    expect(cues[0]).toMatchObject({ id: 'lens', cue: { tiles: expect.arrayContaining([[X + 2, Y], [X, Y - 2]]) } });
  });

  it('rests while the rig shoots off with Short cut', () => {
    const g = withAugment(burner(6), 'cut', 6);
    for (let y = Y - 2; y <= Y; y++) for (let x = X - 2; x <= X + 2; x++) setCell(g.world, x, y, CELL.empty);
    g.rig.facing = 1;
    askCut(g);
    run(g, DT / 2);
    let steps = 0;
    while (g.rig.action.kind === 'charging') {
      expect(stateOf(g, 'lens').hot).toEqual([]);
      run(g, DT / 2);
      steps += 1;
    }
    expect(steps).toBeGreaterThan(5);
  });

  it('opens no way down near town for a rig that is almost dry', () => {
    const near = (fuel: number, y: number): readonly unknown[] => {
      const g = burner(5, X, y);
      g.rig.fuel = fuel;
      run(g, DT / 2, { down: true });
      return stateOf(g, 'lens').hot;
    };
    expect(near(TOWN_RESERVE.liters, TOWN_RESERVE.rows - 4)).toEqual([]);
    expect(near(TOWN_RESERVE.liters + 1, TOWN_RESERVE.rows - 4)).toHaveLength(3);
    expect(near(TOWN_RESERVE.liters, TOWN_RESERVE.rows + 4)).toHaveLength(3);
  });

  it('melts as much in the chamber of a boss as anywhere else', () => {
    const g = withAugment(plainGame(1, bossAt('listener')), 'lens', 6);
    const row = CEILING + 4;
    for (let y = row - 2; y <= row + 2; y++) for (let x = X - 4; x <= X + 4; x++) setCell(g.world, x, y, CELL.soil);
    putInCell(g, X, row);
    g.rig.fuel = maxFuel(g);
    run(g, DT / 2, { right: true });
    expect(stateOf(g, 'lens').hot.map(({ x, y }) => `${x - X},${y - row}`).sort()).toEqual([...AROUND, '3,0'].sort());
  });

  it('leaves the ceiling of a boss chamber to the drill, from below and from above', () => {
    const under = (boss: 'keeper' | 'understudy'): Game => {
      const g = withAugment(withAugment(plainGame(1, bossAt(boss)), 'lens', 6), 'flip', 3);
      g.rig.fuel = maxFuel(g);
      Object.assign(g.rig, { x: X - 6.5, y: CEILING + 1, vx: 0, vy: 0, grounded: false });
      g.boss.mode = 'fighting';
      askFlip(g);
      until(g, () => g.flip.pull < 0 && g.rig.grounded, {}, 4);
      run(g, DT / 2, { down: true });
      return g;
    };
    for (const boss of ['keeper', 'understudy'] as const) {
      const g = under(boss);
      expect(stateOf(g, 'lens').hot.filter(({ y }) => y === CEILING - 1)).toEqual([]);
      expect(getCell(g.world, X - 7, CEILING - 1)).toBe(CELL.soil);
    }
    // The way in is as wide as the drill.
    const above = burner(6, X, CEILING - 3);
    until(above, () => above.rig.y > CEILING, { down: true });
    const open = (g: Game): number[] => Array.from({ length: g.world.width }, (_, x) => x).filter((x) => getCell(g.world, x, CEILING - 1) === CELL.empty);
    expect(open(above)).toEqual([X]);
    // A rig that hovers in it makes it no wider.
    for (let i = 0; i < 120; i++) {
      Object.assign(above.rig, { x: X + 0.5, y: CEILING - 0.5, vy: 0, grounded: false });
      run(above, DT / 2, { right: true });
    }
    expect(open(above)).toEqual([X]);
  });

  it('comes back from a save with its hot tiles, and refuses anything else', () => {
    const hot = [{ x: 3, y: 60, heat: 0.5 }];
    expect(LENS_RULES.read({ hot })).toEqual({ hot });
    for (const wrong of [null, 7, {}, { hot: 1 }, { hot: [null] }, { hot: [{ x: 1, y: 2 }] }, { hot: [{ x: 1.5, y: 2, heat: 0 }] }, { hot: [{ x: 1, y: 2, heat: 3 }] }, { hot: [{ x: 1, y: 2, heat: NaN }] }]) {
      expect(() => LENS_RULES.read(wrong)).toThrow('hot tile');
    }
  });

  it('has all of its levels, and each melts sooner', () => {
    expect(LENS_RULES.built).toBe(3);
    expect(MELT_SECONDS[2]).toBeLessThan(MELT_SECONDS[1]);
    expect(MELT_SECONDS[3]).toBeLessThan(MELT_SECONDS[2]);
  });
});

describe('the look and the sound of the Burning lens', () => {
  const drawn = (draw: (ctx: ReturnType<typeof makeContext>) => void): readonly Call[] => {
    const ctx = makeContext(100, 100);
    draw(ctx);
    return ctx.calls;
  };
  const hotGame = (): Game => {
    const g = burner(5);
    run(g, 0.05, { right: true });
    return g;
  };

  it('is a glass on the rig that is larger at each level, and white while it burns', () => {
    const glass = (g: Game, level: ActiveLevel): Call | undefined => drawn((ctx) => LENS_LOOK.rig?.(ctx, g, level, 1)).find(({ name }) => name === 'ellipse');
    const sizes = ([1, 2, 3] as const).map((level) => Number(glass(burner(6), level)?.args[3]));
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(new Set(sizes).size).toBe(3);
    const fills = (g: Game): unknown[] => drawn((ctx) => LENS_LOOK.rig?.(ctx, g, 2, 1)).filter(({ name }) => name === 'fill').map(({ style }) => style);
    expect(fills(hotGame())).not.toEqual(fills(burner(5)));
  });

  it('shows each hot tile, with a ray to all but the one under the drill', () => {
    const g = hotGame();
    const places = (calls: readonly Call[]): unknown[] => calls.filter(({ name }) => name === 'fillRect').map(({ args: [x, y] }) => [x, y]);
    const all = [[X + 1, Y], [X + 2, Y], [X + 3, Y]];
    expect(places(drawn((ctx) => LENS_LOOK.world?.(ctx, g, 2, 1)))).toEqual(all);
    const over = (): readonly Call[] => drawn((ctx) => LENS_LOOK.overDark?.(ctx, g, 2, 1));
    expect(places(over())).toEqual(all);
    until(g, () => g.rig.action.kind === 'digging', { right: true });
    const { action } = g.rig;
    if (action.kind !== 'digging') throw new Error('the drill rests');
    expect(places(over())).not.toContainEqual([action.tx, action.ty]);
    expect(places(over()).length).toBeGreaterThan(0);
    expect(drawn((ctx) => LENS_LOOK.overDark?.(ctx, burner(5), 2, 1))).toEqual([]);
  });

  it('leaves embers at every tile that has melted', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    LENS_LOOK.cue?.(fx, burner(5), { tiles: [[X + 1, Y], [X + 2, Y]] });
    expect(new Set(burst.mock.calls.map(([x]) => Math.floor(x)))).toEqual(new Set([X + 1, X + 2]));
  });

  it('sizzles, and longer for more tiles', () => {
    const seconds = (count: number): number => {
      const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
      LENS_SOUND(sound, { tiles: Array.from({ length: count }, (_, i) => [i, Y] as const) }, burner(5));
      expect(sound.hiss).toHaveBeenCalledTimes(1);
      return Number(sound.hiss.mock.calls[0]?.[1]);
    };
    expect(seconds(4)).toBeGreaterThan(seconds(1));
    expect(seconds(1)).toBeGreaterThan(0);
  });
});
