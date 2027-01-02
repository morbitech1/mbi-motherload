import { describe, expect, it } from 'vitest';
import { RIG, TOWN_RESERVE, WORLD } from '../src/config';
import { perkValue } from '../src/data/perks';
import { CEILING, isInArena } from '../src/sim/arena';
import { stateOf } from '../src/sim/augments/level';
import { ROCKET, ROCKET_RULES, type Flight, type RocketCue } from '../src/sim/augments/rocket';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { loadGame, saveGame } from '../src/sim/save';
import { baySize, damageRig, maxFuel, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { slotTop, VISE, type Bite } from '../src/sim/vise';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, counterFor, DT, listenerOf, makeStore, plainGame, putInCell, run, until, viseOf, withAugment } from './helpers';

const [X, Y] = [10, 90];

function openRows(g: Game, from: number, to: number, x = X): void {
  for (let y = from; y < to; y++) setCell(g.world, x, y, CELL.empty);
}

/** A rig that stands at the bottom of a shaft, which is open from the row `top` on. Without one, there is ground over the rig. */
function pilot(tier: number, { top = Y, y = Y, bossNumber = 0 } = {}): Game {
  const g = withAugment(plainGame(1, bossNumber), 'rocket', tier);
  openRows(g, top, y);
  putInCell(g, X, y);
  g.tremorIn = 1e9;
  g.rig.fuel = maxFuel(g);
  run(g, ROCKET.rest + 0.1);
  return g;
}

/** What the rocket said, without the sound of the engine on the way. */
const cues = (events: readonly GameEvent[]): RocketCue[] =>
  events.flatMap((e) => (e.kind === 'augment' && e.id === 'rocket' && e.cue.kind !== 'roar' ? [e.cue] : []));
const flightOf = (g: Game): Flight | null => stateOf(g, 'rocket').flight;

/** Presses Up twice, with these other keys held and so many seconds between the two. */
function twice(g: Game, keys: Partial<Controls> = {}, between = 0.08): RocketCue[] {
  const press = { ...keys, up: true };
  return cues([...run(g, 0.08, press), ...run(g, between, keys), ...run(g, 0.08, press), ...run(g, DT, keys)]);
}

function launch(g: Game): Game {
  expect(twice(g)).toEqual([{ kind: 'launch' }]);
  expect(flightOf(g)).not.toBeNull();
  return g;
}

/** Runs until the rocket is off. */
const flyOn = (g: Game, keys: Partial<Controls> = {}): number => until(g, () => flightOf(g) === null, keys);

