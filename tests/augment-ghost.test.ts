import { describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { GHOST_SOUND } from '../src/audio/augments/ghost';
import { BOSS_KINDS } from '../src/data/bosses';
import { CEILING } from '../src/sim/arena';
import { GHOST_RULES, GHOST_SECONDS, type GhostCue, type Haunt } from '../src/sim/augments/ghost';
import { stateOf } from '../src/sim/augments/level';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { useItem } from '../src/sim/game';
import { LISTENER } from '../src/sim/listener';
import { isInGround } from '../src/sim/rig';
import { loadGame, SAVE_KEY, serialize } from '../src/sim/save';
import { baySize, damageRig, hitRig, maxFuel, maxHull, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { getCell, isSolid, openWay, setCell } from '../src/sim/world';
import { bossAt, counterFor, DT, listenerOf, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

const [X, Y] = [20, 60];

/** A rig in a hole of its own, with a large tank and a drill that cuts no rock. */
function ghost(tier: number, x = X, y = Y, bossNumber = 0): Game {
  const g = withAugment(plainGame(1, bossNumber), 'ghost', tier);
  putInCell(g, x, y);
  Object.assign(g.upgrades, { hull: 5, tank: 5 });
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), fallFrom: g.rig.y });
  return g;
}

/** The same at the end of an open shaft. */
function inShaft(tier: number): Game {
  const g = ghost(tier);
  for (let y = 0; y < Y; y++) setCell(g.world, X, y, CELL.empty);
  return g;
}

const hauntOf = (g: Game): Haunt | null => stateOf(g, 'ghost').now;
const cuesOf = (events: readonly GameEvent[]): readonly GhostCue[] => events.flatMap((event) => (event.kind === 'augment' && event.id === 'ghost' ? [event.cue] : []));

function hit(g: Game): Game {
  damageRig(g, 1, 'gas');
  expect(hauntOf(g)).not.toBeNull();
  return g;
}

/** Waits until the rig is solid again, and says how long that took. */
const wait = (g: Game, input: Partial<Controls> = {}): number => until(g, () => hauntOf(g) === null, input, 10);

/** Whether the rig is in ground that only this augment lets it into. */
function isInside({ rig, world }: Game): boolean {
  return [-1, 1].some((sx) => [-1, 1].some((sy) => isSolid(world, Math.floor(rig.x + sx * (RIG.halfWidth - 0.01)), Math.floor(rig.y + sy * (RIG.halfHeight - 0.01)))));
}

const hasWayHome = (g: Game): boolean =>
  openWay(g.world, Math.floor(g.rig.x), Math.floor(g.rig.y), (x, y) => g.outposts.some((o) => o.x === x && o.row === y)) !== null;

function reloaded(g: Game): Game {
  const store = makeStore();
  store.setItem(SAVE_KEY, serialize(g));
  const loaded = loadGame(store);
  if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
  return loaded.game;
}

/** The fight with the Listener, whose chamber is full of loose ground. The rig stands in this row, in a hole of its own. */
function inFight(row: number, tier = 6): Game {
  const g = ghost(tier, 15, row, bossAt('listener'));
  g.world.cells.fill(CELL.loose, CEILING * WORLD.width);
  putInCell(g, 15, row);
  g.deepestRow = WORLD.soilRows;
  g.radioLog.push('d470', 'wake', 'half');
  run(g, 2 * DT);
  expect(g.boss.mode).toBe('fighting');
  listenerOf(g).act = { kind: 'roam', left: 1e6 };
  return g;
}

