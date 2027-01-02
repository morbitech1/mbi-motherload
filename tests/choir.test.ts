import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ROUNDS } from '../src/data/bosses';
import { PARTS } from '../src/data/parts';
import { CEILING, FLOOR } from '../src/sim/arena';
import { BLAST_FADE } from '../src/sim/blasts';
import { blastBoss, bossHealth } from '../src/sim/boss';
import { bellHealth, CHOIR, choirPlatforms, hurtBell, wholeBells, type Bell, type BellPlace, type Choir, type Turn } from '../src/sim/choir';
import { buyItem, isOffered, step, useItem } from '../src/sim/game';
import { placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { bossEchoes, maxFuel, maxHull, NO_INPUT, wreck, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { bossAt, choirOf, DT, plainGame, run, until } from './helpers';

const STANDING = FLOOR - RIG.halfHeight;

/** The rig stands on the floor of the chamber, and the Choir has just woken up. */
function inFight(bossNumber = 1, seed = 1): Game {
  const g = plainGame(seed, bossNumber);
  Object.assign(g.upgrades, { drill: 4, hull: 4, tank: 4, engine: 4, cooling: 4 });
  Object.assign(g.rig, { x: 20, y: STANDING, vx: 0, vy: 0, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
  g.deepestRow = WORLD.soilRows;
  g.radioLog.push('d470');
  run(g, 0.05);
  expect(g.boss.mode).toBe('fighting');
  return g;
}

/** Keeps hits and an empty tank out of a test that is about something else. */
function endure(g: Game): Game {
  g.rig.mercy = 1e9;
  g.rig.fuel = 1e9;
  return g;
}

/** Every roll of the dice gives this number from now on. */
const fixDice = (g: Game, roll: number): void => { Object.assign(g, { rng: Object.assign(() => roll, { state: 1 }) }); };

const bellAt = (g: Game, i: number): Bell => {
  const bell = choirOf(g).bells[i];
  if (!bell) throw new Error(`no bell ${i}`);
  return bell;
};

/** Leaves the Choir with nothing to do but what the test asks for. */
function hold(g: Game, turn: Turn = { kind: 'rest', left: 1e6 }): Choir {
  const c = choirOf(g);
  c.turn = turn;
  c.notes = [];
  return c;
}

/** Puts one bell into the floor at a column. */
function stick(g: Game, x: number, left = 1e6): Bell {
  hold(g);
  const bell = bellAt(g, 1);
  Object.assign(bell, { x, y: CHOIR.stuckY, place: { kind: 'stuck', left, forked: false, slammed: false } satisfies BellPlace });
  return bell;
}

function standOn(g: Game, bell: Bell): void {
  Object.assign(g.rig, { x: bell.x, y: bell.y - CHOIR.height - RIG.halfHeight - 0.05, vx: 0, vy: 0, grounded: false });
  run(g, 0.2);
  expect(g.rig.onBoss).toBe(true);
}

function breakBells(g: Game, count: number): void {
  for (let i = 0; i < count; i++) hurtBell(g, choirOf(g), bellAt(g, i), 1e6);
  g.events.length = 0;
}

const hurtBy = (events: readonly GameEvent[]): readonly number[] => events.flatMap((e) => (e.kind === 'hurt' && e.cause === 'choir' ? [e.amount] : []));

describe('the Choir', () => {
  it('sleeps until the rig comes in, and then sings first', () => {
    const g = plainGame(1, 1);
    Object.assign(g.rig, { x: 20, y: CEILING - 2 });
    run(g, 5);
    expect(g.boss.mode).toBe('asleep');
    expect(choirOf(g).turn).toEqual({ kind: 'rest', left: 2.2 });
    const h = inFight();
    // With these dice, only the rule for the first attack makes it a song.
    fixDice(h, 0.9);
    until(h, () => choirOf(h).turn.kind !== 'rest' || choirOf(h).bells.some((bell) => bell.place.kind !== 'hang'));
    expect(choirOf(h).turn.kind).toBe('sing');
    // A rig above the bell needs most of this time to fall onto its crown.
    expect(until(h, () => choirOf(h).notes.length > 0)).toBeCloseTo(1.4, 1);
  });

  it('hangs too high for a rig that drills, wherever it stands or flies', () => {
    const g = endure(inFight());
    hold(g);
    for (let x = 14; x < 26; x += 0.5) {
      for (let y = CEILING + 0.5; y < FLOOR - 1; y += 0.5) {
        Object.assign(g.rig, { x, y, vx: 0, vy: 0, grounded: false });
        run(g, DT, { down: true });
        expect(g.rig.onBoss).toBe(false);
      }
    }
    expect(bossHealth(g)).toEqual([1, 1, 1]);
  });

  it('hangs its bells over the rig, and never outside of the chamber', () => {
    const g = endure(inFight());
    for (const x of [0.4, 12, 39.6]) {
      hold(g);
      Object.assign(g.rig, { x, y: STANDING, vx: 0 });
      run(g, 12);
      const xs = choirOf(g).bells.map((bell) => bell.x);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(CHOIR.halfWidth);
      expect(Math.max(...xs)).toBeLessThanOrEqual(WORLD.width - CHOIR.halfWidth);
      expect(Math.min(...xs.map((bell) => Math.abs(bell - x)))).toBeLessThan(1.2);
    }
  });

  /** Lets the nearest bell drop. The rig goes to another column once the bell stands still. */
  const drop = (move: number): readonly number[] => {
    const g = inFight();
    const c = hold(g);
    Object.assign(c, { attacksMade: 1, dropsLeft: 9, turn: { kind: 'rest', left: 0.01 } });
    fixDice(g, 0.9);
    until(g, () => c.bells.some((bell) => bell.place.kind === 'shake'));
    c.turn = { kind: 'rest', left: 1e6 };
    g.events.length = 0;
    g.rig.x += move;
    return hurtBy(run(g, 2));
  };

  it('drops a bell onto a rig that stays, and beside one that steps away', () => {
    expect(drop(0)).toEqual([32]);
    expect(drop(1.6)).toEqual([]);
    expect(drop(-1.6)).toEqual([]);
  });

  it.each([-1.6, 1.6, 6])('slides the bell over a rig that is %d columns away from it, before it stands still', (away) => {
    const g = endure(inFight());
    const c = hold(g);
    fixDice(g, 0.9);
    Object.assign(c, { attacksMade: 1, dropsLeft: 9, turn: { kind: 'rest', left: 0.01 } });
    g.rig.x = bellAt(g, 1).x + away;
    until(g, () => c.bells.some((bell) => bell.place.kind === 'shake'));
    const bell = c.bells.find((b) => b.place.kind === 'shake');
    expect(Math.abs((bell?.x ?? 0) - g.rig.x)).toBeLessThan(0.05);
  });

  it('gets a bell stuck in the floor, where the rig lands on it and drills it, and then takes it back up', () => {
    const g = endure(inFight());
    const bell = stick(g, 20, CHOIR.stuckSeconds);
    standOn(g, bell);
    const after = run(g, 1, { down: true });
    expect(bell.hp).toBeCloseTo(CHOIR.bellHp - CHOIR.drillDamagePerSecond * PARTS.drill.tiers[4]!.value, 0);
    expect(after.some((e) => e.kind === 'bossHurt')).toBe(true);
    expect(bossHealth(g).filter((share) => share < 1)).toHaveLength(1);
    until(g, () => bell.place.kind === 'rise', {}, CHOIR.stuckSeconds);
    run(g, 0.1);
    expect(g.rig.onBoss).toBe(false);
    until(g, () => bell.place.kind === 'hang', {}, 3);
    expect(bell.y).toBe(CHOIR.hangY);
  });

  it('leaves a bell down for as long as a good drill needs to break it, and a moment to get onto it', () => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    standOn(g, bell);
    const needed = until(g, () => bell.hp === 0, { down: true });
    const h = endure(inFight());
    hold(h);
    const falling = bellAt(h, 1);
    falling.place = { kind: 'fall', vy: 0, forked: false, ridden: false };
    until(h, () => falling.place.kind === 'stuck', {}, 2);
    expect(until(h, () => falling.place.kind === 'rise')).toBeGreaterThan(needed + 0.8);
    // Then it is out of reach again within a second.
    expect(until(h, () => falling.place.kind === 'hang')).toBeLessThan(1);
  });

  it('pushes a rig out to the side when a bell hits it, and not further under the bell', () => {
    for (const side of [-1, 1]) {
      const g = inFight();
      hold(g);
      const bell = bellAt(g, 1);
      g.rig.x = bell.x + side * 0.6;
      bell.place = { kind: 'fall', vy: 0, forked: false, ridden: false };
      until(g, () => g.events.some((e) => e.kind === 'hurt'));
      run(g, 0.4);
      expect((g.rig.x - bell.x) * side).toBeGreaterThan(CHOIR.halfWidth);
    }
  });

  it('leaves most of a second between two hits', () => {
    const g = inFight();
    const c = hold(g);
    const hits: number[] = [];
    for (let t = 0; t < 8; t += DT) {
      c.notes = [{ x: g.rig.x, y: g.rig.y, vx: 0, vy: 0 }];
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
      step(g, NO_INPUT, DT);
      if (hurtBy(g.events.splice(0)).length > 0) hits.push(t);
    }
    expect(hits.length).toBeGreaterThan(5);
    hits.slice(1).forEach((at, i) => expect(at - hits[i]!).toBeGreaterThan(0.85));
  });

  it('is hurt by a rig that stands on it and drills, and not by one that only stands there', () => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    standOn(g, bell);
    run(g, 1);
    expect(bell.hp).toBe(CHOIR.bellHp);
  });

  it('goes quiet, and then a shock hits everything that touches the floor', () => {
    const shock = (setUp: (g: Game) => void, input: Partial<Controls> = {}): readonly GameEvent[] => {
      const g = inFight();
      setUp(g);
      hold(g, { kind: 'shock', left: CHOIR.shockSeconds });
      return run(g, CHOIR.shockSeconds, input);
    };
    const onFloor = shock(() => {});
    expect(hurtBy(onFloor)).toEqual([28]);
    expect(onFloor.some((e) => e.kind === 'shocked')).toBe(true);
    const onBell = shock((g) => { standOn(g, stick(g, 20)); });
    expect(hurtBy(onBell)).toEqual([28]);
    const inAir = shock((g) => { Object.assign(g.rig, { y: FLOOR - 2, vy: 0 }); }, { up: true });
    expect(hurtBy(inAir)).toEqual([]);
    expect(inAir.some((e) => e.kind === 'shocked')).toBe(false);
  });

  it('misses a rig that is only one tile above the floor with the shock', () => {
    const hitsAt = (gap: number): number => {
      const g = inFight();
      hold(g, { kind: 'shock', left: CHOIR.shockSeconds });
      while (choirOf(g).turn.kind === 'shock') {
        Object.assign(g.rig, { y: STANDING - gap, vx: 0, vy: 0 });
        step(g, NO_INPUT, DT);
      }
      return hurtBy(g.events).length;
    };
    expect([0, 0.2, 1, 1.5].map(hitsAt)).toEqual([1, 1, 0, 0]);
  });

  it('leaves time to take off between the end of the hum and the shock, from the floor and from a bell', () => {
    for (const broken of [0, 1, 2]) {
      const g = inFight(bossAt('choir', ROUNDS - 1));
      breakBells(g, broken);
      hold(g);
      Object.assign(choirOf(g), { attacksMade: 5, dropsLeft: 0, turn: { kind: 'rest', left: 0.01 } });
      fixDice(g, 0.9);
      until(g, () => choirOf(g).turn.kind === 'hush');
      g.events.length = 0;
      // A player needs about a quarter of a second to see it.
      const events = [...run(g, 0.35), ...run(g, 2, { up: true })];
      expect(events.some((e) => e.kind === 'shock')).toBe(true);
      expect(hurtBy(events)).toEqual([]);
    }
  });

  it('sings a fan of notes with one missing beside the middle, and never two', () => {
    const missing = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const g = endure(inFight(1, seed));
      Object.assign(g.rig, { x: 27, y: STANDING });
      const c = hold(g, { kind: 'sing', bell: 1, left: DT / 2 });
      const bell = bellAt(g, 1);
      const aim = Math.atan2(g.rig.y - (bell.y - 0.3), g.rig.x - bell.x);
      run(g, DT / 2);
      const places = c.notes.map((note) => Math.round((Math.atan2(note.vy, note.vx) - aim) / 0.28)).sort((a, b) => a - b);
      expect(places).toHaveLength(6);
      const gap = [-3, -2, -1, 0, 1, 2, 3].filter((i) => !places.includes(i));
      expect(gap).toHaveLength(1);
      missing.add(gap[0]!);
    }
    expect(missing).toEqual(new Set([-1, 1]));
  });

  it('sends notes that a rig on the floor sees coming for well over half a second, and faster ones with each bell that breaks', () => {
    /** Seconds from a song until its first note reaches a rig right below the bell. */
    const flight = (broken: number): number => {
      const g = inFight();
      breakBells(g, broken);
      const c = hold(g, { kind: 'sing', bell: 2, left: DT / 2 });
      g.rig.x = bellAt(g, 2).x;
      until(g, () => c.notes.length > 0);
      c.turn = { kind: 'rest', left: 1e6 };
      return until(g, () => hurtBy(g.events).length > 0, {}, 5);
    };
    const seconds = [0, 1, 2].map(flight);
    expect(Math.min(...seconds)).toBeGreaterThan(0.65);
    expect(seconds).toEqual([...seconds].sort((a, b) => b - a));
    expect(new Set(seconds).size).toBe(3);
  });

  it('sings less often while a bell is down, so there is time to drill', () => {
    /** Songs in a minute, with a bell in the floor or without. */
    const songs = (broken: number, isDown: boolean): number => {
      const g = endure(inFight());
      if (isDown) stick(g, 20);
      if (broken > 0) hurtBell(g, choirOf(g), bellAt(g, 0), 1e6);
      hold(g, { kind: 'rest', left: 0.1 });
      fixDice(g, 0.1);
      return run(g, 60).filter((e) => e.kind === 'bossWindup' && e.attack === 'sing').length;
    };
    for (const [broken, most] of [[0, 17], [1, 20]] as const) {
      expect(songs(broken, true), `${broken} broken`).toBeGreaterThan(10);
      expect(songs(broken, true), `${broken} broken`).toBeLessThanOrEqual(most);
      expect(songs(broken, true), `${broken} broken`).toBeLessThan(songs(broken, false) * 0.7);
    }
  });

  it('gives a rig a break after each bell that breaks', () => {
    for (const broken of [0, 1]) {
      const g = endure(inFight());
      breakBells(g, broken);
      hold(g, { kind: 'rest', left: 0.05 });
      hurtBell(g, choirOf(g), bellAt(g, 1), 1e6);
      g.events.length = 0;
      expect(until(g, () => g.events.some((e) => e.kind === 'bossWindup'))).toBeGreaterThan(1.5);
    }
  });

  it('hurts with a note once, and the note is gone', () => {
    const g = inFight();
    const c = hold(g);
    c.notes = [{ x: g.rig.x - 2, y: g.rig.y, vx: 5, vy: 0 }];
    expect(hurtBy(run(g, 1))).toEqual([14]);
    expect(c.notes).toEqual([]);
  });

  /** Watches a long fight and says how long each sign lasted, and how much each hit took. */
  const watch = (bossNumber: number, broken: number) => {
    const g = inFight(bossNumber, bossNumber * 10 + broken);
    breakBells(g, broken);
    const c = choirOf(g);
    const signs: Record<'drop' | 'sing' | 'hush', number[]> = { drop: [], sing: [], hush: [] };
    const since = { drop: 0, sing: 0, hush: 0 };
    let mostLoose = 0;
    const hits: number[] = [];
    for (let t = 0; t < 60; t += DT) {
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
      step(g, { ...NO_INPUT, left: t % 6 < 1.5, right: t % 6 > 3 && t % 6 < 4.5 }, DT);
      hits.push(...hurtBy(g.events));
      g.events.length = 0;
      const now = { drop: c.bells.some((bell) => bell.place.kind === 'shake'), sing: c.turn.kind === 'sing', hush: c.turn.kind === 'hush' };
      for (const sign of ['drop', 'sing', 'hush'] as const) {
        if (now[sign]) since[sign] += DT;
        else if (since[sign] > 0) { signs[sign].push(since[sign]); since[sign] = 0; }
      }
      mostLoose = Math.max(mostLoose, wholeBells(c).filter((bell) => bell.place.kind !== 'hang' && bell.place.kind !== 'rise').length);
    }
    return { signs, hits, mostLoose };
  };

  it('shows every attack for 0.7 seconds, drops one bell at a time, and takes no more than a fifth of a good hull', () => {
    for (const bossNumber of [1, bossAt('choir', 1), bossAt('choir', ROUNDS - 1), bossAt('choir', 33)]) {
      for (const broken of [0, 1, 2]) {
        const { signs, hits, mostLoose } = watch(bossNumber, broken);
        const name = `boss ${bossNumber}, ${broken} broken`;
        for (const [sign, seconds] of Object.entries(signs)) {
          expect(seconds.length, `${name}, ${sign}`).toBeGreaterThan(0);
          expect(Math.min(...seconds), `${name}, ${sign}`).toBeGreaterThan(0.69);
        }
        expect(mostLoose, name).toBe(1);
        expect(hits.length, name).toBeGreaterThan(2);
        expect(Math.max(...hits), name).toBeLessThanOrEqual(PARTS.hull.tiers[4]!.value / 5);
      }
    }
  });

  it('gets faster with each bell that breaks, and each time it comes back', () => {
    /** How often the bells sing in a minute if they do nothing else. */
    const songs = (bossNumber: number, broken: number): number => {
      const g = endure(inFight(bossNumber));
      breakBells(g, broken);
      fixDice(g, 0.1);
      return run(g, 60).filter((e) => e.kind === 'bossWindup').length;
    };
    expect(songs(1, 1)).toBeGreaterThan(songs(1, 0));
    expect(songs(1, 2)).toBeGreaterThan(songs(1, 1));
    expect(songs(bossAt('choir', 1), 0)).toBeGreaterThan(songs(1, 0));
    expect(songs(bossAt('choir', ROUNDS - 1), 2)).toBeGreaterThan(songs(1, 2));
    expect(bellHealth(bossAt('choir', 1))).toBeGreaterThan(bellHealth(1));
    expect(bellHealth(bossAt('choir', ROUNDS))).toBe(bellHealth(bossAt('choir', ROUNDS - 1)));
  });

  it('sends a shock into the last bell while it is down, about half of the time', () => {
    let shocks = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = endure(inFight(1, seed));
      const bell = bellAt(g, 1);
      for (const other of [0, 2]) hurtBell(g, choirOf(g), bellAt(g, other), 1e6);
      stick(g, 20, CHOIR.stuckSeconds);
      hold(g, { kind: 'rest', left: 0.3 });
      until(g, () => {
        const isShock = choirOf(g).turn.kind === 'shock' && bell.place.kind === 'stuck';
        if (isShock) shocks += 1;
        return isShock || bell.place.kind === 'rise';
      });
    }
    expect(shocks).toBeGreaterThan(4);
    expect(shocks).toBeLessThan(16);
  });

  it('loses a bell for good, sends one message, and closes the row', () => {
    const g = endure(inFight());
    breakBells(g, 1);
    hold(g);
    const events = run(g, 6);
    expect(events.filter((e) => e.kind === 'radio').map((e) => e.message.id)).toEqual(['half']);
    expect(bossHealth(g)).toEqual([0, 1, 1]);
    const [, left, right] = choirOf(g).bells.map((bell) => bell.x);
    expect((left! + right!) / 2).toBeCloseTo(g.rig.x);
    expect(right! - left!).toBeCloseTo(CHOIR.spacing);
  });

  it('is won by the drill, and sends its last message then', () => {
    const g = endure(inFight());
    for (const i of [0, 2]) hurtBell(g, choirOf(g), bellAt(g, i), 1e6);
    const bell = stick(g, 20);
    bell.hp = 5;
    standOn(g, bell);
    const events = run(g, 1, { down: true });
    expect(g.status.kind).toBe('won');
    expect(events.filter((e) => e.kind === 'radio').map((e) => e.message.id)).toEqual(['fall']);
    expect(events.filter((e) => e.kind === 'bossFell')).toHaveLength(1);
  });

  it('is beaten when the third bell breaks, and not before', () => {
    const g = endure(inFight());
    for (const [i, status] of [[0, 'active'], [1, 'active'], [2, 'won']] as const) {
      hurtBell(g, choirOf(g), bellAt(g, i), 1e6);
      expect(g.status.kind).toBe(status);
    }
    expect(g.boss.mode).toBe('fallen');
    expect(bossEchoes(g)).toBe(750);
  });

  it('is not beaten by a rig that was lost in the same moment', () => {
    const g = inFight();
    breakBells(g, 2);
    wreck(g, 'choir');
    hurtBell(g, choirOf(g), bellAt(g, 2), 1e6);
    expect(g.status.kind).toBe('wrecked');
    expect(bossEchoes(g)).toBe(0);
  });

  it('heals when the rig leaves, but does not repeat its message', () => {
    const g = endure(inFight());
    breakBells(g, 2);
    run(g, 0.1);
    expect(g.radioLog).toContain('half');
    g.rig.y = CEILING - 5;
    run(g, 0.1);
    expect(bossHealth(g).filter((share) => share > 0)).toHaveLength(1);
    g.rig.y = CEILING - 30;
    run(g, 0.1);
    expect(g.boss.mode).toBe('asleep');
    expect(bossHealth(g)).toEqual([1, 1, 1]);
    expect(choirOf(g).saidHalf).toBe(true);
  });

  it('starts nothing while the rig waits in the shaft above', () => {
    const g = endure(inFight());
    hold(g, { kind: 'rest', left: 0.1 });
    for (let t = 0; t < 10; t += DT) {
      Object.assign(g.rig, { x: 20.5, y: CEILING - 3, vx: 0, vy: 0 });
      step(g, NO_INPUT, DT);
    }
    expect(g.events.filter((e) => e.kind === 'bossWindup')).toEqual([]);
  });
});

