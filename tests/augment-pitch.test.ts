import { describe, expect, it, vi } from 'vitest';
import { PITCH_SOUND } from '../src/audio/augments/pitch';
import { WORLD } from '../src/config';
import { ORES } from '../src/data/ores';
import { CEILING } from '../src/sim/arena';
import { PITCH_RULES } from '../src/sim/augments/pitch';
import { askFlip } from '../src/sim/flip';
import { gasAround, nextFind, PITCH, showsGlow } from '../src/sim/pitch';
import { loadGame, saveGame } from '../src/sim/save';
import { sightAt } from '../src/sim/sight';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { CELL, oreCell, relicCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

const [X, ROW] = [20, 300];
/** The lamp of tier 5 reaches 9 rows down, and the pointer 15. */
const DARK = ROW + 12;
const BEST = oreCell(ORES.length - 1);
const RELIC = relicCell(0);

/** The rig stands in a cell of plain ground and has seen what is around it. */
function listener(tier: number, row = ROW): Game {
  const g = withAugment(plainGame(), 'pitch', tier);
  Object.assign(g.upgrades, { tank: 5, drill: 5, hull: 5 });
  putInCell(g, X, row);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.deepestRow = row;
  g.tremorIn = 1e9;
  run(g, DT);
  return g;
}

/** For how many of these seconds the pointer shows something, and how often it sounds. */
function listen(g: Game, seconds: number): { readonly shown: number; readonly sounds: number } {
  let [shown, sounds] = [0, 0];
  for (let t = 0; t < seconds; t += DT) {
    sounds += run(g, DT).filter(({ kind }) => kind === 'pitch').length;
    if (g.pitch.left > 0) shown += DT;
  }
  return { shown, sounds };
}

const patch = (g: Game, x: number, y: number, code: number): void => { for (let i = 0; i < 9; i++) setCell(g.world, x - 1 + (i % 3), y - 1 + Math.floor(i / 3), code); };

describe('the levels of Perfect pitch', () => {
  it('are three, and each says what it gives', () => {
    expect(PITCH_RULES.built).toBe(3);
    expect(PITCH_RULES.levels).toHaveLength(3);
    expect(PITCH_RULES.levels[0]).toContain(`${PITCH.every} seconds`);
    expect(PITCH_RULES.levels[1]).toContain(`gas within ${PITCH.gasReach} tiles`);
  });

  it.each([3, 4])('show something for 3 seconds of every 20 at tier %i', (tier) => {
    const g = listener(tier);
    setCell(g.world, X, DARK, RELIC);
    expect(listen(g, 42)).toEqual({ shown: expect.closeTo(6, 0), sounds: 2 });
  });

  it.each([5, 6])('show it all the time at tier %i, after a second to find it', (tier) => {
    const g = listener(tier);
    setCell(g.world, X, DARK, RELIC);
    expect(listen(g, 42)).toEqual({ shown: expect.closeTo(41, 0), sounds: 1 });
  });

  it.each([[3, 6, 2], [4, 6, 2], [5, 41, 1], [6, 41, 1]])('show something that is dark again for just as long at tier %i', (tier, shown, sounds) => {
    const g = listener(tier);
    setCell(g.world, X, DARK, RELIC);
    g.seen[DARK * WORLD.width + X] = 1;
    expect(sightAt(g, X, DARK)).toBe('remembered');
    expect(listen(g, 42)).toEqual({ shown: expect.closeTo(shown, 0), sounds });
    expect(g.pitch.find).toEqual({ what: 'relic', x: X, y: DARK });
  });

  it('do nothing in a run without augments', () => {
    const g = listener(6);
    g.augments = null;
    g.bossesBeaten = 9;
    setCell(g.world, X, DARK, RELIC);
    setCell(g.world, X + 3, ROW, CELL.gas);
    g.pitch.wait = 4;
    expect(listen(g, 22)).toEqual({ shown: expect.closeTo(3, 0), sounds: 1 });
    expect(gasAround(g)).toEqual([]);
    expect(showsGlow(g)).toBe(false);
  });
});

describe('the pointer that is always on', () => {
  it('also points to something while good things are in sight', () => {
    const [before, after] = [listener(4), listener(5)];
    for (const g of [before, after]) {
      setCell(g.world, X + 2, ROW, BEST);
      setCell(g.world, X, DARK, CELL.echo);
      run(g, 5);
    }
    expect(nextFind(before)).toBeNull();
    expect(before.pitch.left).toBe(0);
    expect(after.pitch).toMatchObject({ find: { what: 'echo', x: X, y: DARK }, left: expect.any(Number) });
    expect(after.pitch.left).toBeGreaterThan(0);
  });

  it('stays on what it has found until something much better comes in reach', () => {
    const g = listener(5);
    setCell(g.world, X - 6, DARK + 1, BEST);
    run(g, 2);
    const first = { what: 'ore', x: X - 6, y: DARK + 1 };
    expect(g.pitch.find).toEqual(first);
    // This one is a little nearer.
    setCell(g.world, X + 5, DARK + 1, BEST);
    run(g, 3);
    expect(g.pitch.find).toEqual(first);
    patch(g, X + 5, DARK + 1, BEST);
    run(g, 1.1);
    expect(g.pitch.find?.x).toBeGreaterThan(X);
  });

  it('turns to a relic as soon as one is in reach, and always with a sound', () => {
    const g = listener(5);
    setCell(g.world, X - 4, DARK, BEST);
    expect(listen(g, 2).sounds).toBe(1);
    setCell(g.world, X + 7, DARK, RELIC);
    expect(listen(g, 1.1).sounds).toBe(1);
    expect(g.pitch.find?.what).toBe('relic');
  });

  it('has a sound at most every 20 seconds for other things', () => {
    const g = listener(5);
    const places = [X - 5, X, X + 5];
    /** Takes away what it points to, and buries something elsewhere. */
    const move = (i: number): void => places.forEach((x, at) => setCell(g.world, x, DARK, at === i ? BEST : CELL.soil));
    move(0);
    expect(listen(g, 2).sounds).toBe(1);
    move(1);
    expect(listen(g, 2)).toEqual({ shown: expect.closeTo(2, 1), sounds: 0 });
    expect(g.pitch.find?.x).toBe(X);
    run(g, 18);
    move(2);
    expect(listen(g, 2).sounds).toBe(1);
  });

  it('moves on at once when something is gone, and is off when nothing is left', () => {
    const g = listener(5);
    setCell(g.world, X - 4, DARK, RELIC);
    setCell(g.world, X + 6, DARK, RELIC);
    run(g, 2);
    expect(g.pitch.find?.x).toBe(X - 4);
    setCell(g.world, X - 4, DARK, CELL.soil);
    run(g, 2 * DT);
    expect(g.pitch.find?.x).toBe(X + 6);
    setCell(g.world, X + 6, DARK, CELL.soil);
    run(g, 2 * DT);
    expect(g.pitch).toMatchObject({ find: null, left: 0 });
  });

  it('does not point to what the lamp shows, and points to it again in the dark', () => {
    const g = listener(5);
    setCell(g.world, X, DARK, RELIC);
    run(g, 2);
    expect(g.pitch.find?.what).toBe('relic');
    putInCell(g, X, DARK - 4);
    run(g, 3 * DT);
    expect(g.pitch).toMatchObject({ find: null, left: 0 });
    putInCell(g, X, ROW);
    run(g, PITCH.calm + PITCH.retry);
    expect(g.pitch.find).toMatchObject({ what: 'relic', x: X, y: DARK });
  });

  it('sounds at once for a new relic, but not each time that the light leaves the same one', () => {
    const g = listener(5);
    setCell(g.world, X, DARK, RELIC);
    const isLit = (lit: boolean, seconds: number): number => { putInCell(g, X, lit ? DARK - 4 : ROW); return listen(g, seconds).sounds; };
    expect(isLit(false, 2)).toBe(1);
    for (let i = 0; i < 2; i++) {
      expect(isLit(true, 0.5)).toBe(0);
      expect(isLit(false, PITCH.calm + 1)).toBe(0);
      expect(g.pitch.find).toMatchObject({ what: 'relic', x: X, y: DARK });
    }
    setCell(g.world, X, DARK, CELL.soil);
    setCell(g.world, X, ROW - 13, RELIC);
    expect(isLit(false, 2)).toBe(1);
    // After 20 seconds, the old one has its sound again too.
    setCell(g.world, X, ROW - 13, CELL.soil);
    expect(isLit(false, PITCH.every)).toBe(0);
    setCell(g.world, X, DARK, RELIC);
    expect(isLit(false, 2)).toBe(1);
  });

  describe('in known tunnels', () => {
    /** How often it turns while the one good ore nearby is somewhere else every second. */
    const turns = (isSeen: boolean, seconds: number): number => {
      const g = listener(5);
      if (isSeen) g.seen.fill(1);
      let [count, last] = [0, ''];
      for (let i = 0; i < seconds; i++) {
        for (const at of [0, 1, 2]) setCell(g.world, X - 5 + 5 * at, DARK, at === i % 3 ? BEST : CELL.soil);
        for (let t = 0; t < 1; t += DT) {
          run(g, DT);
          const now = g.pitch.left > 0 && g.pitch.find ? `${g.pitch.find.x},${g.pitch.find.y}` : '';
          if (now && now !== last) count++;
          last = now;
        }
      }
      return count;
    };

    it('turns to what the driver has seen only every 6 seconds, and to new things at once', () => {
      expect(turns(false, 60)).toBeGreaterThan(50);
      expect(turns(true, 60)).toBeGreaterThanOrEqual(8);
      expect(turns(true, 60)).toBeLessThanOrEqual(10);
    });

    it('still turns to something new right after something that the driver has seen', () => {
      const g = listener(5);
      g.seen.fill(1);
      setCell(g.world, X - 5, DARK, BEST);
      run(g, 2);
      expect(g.pitch.find).toMatchObject({ x: X - 5 });
      // The next one is as good, and the driver has seen it too.
      setCell(g.world, X - 5, DARK, CELL.soil);
      setCell(g.world, X + 5, DARK, BEST);
      run(g, 2);
      expect(g.pitch).toMatchObject({ find: null, left: 0 });
      g.seen[DARK * WORLD.width + X + 5] = 0;
      run(g, 1.1);
      expect(g.pitch.find).toMatchObject({ x: X + 5 });
    });

    it('stays on something seen for as long as that is dark and in reach', () => {
      const g = listener(5);
      g.seen.fill(1);
      setCell(g.world, X, DARK, RELIC);
      run(g, 2);
      for (let t = 0; t < 2 * PITCH.calm; t += DT) {
        run(g, DT);
        expect(g.pitch.find, `${t} s`).toMatchObject({ x: X, y: DARK });
        expect(g.pitch.left, `${t} s`).toBeGreaterThan(0);
      }
    });
  });

  it('does not wait out the 20 seconds of an earlier level', () => {
    const g = listener(5);
    g.pitch.wait = 19;
    setCell(g.world, X, DARK, RELIC);
    run(g, 1.1);
    expect(g.pitch.left).toBeGreaterThan(0);
  });

  it('is the same after a reload', () => {
    const g = listener(5);
    setCell(g.world, X, DARK, RELIC);
    setCell(g.world, X, ROW + 2, CELL.gas);
    run(g, 2);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    run(g, DT);
    const store = makeStore();
    saveGame(store, g);
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
    expect(loaded.game.pitch).toEqual(g.pitch);
    expect(loaded.game.augments).toEqual(g.augments);
    expect(g.augments?.states.pitch).toEqual({ quiet: expect.closeTo(19, 0), calm: expect.closeTo(5, 0), gas: { x: X, y: ROW + 2 } });
  });
});

describe('the warning of gas', () => {
  const near = (g: Game): readonly string[] => gasAround(g).map(({ x, y, isNext }) => `${x - X},${y - ROW}${isNext ? ' next' : ''}`);

  it('is there from tier 5 for all gas within 5 tiles, also in the light', () => {
    for (const [tier, marks] of [[3, []], [4, []], [5, ['3,-3', '-4,0']], [6, ['3,-3', '-4,0']]] as const) {
      const g = listener(tier);
      for (const [dx, dy] of [[3, -3], [-4, 0], [6, 0], [4, 4]] as const) setCell(g.world, X + dx, ROW + dy, CELL.gas);
      expect(near(g), `tier ${tier}`).toEqual(marks);
    }
  });

  it('is not there in a fight, in the chamber or over it, or in town', () => {
    const at = (y: number): Game => {
      const g = listener(6);
      g.rig.y = y;
      for (let row = 0; row < g.world.soilRows; row++) setCell(g.world, X, row, CELL.gas);
      return g;
    };
    expect(near(at(2.5))).not.toEqual([]);
    expect(near(at(-0.4))).toEqual([]);
    expect(near(at(CEILING - 2))).not.toEqual([]);
    for (const y of [CEILING - 2, CEILING + 2]) {
      const fighting = at(y);
      fighting.boss.mode = 'fighting';
      expect(near(fighting)).toEqual([]);
    }
  });

  it('shows which gas is right beside a rig that stands', () => {
    for (const [dx, dy, isNext] of [[0, 1, true], [-1, 0, true], [1, 0, true], [1, 1, false], [0, 2, false], [0, -1, false]] as const) {
      const g = listener(5);
      setCell(g.world, X + dx, ROW + dy, CELL.gas);
      expect(near(g)).toEqual([`${dx},${dy}${isNext ? ' next' : ''}`]);
    }
  });

  it('shows which gas is among the next 4 tiles of the drill', () => {
    const digging = (dx: number, dy: number, input: { readonly down: true } | { readonly right: true }): readonly string[] => {
      const g = listener(5);
      setCell(g.world, X + dx, ROW + dy, CELL.gas);
      until(g, () => g.rig.action.kind === 'digging', input);
      return near(g);
    };
    expect(digging(0, 4, { down: true })).toEqual(['0,4 next']);
    expect(digging(0, 5, { down: true })).toEqual(['0,5']);
    expect(digging(4, 0, { right: true })).toEqual(['4,0 next']);
    expect(digging(0, 1, { right: true })).toEqual(['0,1']);
  });

  it('knows that the drill goes up in a turn', () => {
    const g = withAugment(listener(5), 'flip', 6);
    for (const dy of [-3, 1]) setCell(g.world, X, ROW + dy, CELL.gas);
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    expect(near(g)).toEqual(['0,-3 next', '0,1']);
  });

  it('sounds once for each gas on the way of the drill, and only while it digs', () => {
    const heard = (g: Game): number => g.events.filter((event) => event.kind === 'augment' && event.id === 'pitch').length;
    for (const [tier, once] of [[4, 0], [5, 1]] as const) {
      const g = listener(tier);
      setCell(g.world, X, ROW + 3, CELL.gas);
      setCell(g.world, X + 1, ROW, CELL.gas);
      expect(run(g, 1).filter(({ kind }) => kind === 'augment')).toEqual([]);
      until(g, () => g.rig.y > ROW + 2, { down: true });
      expect(heard(g), `tier ${tier}`).toBe(once);
      setCell(g.world, X, ROW + 3, CELL.soil);
      setCell(g.world, X, ROW + 5, CELL.gas);
      until(g, () => g.rig.y > ROW + 4, { down: true });
      expect(heard(g), `tier ${tier}`).toBe(2 * once);
    }
  });

  it('has a sound of its own', () => {
    const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
    PITCH_SOUND(sound, 'gas', listener(5));
    expect(sound.hiss).toHaveBeenCalledTimes(1);
    expect(sound.tone).toHaveBeenCalledTimes(2);
  });
});

it('Perfect pitch remembers nothing that could not be so', () => {
  for (const state of [{ quiet: 0, calm: 0, gas: null }, { quiet: PITCH.every, calm: PITCH.calm, gas: { x: 3, y: 7 } }]) expect(PITCH_RULES.read(state)).toEqual(state);
  // Saves from before it was calm in known tunnels do not have that time.
  expect(PITCH_RULES.read({ quiet: 3, gas: null })).toEqual({ quiet: 3, calm: 0, gas: null });
  for (const damaged of [null, {}, { quiet: 0 }, { quiet: -1, gas: null }, { quiet: PITCH.every + 1, gas: null }, { quiet: 0, calm: -1, gas: null }, { quiet: 0, calm: PITCH.calm + 1, gas: null }, { quiet: 0, calm: null, gas: null }, { quiet: 0, gas: { x: 3 } }, { quiet: 0, gas: { x: 0.5, y: 7 } }]) expect(() => PITCH_RULES.read(damaged), JSON.stringify(damaged)).toThrow();
});
