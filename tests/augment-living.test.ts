import { describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { LIVING_SOUND } from '../src/audio/augments/living';
import { CEILING } from '../src/sim/arena';
import { isSmall, LEFT_OVER, LIVING_RULES, type LivingCue } from '../src/sim/augments/living';
import { fuelHome } from '../src/sim/home';
import { loadGame, SAVE_KEY, serialize } from '../src/sim/save';
import { baySize, damageRig, maxFuel, maxHull, wreck, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { layFoundations, setCell } from '../src/sim/world';
import { bossAt, comeHome, DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

const [X, Y] = [20, 60];

/** A rig that is on a trip, far from town. */
function grower(tier: number, y = Y): Game {
  const g = withAugment(plainGame(), 'living', tier);
  putInCell(g, X, y);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), fallFrom: g.rig.y });
  run(g, 2 * DT);
  expect(g.trip.away).toBe(true);
  return g;
}

/** Digs up ore under the rig, and gives back every event. */
function mine(g: Game): GameEvent[] {
  const ty = Math.floor(g.rig.y) + 1;
  setCell(g.world, X, ty, oreCell(0));
  const { tilesDug } = g.stats;
  until(g, () => g.stats.tilesDug > tilesDug, { down: true });
  return g.events.splice(0);
}

const cuesOf = (events: readonly GameEvent[]): readonly LivingCue[] => events.flatMap((event) => (event.kind === 'augment' && event.id === 'living' ? [event.cue] : []));