describe('how far the Rocket goes', () => {
  it('has all of its levels', () => {
    expect(ROCKET_RULES.built).toBe(3);
  });

  it('climbs 150 m at tier 3', () => {
    expect(ROCKET.rows * WORLD.metersPerRow).toBe(150);
    for (const tier of [3, 4]) {
      const g = launch(pilot(tier, { top: 10 }));
      expect(flyOn(g)).toBeLessThan(2);
      expect(g.rig.y).toBeCloseTo(Y + 0.5 - ROCKET.rows, 1);
    }
  });

  it('climbs 150 m more at tier 3 when Up goes down twice again on the way', () => {
    const g = launch(pilot(3, { top: 10 }));
    run(g, 0.5);
    const row = g.rig.y;
    expect(row).toBeGreaterThan(Y - ROCKET.rows + 5);
    expect(twice(g)).toEqual([{ kind: 'launch' }]);
    flyOn(g);
    expect(g.rig.y).toBeLessThan(row - ROCKET.rows + 1);
    expect(g.rig.y).toBeGreaterThan(row - ROCKET.rows - 10);
  });

  it('does not go on by itself, with one press, or with nothing open above', () => {
    for (const again of [(g: Game) => run(g, 0.2, { up: true }), (g: Game) => run(g, 0.2)]) {
      const g = launch(pilot(3, { top: 10 }));
      run(g, 0.5);
      again(g);
      flyOn(g);
      expect(g.rig.y).toBeCloseTo(Y + 0.5 - ROCKET.rows, 1);
    }
    const g = launch(pilot(3, { top: 70 }));
    run(g, 0.2);
    expect(twice(g)).toEqual([]);
    flyOn(g);
    expect(g.rig.y).toBeCloseTo(70.5, 1);
  });

  it('does nothing below tier 3', () => {
    const g = pilot(2, { top: 10 });
    expect(twice(g)).toEqual([]);
    expect(flightOf(g)).toBeNull();
  });

  it('brakes below a ceiling, so the hit on the head costs nothing', () => {
    for (const top of [75, 80, 85]) {
      const g = pilot(3, { top });
      const { hull } = g.rig;
      launch(g);
      flyOn(g);
      expect(g.rig.y).toBeCloseTo(top + 0.5, 1);
      run(g, 0.4, { up: true });
      expect([g.rig.hull, flightOf(g)]).toEqual([hull, null]);
    }
  });

  it('stays on the ground without 3 open rows above, and says why', () => {
    expect(twice(pilot(3, { top: Y - ROCKET.leastRows }))).toEqual([{ kind: 'launch' }]);
    const g = pilot(3, { top: Y - ROCKET.leastRows + 1 });
    expect(twice(g)).toEqual([{ kind: 'blocked', why: 'No open shaft above' }]);
    expect(flightOf(g)).toBeNull();
    expect(twice(pilot(5))).toEqual([{ kind: 'blocked', why: 'No open way up' }]);
  });

  it('goes home at tier 3 too, if the sky is close', () => {
    const g = launch(pilot(3, { top: 0, y: 20 }));
    flyOn(g);
    expect(g.rig.y).toBeLessThan(0);
  });

  it('takes every bend on the way to town at tier 5, and lands beside the shaft', () => {
    const g = pilot(5, { top: 40 });
    for (let x = X; x <= X + 6; x++) setCell(g.world, x, 40, CELL.empty);
    openRows(g, 0, 40, X + 6);
    const { rig: { hull }, stats: { tilesDug } } = g;
    launch(g);
    expect(flyOn(g)).toBeLessThan(6);
    const seen = run(g, 1.5);
    expect(g.rig.y).toBeCloseTo(-RIG.halfHeight, 2);
    expect(Math.floor(g.rig.x)).toBe(X + 7);
    expect([g.rig.grounded, g.rig.hull, g.stats.tilesDug]).toEqual([true, hull, tilesDug]);
    expect(seen.filter(({ kind }) => kind === 'hurt')).toEqual([]);
  });

  it('climbs as far as the shaft is open at tier 5, if no way leads to town', () => {
    const g = launch(pilot(5, { top: 40 }));
    flyOn(g);
    expect(g.rig.y).toBeCloseTo(40.5, 1);
  });

  it('goes straight through ground at tier 6, also through what the drill cannot take', () => {
    const g = pilot(6);
    g.upgrades.drill = 0;
    [0, 1, 2, 3].forEach((index) => setCell(g.world, X, 20 + index, rockCell(index)));
    launch(g);
    expect(flyOn(g)).toBeLessThan(5);
    for (let y = 0; y < Y; y++) expect(getCell(g.world, X, y), `row ${y}`).toBe(CELL.empty);
    expect(g.rig.y).toBeLessThan(0);
    // One tile wide, and nothing else.
    for (let y = 0; y < Y; y++) for (const x of [X - 1, X + 1]) expect(getCell(g.world, x, y), `${x}, ${y}`).toBe(CELL.soil);
  });

  it('burns ground away at tier 6, which counts for no job of the drill', () => {
    const g = pilot(6);
    setCell(g.world, X, 60, rockCell(0));
    g.upgrades.drill = 2;
    const { tilesDug } = g.stats;
    const drill = counterFor(g, 'drill', 3);
    launch(g);
    flyOn(g);
    expect([drill.count, g.stats.tilesDug]).toEqual([0, tilesDug]);
  });

  it('burns up magma and gas without harm', () => {
    const g = pilot(6);
    setCell(g.world, X, 60, CELL.magma);
    setCell(g.world, X, 50, CELL.gas);
    const { hull } = g.rig;
    g.upgrades.cooling = 5;
    const shield = counterFor(g, 'cooling', 6);
    launch(g);
    flyOn(g);
    expect([g.rig.hull, shield.count]).toEqual([hull, 0]);
    expect(g.rig.y).toBeLessThan(0);
  });

  it('brings home the ore on its way', () => {
    const g = pilot(6);
    setCell(g.world, X, 60, oreCell(1));
    launch(g);
    flyOn(g);
    expect(g.cargo[1]).toBe(1);
  });

  it('puts ore into the wall beside the shaft if the bay is full, and still takes relics and echoes', () => {
    const g = pilot(6);
    g.cargo[0] = baySize(g);
    setCell(g.world, X, 60, oreCell(1));
    setCell(g.world, X, 50, relicCell(0));
    setCell(g.world, X, 40, CELL.echo);
    launch(g);
    flyOn(g);
    expect(getCell(g.world, X + 1, 60)).toBe(oreCell(1));
    expect([g.cargo[1] ?? 0, g.relics[0]]).toEqual([0, 1]);
    expect(g.echoes).toBeGreaterThan(0);
  });

  it('goes around the ground under outposts and buildings, which stays as it is', () => {
    const g = pilot(6);
    const hard = [[X, 50], [X - 1, 0], [X, 0], [X + 1, 0]] as const;
    for (const [x, y] of hard) setCell(g.world, x, y, CELL.foundation);
    const { hull } = g.rig;
    launch(g);
    flyOn(g);
    run(g, 1.5);
    for (const [x, y] of hard) expect(getCell(g.world, x, y)).toBe(CELL.foundation);
    expect(g.rig.y).toBeCloseTo(-RIG.halfHeight, 2);
    expect([g.rig.grounded, g.rig.hull]).toEqual([true, hull]);
  });
});