describe('Ghost', () => {
  it.each([[3, 2], [4, 2], [5, 3], [6, 5], [7, 5]])('lets the rig pass after a hit: at tier %i for %i seconds', (tier, seconds) => {
    expect(wait(hit(ghost(tier)))).toBeCloseTo(seconds, 1);
  });

  it('does nothing before tier 3', () => {
    const g = ghost(2);
    damageRig(g, 1, 'gas');
    expect(hauntOf(g)).toBeNull();
  });

  it('starts anew with the next hit', () => {
    const g = hit(ghost(3));
    run(g, 1);
    hit(g);
    expect(hauntOf(g)?.left).toBe(GHOST_SECONDS[1]);
    expect(wait(g)).toBeCloseTo(2, 1);
  });

  it('takes the rig through soil without a dig', () => {
    const g = hit(ghost(3));
    const before = g.world.cells.slice();
    const { y } = g.rig;
    run(g, 1, { left: true });
    expect(g.rig.x).toBeLessThan(X - 3);
    expect(g.rig.y).toBeCloseTo(y, 5);
    expect([g.rig.action.kind, g.stats.tilesDug, isInside(g)]).toEqual(['free', 0, true]);
    expect(g.world.cells).toEqual(before);
  });

  it('takes it through every rock from tier 5 on', () => {
    const through = (tier: number): number => {
      const g = hit(ghost(tier));
      g.upgrades.drill = 0;
      setCell(g.world, X - 2, Y, rockCell(3));
      run(g, 1, { left: true });
      return g.rig.x;
    };
    expect(through(3)).toBeCloseTo(X - 1 + RIG.halfWidth, 2);
    expect(through(5)).toBeLessThan(X - 3);
  });

  it.each([['magma', CELL.magma], ['gas', CELL.gas]])('stops at %s, and only the drill opens it', (_, code) => {
    const g = hit(ghost(6));
    setCell(g.world, X - 2, Y, code);
    until(g, () => g.rig.action.kind === 'digging', { left: true });
    expect(g.rig.action).toMatchObject({ tx: X - 2, ty: Y });
    expect(g.rig.x).toBeCloseTo(X - 1 + RIG.halfWidth, 1);
  });

  it('stops at a foundation and at the edge of the map', () => {
    const g = hit(ghost(6, 3));
    run(g, 2, { left: true });
    expect(g.rig.x).toBeCloseTo(RIG.halfWidth, 2);
    const other = hit(ghost(6));
    setCell(other.world, X - 2, Y, CELL.foundation);
    run(other, 1, { left: true });
    expect(other.rig.x).toBeCloseTo(X - 1 + RIG.halfWidth, 2);
  });

  describe('and falls', () => {
    it('does not come from a hard landing', () => {
      const g = ghost(6);
      damageRig(g, 1, 'fall');
      expect([hauntOf(g), cuesOf(g.events)]).toEqual([null, []]);
    });

    it('stands on the ground, until the driver holds Down and it sinks', () => {
      const g = hit(ghost(3));
      const { y } = g.rig;
      run(g, 0.5);
      expect(g.rig.y).toBeCloseTo(y, 5);
      run(g, 0.5, { down: true });
      expect(g.rig.y).toBeGreaterThan(y + 1);
      const { y: deeper } = g.rig;
      run(g, 0.3);
      // It stops at the next tile.
      expect(g.rig.y - deeper).toBeLessThan(1.01);
      expect(g.rig.grounded).toBe(true);
    });

    it('sinks slowly enough for a soft end', () => {
      const g = hit(ghost(6));
      const { hull } = g.rig;
      let fastest = 0;
      until(g, () => { fastest = Math.max(fastest, g.rig.vy); return hauntOf(g) === null; }, { down: true });
      run(g, 1);
      expect(fastest).toBeLessThan(RIG.safeLanding - 1);
      expect(g.rig.hull).toBe(hull);
      expect(g.rig.y).toBeGreaterThan(Y + 20);
    });
  });

  describe('when the time ends in the ground', () => {
    it('gives the rig a hole to stand in', () => {
      const g = hit(ghost(3));
      wait(g, { left: true });
      expect([isInside(g), isInGround(g, g.rig.x, g.rig.y)]).toEqual([false, false]);
      const end = cuesOf(g.events).at(-1);
      if (end?.kind !== 'ends') throw new Error('it did not end');
      expect(end.tiles.length).toBeGreaterThan(0);
      for (const [x, y] of end.tiles) expect(getCell(g.world, x, y)).toBe(CELL.empty);
      // There was no open way home before, so none is owed.
      expect(end.hasOpenedWay).toBe(false);
      expect(hasWayHome(g)).toBe(false);
    });

    it('opens a way home if there was one before, and goes around ore', () => {
      const g = hit(inShaft(3));
      setCell(g.world, X - 2, Y, oreCell(0));
      wait(g, { left: true });
      expect(cuesOf(g.events).at(-1)).toMatchObject({ kind: 'ends', hasOpenedWay: true });
      expect([hasWayHome(g), getCell(g.world, X - 2, Y), g.cargo[0] ?? 0]).toEqual([true, oreCell(0), 0]);
    });

    it('opens no way if the rig still has one', () => {
      const g = hit(inShaft(3));
      run(g, 0.5, { left: true });
      Object.assign(g.rig, { x: X + 0.5, vx: 0 });
      wait(g);
      expect(cuesOf(g.events).at(-1)).toEqual({ kind: 'ends', tiles: [], hasOpenedWay: false });
    });

    it('opens rock that is too hard for the drill only if there is no other way, and it counts for nothing', () => {
      const g = hit(inShaft(5));
      g.upgrades.drill = 0;
      const drill = counterFor(g, 'drill', 6);
      const ring: (readonly [number, number])[] = [];
      for (let y = Y - 6; y <= Y + 4; y++) for (let x = X - 14; x <= X - 2; x++) if (y === Y - 6 || y === Y + 4 || x === X - 14 || x === X - 2) ring.push([x, y]);
      for (const [x, y] of ring) setCell(g.world, x, y, rockCell(3));
      run(g, 1, { left: true });
      wait(g);
      expect(g.rig.x).toBeLessThan(X - 3);
      expect(hasWayHome(g)).toBe(true);
      expect(ring.filter(([x, y]) => getCell(g.world, x, y) === CELL.empty)).toHaveLength(1);
      expect(drill.count).toBe(0);
    });

    it('opens the way to an outpost if that is closer than the surface', () => {
      const g = ghost(3);
      g.outposts.push({ x: X, row: Y });
      hit(g);
      wait(g, { left: true });
      expect([hasWayHome(g), getCell(g.world, X - 1, Y), getCell(g.world, X, Y - 1)]).toEqual([true, CELL.empty, CELL.soil]);
    });

    it('lets a dig end first', () => {
      const g = hit(ghost(3));
      g.upgrades.drill = 2;
      setCell(g.world, X - 1, Y, rockCell(0));
      until(g, () => g.rig.action.kind === 'digging', { left: true });
      Object.assign(hauntOf(g) ?? {}, { left: 0.05 });
      run(g, 0.2, { left: true });
      expect([g.rig.action.kind, hauntOf(g)?.left]).toEqual(['digging', 0]);
      until(g, () => g.rig.action.kind === 'free');
      run(g, DT);
      expect([hauntOf(g), Math.floor(g.rig.x), isInside(g)]).toEqual([null, X - 1, false]);
    });

    it('lets a Short cut end first', () => {
      const g = hit(withAugment(ghost(3), 'cut', 3));
      askCut(g);
      until(g, () => g.rig.action.kind === 'charging', { left: true });
      Object.assign(hauntOf(g) ?? {}, { left: DT / 2 });
      run(g, 2 * DT);
      expect([g.rig.action.kind, hauntOf(g)?.left]).toEqual(['charging', 0]);
      until(g, () => g.rig.action.kind === 'free');
      run(g, DT);
      expect([hauntOf(g), g.rig.x < X - 1, isInside(g)]).toEqual([null, true, false]);
    });
  });

  it('opens the cell of an outpost that the driver builds in the ground', () => {
    const g = hit(inShaft(6));
    g.items.outpost = 1;
    run(g, 0.5, { left: true });
    run(g, 0.3);
    expect(isInside(g)).toBe(true);
    useItem(g, 'outpost');
    const [outpost] = g.outposts;
    if (!outpost) throw new Error('it was not built');
    expect(outpost.x).toBeLessThan(X);
    run(g, DT);
    expect(getCell(g.world, outpost.x, outpost.row)).toBe(CELL.empty);
  });

  describe('after a reload', () => {
    it('goes on in the ground where it was', () => {
      const g = hit(ghost(3));
      run(g, 0.8, { left: true });
      expect(isInside(g)).toBe(true);
      const again = reloaded(g);
      expect([again.rig.x, again.rig.y, hauntOf(again)]).toEqual([g.rig.x, g.rig.y, hauntOf(g)]);
      wait(again, { left: true });
      expect([isInside(again), again.rig.x < g.rig.x]).toEqual([false, true]);
    });

    it('goes on with a dig that began in the ground, also when the time has run out', () => {
      const g = hit(ghost(3));
      g.upgrades.drill = 2;
      setCell(g.world, X - 4, Y, rockCell(0));
      until(g, () => g.rig.action.kind === 'digging', { left: true });
      expect([g.rig.action, isInside(g)]).toEqual([expect.objectContaining({ tx: X - 4 }), true]);
      Object.assign(hauntOf(g) ?? {}, { left: 0.05 });
      // By then it has left the ground where the dig began, and a save asks for that place.
      until(g, () => g.rig.x + RIG.halfWidth < X - 3.01);
      expect([g.rig.action.kind, hauntOf(g)?.left]).toEqual(['digging', 0]);
      const again = reloaded(g);
      expect([again.rig.x, again.rig.y, again.rig.action]).toEqual([g.rig.x, g.rig.y, g.rig.action]);
    });

    it('goes on upside down', () => {
      const g = withAugment(ghost(3), 'flip', 3);
      askFlip(g);
      until(g, () => g.flip.pull < 0 && g.rig.grounded);
      hit(g);
      const { y } = g.rig;
      run(g, 0.3);
      expect(g.rig.y).toBeCloseTo(y, 5);
      // Down is up now.
      run(g, 0.6, { down: true });
      expect(g.rig.y).toBeLessThan(y - 1);
      expect(isInside(g)).toBe(true);
      const again = reloaded(g);
      expect([again.rig.x, again.rig.y, again.flip.pull]).toEqual([g.rig.x, g.rig.y, -1]);
    });

    it('starts anew if the save is damaged', () => {
      const now: Haunt = { left: 1, x: X, y: Y, holds: 1, hadWay: true };
      expect(GHOST_RULES.read({ now })).toEqual({ now });
      expect(GHOST_RULES.read({ now: null })).toEqual({ now: null });
      expect(GHOST_RULES.read({ now: { ...now, left: 99 } })).toEqual({ now: { ...now, left: GHOST_SECONDS[3] } });
      for (const bad of [null, {}, { now: 1 }, { now: { ...now, left: '1' } }, { now: { ...now, holds: 2 } }, { now: { ...now, hadWay: 1 } }]) {
        expect(() => GHOST_RULES.read(bad), JSON.stringify(bad)).toThrow();
      }
    });
  });

  describe('and what is worth something on the way', () => {
    const buried = (tier: number): Game => {
      const g = hit(ghost(tier));
      [oreCell(0), relicCell(0), CELL.echo].forEach((code, i) => setCell(g.world, X - 2 - i, Y, code));
      return g;
    };
    const left = (g: Game): readonly number[] => [2, 3, 4].map((dx) => getCell(g.world, X - dx, Y));

    it('stays where it is at tier 5', () => {
      const g = buried(5);
      run(g, 1.5, { left: true });
      expect(g.rig.x).toBeLessThan(X - 5);
      expect([left(g), g.cargo[0] ?? 0, g.echoes]).toEqual([[oreCell(0), relicCell(0), CELL.echo], 0, 0]);
    });

    it('comes along at tier 6, and the soil stays', () => {
      const g = buried(6);
      run(g, 1.5, { left: true });
      expect([left(g), g.cargo[0], g.relics[0]]).toEqual([[CELL.empty, CELL.empty, CELL.empty], 1, 1]);
      expect(g.echoes).toBeGreaterThan(0);
      expect(getCell(g.world, X - 1, Y)).toBe(CELL.soil);
    });

    it('leaves the ore if the bay is full', () => {
      const g = buried(6);
      g.cargo[1] = baySize(g);
      run(g, 1.5, { left: true });
      expect([left(g), g.relics[0]]).toEqual([[oreCell(0), CELL.empty, CELL.empty], 1]);
    });
  });

  describe('with a boss', () => {
    it('lasts as long in the chamber of the Listener as anywhere else, also for a rig that sinks into it', () => {
      for (const [tier, level] of [[3, 1], [5, 2], [6, 3]] as const) {
        const g = inFight(CEILING + 7, tier);
        expect(hitRig(g, 'listener', 1, 0, 0)).toBe(true);
        expect(hauntOf(g)?.left, `tier ${tier}`).toBe(GHOST_SECONDS[level]);
      }
      const above = hit(ghost(6, 15, CEILING - 2));
      const seconds = until(above, () => above.rig.y > CEILING + 1, { down: true });
      expect(hauntOf(above)?.left).toBeCloseTo(GHOST_SECONDS[3] - seconds, 1);
    });

    it('does not let the rig out of the chamber', () => {
      const g = hit(inFight(CEILING + 5));
      let top = Infinity;
      until(g, () => { top = Math.min(top, g.rig.y); return hauntOf(g) === null; }, { up: true });
      // It gets up to the ceiling, and no farther.
      expect(top).toBeCloseTo(CEILING + RIG.halfHeight, 1);
      expect(top).toBeGreaterThan(CEILING + RIG.halfHeight - 0.01);
    });

    it('opens no second way out of the chamber at the end', () => {
      const g = inFight(CEILING + 6);
      for (let y = 0; y <= CEILING + 6; y++) setCell(g.world, 30, y, CELL.empty);
      for (let x = 15; x <= 30; x++) setCell(g.world, x, CEILING + 6, CELL.empty);
      // This old tunnel is closer to the ceiling than the rig is to its shaft.
      for (let x = 0; x <= 30; x++) setCell(g.world, x, CEILING - 2, CELL.empty);
      const above = (): readonly number[] => [...g.world.cells.subarray(0, CEILING * WORLD.width)];
      const before = above();
      wait(hit(g), { left: true, up: true });
      expect(cuesOf(g.events).at(-1)).toMatchObject({ kind: 'ends', hasOpenedWay: true });
      expect([g.boss.mode, Math.floor(g.rig.y), hasWayHome(g)]).toEqual(['fighting', CEILING, true]);
      expect(above()).toEqual(before);
    });

    it('opens the ceiling for a rig that sank in from above, because it has no other way out', () => {
      const g = ghost(6, 15, CEILING - 3, bossAt('keeper'));
      for (let y = 0; y < CEILING - 3; y++) setCell(g.world, 15, y, CELL.empty);
      wait(hit(g), { down: true });
      expect([g.boss.mode, g.rig.y > CEILING, hasWayHome(g)]).toEqual(['fighting', true, true]);
      expect(cuesOf(g.events).at(-1)).toMatchObject({ kind: 'ends', hasOpenedWay: true });
    });

    it('does not hide the rig: in the ground, the Listener hits it as anywhere', () => {
      const g = hit(inFight(CEILING + 8));
      run(g, 0.4, { left: true });
      expect(isInside(g)).toBe(true);
      g.rig.mercy = 0;
      const floor = CEILING + 9;
      listenerOf(g).act = {
        kind: 'burst', left: LISTENER.burstSeconds, stuck: false, blind: false,
        spot: { side: 'below', column: Math.floor(g.rig.x), floor, top: floor - LISTENER.rows },
      };
      expect(run(g, 0.05)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'hurt', cause: 'listener' })]));
    });

    it('does nothing in a chamber without ground, or above one during a fight', () => {
      const works = BOSS_KINDS.filter((kind) => {
        const g = ghost(6, 15, CEILING + 7, bossAt(kind));
        damageRig(g, 1, 'gas');
        return hauntOf(g) !== null;
      });
      expect(works).toEqual(['listener']);
      const above = ghost(6, 15, CEILING - 2);
      above.boss.mode = 'fighting';
      damageRig(above, 1, 'gas');
      expect([hauntOf(above), cuesOf(above.events)]).toEqual([null, []]);
    });
  });

  it('does nothing in town', () => {
    const g = withAugment(plainGame(), 'ghost', 6);
    damageRig(g, 1, 'gas');
    expect(hauntOf(g)).toBeNull();
  });

  it('is over with the run', () => {
    const g = hit(ghost(3));
    run(g, 0.5, { left: true });
    const isStopped = (): boolean => isInGround(g, g.rig.x - 3, g.rig.y);
    expect(isStopped()).toBe(false);
    damageRig(g, 1e6, 'gas');
    expect([g.status.kind, isStopped()]).toEqual(['wrecked', true]);
  });

  it('says when it begins and when it ends, each with a sound', () => {
    const g = hit(ghost(3));
    wait(g);
    expect(cuesOf(g.events)).toEqual([{ kind: 'begins' }, { kind: 'ends', tiles: [], hasOpenedWay: false }]);
    const play = (cue: GhostCue): string => {
      const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
      GHOST_SOUND(sound, cue, g);
      return JSON.stringify([sound.tone.mock.calls, sound.hiss.mock.calls]);
    };
    const sounds = [play({ kind: 'begins' }), play({ kind: 'ends', tiles: [], hasOpenedWay: false }), play({ kind: 'ends', tiles: [[X, Y]], hasOpenedWay: false })];
    expect(sounds).not.toContain('[[],[]]');
    expect(new Set(sounds).size).toBe(3);
  });

  it('has all of its levels', () => {
    expect(GHOST_RULES.built).toBe(3);
  });
});