describe('Living hull', () => {
  it.each([[3, 1], [4, 1], [5, 3], [6, 3]])('repairs the hull with each ore: at tier %i by %i', (tier, hull) => {
    const g = grower(tier);
    g.rig.hull = 10;
    expect(cuesOf(mine(g))).toEqual([{ kind: 'healed', hull }]);
    expect(g.rig.hull).toBe(10 + hull);
    mine(g);
    expect(g.rig.hull).toBe(10 + 2 * hull);
  });

  it('repairs nothing before tier 3, and nothing with ground that is not ore', () => {
    const weak = grower(2);
    weak.rig.hull = 10;
    mine(weak);
    expect(weak.rig.hull).toBe(10);
    const g = grower(6);
    g.rig.hull = 10;
    until(g, () => g.stats.tilesDug > 0, { down: true });
    expect(g.rig.hull).toBe(10);
  });

  it('stops at a full hull, and says nothing then', () => {
    const g = grower(5);
    g.rig.hull = maxHull(g) - 0.5;
    expect(cuesOf(mine(g))).toEqual([{ kind: 'healed', hull: 0.5 }]);
    expect(g.rig.hull).toBe(maxHull(g));
    expect(cuesOf(mine(g))).toEqual([]);
    expect(g.rig.hull).toBe(maxHull(g));
  });

  it('gets nothing from ore that does not fit into the bay', () => {
    const g = grower(5);
    g.rig.hull = 10;
    g.cargo[1] = baySize(g);
    expect(cuesOf(mine(g))).toEqual([]);
    expect(g.rig.hull).toBe(10);
  });

  it('says it once for all of the ore that a blast brings', () => {
    const g = withAugment(grower(6), 'burst', 6);
    g.rig.hull = 100;
    for (const x of [X - 2, X + 1, X + 3]) setCell(g.world, x, Y, oreCell(0));
    damageRig(g, 1, 'gas');
    expect([g.cargo[0], cuesOf(g.events)]).toEqual([3, [{ kind: 'healed', hull: 9 }]]);
  });

  describe('at tier 6', () => {
    it('lets a smaller rig escape when the hull is gone, with all of the ore', () => {
      const g = grower(6);
      g.cargo[0] = 5;
      const { fuel } = g.rig;
      damageRig(g, 1e6, 'magma');
      expect([g.status.kind, isSmall(g), g.cargo[0]]).toEqual(['active', true, 5]);
      expect([g.rig.hull, g.rig.fuel]).toEqual([maxHull(g) * LEFT_OVER, fuel]);
      expect(cuesOf(g.events)).toEqual([{ kind: 'escaped', x: g.rig.x, y: g.rig.y }]);
    });

    it('does that when the fuel is gone too, and the hull stays as it is if there is more of it', () => {
      const g = grower(6);
      const { hull } = g.rig;
      g.rig.fuel = 1e-6;
      run(g, DT);
      expect([g.status.kind, isSmall(g), g.rig.hull]).toEqual(['active', true, hull]);
      expect(g.rig.fuel).toBe(maxFuel(g) * LEFT_OVER);
    });

    it('has enough fuel then to get home from the bottom with a full bay, if the tank is as good as the hull', () => {
      const g = grower(6, WORLD.soilRows - 2);
      Object.assign(g.upgrades, { tank: 5, engine: 2, bay: 5 });
      for (let y = 0; y < WORLD.soilRows - 1; y++) setCell(g.world, X, y, CELL.empty);
      g.cargo[7] = baySize(g);
      g.rig.fuel = 1e-6;
      run(g, DT);
      expect(g.status.kind).toBe('active');
      expect(g.rig.fuel).toBeGreaterThan(fuelHome(g));
    });

    it('does it once in each trip, and has its old size again in town', () => {
      const g = grower(6);
      damageRig(g, 1e6, 'magma');
      g.events.length = 0;
      const events = [...comeHome(g), ...run(g, 2 * DT)];
      expect(cuesOf(events)).toEqual([{ kind: 'grown' }]);
      expect(isSmall(g)).toBe(false);
      putInCell(g, X, Y);
      g.rig.fallFrom = g.rig.y;
      run(g, 2 * DT);
      damageRig(g, 1e6, 'magma');
      expect([g.status.kind, isSmall(g)]).toEqual(['active', true]);
      damageRig(g, 1e6, 'magma');
      expect(g.status).toEqual({ kind: 'wrecked', cause: 'magma' });
    });

    it('does it up to the last landing of the trip, also one in town', () => {
      const g = grower(6);
      Object.assign(g.rig, { x: X + 0.5, y: -10, fallFrom: -10, vy: 0, hull: 1, grounded: false });
      const events = run(g, 4);
      expect([g.status.kind, g.trip.away, g.rig.hull]).toEqual(['active', false, maxHull(g) * LEFT_OVER]);
      expect(cuesOf(events).map(({ kind }) => kind)).toEqual(['escaped', 'grown']);
    });

    it.each(['choir', 'understudy'] as const)('does it in a slam onto ground in town that holds too, in the run against the %s, which lends the slam', (boss) => {
      const g = withAugment(plainGame(1, bossAt(boss)), 'living', 6);
      layFoundations(g.world);
      putInCell(g, X, Y);
      run(g, 2 * DT);
      Object.assign(g.rig, { x: WORLD.spawnX, y: -14, fallFrom: -14, vy: 0, hull: 1, grounded: false });
      run(g, 0.1);
      const events = run(g, 3, { down: true });
      expect(events.some(({ kind }) => kind === 'slamReady')).toBe(true);
      expect([g.status.kind, g.trip.away, g.rig.hull]).toEqual(['active', false, maxHull(g) * LEFT_OVER]);
      expect(cuesOf(events).map(({ kind }) => kind)).toEqual(['escaped', 'grown']);
    });

    it('does it in the chamber of a boss too, and the fight goes on', () => {
      const g = grower(6);
      putInCell(g, X, CEILING + 5);
      g.boss.mode = 'fighting';
      damageRig(g, 1e6, 'keeper');
      expect([g.status.kind, isSmall(g), g.boss.mode]).toEqual(['active', true, 'fighting']);
      damageRig(g, 1e6, 'keeper');
      expect(g.status).toEqual({ kind: 'wrecked', cause: 'keeper' });
    });

    it('does not do it at home, or for a driver who gives up', () => {
      const inTown = withAugment(plainGame(), 'living', 6);
      expect(inTown.trip.away).toBe(false);
      damageRig(inTown, 1e6, 'fall');
      const givesUp = grower(6);
      wreck(givesUp, 'scuttle');
      expect([inTown, givesUp].map(({ status }) => status.kind)).toEqual(['wrecked', 'wrecked']);
    });
  });

  it('lets nothing escape before tier 6', () => {
    const g = grower(5);
    damageRig(g, 1e6, 'magma');
    expect(g.status.kind).toBe('wrecked');
  });

  it('remembers in a save that the rig has escaped', () => {
    const g = grower(6);
    damageRig(g, 1e6, 'magma');
    const store = makeStore();
    store.setItem(SAVE_KEY, serialize(g));
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
    expect(isSmall(loaded.game)).toBe(true);
    damageRig(loaded.game, 1e6, 'magma');
    expect(loaded.game.status.kind).toBe('wrecked');
    expect(() => LIVING_RULES.read({ escaped: 'yes' })).toThrow();
    expect(() => LIVING_RULES.read(null)).toThrow();
  });

  it('has a sound for each thing that happens', () => {
    const sounds = ([{ kind: 'healed', hull: 1 }, { kind: 'healed', hull: 3 }, { kind: 'escaped', x: X, y: Y }, { kind: 'grown' }] as const).map((cue) => {
      const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
      LIVING_SOUND(sound, cue, plainGame());
      expect(sound.tone).toHaveBeenCalled();
      return JSON.stringify([sound.tone.mock.calls, sound.hiss.mock.calls]);
    });
    expect(new Set(sounds).size).toBe(4);
  });

  it('has all of its levels', () => {
    expect(LIVING_RULES.built).toBe(3);
  });
});