describe('when the Rocket launches', () => {
  it('is two short presses of Up on the ground, and never one', () => {
    const g = pilot(3, { top: 10 });
    expect(cues(run(g, 0.08, { up: true }))).toEqual([]);
    expect(cues(run(g, 2))).toEqual([]);
    expect(cues(run(g, 1.5, { up: true }))).toEqual([]);
    expect(twice(pilot(3, { top: 10 }), {}, ROCKET.twice + 0.1)).toEqual([]);
  });

  it('is never a rig that hovers or brakes a landing with short presses', () => {
    const g = pilot(3, { top: 10 });
    Object.assign(g.rig, { y: 60, grounded: false, fallFrom: 60 });
    run(g, 0.1);
    const seen: GameEvent[] = [];
    // First it goes up with them, then it sinks to the ground, and the presses go on there.
    for (const [on, off, times] of [[0.1, 0.1, 10], [0.05, 0.12, 80], [0.05, 0.2, 10]] as const) {
      for (let i = 0; i < times; i++) seen.push(...run(g, on, { up: true }), ...run(g, off));
    }
    expect(cues(seen)).toEqual([]);
  });

  it('is not a hop to the side, with the keys or by touch', () => {
    for (const keys of [{ right: true }, { left: true }, { right: true, byScreen: true }]) {
      expect(twice(pilot(3, { top: 10 }), keys), JSON.stringify(keys)).toEqual([]);
    }
    const g = pilot(3, { top: 10 });
    const aside = { up: true, right: true, byScreen: true };
    expect(cues([...run(g, 0.08, aside), ...run(g, 0.08), ...run(g, 0.08, aside), ...run(g, DT)])).toEqual([]);
  });

  it('needs a rig that stands still, and not one that just drove', () => {
    const g = pilot(3, { top: 10 });
    for (let x = X; x <= X + 6; x++) setCell(g.world, x, Y, CELL.empty);
    run(g, 0.5, { right: true });
    expect(twice(g)).toEqual([]);
    run(g, 0.5);
    for (let y = 10; y < Y; y++) setCell(g.world, Math.floor(g.rig.x), y, CELL.empty);
    run(g, 0.4);
    expect(twice(g)).toEqual([{ kind: 'launch' }]);
  });

  it('takes the shortest break between two presses, as two quick clicks of the mouse have', () => {
    expect(twice(pilot(3, { top: 10 }), { byScreen: true }, DT / 2)).toEqual([{ kind: 'launch' }]);
  });

  it('waits for the end of a dig', () => {
    const g = pilot(3, { top: 10 });
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    expect(twice(g)).toEqual([]);
    expect([g.rig.action.kind, flightOf(g)]).toEqual(['digging', null]);
    until(g, () => g.rig.action.kind === 'free');
    expect(cues(run(g, 3 * DT))).toEqual([{ kind: 'launch' }]);
  });

  it('is never in town', () => {
    const g = pilot(6);
    Object.assign(g.rig, { x: X + 0.5, y: -RIG.halfHeight, grounded: true });
    run(g, 0.4);
    expect(twice(g)).toEqual([]);
    expect(flightOf(g)).toBeNull();
  });

  it('is never upside down', () => {
    const g = pilot(5, { top: Y - 3, bossNumber: bossAt('understudy') });
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    openRows(g, Y + 1, Y + 6);
    run(g, 0.35);
    expect(g.flip.pull).toBe(-1);
    expect(twice(g)).toEqual([]);
    expect(flightOf(g)).toBeNull();
  });
});