describe('charges against the Choir', () => {
  it('break into a bell in the floor, once in three seconds, and not all the way', () => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    blastBoss(g, 20, FLOOR - 1, 2, 140);
    expect(bell.hp).toBeCloseTo(CHOIR.bellHp - 140 * CHOIR.blastShare);
    blastBoss(g, 20, FLOOR - 1, 2, 140);
    expect(bell.hp).toBeCloseTo(CHOIR.bellHp - 140 * CHOIR.blastShare);
    run(g, 3.1);
    blastBoss(g, 20, FLOOR - 1, 2, 140);
    expect(bell.hp).toBeCloseTo(CHOIR.bellHp - (1 + BLAST_FADE) * 140 * CHOIR.blastShare);
    expect(bell.hp).toBeGreaterThan(0);
  });

  it('do nothing out of reach', () => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    blastBoss(g, 20 + CHOIR.halfWidth + 3.2, FLOOR - 1, 2, 140);
    expect(bell.hp).toBe(CHOIR.bellHp);
    expect(g.boss.braced).toBe(0);
  });

  it('only shake a bell loose that hangs', () => {
    const g = endure(inFight());
    hold(g);
    blastBoss(g, bellAt(g, 0).x, CHOIR.hangY + 1, 1, 140);
    expect(bossHealth(g)).toEqual([1, 1, 1]);
    expect(choirOf(g).bells.map((bell) => bell.place.kind)).toEqual(['shake', 'hang', 'hang']);
    expect(g.boss.braced).toBe(3);
    run(g, 4);
    blastBoss(g, bellAt(g, 2).x, CHOIR.hangY + 1, 1, 140);
    expect(choirOf(g).bells.map((bell) => bell.place.kind)).toEqual(['stuck', 'hang', 'hang']);
  });

  /** Sets one from here and holds the rig in its place until it has gone off. */
  const setFrom = (g: Game, x: number, y: number, item: 'cap' | 'breach' = 'breach'): void => {
    Object.assign(g.rig, { x, y, vx: 0, vy: 0, grounded: false, onBoss: false });
    g.items[item] = 1;
    expect(useItem(g, item)).toBe(true);
    while (g.charges.length > 0) { step(g, NO_INPUT, DT); Object.assign(g.rig, { x, y, vx: 0, vy: 0 }); }
  };

  // How far the outline of the bell is below its crown there.
  it.each([[0, 0], [0.25, 0], [-0.46, 0.16], [0.62, 0.32], [-0.66, 0.83], [0.9, 1.78]])('land on a bell in the floor, on its outline %d tiles from the middle, and break into it', (side, lower) => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    setFrom(g, 20 + side, bell.y - CHOIR.height - 1.5);
    const blast = g.events.find((e) => e.kind === 'explosion');
    expect(blast?.y).toBeCloseTo(bell.y - CHOIR.height - RIG.halfHeight + lower, 1);
    expect(bell.hp).toBeCloseTo(CHOIR.bellHp - 140 * CHOIR.blastShare);
  });

  it.each([[3.2, true], [3.5, false]])('fall onto a bell in the floor from %d rows above it, and break into it: %s', (rows, counts) => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    setFrom(g, 20, bell.y - CHOIR.height - RIG.halfHeight - rows);
    expect(bell.hp).toBeCloseTo(CHOIR.bellHp - (counts ? 140 * CHOIR.blastShare : 0));
    expect(g.events.filter((e) => e.kind === 'blastSeen')).toHaveLength(counts ? 0 : 1);
  });

  it('land on a bell that hangs, and only shake it loose', () => {
    const g = endure(inFight());
    hold(g);
    setFrom(g, bellAt(g, 1).x, CHOIR.hangY - CHOIR.height - 3);
    expect(g.events.find((e) => e.kind === 'explosion')).toMatchObject({ y: CHOIR.hangY - CHOIR.height - RIG.halfHeight });
    expect(bossHealth(g)).toEqual([1, 1, 1]);
    expect(choirOf(g).bells.map((bell) => bell.place.kind)).toEqual(['hang', 'shake', 'hang']);
  });

  it.each([['left', { up: true, left: true }], ['right', { up: true, right: true }], ['straight up', { up: true }]])('land on a bell that hangs, also when the rig flies off: %s', (_, input) => {
    for (const rows of [0.5, 1.5, 3]) for (const side of [-0.9, 0, 0.9]) for (const item of ['cap', 'breach'] as const) {
      const g = endure(inFight());
      hold(g);
      Object.assign(g.rig, { x: bellAt(g, 1).x + side, y: CHOIR.hangY - CHOIR.height - RIG.halfHeight - rows, vx: 0, vy: 0, grounded: false });
      g.items[item] = 1;
      useItem(g, item);
      const events = run(g, 1.5, input);
      expect(bellAt(g, 1).place.kind, `${item} from ${rows} rows, ${side} to the side`).not.toBe('hang');
      expect(events.map((e) => e.kind)).not.toContain('blastSeen');
    }
  });

  it('fall through the place of a bell that is broken', () => {
    const g = endure(inFight());
    const bell = stick(g, 20);
    hurtBell(g, choirOf(g), bell, 1e6);
    hold(g);
    setFrom(g, 20, bell.y - CHOIR.height - 1);
    expect(g.events.find((e) => e.kind === 'explosion')).toMatchObject({ y: STANDING });
  });

  // Or a driver could peek out of the shaft, set one above a bell that is about to drop, and be gone before the blast.
  it.each([0, 1, 2, 3])('do nothing to a bell that drops, whenever they go off on its way: set %d tiles above it', (rows) => {
    let seen = 0;
    for (const item of ['cap', 'breach'] as const) for (const forked of [false, true]) for (const left of [0.05, 0.2, 0.4, 0.5, 0.54, 0.58, 0.62, 0.66, 0.9]) {
      const g = endure(inFight());
      hold(g);
      const bell = bellAt(g, 1);
      bell.place = { kind: 'shake', left, forked };
      setFrom(g, bell.x, CHOIR.hangY - CHOIR.height - RIG.halfHeight - rows, item);
      expect(bell.hp, `${item}, ${left} seconds before it drops`).toBe(CHOIR.bellHp);
      // It may have left the blast behind. If not, the Choir saw it coming.
      const isSeen = g.events.some((e) => e.kind === 'blastSeen');
      expect(g.boss.braced > 2.9).toBe(isSeen);
      if (isSeen) seen += 1;
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('count from the bell that they hit, and not from one that is closer when you set them', () => {
    const top = CHOIR.hangY - CHOIR.height - RIG.halfHeight;
    // Another bell comes up from the floor below the one that hangs.
    const over = endure(inFight());
    stick(over, 20).place = { kind: 'rise' };
    bellAt(over, 0).x = 20.4;
    setFrom(over, 20, top - 1.5);
    expect(bellAt(over, 0).place.kind).toBe('shake');
    // The bell itself comes up to where it hangs before the blast.
    const early = endure(inFight());
    Object.assign(stick(early, 20), { y: CHOIR.hangY + 3.2, place: { kind: 'rise' } });
    setFrom(early, 20, top - 1.5);
    expect(bellAt(early, 1).place.kind).toBe('shake');
    for (const g of [over, early]) expect(g.events.map((e) => e.kind)).not.toContain('blastSeen');
    // Between two bells it falls past the one that hangs, to the foot of the one in the floor.
    const beside = endure(inFight());
    const stuck = stick(beside, 20);
    bellAt(beside, 2).x = 20 + 2 * CHOIR.halfWidth + 0.1;
    setFrom(beside, 20 + CHOIR.halfWidth + 0.08, top - 1);
    expect(stuck.hp).toBe(CHOIR.bellHp);
    expect(beside.events.filter((e) => e.kind === 'blastSeen')).toHaveLength(1);
  });

  it('do not stop a bell that takes aim', () => {
    const g = endure(inFight());
    hold(g);
    Object.assign(g.rig, { x: 28, y: CEILING + 1 });
    g.items.cap = 1;
    expect(useItem(g, 'cap')).toBe(true);
    bellAt(g, 1).place = { kind: 'aim', left: 0.6 };
    run(g, 0.4);
    expect(g.charges).toHaveLength(1);
    expect(bellAt(g, 1).x).toBeGreaterThan(23);
  });

  it.each([
    ['a bell in the floor from the shaft', 'stuck', 20, CEILING - 2, false], ['a bell in the floor from under the ceiling', 'stuck', 20, CEILING + 1, false],
    ['a bell in the floor from the row of the hanging ones', 'stuck', 20, CHOIR.hangY - CHOIR.height - 1, true], ['a bell that hangs', 'hang', 20, CEILING + 1, true],
    ['the floor', 'stuck', 35, CEILING + 1, false], ['a bell that hangs, while another one is down', 'stuck', 20 + CHOIR.spacing, CEILING + 1, false],
  ] as const)('do nothing when they fall from too high, and the Choir only braces if they reach it: %s', (_, place, x, y, reaches) => {
    const g = endure(inFight());
    if (place === 'stuck') stick(g, 20);
    else hold(g);
    for (let row = CEILING - 5; row < CEILING; row++) for (const column of [19, 20]) setCell(g.world, column, row, CELL.empty);
    setFrom(g, x, y);
    expect(g.boss.braced > 2.9).toBe(reaches);
    expect(g.events.filter((e) => e.kind === 'blastSeen')).toHaveLength(reaches ? 1 : 0);
    expect(bossHealth(g)).toEqual([1, 1, 1]);
    expect(choirOf(g).bells.map((q) => q.place.kind)).toEqual(['hang', place, 'hang']);
  });

  it('do not reach a bell that hangs from below, and shake it loose if they go off in the air close to its side', () => {
    const crown = CHOIR.hangY - CHOIR.height;
    for (const [item, side, y, place] of [
      ['breach', 0, CHOIR.hangY + 0.5, 'hang'], ['breach', CHOIR.spacing / 2, crown + 1.3, 'shake'], ['breach', CHOIR.spacing / 2, crown + 2.8, 'hang'],
      ['cap', CHOIR.halfWidth + 1.5, crown, 'shake'], ['cap', CHOIR.halfWidth + 1.5, crown + 1.5, 'hang'], ['cap', CHOIR.halfWidth + 2.5, crown, 'hang'],
    ] as const) {
      const g = endure(inFight());
      hold(g);
      // The last bell has no other one on that side.
      setFrom(g, bellAt(g, 2).x + side, y, item);
      expect(choirOf(g).bells.map((bell) => bell.place.kind), `${item}, ${side} to the side, from ${y}`).toEqual(['hang', 'hang', place]);
      expect(bossHealth(g)).toEqual([1, 1, 1]);
    }
  });

  it('are refused by name while it is braced', () => {
    const g = endure(inFight());
    stick(g, 20);
    g.items.cap = 2;
    g.boss.braced = 2;
    expect(useItem(g, 'cap')).toBe(false);
    expect(g.events).toContainEqual({ kind: 'itemRefused', reason: 'The Choir is braced. One blast at a time' });
    expect(g.items.cap).toBe(2);
  });
});

describe('the tuning fork', () => {
  const refusal = (g: Game): string | null => {
    g.events.length = 0;
    if (useItem(g, 'fork')) return null;
    const [event] = g.events.filter((e) => e.kind === 'itemRefused');
    return event?.reason ?? 'no reason';
  };

  it('is for sale only in a run with the Choir', () => {
    for (const [bossNumber, isSold] of [[bossAt('keeper'), false], [bossAt('choir'), true], [bossAt('listener'), false], [bossAt('vise'), false], [bossAt('choir', 1), true]] as const) {
      const g = plainGame(1, bossNumber);
      g.cash = 1e6;
      expect(isOffered(g, 'fork')).toBe(isSold);
      expect(buyItem(g, 'fork')).toBe(isSold);
      expect(g.items.fork).toBe(Number(isSold));
      expect(isOffered(g, 'cap')).toBe(true);
    }
  });

  it('brings the nearest bell down, and it stays longer than one that drops by itself', () => {
    const g = endure(inFight());
    g.items.fork = 1;
    hold(g);
    g.rig.x = bellAt(g, 2).x + 0.5;
    expect(refusal(g)).toBeNull();
    expect(g.items.fork).toBe(0);
    until(g, () => bellAt(g, 2).place.kind === 'stuck', {}, 2);
    expect(until(g, () => bellAt(g, 2).place.kind === 'rise')).toBeCloseTo(CHOIR.forkedSeconds, 1);
    expect(CHOIR.forkedSeconds).toBeGreaterThan(CHOIR.stuckSeconds + 1);
  });

  it('leaves time to step away', () => {
    const g = endure(inFight());
    g.items.fork = 1;
    hold(g);
    useItem(g, 'fork');
    const c = choirOf(g);
    expect(until(g, () => c.bells.some((bell) => bell.place.kind === 'fall'))).toBeGreaterThan(0.69);
  });

  it('keeps the other bells quiet while that one is down', () => {
    const g = endure(inFight());
    g.items.fork = 1;
    hold(g, { kind: 'rest', left: 0.1 });
    useItem(g, 'fork');
    g.events.length = 0;
    const events = run(g, CHOIR.looseSeconds + CHOIR.forkedSeconds);
    expect(events.filter((e) => e.kind === 'bossWindup')).toEqual([]);
  });

  it('costs nothing when no bell would answer, and says why', () => {
    const g = endure(inFight());
    g.items.fork = 5;
    hold(g);
    expect(refusal(g)).toBeNull();
    expect(refusal(g)).toBe('One bell is loose already');
    until(g, () => choirOf(g).bells.every((bell) => bell.place.kind === 'hang'), {}, 12);
    hold(g);
    expect(refusal(g)).toBe('The bells still ring from the last hit');
    until(g, () => choirOf(g).ringing === 0, {}, CHOIR.ringSeconds);
    hold(g);
    for (const bell of choirOf(g).bells) bell.place = { kind: 'rise' };
    expect(refusal(g)).toBe('Wait until the bell is back up');
    expect(g.items.fork).toBe(4);
  });

  it('does nothing anywhere else', () => {
    const g = plainGame(1, 1);
    g.items.fork = 1;
    expect(refusal(g)).toBe('Nothing here answers a tuning fork');
    const keeper = plainGame(1, 0);
    keeper.items.fork = 1;
    Object.assign(keeper.rig, { x: 6, y: CEILING + 3 });
    run(keeper, 0.1);
    expect(refusal(keeper)).toBe('Nothing here answers a tuning fork');
    expect([g.items.fork, keeper.items.fork]).toEqual([1, 1]);
  });
});

describe('a slam on the Choir', () => {
  const CROWN = CHOIR.hangY - CHOIR.height - RIG.halfHeight;
  /** The rig in the air over a column, this many rows above where it would touch. */
  function over(g: Game, x: number, touch: number, rows = 4): void {
    placeRig(g, x, touch - rows);
    g.events.length = 0;
  }
  /** Falls with a tap on Down, until the rig hits a bell. */
  function slam(g: Game): GameEvent[] {
    const events: GameEvent[] = [];
    for (let t = 0; t < 3; t += DT) {
      // The first step lets go of a press from before.
      step(g, { ...NO_INPUT, down: t > 0 && t < 2 * DT }, DT);
      events.push(...g.events.splice(0));
      if (events.some((e) => e.kind === 'bossSlammed')) return events;
    }
    throw new Error('it hit no bell');
  }
  const sung = (i: number, left = 5): Turn => ({ kind: 'sing', bell: i, left });
  const wasted = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'hitWasted' ? [e.why] : []));

  it('breaks the song of a white bell, which drops with the rig on it and stays down as long as a forked one', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x + 0.3, CROWN);
    const hull = g.rig.hull;
    expect(slam(g).map((e) => e.kind)).toContain('songBroken');
    const bell = bellAt(g, 1);
    const rode = until(g, () => {
      hold(g);
      expect(g.rig.onBoss).toBe(true);
      expect(g.rig.y).toBeCloseTo(bell.y - CHOIR.height - RIG.halfHeight, 5);
      return bell.place.kind !== 'fall';
    });
    // As long as any other bell takes to fall.
    const other = endure(inFight());
    hold(other);
    bellAt(other, 1).place = { kind: 'fall', vy: 0, forked: false, ridden: false };
    expect(rode).toBeCloseTo(until(other, () => bellAt(other, 1).place.kind === 'stuck'), 1);
    expect([bell.place.kind, bell.hp, choirOf(g).notes.length]).toEqual(['stuck', CHOIR.bellHp, 0]);
    expect(g.rig.hull).toBe(hull);
    // The bells do not ring after this, so a fork or a slam can call the next one.
    expect(choirOf(g).ringing).toBe(0);
    expect(until(g, () => { hold(g); return bell.place.kind === 'rise'; }, {}, 9)).toBeCloseTo(6.5, 1);
    expect(CHOIR.forkedSeconds).toBe(6.5);
  });

  it('leaves the drill without a hold until the bell is in the floor', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x, CROWN);
    slam(g);
    const bell = bellAt(g, 1);
    until(g, () => {
      if (bell.place.kind === 'fall') expect(bell.hp).toBe(CHOIR.bellHp);
      return bell.place.kind === 'stuck';
    }, { down: true });
    run(g, 0.2, { down: true });
    expect(bell.hp).toBeLessThan(CHOIR.bellHp - 1);
  });

  it('leaves a rig alone that flies off the bell while it drops', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x, CROWN);
    slam(g);
    until(g, () => bellAt(g, 1).place.kind === 'stuck', { up: true });
    expect(g.rig.onBoss).toBe(false);
    expect(g.rig.y).toBeLessThan(CROWN + 1);
  });

  it('breaks no song that another bell sings, and none of a bell that has come loose', () => {
    const g = endure(inFight());
    hold(g, sung(0));
    over(g, bellAt(g, 1).x, CROWN);
    expect(slam(g).map((e) => e.kind)).not.toContain('songBroken');
    expect(choirOf(g).bells.map((bell) => bell.place.kind)).toEqual(['hang', 'shake', 'hang']);
    // Now this one would sing, but a fork or a blast has just shaken it loose.
    const loose = endure(inFight());
    hold(loose, sung(1));
    bellAt(loose, 1).place = { kind: 'shake', left: 5, forked: true };
    over(loose, bellAt(loose, 1).x, CROWN);
    expect(wasted(slam(loose))).toEqual(['One bell is loose already']);
    expect(bellAt(loose, 1).place.kind).toBe('shake');
  });

  it('hits the crown that it lands on, and not the bell in the floor below that', () => {
    const g = endure(inFight());
    const stuck = stick(g, bellAt(g, 2).x);
    over(g, bellAt(g, 2).x, CROWN);
    expect(wasted(slam(g))).toEqual(['One bell is loose already']);
    expect(stuck.hp).toBe(CHOIR.bellHp);
  });

  it('finds a crown on every bell but one that drops on its own. Without it, only one in the floor or under the rig holds', () => {
    const places: readonly (readonly [BellPlace, boolean, boolean])[] = [
      [{ kind: 'hang' }, false, true], [{ kind: 'aim', left: 1 }, false, true], [{ kind: 'shake', left: 1, forked: false }, false, true],
      [{ kind: 'fall', vy: 0, forked: false, ridden: false }, false, false], [{ kind: 'fall', vy: 0, forked: false, ridden: true }, true, true],
      [{ kind: 'stuck', left: 1, forked: false, slammed: false }, true, true], [{ kind: 'rise' }, false, true],
    ];
    const c = choirOf(inFight());
    for (const [place, holds, isHit] of places) {
      for (const bell of c.bells) bell.place = place;
      expect([choirPlatforms(c, false).length > 0, choirPlatforms(c, true).length > 0], place.kind).toEqual([holds, isHit]);
    }
  });

  // Or a rig could come down the shaft, break a song, drill for a moment, and be back up before anything can hit it.
  it('makes another bell sing at once', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x, CROWN);
    slam(g);
    run(g, 2 * DT);
    const { turn } = choirOf(g);
    expect(turn.kind).toBe('sing');
    expect(turn.kind === 'sing' && turn.bell).not.toBe(1);
    // The rig rides down, leaves a charge, and goes. The notes come long before it is back above the bells.
    until(g, () => bellAt(g, 1).place.kind === 'stuck');
    g.items.breach = 1;
    expect(useItem(g, 'breach')).toBe(true);
    until(g, () => choirOf(g).notes.length > 0, { up: true });
    expect(g.rig.y).toBeGreaterThan(CROWN + 2.5);
  });

  it('is no safe way to win from the shaft: every stay that is worth anything gets hit', () => {
    // With a charge, the driver leaves it on the bell and goes as soon as a person can.
    for (const [seconds, charges] of [[0.7, 0], [0.9, 0], [1.2, 0], [0.1, 9]] as const) {
      const g = inFight();
      g.items.breach = charges;
      for (let y = CEILING - 6; y < CEILING; y++) for (const x of [18, 19, 20, 21]) setCell(g.world, x, y, CELL.empty);
      hold(g, { kind: 'rest', left: 1 });
      placeRig(g, 20, CEILING - 1);
      const events: GameEvent[] = [];
      const fly = (y: number): Partial<Controls> => ({ up: g.rig.y + g.rig.vy * 0.12 > y, left: g.rig.x > 20.2, right: g.rig.x < 19.8 });
      let onFor = 0;
      let isDone = false;
      for (let t = 0; t < 110 && g.status.kind === 'active'; t += DT) {
        const c = choirOf(g);
        g.rig.fuel = maxFuel(g);
        const isDown = c.bells.some((bell) => !['hang', 'rise'].includes(bell.place.kind));
        if (!isDown) isDone = false;
        onFor = g.rig.onBoss ? onFor + DT : 0;
        if (g.rig.onBoss && c.bells.some((bell) => bell.place.kind === 'stuck')) useItem(g, 'breach');
        const white = c.turn.kind === 'sing' ? bellAt(g, c.turn.bell) : null;
        let input: Partial<Controls> = fly(isDown || c.notes.length > 0 || c.bells.some((bell) => bell.place.kind === 'rise') ? CEILING - 1.5 : CEILING + 0.6);
        if (g.rig.onBoss && onFor < seconds + 0.42 && !isDone) input = { down: true };
        else if (g.rig.onBoss) isDone = true;
        else if (!isDown && white && (g.rig.press === 'new' || g.rig.y < CROWN - 5)) input = { down: true, left: g.rig.x > white.x + 0.2, right: g.rig.x < white.x - 0.2 };
        step(g, { ...NO_INPUT, ...input }, DT);
        events.push(...g.events.splice(0));
      }
      expect(events.filter((e) => e.kind === 'songBroken').length, `${seconds} s`).toBeGreaterThan(1);
      expect(hurtBy(events).length, `${seconds} s`).toBeGreaterThan(0);
    }
  });

  it('only shakes a bell loose that hangs, and throws the rig back up', () => {
    const g = endure(inFight());
    hold(g);
    over(g, bellAt(g, 1).x, CROWN);
    const events = slam(g);
    expect(events.map((e) => e.kind)).not.toContain('songBroken');
    // It is no fork, so this one does not stay down longer.
    expect(choirOf(g).bells.map((bell) => bell.place)).toMatchObject([{ kind: 'hang' }, { kind: 'shake', forked: false }, { kind: 'hang' }]);
    expect(CHOIR.ringSeconds).toBe(16);
    expect(choirOf(g).ringing).toBeCloseTo(CHOIR.ringSeconds, 1);
    expect(bossHealth(g)).toEqual([1, 1, 1]);
    expect(g.rig.vy).toBeLessThan(-5);
    expect([g.rig.onBoss, g.rig.grounded]).toEqual([false, false]);
    const from = g.rig.y;
    let top = from;
    until(g, () => { top = Math.min(top, g.rig.y); return g.rig.vy > 0; });
    expect(from - top).toBeCloseTo(1.1, 0);
    // That keeps the rig out from under the bell.
    g.rig.mercy = 0;
    const fell = until(g, () => { hold(g); return bellAt(g, 1).place.kind === 'stuck'; }, {}, 3);
    expect(fell).toBeGreaterThan(0.1);
    expect(hurtBy(g.events)).toEqual([]);
    // While the bells ring, neither a slam nor a fork calls down another one.
    hold(g);
    for (const bell of choirOf(g).bells) Object.assign(bell, { y: CHOIR.hangY, place: { kind: 'hang' } });
    over(g, bellAt(g, 2).x, CROWN);
    expect(wasted(slam(g))).toEqual(['The bells still ring from the last hit']);
    expect(choirOf(g).bells.every((bell) => bell.place.kind === 'hang')).toBe(true);
    until(g, () => { hold(g); return choirOf(g).ringing === 0; }, {}, CHOIR.ringSeconds);
    over(g, bellAt(g, 2).x, CROWN);
    expect(wasted(slam(g))).toEqual([]);
    expect(bellAt(g, 2).place.kind).toBe('shake');
  });

  it('does nothing to a bell on its way back up, and says so', () => {
    const g = endure(inFight());
    // It leaves the floor while the rig falls onto it.
    const bell = stick(g, 20, 0.7);
    over(g, bell.x, CROWN);
    expect(wasted(slam(g))).toEqual(['Wait until the bell is back up']);
    expect(bell.place.kind).toBe('rise');
    expect(g.rig.vy).toBeLessThan(-5);
  });

  it('does nothing to a bell that hangs while another one is loose, and a charge says so too', () => {
    const g = endure(inFight());
    stick(g, 20);
    over(g, bellAt(g, 0).x, CROWN);
    expect(wasted(slam(g))).toEqual(['One bell is loose already']);
    expect(bellAt(g, 0).place.kind).toBe('hang');
    g.events.length = 0;
    blastBoss(g, bellAt(g, 0).x, CROWN, 1, 50);
    expect(wasted(g.events)).toEqual(['One bell is loose already']);
    expect(g.boss.braced).toBe(0);
  });

  it('on a white bell sends the one that is down back up', () => {
    const g = endure(inFight());
    const stuck = stick(g, 20);
    hold(g, sung(0));
    over(g, bellAt(g, 0).x, CROWN);
    slam(g);
    expect([stuck.place.kind, bellAt(g, 0).place.kind]).toEqual(['rise', 'fall']);
  });

  it('takes a third of the full health of a bell in the floor, once each time it is down', () => {
    for (const bossNumber of [1, bossAt('choir', 1)]) {
      const g = endure(inFight(bossNumber));
      const bell = stick(g, 20);
      const [full, touch] = [bellHealth(bossNumber), bell.y - CHOIR.height - RIG.halfHeight];
      over(g, 20, touch);
      expect(slam(g).filter((e) => e.kind === 'bossHurt')).toEqual([{ kind: 'bossHurt', x: 20, y: bell.y - CHOIR.height }]);
      expect(bell.hp).toBeCloseTo(full * 2 / 3, 5);
      expect(choirOf(g).ringing).toBe(0);
      over(g, 20, touch);
      expect(wasted(slam(g))).toEqual(['It takes one slam while it is down']);
      expect(bell.hp).toBeCloseTo(full * 2 / 3, 5);
      stick(g, 20);
      over(g, 20, touch);
      slam(g);
      expect(bell.hp).toBeCloseTo(full / 3, 5);
      stick(g, 20);
      over(g, 20, touch);
      slam(g);
      expect(bossHealth(g)[1]).toBeCloseTo(0, 5);
    }
  });

  it('hurts a bell that came down on its own', () => {
    const g = endure(inFight());
    hold(g);
    const bell = bellAt(g, 1);
    bell.place = { kind: 'fall', vy: 0, forked: false, ridden: false };
    placeRig(g, bell.x + 6, CEILING + 1);
    until(g, () => bell.place.kind === 'stuck');
    over(g, bell.x, bell.y - CHOIR.height - RIG.halfHeight);
    slam(g);
    expect(bell.hp).toBeLessThan(CHOIR.bellHp - 1);
  });

  it('counts for the bell that it brings down, so no second one hurts it there', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x, CROWN);
    slam(g);
    const bell = bellAt(g, 1);
    until(g, () => { hold(g); return bell.place.kind === 'stuck'; });
    over(g, bell.x, bell.y - CHOIR.height - RIG.halfHeight);
    slam(g);
    expect(bell.hp).toBe(CHOIR.bellHp);
  });

  it('puts the rig on the floor for the shock when it comes down during the silence', () => {
    const g = inFight();
    stick(g, 20);
    hold(g, { kind: 'hush', left: 0.9 });
    over(g, 20, CHOIR.stuckY - CHOIR.height - RIG.halfHeight);
    slam(g);
    expect(run(g, 0.6).map((e) => e.kind)).toContain('shocked');
  });

  it('does not miss a bell that follows the rig, because the bells wait', () => {
    const g = endure(inFight());
    hold(g);
    // Its place is far to the side, so without the slam it would slide away.
    choirOf(g).center = 10;
    bellAt(g, 1).x = 20;
    over(g, 20, CROWN, 6);
    slam(g);
    expect(bellAt(g, 1).x).toBeGreaterThan(18.5);
    expect(bellAt(g, 1).place.kind).toBe('shake');
    // They do not wait for a key that was down before the fall.
    const held = endure(inFight());
    hold(held);
    choirOf(held).center = 10;
    bellAt(held, 1).x = 20;
    over(held, 20, CROWN, 6);
    held.rig.press = 'old';
    run(held, 0.5, { down: true });
    expect(bellAt(held, 1).x).toBeLessThan(18);
  });

  it('gets a white bell for 1.4 seconds, and never less than 1.2. The answer to a broken song is faster', () => {
    const SONG = { kind: 'rest', left: 0 } satisfies Turn;
    /** Seconds that the next song is white, with one bell in this place. */
    const white = (bossNumber: number, broken: number, place: BellPlace): number => {
      const g = endure(inFight(bossNumber));
      breakBells(g, broken);
      hold(g, SONG);
      choirOf(g).attacksMade = 0;
      bellAt(g, 2).place = place;
      until(g, () => choirOf(g).turn.kind === 'sing', {}, 1);
      const { turn } = choirOf(g);
      return Math.round(turn.left * 100) / 100;
    };
    const falls = (ridden: boolean): BellPlace => ({ kind: 'fall', vy: 0, forked: false, ridden });
    expect(white(1, 0, { kind: 'hang' })).toBe(1.4);
    expect(white(1, 0, falls(false))).toBe(1.4);
    expect(white(1, 0, falls(true))).toBe(0.75);
    // Every sign of an attack lasts at least 0.7 seconds.
    expect(white(bossAt('choir', 2), 1, falls(true))).toBe(0.7);
    expect(white(bossAt('choir', 2), 2, { kind: 'hang' })).toBe(1.2);
  });

  it('has 3 seconds between two songs while a bell is down, and half of that is enough otherwise', () => {
    for (const [isDown, seconds] of [[true, 3], [false, 1.5]] as const) {
      const g = endure(inFight());
      if (isDown) stick(g, 20);
      hold(g, sung(0, DT));
      run(g, DT);
      expect(choirOf(g).turn).toEqual({ kind: 'rest', left: seconds });
    }
  });

  it('has time to break a song from right under the ceiling, in every round and with any bells left', () => {
    for (const bossNumber of [0, 1, 2, 3].map((round) => bossAt('choir', round))) for (const broken of [0, 1, 2]) {
      const g = endure(inFight(bossNumber));
      breakBells(g, broken);
      hold(g, { kind: 'rest', left: 0.5 });
      g.rig.mercy = 1e9;
      // The rig waits under the ceiling. A person needs a quarter of a second to see the white bell.
      placeRig(g, bellAt(g, 2).x, CEILING + 1);
      let white = 0;
      const events: GameEvent[] = [];
      for (let t = 0; t < 5 && !events.some((e) => e.kind === 'bossSlammed'); t += DT) {
        const c = choirOf(g);
        if (c.turn.kind === 'sing') white += DT;
        const drops = white > 0.25;
        const bell = c.turn.kind === 'sing' ? bellAt(g, c.turn.bell) : bellAt(g, 2);
        step(g, { ...NO_INPUT, down: drops, up: !drops && g.rig.y + g.rig.vy * 0.12 > CEILING + 1, left: g.rig.x + g.rig.vx * 0.2 > bell.x + 0.3, right: g.rig.x + g.rig.vx * 0.2 < bell.x - 0.3 }, DT);
        events.push(...g.events.splice(0));
      }
      expect(events.map((e) => e.kind), `boss ${bossNumber}, ${broken} broken`).toContain('songBroken');
    }
  });

  it('is what a rig above the bells is for: the bell below it always sings, and none drops', () => {
    for (const roll of [0.1, 0.5, 0.9]) {
      const g = endure(inFight());
      choirOf(g).attacksMade = 1;
      fixDice(g, roll);
      hold(g, { kind: 'rest', left: DT });
      placeRig(g, bellAt(g, 2).x, CEILING + 1);
      run(g, 3 * DT);
      expect(choirOf(g).turn, `dice ${roll}`).toMatchObject({ kind: 'sing', bell: 2 });
      expect(choirOf(g).bells.every((bell) => bell.place.kind === 'hang')).toBe(true);
    }
  });

  it('makes only the bell sing that is below the rig. Once the rig is lower than the crowns, any bell sings or one drops', () => {
    const next = (y: number, roll: number, attacksMade: number): Choir => {
      const g = endure(inFight());
      choirOf(g).attacksMade = attacksMade;
      fixDice(g, roll);
      hold(g, { kind: 'rest', left: DT });
      placeRig(g, bellAt(g, 2).x, y);
      run(g, 1.5 * DT);
      return choirOf(g);
    };
    const crown = CHOIR.hangY - CHOIR.height;
    expect(next(crown - 0.1, 0.5, 1).turn).toMatchObject({ kind: 'sing', bell: 2 });
    expect(next(crown + 0.1, 0.5, 1).bells.map((bell) => bell.place.kind)).toEqual(['hang', 'hang', 'aim']);
    const { turn } = next(crown + 0.1, 0.9, 0);
    expect(turn.kind).toBe('sing');
    expect(turn.kind === 'sing' && turn.bell).not.toBe(2);
  });

  it('is not needed: Down that was held all the way falls past the bells that hang', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x, CROWN);
    g.rig.press = 'old';
    const events = run(g, 1.5, { down: true });
    expect(events.map((e) => e.kind)).not.toContain('bossSlammed');
    expect(choirOf(g).bells.every((bell) => bell.place.kind === 'hang')).toBe(true);
  });

  it('goes on in a save, also while the rig rides the bell', () => {
    const g = endure(inFight());
    hold(g, sung(1));
    over(g, bellAt(g, 1).x, CROWN);
    let saved = 0;
    for (let i = 0; i < 300; i++) {
      step(g, { ...NO_INPUT, down: i === 0 }, DT);
      g.events.length = 0;
      const { kind } = bellAt(g, 1).place;
      if (i % 12 > 0 && !(kind === 'fall' && i % 3 === 0)) continue;
      const copy = load(serialize(g));
      copy.rig.mercy = 1e9;
      expect(copy.boss).toEqual(g.boss);
      const twin = structuredClone(g.boss);
      run(copy, 0.3);
      if (kind === 'fall') { saved += 1; expect(copy.rig.onBoss).toBe(true); }
      expect(g.boss).toEqual(twin);
    }
    expect(saved).toBeGreaterThan(3);
  });
});

