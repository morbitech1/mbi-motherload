import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { CEILING } from '../src/sim/arena';
import { dangerAt } from '../src/sim/boss';
import { step, useItem } from '../src/sim/game';
import { maxFuel, maxHull, NO_INPUT, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { across, backOf, HINGE, jawHealth, SIDES, slotTop, VISE, type Bite, type Turn } from '../src/sim/vise';
import { setCell } from '../src/sim/world';
import { bossAt, DT, plainGame, run, viseOf } from './helpers';
import { asPerson, enterLastAct, enterVise, SCREENS, SIGNS, simulate, STYLES, type Style } from './visePilot';

/** Lets a driver fight without long rests, with a hull that gets full again. Returns how the Vise hit them. */
function hitsOn(g: Game, style: Style, seconds: number): readonly string[] {
  const v = viseOf(g);
  const hits: string[] = [];
  simulate(g, style, seconds, () => {
    if (v.turn.kind === 'rest') v.turn.left = Math.min(v.turn.left, 0.3);
    // Whoever drops from the ceiling to the floor without the engine has themselves to blame.
    for (const e of g.events) if (e.kind === 'hurt' && e.cause !== 'fall') hits.push(`${e.cause} at ${g.playTime.toFixed(1)} s, seed ${g.seed}`);
    Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
  });
  return hits;
}

describe('a driver who sees each sign after 0.3 seconds and only gets out of the way', () => {
  const dodger: Style = { ...STYLES.hider, slips: 0, stopsWell: true };
  const cases = Object.keys(SCREENS).flatMap((screen) => (['light', 'full'] as const).map((bay) => [screen as keyof typeof SCREENS, bay] as const));

  it.each(cases)('is never hit on a %s screen, with a %s bay', (screen, bay) => {
    // The teeth slide in one of these fights, and one jaw is alone in the other.
    for (const [seed, waits, isLast] of [[1, 'air', false], [2, 'floor', true]] as const) {
      const g = isLast ? enterLastAct(seed, 4, 1) : enterVise(seed, 4);
      const v = viseOf(g);
      if (!isLast) v.jaws[0].hp = 390;
      if (bay === 'full') Object.assign(g.upgrades, { engine: 1 });
      if (bay === 'full') g.cargo[0] = 1_000;
      const before = v.jaws.map(({ hp }) => hp);
      expect(hitsOn(g, { ...dodger, waits, screen: SCREENS[screen] }, 60)).toEqual([]);
      // Nobody wins that way.
      expect(v.jaws.map(({ hp }) => hp)).toEqual(before);
    }
  });

  it.each([RIG.halfWidth, WORLD.width - RIG.halfWidth])('is never hit at a wall either: column %d', (column) => {
    const half = enterVise(1, 4);
    viseOf(half).jaws[0].hp = 390;
    for (const g of [half, enterLastAct(2, 4, 0), enterLastAct(3, 4, 1)]) {
      expect(hitsOn(g, { ...dodger, column }, 60)).toEqual([]);
    }
  });
});

describe('the last jaw', () => {
  it.each([['gets away from it', 'flees'], ['runs along with it', 'along'], ['drives toward it', 'toward'], ['stays close to it', 12]] as const)('never hits a driver who only gets out of the way and %s, also with a slow rig', (_, lastAct) => {
    for (const [seed, load] of [[54, 60], [51, 0]] as const) {
      const g = enterLastAct(seed, 4, seed % 2 === 0 ? 0 : 1);
      g.upgrades.engine = load > 0 ? 2 : 4;
      g.cargo[0] = load;
      expect(hitsOn(g, { ...STYLES.careful, slips: 0, stopsWell: true, misses: ['orange'], lastAct }, 40)).toEqual([]);
    }
  });

  /** How many fights a driver wins from the moment when one jaw is broken, with a full hull. */
  const winsOf = (over: Partial<Style>, fights = 6): number =>
    Array.from({ length: fights }, (_, i) => i + 1).filter((seed) => simulate(enterLastAct(seed, 4, seed % 2 === 0 ? 0 : 1), asPerson({ ...STYLES.careful, ...over }), 300).won).length;

  it('beats a driver who does not look at the white light, but not a careful one', () => {
    // One of six can be luck. Then four times as many fights have to tell. A careful driver wins about 20 of them.
    if (winsOf({ misses: ['white'] }) > 0) expect(winsOf({ misses: ['white'] }, 24)).toBeLessThanOrEqual(3);
    expect(winsOf({})).toBeGreaterThanOrEqual(3);
  });

  // The jaw comes all the way there, so its tricks have to wait until it is close.
  it.each([['of the broken jaw', WORLD.width - RIG.halfWidth], ['of the last jaw', RIG.halfWidth]] as const)('is no easier for a driver who stays at the wall %s', (_, lastAct) => {
    // Two of twelve can be luck. Then more fights have to tell. In a longer run, they won 12% at the wall of the last jaw.
    if (winsOf({ lastAct, misses: ['slide'] }, 12) > 2) expect(winsOf({ lastAct, misses: ['slide'] }, 48)).toBeLessThanOrEqual(12);
    expect(winsOf({ lastAct, misses: ['late'] })).toBe(0);
  }, 60_000);

  it('is no easier for a driver who gets away from it after the sign, or who runs along with it', () => {
    for (const lastAct of ['flees', 'along'] as const) expect(winsOf({ lastAct, misses: ['slide'] }), lastAct).toBeLessThanOrEqual(1);
  });

  it('gives a careful driver a fair chance at the far wall, whichever jaw it is', () => {
    const won = [1, 2, 3, 4, 5, 6, 7, 8].filter((seed) => simulate(enterLastAct(seed, 4, seed % 2 === 0 ? 0 : 1), asPerson({ ...STYLES.careful, lastAct: WORLD.width - RIG.halfWidth }), 300).won);
    expect(won.length).toBeGreaterThanOrEqual(3);
    for (const parity of [0, 1]) expect(won.filter((seed) => seed % 2 === parity).length).toBeGreaterThanOrEqual(1);
  });

  it('leaves no place in the chamber where a rig is safe, whichever jaw it is', () => {
    for (const broken of SIDES) {
      for (const x of [RIG.halfWidth, 20.5, WORLD.width - RIG.halfWidth]) {
        for (const y of [RIG.halfHeight, 7, WORLD.chamberRows - RIG.halfHeight]) {
          const g = enterLastAct(1, 4, broken);
          let hurt = 0;
          for (let t = 0; t < 90 && hurt < maxHull(g); t += DT) {
            Object.assign(g.rig, { x, y: CEILING + y, vx: 0, vy: 0, hull: 1e6, fuel: 1e6 });
            step(g, NO_INPUT, DT);
            for (const e of g.events.splice(0)) if (e.kind === 'hurt') hurt += e.amount;
          }
          expect(hurt, `jaw ${broken} is broken, column ${x}, row ${y}`).toBeGreaterThanOrEqual(maxHull(g));
        }
      }
    }
  });
});

describe('no cheap way wins', () => {
  /** How many fights a driver with parts of tier 5 wins, who is no machine: each sign takes them another time. */
  const winsOf = (over: Partial<Style>, fights = 6): number =>
    Array.from({ length: fights }, (_, i) => simulate(enterVise(i + 1, 4), asPerson({ ...STYLES.careful, ...over }), 300)).filter(({ won }) => won).length;

  // The limits leave room for luck. In a longer run, a careful driver won 77% of the fights.
  it('but a careful driver has a good chance', () => {
    expect(winsOf({}, 24)).toBeGreaterThanOrEqual(14);
  });

  it.each(SIGNS.map((sign) => [sign] as const))('without a look at one sign: %s', (sign) => {
    // Two of six can be luck. Then more fights have to tell. In a longer run, it was 17% without the slide, and less without any other sign.
    if (winsOf({ misses: [sign] }) > 1) expect(winsOf({ misses: [sign] }, 96)).toBeLessThanOrEqual(24);
  }, 60_000);

  it.each([0.5, 5])('from one place near a wall: column %d', (column) => {
    // Two of twelve can be luck. Then more fights have to tell. In a longer run, they won 11% from column 5.
    if (winsOf({ column }, 12) > 2) expect(winsOf({ column }, 48)).toBeLessThanOrEqual(12);
  }, 60_000);

  it('with the smallest move that gets out of the light, and no look at the red rows between the bites', () => {
    // In a longer run, they won 24%.
    expect(winsOf({ isLazy: true, waits: 'here', misses: ['rows'] }, 96)).toBeLessThanOrEqual(32);
  }, 60_000);

  it('with a guess which jaw it is', () => {
    expect(winsOf({ misses: ['arrows'], guess: 'second' })).toBeLessThanOrEqual(1);
  });

  it('with one answer to every sign: always to the crack, and hold on to the hinge', () => {
    for (const style of [STYLES.loop, STYLES.patientLoop]) {
      for (const seed of [1, 2]) expect(simulate(enterVise(seed, 3), style, 120)).toMatchObject({ won: false, lost: true });
    }
  });

  it('with charges alone, also if twenty breaching ones hit a hinge', () => {
    const g = plainGame(1, bossAt('vise'));
    const v = viseOf(g);
    Object.assign(v, { mode: 'fighting' });
    let charges = 0;
    for (const side of SIDES) {
      while (v.jaws[side].hp > 0 && charges < 20) {
        const bite: Bite = { first: side, meet: 20, gap: 1, cracked: side, crack: 4, shows: 0, guard: null, lag: 4, way: 12, crank: 4, stop: 0, grind: null, caught: false, opened: side };
        for (const jaw of v.jaws) jaw.out = 13;
        Object.assign(v, { turn: { kind: 'hinge', left: 4, side, bite, next: 99, last: null, heat: 0 }, braced: 0 });
        Object.assign(g.rig, { x: across(side, backOf(v.jaws[side]) + HINGE.sticksOut + RIG.halfWidth), y: slotTop(bite, 4) + 1.6, hull: 1e6, fuel: 1e6 });
        g.items.breach = 1;
        useItem(g, 'breach');
        run(g, 1);
        charges += 1;
      }
    }
    // Without the rule in `blasts.ts`, five of them break a jaw.
    expect(charges).toBe(20);
    expect(v.jaws[0].hp / jawHealth(3)).toBeCloseTo(0.4, 1);
    expect(v.mode).toBe('fighting');
  });
});

describe('a driver who leaves', () => {
  /** The boss lets go of a rig that is further up than this. */
  const LEASH_ROWS = 60 / WORLD.metersPerRow;
  const bite = (): Bite => ({ first: 0, meet: 20, gap: 1, cracked: 0, crack: 4, shows: 0, guard: 14, lag: 4, way: 11.8, crank: 4, stop: 0, grind: null, caught: false, opened: null });
  const turns: readonly (() => Turn)[] = [
    () => ({ kind: 'wake', left: 5 }), () => ({ kind: 'rest', left: 1 }), () => ({ kind: 'spit' }), () => ({ kind: 'sign', left: 1, bite: bite() }), () => ({ kind: 'close', bite: bite() }),
    () => ({ kind: 'shut', left: 0.3, bite: bite() }), () => ({ kind: 'hinge', left: 3, side: 0, bite: { ...bite(), opened: 0 }, next: 1, last: null, heat: 1 }), () => ({ kind: 'part', bite: bite() }),
  ];

  it('finds a Vise with full health that needs three seconds, whatever it did before', () => {
    for (const turn of turns) {
      const g = plainGame(1, bossAt('vise'));
      const v = viseOf(g);
      for (let row = CEILING - LEASH_ROWS - 4; row < CEILING; row++) setCell(g.world, 20, row, CELL.empty);
      Object.assign(v, { mode: 'fighting', turn: turn(), plan: ['again'], volley: { left: 3, next: 0.1 } });
      v.shots.push({ side: 1, row: CEILING + 3, x: 30, warn: 0.5 });
      v.jaws[0].hp = 100;
      v.jaws[1].hp = 0;
      Object.assign(g.rig, { x: 20.5, y: CEILING - LEASH_ROWS - 1, hull: 1e6, fuel: 1e6 });
      g.tremorIn = 1e9;
      g.radioLog.push('wake');
      const { kind } = v.turn;
      step(g, { ...NO_INPUT, up: true }, DT);
      expect(viseOf(g), kind).toMatchObject({ mode: 'asleep', shots: [], volley: { left: 0 }, turn: { kind: 'wake' } });
      expect(viseOf(g).jaws, kind).toEqual(SIDES.map(() => ({ hp: jawHealth(bossAt('vise')), out: VISE.rest })));

      // Back in, nothing happens for so long.
      Object.assign(g.rig, { y: CEILING + 3, vy: 0 });
      g.events.length = 0;
      const events = run(g, VISE.againSeconds - 0.1);
      expect(events.some((e) => e.kind === 'bossWindup' || (e.kind === 'hurt' && e.cause !== 'fall')), kind).toBe(false);
      expect(dangerAt(g)).toBeNull();
      expect(run(g, 1).some((e) => e.kind === 'bossWindup'), kind).toBe(true);
    }
  });
});