describe('what ends a flight', () => {
  it('is a new press of Down', () => {
    const g = launch(pilot(3, { top: 10 }));
    run(g, 0.4);
    expect(g.rig.vy).toBeLessThan(-20);
    expect(cues(run(g, 0.5, { down: true }))).toEqual([{ kind: 'over', isHome: false }]);
    expect(g.rig.y).toBeGreaterThan(Y - 20);
  });

  it('is Down at any moment of a way with many bends', () => {
    const winding = (): Game => {
      const g = pilot(5);
      for (let i = 0; i < 10; i++) {
        openRows(g, Y - 4 * (i + 1), Y - 4 * i + 1, X + i);
        setCell(g.world, X + i + 1, Y - 4 * (i + 1), CELL.empty);
      }
      openRows(g, 0, Y - 39, X + 10);
      return launch(g);
    };
    const whole = flyOn(winding());
    expect(whole).toBeGreaterThan(3);
    for (let at = 0.05; at < whole - 0.5; at += 0.07) {
      const g = winding();
      run(g, at);
      const { x, y } = g.rig;
      run(g, 0.05, { down: true });
      expect(flyOn(g), `${at.toFixed(2)} s after the launch`).toBeLessThan(0.7);
      expect(Math.hypot(g.rig.x - x, g.rig.y - y), `${at.toFixed(2)} s after the launch`).toBeLessThan(7);
      expect(g.rig.y).toBeGreaterThan(0);
    }
  });

  it('is a turn of gravity', () => {
    const g = launch(pilot(5, { top: 0, bossNumber: bossAt('understudy') }));
    run(g, 0.3);
    const { hull } = g.rig;
    askFlip(g);
    expect(cues(run(g, 3 * DT))).toEqual([{ kind: 'over', isHome: false }]);
    expect([g.flip.pull, flightOf(g), g.rig.hull]).toEqual([-1, null, hull]);
  });

  it('is a charge of Short cut', () => {
    const g = launch(pilot(5, { top: 0, bossNumber: bossAt('vise') }));
    run(g, 0.3);
    askCut(g);
    expect(cues(run(g, 3 * DT))).toEqual([{ kind: 'over', isHome: false }]);
    expect([g.rig.action.kind, flightOf(g)]).toEqual(['charging', null]);
    until(g, () => g.rig.action.kind === 'free');
    expect(Math.abs(g.rig.x - X - 0.5)).toBeGreaterThan(1);
  });

  it('is a finger that holds below the rig, but no tap there, no pinch, and not the finger that launched it', () => {
    const [above, below] = [{ up: true, byScreen: true }, { byScreen: true }];
    const g = pilot(5);
    openRows(g, 0, Y);
    launch(g);
    run(g, 0.1, above);
    // The rig flies past the finger, which is below it then.
    expect(cues(run(g, ROCKET.hold + 0.2, below))).toEqual([]);
    run(g, 0.05);
    for (let i = 0; i < 3; i++) expect(cues([...run(g, ROCKET.hold - 0.05, below), ...run(g, 0.05)])).toEqual([]);
    expect(cues(run(g, ROCKET.hold + 0.4, below))).toEqual([{ kind: 'over', isHome: false }]);
    expect(g.rig.y).toBeGreaterThan(0);
  });

  it('is a hit, and the rig is slow enough then to hit its head', () => {
    const g = launch(pilot(3, { top: 10 }));
    run(g, 0.4);
    expect(g.rig.vy).toBeLessThan(-RIG.safeLanding);
    damageRig(g, 1, 'fall');
    expect(flightOf(g)).toBeNull();
    expect(g.rig.vy).toBe(-RIG.safeLanding);
    expect(cues(g.events)).toEqual([{ kind: 'over', isHome: false }]);
  });

  it('is a ride to another place', () => {
    const g = launch(pilot(3, { top: 10 }));
    run(g, 0.2);
    putInCell(g, X + 10, Y);
    run(g, DT);
    expect(flightOf(g)).toBeNull();
    expect(g.rig.x).toBeCloseTo(X + 10.5, 1);
  });

  it.each([
    ['under the edge of its gap', 20.5, 4],
    ['beside its teeth', 17.7, VISE.slots - 1],
  ])('is a jaw of the Vise that holds the rig %s, and the driver can steer again at once', (_, x, slot) => {
    for (const tier of [3, 5, 6]) {
      const g = pilot(tier, { bossNumber: bossAt('vise') });
      const v = viseOf(g);
      const bite: Bite = {
        first: 1, meet: 20, gap: 4, cracked: 1, crack: 1, shows: 0, guard: null, lag: 4, way: 20, crank: 5, stop: 0, grind: null, caught: false, opened: null,
      };
      // The jaws stand still and stay shut for longer than any test waits.
      Object.assign(v, { mode: 'fighting', turn: { kind: 'shut', left: 999, bite } });
      [v.jaws[0].out, v.jaws[1].out] = [17.3, 21.2];
      Object.assign(g.rig, { x, y: slotTop(bite, slot) + VISE.slotRows - RIG.halfHeight, vx: 0, vy: 0, hull: 1e6 });
      run(g, ROCKET.rest + 0.1);
      expect(twice(g)[0], `tier ${tier}`).toEqual({ kind: 'launch' });
      expect(flyOn(g), `tier ${tier}`).toBeLessThan(0.3);
      expect(v.turn.kind).toBe('shut');
      const from = g.rig.x;
      run(g, 0.15, x > 20 ? { left: true } : { right: true });
      expect(Math.abs(g.rig.x - from), `tier ${tier}`).toBeGreaterThan(0.1);
    }
  });

  it('is no small push, and the rocket gets back on its way', () => {
    const g = launch(pilot(3, { top: 10 }));
    run(g, 0.2);
    g.rig.x += 0.08;
    run(g, DT);
    expect(flightOf(g)?.off).toBeCloseTo(0.08, 2);
    flyOn(g);
    expect(g.rig.y).toBeCloseTo(Y + 0.5 - ROCKET.rows, 1);
  });

  it('is ground that closes the shaft on the way, and it brakes in time', () => {
    for (const tier of [3, 5]) {
      const g = pilot(tier, { top: 0 });
      const { hull } = g.rig;
      launch(g);
      run(g, 0.3);
      setCell(g.world, X, 70, CELL.soil);
      flyOn(g);
      expect(g.rig.y).toBeCloseTo(71.5, 1);
      run(g, 0.3, { up: true });
      expect(g.rig.hull).toBe(hull);
    }
  });
});