const load = (text: string): Game => {
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${JSON.stringify(loaded)}`);
  return loaded.game;
};

describe('a save in the fight with the Choir', () => {
  it('goes on exactly as it was, from every phase', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 4; seed++) {
      const g = inFight(bossAt('choir', 1), seed);
      g.items.fork = 9;
      const c = choirOf(g);
      for (let t = 0; t < 60 && seen.size < 11; t += DT) {
        Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
        if (t > 30 && t % 4 < DT) useItem(g, 'fork');
        step(g, { ...NO_INPUT, left: t % 5 < 1, right: t % 5 > 2 && t % 5 < 3 }, DT);
        g.events.length = 0;
        const phases = [c.turn.kind, ...c.bells.map((bell) => bell.place.kind + ('forked' in bell.place && bell.place.forked ? ' by a fork' : ''))];
        if (c.notes.length > 0) phases.push('notes');
        const fresh = phases.filter((phase) => !seen.has(phase));
        if (fresh.length === 0) continue;
        for (const phase of fresh) seen.add(phase);
        const [one, two] = [load(serialize(g)), load(serialize(g))];
        expect(two.boss, fresh.join()).toEqual(g.boss);
        run(one, 1.5, { right: true });
        run(two, 1.5, { right: true });
        const three = load(serialize(two));
        run(one, 1.5, { right: true });
        run(three, 1.5, { right: true });
        expect(three.boss, fresh.join()).toEqual(one.boss);
        expect(three.rig, fresh.join()).toEqual(one.rig);
      }
    }
    expect([...seen].sort()).toEqual([
      'aim', 'fall', 'fall by a fork', 'hang', 'hush', 'notes', 'rest', 'rise', 'shake', 'shake by a fork', 'shock', 'sing', 'stuck', 'stuck by a fork']
      .filter((phase) => seen.has(phase)));
    for (const phase of ['aim', 'shake', 'fall', 'stuck', 'rise', 'sing', 'hush', 'shock', 'notes']) expect(seen).toContain(phase);
  });

  it('loses only the trip when the bells in it make no sense', () => {
    const g = inFight();
    /** What the boss does in a save with this edit, and whether the rig is back in town. */
    const after = (edit: (fight: Record<string, unknown>) => void): readonly [string, boolean] => {
      const data = JSON.parse(serialize(g));
      edit(data.fight);
      const loaded = load(JSON.stringify(data));
      return [loaded.boss.mode, loaded.rig.y < 0];
    };
    const bells = (hp: number, kind: string): object[] => [1, 2, 3].map(() => ({ x: 20, y: CHOIR.hangY, hp, place: { kind } }));
    expect(after(() => {})).toEqual(['fighting', false]);
    expect(after((fight) => { fight['bells'] = bells(9, 'hang'); })).toEqual(['fighting', false]);
    expect(after((fight) => { fight['bells'] = []; })).toEqual(['asleep', true]);
    expect(after((fight) => { fight['bells'] = bells(0, 'hang'); })).toEqual(['asleep', true]);
    expect(after((fight) => { fight['bells'] = bells(9, 'swing'); })).toEqual(['asleep', true]);
    expect(after((fight) => { fight['turn'] = { kind: 'solo', left: 1 }; })).toEqual(['asleep', true]);
  });

  it('has no forks in it if it is from before there were any', () => {
    const g = plainGame(1, 0);
    const data = JSON.parse(serialize(g));
    delete data.items.fork;
    expect(load(JSON.stringify(data)).items.fork).toBe(0);
    data.items.fork = 3;
    expect(load(JSON.stringify(data)).items.fork).toBe(3);
  });
});