describe('what the Rocket costs', () => {
  it('is as much fuel as the same way with the thrusters', () => {
    for (const tier of [5, 6]) {
      const used = (fly: (g: Game) => void): number => {
        const g = pilot(tier, { top: 0 });
        const { fuel } = g.rig;
        fly(g);
        return fuel - g.rig.fuel;
      };
      const [rocket, thrusters] = [used((g) => { launch(g); flyOn(g); }), used((g) => { until(g, () => g.rig.y < 0, { up: true }); })];
      expect(rocket / thrusters).toBeGreaterThan(0.95);
      expect(rocket / thrusters).toBeLessThan(1.05);
    }
  });

  it('is nearly nothing on a way that leads down, as in a fall', () => {
    const used = (down: number): number => {
      const g = pilot(5, { top: 40 });
      for (let x = X; x <= X + 8; x++) setCell(g.world, x, x <= X + 4 ? 40 : 40 + down, CELL.empty);
      openRows(g, 40, 41 + down, X + 4);
      openRows(g, 0, 41 + down, X + 8);
      const { fuel } = g.rig;
      launch(g);
      flyOn(g);
      expect(g.rig.y).toBeLessThan(0);
      return fuel - g.rig.fuel;
    };
    // The longer way has 25 rows more down and 25 more up. Only the ones up cost as much as the 90 rows of the short way.
    const short = used(0);
    expect(used(25) - short).toBeLessThan((short / 90) * 25 * 1.2);
  });

  it('takes a way that leads down to its end, also with Up held, and that is no push', () => {
    for (const keys of [{}, { up: true }]) {
      const g = pilot(5, { top: 40 });
      for (let x = X; x <= X + 8; x++) setCell(g.world, x, x <= X + 4 ? 40 : 65, CELL.empty);
      openRows(g, 40, 66, X + 4);
      openRows(g, 0, 66, X + 8);
      launch(g);
      until(g, () => g.rig.y > 60 && g.rig.x > X + 5, keys);
      expect(flightOf(g)?.off).toBe(0);
      flyOn(g, keys);
      expect(g.rig.y).toBeLessThan(0);
    }
  });

  it('is less with the permanent upgrade for fuel', () => {
    const used = (level: number): number => {
      const g = pilot(5, { top: 0 });
      Object.assign(g, { perks: { ...g.perks, fuel: level } });
      const { fuel } = g.rig;
      launch(g);
      flyOn(g);
      return (fuel - g.rig.fuel) / (1 - perkValue(g.perks, 'fuel'));
    };
    expect(used(1)).toBeCloseTo(used(0), 1);
  });

  it('leaves the last fuel for town, as the thrusters do', () => {
    const g = pilot(3, { top: 0, y: TOWN_RESERVE.rows - 1 });
    g.rig.fuel = TOWN_RESERVE.liters;
    launch(g);
    flyOn(g);
    expect(g.rig.y).toBeLessThan(0);
    expect(g.rig.fuel).toBeCloseTo(TOWN_RESERVE.liters, 5);
  });
});

describe('the Rocket in the chamber of a boss', () => {
  /** In the chamber, with an open shaft above that leads out of it. */
  function inChamber(tier: number): Game {
    const g = pilot(tier, { bossNumber: bossAt('listener') });
    openRows(g, CEILING - 40, CEILING + 11);
    putInCell(g, X, CEILING + 10);
    run(g, 0.35);
    expect(isInArena(g)).toBe(true);
    return g;
  }

  it('never leaves it, at any tier', () => {
    for (const tier of [3, 5, 6]) {
      const g = launch(inChamber(tier));
      flyOn(g);
      expect(g.rig.y).toBeCloseTo(CEILING + 0.5, 1);
      expect(g.rig.vy).toBeGreaterThanOrEqual(0);
    }
  });

  it('never flies into it on the way home', () => {
    // The rig stands beside a hole into the chamber, and the only shaft to town begins in there.
    const g = pilot(5, { top: CEILING - 6, y: CEILING - 6, bossNumber: bossAt('keeper') });
    openRows(g, CEILING - 6, CEILING, X + 1);
    openRows(g, 0, CEILING, X + 8);
    expect(twice(g)).toEqual([{ kind: 'blocked', why: 'No open way up' }]);
    // A longer way that stays above it is fine.
    for (let x = X; x >= X - 8; x--) setCell(g.world, x, CEILING - 6, CELL.empty);
    openRows(g, 0, CEILING - 6, X - 8);
    g.upgrades.tank = 5;
    g.rig.fuel = maxFuel(g);
    run(g, 1);
    launch(g);
    flyOn(g);
    expect(g.rig.y).toBeLessThan(0);
  });

  it('never leaves it with quick taps either, which can begin in a flight and end after it', () => {
    for (const kind of ['keeper', 'listener'] as const) {
      for (const tier of [3, 6]) {
        for (const between of [0.07, 0.1, 0.13, 0.14, 0.15, 0.16, 0.2]) {
          for (const press of [0.07, 0.1]) {
            const g = pilot(tier, { bossNumber: bossAt(kind) });
            openRows(g, CEILING - 60, CEILING + WORLD.chamberRows);
            Object.assign(g.rig, { x: X + 0.5, y: CEILING + 10, vx: 0, vy: 0, hull: 1e9 });
            run(g, 2.5);
            for (let i = 0; i < 14; i++) {
              for (const [seconds, up] of [[press, true], [between, false]] as const) {
                run(g, seconds, { up });
                expect(flightOf(g) === null || isInArena(g), `${kind}, tier ${tier}, ${press} s and ${between} s`).toBe(true);
              }
            }
          }
        }
      }
    }
  });

  it('does not launch with one press in it and one in the shaft above', () => {
    const g = inChamber(6);
    // It has just stood there, and is right below the ceiling now.
    Object.assign(g.rig, { x: X + 0.5, y: CEILING + 0.3, vx: 0, vy: 0, grounded: true });
    expect(isInArena(g)).toBe(true);
    run(g, 0.2, { up: true });
    expect(isInArena(g)).toBe(false);
    run(g, DT);
    expect(cues(run(g, 0.1, { up: true }))).toEqual([]);
    expect(flightOf(g)).toBeNull();
  });

  it('is loud, so the Listener comes', () => {
    const g = inChamber(3);
    const boss = listenerOf(g);
    Object.assign(boss, { mode: 'fighting', act: { kind: 'roam', left: 1e6 }, heard: null, more: 0 });
    launch(g);
    expect(listenerOf(g).heard).toMatchObject({ what: 'slam', x: X + 0.5 });
  });
});

describe('a save of the Rocket', () => {
  const reload = (g: Game): Game => {
    const store = makeStore();
    g.events.length = 0;
    expect(saveGame(store, g)).toBe(true);
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
    return loaded.game;
  };

  it('goes on in the middle of a flight', () => {
    // A save brings back the ground under the buildings, so the flight that it is compared with comes from one too.
    const g = reload(pilot(6));
    g.tremorIn = 1e9;
    run(g, 0.35);
    launch(g);
    run(g, 0.5);
    const copy = reload(g);
    copy.tremorIn = 1e9;
    expect(flightOf(copy)).toEqual(flightOf(g));
    expect(flightOf(copy)).not.toBeNull();
    expect(flyOn(copy)).toBeCloseTo(flyOn(g), 5);
    expect([copy.rig.x, copy.rig.y]).toEqual([expect.closeTo(g.rig.x, 5), expect.closeTo(g.rig.y, 5)]);
  });

  it('refuses a state that is wrong', () => {
    const fresh = ROCKET_RULES.start();
    expect(ROCKET_RULES.read(fresh)).toEqual(fresh);
    const flight: Flight = { way: [[10.5, 20.5]], speed: 20, next: [10.5, 60], off: 0.2, roar: 0.1, breaks: true };
    expect(ROCKET_RULES.read({ ...fresh, flight })).toEqual({ ...fresh, flight });
    // A save from before the rocket counted that.
    const { off: _, ...old } = flight;
    expect(ROCKET_RULES.read({ ...fresh, flight: old })).toEqual({ ...fresh, flight: { ...flight, off: 0 } });
    for (const wrong of [
      null, [], 'up', {}, { ...fresh, rest: -1 }, { ...fresh, again: 9 }, { ...fresh, rest: Number.NaN }, { ...fresh, flight: 1 },
      { ...fresh, flight: { ...flight, way: 'up' } }, { ...fresh, flight: { ...flight, way: [[1]] } }, { ...fresh, flight: { ...flight, way: [[1, 1e9]] } },
      { ...fresh, flight: { ...flight, speed: 1e3 } }, { ...fresh, flight: { ...flight, next: null } }, { ...fresh, flight: { ...flight, off: 9 } },
    ]) expect(() => ROCKET_RULES.read(wrong), JSON.stringify(wrong)).toThrow();
  });
});
