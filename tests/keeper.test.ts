import { describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { dangerAt } from '../src/sim/boss';
import { step } from '../src/sim/game';
import { BACK_MOVES, KEEPER, keeperHealth, LANE, signOf, type Attack, type AttackKind, type BackMove, type Keeper, type Lane } from '../src/sim/keeper';
import { loadGame, serialize } from '../src/sim/save';
import { createGame, maxHull, NO_INPUT, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { bombKeeper, enterKeeper, simulateKeeper, STYLES, toward, type Style } from './keeperPilot';
import { DT, keeperOf, run, until } from './helpers';

/** The letters that the radio types in a second. See `RadioPanel`. */
const LETTERS = 48;

/** A rig that stands on the back of a Keeper that has just woken up. Nothing breaks it. */
function onBack(seed = 1, said: readonly string[] = []): Game {
  const g = enterKeeper(seed, 4);
  g.radioLog.push(...said);
  const k = keeperOf(g);
  Object.assign(g.rig, { x: k.x, y: k.y - KEEPER.halfHeight - RIG.halfHeight - 0.05, vx: 0, vy: 0, hull: 1e9, fuel: 1e9 });
  return g;
}

interface Sign { readonly kind: AttackKind; readonly at: number; readonly shows: number; readonly said: string }

/** Every sign that the Keeper shows in this time, how long it does, and what comes over the radio with it. */
function signs(g: Game, seconds: number, drive: (g: Game) => Partial<Controls> = () => ({})): readonly Sign[] {
  const list: Sign[] = [];
  let events: GameEvent[] = [];
  for (let t = 0; t < seconds; t += DT) {
    const before = keeperOf(g).attack;
    step(g, { ...NO_INPUT, ...drive(g) }, DT);
    events = g.events.splice(0);
    const { attack } = keeperOf(g);
    if (attack === before || attack.kind !== 'windup') continue;
    const said = events.flatMap((event) => (event.kind === 'radio' ? [event.message.text] : [])).join(' ');
    list.push({ kind: signOf(attack), at: t, shows: attack.left, said });
  }
  return list;
}

/** Keeps the rig over the middle of the back, wherever an attack throws it. */
const stay = (g: Game): Partial<Controls> => {
  const k = keeperOf(g);
  const isLow = !g.rig.onBoss && g.rig.y > k.y - KEEPER.halfHeight;
  return { left: g.rig.x > k.x + 0.2, right: g.rig.x < k.x - 0.2, up: isLow };
};

describe('what Quill says in the fight', () => {
  it('is typed and read before the first spines come out', () => {
    const g = createGame(1);
    const k = keeperOf(g);
    Object.assign(g.rig, { x: k.x, y: k.y - KEEPER.halfHeight - 2, hull: 1e9, fuel: 1e9 });
    let text = '';
    const seconds = until(g, () => {
      for (const event of g.events.splice(0)) if (event.kind === 'radio' && event.message.trigger.kind === 'bossWakes') text = event.message.text;
      return k.attack.kind === 'spines';
    });
    expect(text).toMatch(/spines glow/);
    // A person reads about 20 letters in a second.
    expect(seconds).toBeGreaterThan(text.length / 20 + 1);
  });

  it('comes with each other sign the first time that it shows, and that one shows long enough to read it', () => {
    const list = signs(onBack(), 90, stay);
    for (const kind of ['half', 'leap', 'rubble'] as const) {
      const [first, ...later] = list.filter((sign) => sign.kind === kind);
      expect(first?.said, kind).not.toBe('');
      expect(first?.shows, kind).toBeGreaterThan((first?.said.length ?? 0) / LETTERS + 0.75);
      expect(later.length, kind).toBeGreaterThan(0);
      for (const sign of later) { expect(sign.said).toBe(''); expect(sign.shows).toBeLessThan(1.2); }
    }
  });

  it('is not said again to a driver who comes back, and only the first spines show longer for them', () => {
    const said = ['wake', 'sign.half', 'sign.leap', 'sign.rubble', 'sign.slam'];
    const list = signs(onBack(1, said), 60, stay);
    expect(list.map((sign) => sign.said).join('')).toBe('');
    expect(list[0]).toMatchObject({ kind: 'spines', at: expect.closeTo(2.5, 1) });
    for (const sign of list.slice(1)) expect(sign.shows, sign.kind).toBeLessThan(1.2);
  });
});

/** Everything that Quill says about the signs, so none of them shows longer than usual. */
const SAID = ['wake', 'sign.half', 'sign.leap', 'sign.rubble', 'sign.slam'];
const HOLD = 1e3;
const back = (k: Keeper): number => k.y - KEEPER.halfHeight;

/** A fight in which the Keeper is about to do this, with the rig over its back: this far from the middle, and this high above. */
function facing(attack: Attack, at: number, up = 0, g = onBack(1, SAID)): Game {
  const k = keeperOf(g);
  Object.assign(k, { mode: 'fighting', x: 20, y: FLOOR - KEEPER.halfHeight, attack: { ...attack }, lastMove: 'spines', repeats: 1, paired: false, shards: [], waves: [], rocks: [] });
  Object.assign(g.rig, { x: k.x + at, y: back(k) - RIG.halfHeight - up, vx: 0, vy: 0, mercy: 0, hull: 1e9, fuel: 1e9, onBoss: up === 0, grounded: up === 0 });
  return g;
}

/** The keys to a place over its back, wherever it is, or where its back was. */
const keysTo = (g: Game, at: number, up: number, middle = keeperOf(g).x): Partial<Controls> => {
  const keys = toward(g, middle + at, back(keeperOf(g)) - RIG.halfHeight - up);
  return up === 0 ? { ...keys, up: false, down: true } : keys;
};

/** The damage that the rig takes until this attack is over. The driver goes to a place at once, or after a while. */
function damage(g: Game, at: number, up: number, after = 0): number {
  const { hull, x } = g.rig;
  const k = keeperOf(g);
  const start = { at: x - k.x, up: back(k) - RIG.halfHeight - g.rig.y };
  for (let t = 0; t < 4; t += DT) {
    const { attack } = k;
    if (attack.kind === 'stalk') { attack.left = HOLD; if (k.rocks.length === 0) break; }
    step(g, { ...NO_INPUT, ...(t < after ? keysTo(g, start.at, start.up, 20) : keysTo(g, at, up, 20)) }, DT);
  }
  return hull - g.rig.hull;
}

const SPINES: Attack = { kind: 'windup', next: 'spines', left: 0.75 };
const LEFT_HALF: Attack = { ...SPINES, side: -1 };
const LEAP: Attack = { kind: 'windup', next: 'leap', left: 0.85 };
const rubble = (free: Lane): Attack => ({ kind: 'windup', next: 'rubble', left: 0.75, free });

describe('what the Keeper does to a rig on its back', () => {
  it('begins with the whole spines, and then takes any of the four, but none three times in a row', () => {
    const moves = [1, 2, 3].map((seed) => signs(onBack(seed, SAID), 120, stay).map(({ kind }) => kind).filter((kind): kind is BackMove => BACK_MOVES.some((move) => move === kind)));
    for (const list of moves) {
      expect(list[0]).toBe('spines');
      expect(list.length).toBeGreaterThan(25);
      expect(new Set(list)).toEqual(new Set(BACK_MOVES));
      list.forEach((move, i) => { expect(new Set(list.slice(i, i + 3)).size, `${move} ${i}`).toBeGreaterThan(i < list.length - 2 ? 1 : 0); });
    }
    expect(moves[0]).not.toEqual(moves[1]);
  });

  it('shows each of them for 0.75 s or longer', () => {
    for (const hp of [1300, 300]) {
      const g = onBack(2, SAID);
      for (const { kind, shows } of signs(g, 60, (it) => { keeperOf(it).hp = hp; return stay(it); })) {
        if (BACK_MOVES.some((move) => move === kind)) expect(shows, kind).toBeGreaterThanOrEqual(0.75);
      }
    }
  });

  it('waits for a time that varies, or not at all before the second of two', () => {
    const pauses = (hp: number): readonly number[] => {
      const g = onBack(3, SAID);
      const k = keeperOf(g);
      const list: number[] = [];
      let before: Attack = k.attack;
      for (let t = 0; t < 90; t += DT) {
        k.hp = hp;
        step(g, { ...NO_INPUT, ...stay(g) }, DT);
        g.events.length = 0;
        if (k.attack !== before && k.attack.kind === 'stalk' && before.kind === 'spines') list.push(k.attack.left);
        before = k.attack;
      }
      return list;
    };
    for (const hp of [1300, 300]) {
      const list = pauses(hp);
      const single = list.filter((left) => left !== 0.05);
      expect(list.length - single.length, `${hp}`).toBeGreaterThan(4);
      expect(Math.max(...single) / Math.min(...single), `${hp}`).toBeGreaterThan(2);
    }
  });

  it('leaves a rig that has not been on its back to the old attacks, also right above it', () => {
    const above = (lastMove: BackMove | null): ReadonlySet<AttackKind> => {
      const g = onBack(1, SAID);
      const kinds = signs(g, 40, (it) => { keeperOf(it).lastMove = lastMove; keeperOf(it).repeats = 1; return keysTo(it, 0, 2.5); }).map(({ kind }) => kind);
      return new Set(kinds);
    };
    expect([...above(null)].filter((kind) => BACK_MOVES.some((move) => move === kind))).toEqual([]);
    expect(above('spines')).toContain('leap');
  });

  it('leaves a rig on the floor to the old attacks, after its back too', () => {
    const g = facing({ kind: 'stalk', left: 0.1 }, 8, -2.8);
    const kinds = signs(g, 30, (it) => { it.rig.x = keeperOf(it).x < 20 ? 32 : 8; return {}; }).map(({ kind }) => kind);
    expect(kinds.length).toBeGreaterThan(5);
    expect(kinds.filter((kind) => BACK_MOVES.some((move) => move === kind))).toEqual([]);
  });

  it('hits with spines on the whole back, but not above it', () => {
    for (const at of [-1.9, 0, 1.9]) expect(damage(facing(SPINES, at), at, 0), `${at}`).toBe(30);
    expect(damage(facing(SPINES, 0), 0, 1.5)).toBe(0);
  });

  it('hits with half the spines a rig that has any part over them', () => {
    for (const at of [-1.9, -0.5, 0, 0.6]) expect(damage(facing(LEFT_HALF, at), at, 0), `${at}`).toBe(30);
    for (const at of [0.75, 1.9]) expect(damage(facing(LEFT_HALF, at), at, 0), `${at}`).toBe(0);
    // The other half is the same the other way around.
    expect(damage(facing({ ...LEFT_HALF, side: 1 }, -0.75), -0.75, 0)).toBe(0);
    expect(damage(facing({ ...LEFT_HALF, side: 1 }, -0.6), -0.6, 0)).toBe(30);
  });

  it('carries a rig on its back up and down again, and hits one that hovers above it', () => {
    for (const at of [-1.9, 0, 1.9]) {
      const g = facing(LEAP, at);
      const k = keeperOf(g);
      let highest = Infinity;
      for (let t = 0; t < 2.2; t += DT) {
        step(g, { ...NO_INPUT, down: true }, DT);
        expect(g.rig.onBoss, `${at} ${t}`).toBe(true);
        highest = Math.min(highest, g.rig.y);
        if (k.attack.kind === 'stalk') k.attack.left = HOLD;
      }
      expect(g.rig.hull).toBe(1e9);
      expect(highest).toBeLessThan(CEILING + 1);
      expect(highest).toBeGreaterThan(CEILING + RIG.halfHeight);
    }
    for (const up of [1.2, 2.5, 4]) expect(damage(facing(LEAP, 0, up), 0, up), `${up}`).toBe(25);
    expect(damage(facing(LEAP, 3.6, 2.5), 3.6, 2.5)).toBe(0);
  });

  it('drops rocks on two of the three lanes of its back, which hit a rig in the air there too', () => {
    for (const free of [-1, 0, 1] as const) for (const lane of [-1, 0, 1] as const) for (const up of [0, 2]) {
      const at = lane * LANE;
      expect(damage(facing(rubble(free), at, up), at, up) > 0, `${free} ${lane} ${up}`).toBe(lane !== free);
    }
  });

  it('breaks those rocks on its back, two in each lane, so none of them falls through it', () => {
    const g = facing(rubble(1), LANE);
    const broken: GameEvent[] = [];
    for (let t = 0; t < 3; t += DT) {
      step(g, { ...NO_INPUT, down: true }, DT);
      broken.push(...g.events.splice(0).filter(({ kind }) => kind === 'rubble'));
      for (const rock of keeperOf(g).rocks) expect(rock.y).toBeLessThan(FLOOR - KEEPER.halfHeight);
      if (keeperOf(g).attack.kind === 'stalk') keeperOf(g).attack = { kind: 'stalk', left: HOLD };
    }
    expect(broken.map((event) => ('x' in event ? event.x : 0)).sort()).toEqual([20 - LANE, 20 - LANE, 20, 20]);
  });

  it('runs a shock along the floor when it comes down from a leap', () => {
    const g = facing(LEAP, 0);
    until(g, () => keeperOf(g).waves.length > 0, { down: true }, 2.5);
    expect(keeperOf(g)).toMatchObject({ y: FLOOR - KEEPER.halfHeight, waves: [{ dir: -1 }, { dir: 1 }] });
  });

  it('crouches before it leaps', () => {
    const g = facing(LEAP, 0);
    run(g, 0.5, { down: true });
    expect(keeperOf(g).y).toBeCloseTo(FLOOR - KEEPER.halfHeight + 0.5);
  });

  it('puts half the spines under the rig most of the time, but not always', () => {
    const sides = [1, 2, 3].flatMap((seed) => {
      const g = onBack(seed, SAID);
      const k = keeperOf(g);
      const list: boolean[] = [];
      for (let t = 0; t < 120; t += DT) {
        const before = k.attack;
        Object.assign(g.rig, { x: k.x + 1, y: back(k) - RIG.halfHeight, vx: 0, vy: 0, mercy: 1 });
        step(g, NO_INPUT, DT);
        g.events.length = 0;
        if (k.attack !== before && k.attack.kind === 'windup' && k.attack.next === 'spines' && k.attack.side) list.push(k.attack.side === 1);
      }
      return list;
    });
    const under = sides.filter(Boolean).length / sides.length;
    expect(under).toBeGreaterThan(0.6);
    expect(under).toBeLessThan(0.9);
  });

  it('never leaves the lane of the rig free', () => {
    for (const at of [-LANE, 0, LANE]) {
      const g = onBack(4, SAID);
      let times = 0;
      for (let t = 0; t < 40; t += DT) {
        const k = keeperOf(g);
        Object.assign(g.rig, { x: k.x + at, y: back(k) - RIG.halfHeight, vx: 0, vy: 0, mercy: 1 });
        const before = k.attack;
        step(g, NO_INPUT, DT);
        g.events.length = 0;
        if (k.attack === before || k.attack.kind !== 'windup' || k.attack.next !== 'rubble') continue;
        times += 1;
        expect(k.attack.free * LANE).not.toBe(at);
      }
      expect(times).toBeGreaterThan(1);
    }
  });

  it('lets no rocks fall before the last ones are down, or no lane would be free', () => {
    let times = 0;
    for (const seed of [1, 2, 3]) {
      const g = onBack(seed, SAID);
      const k = keeperOf(g);
      for (let t = 0; t < 120; t += DT) {
        const before = k.attack;
        step(g, { ...NO_INPUT, ...stay(g) }, DT);
        g.events.length = 0;
        if (k.attack === before || k.attack.kind !== 'windup' || k.attack.next !== 'rubble') continue;
        times += 1;
        expect(k.rocks).toEqual([]);
      }
    }
    expect(times).toBeGreaterThan(20);
  });

  it('falls to the floor when it is beaten in the air', () => {
    const g = facing(LEAP, 0);
    const k = keeperOf(g);
    until(g, () => k.attack.kind === 'leap' && k.y < FLOOR - 4, { down: true });
    k.hp = 0.01;
    until(g, () => g.status.kind === 'won', { down: true });
    expect(k.y).toBeLessThan(FLOOR - 3);
    run(g, 1.5);
    expect(k.y).toBe(FLOOR - KEEPER.halfHeight);
  });
});

describe('a driver with parts of shop tier 4 who needs 0.3 s to see a sign', () => {
  /** The places a driver can go to: on the back, right above it, and off to each side. */
  const WAYS = [[0, 0], [-LANE, 0], [LANE, 0], [0, 2], [-LANE, 2], [LANE, 2], [-4.4, 1.5], [4.4, 1.5]] as const;
  const rig = (): Game => {
    const g = enterKeeper(1, 3);
    g.radioLog.push(...SAID);
    return g;
  };
  const canEscape = (attack: Attack, at: number, up: number, edit: (k: Keeper) => void = () => {}): boolean => WAYS.some(([toAt, toUp]) => {
    const g = facing(attack, at, up, game);
    edit(keeperOf(g));
    return damage(g, toAt, toUp, 0.3) === 0;
  });
  const game = rig();

  it.each([
    ['the whole spines', SPINES], ['half the spines', LEFT_HALF], ['a leap', LEAP],
    ['rocks with a free lane in the middle', rubble(0)], ['rocks with a free lane at the side', rubble(1)],
  ])('gets away from %s from anywhere on the back and above it', (_, attack) => {
    for (const at of [-1.9, -1, 0, 1, 1.9]) for (const up of [0, 1, 2, 3]) expect(canEscape(attack, at, up), `${at} ${up}`).toBe(true);
  });

  it('gets away from the next attack while the rocks of the last one still fall', () => {
    for (const free of [-1, 0, 1] as const) for (const attack of [SPINES, LEFT_HALF, { ...LEFT_HALF, side: 1 as const }, LEAP]) for (const up of [0, 2]) {
      const isFree = canEscape(attack, free * LANE, up, (k) => {
        // As far as they are when the pause after them is over.
        for (const lane of [-1, 0, 1]) if (lane !== free) for (const warn of [0, 0.35]) {
          const t = 0.75 - warn;
          k.rocks.push({ x: k.x + lane * LANE, y: CEILING + 0.4 + 9 * t ** 2, vy: 18 * t, warn: 0, dusty: true });
        }
      });
      expect(isFree, `${free} ${JSON.stringify(attack)} ${up}`).toBe(true);
    }
  });
});

describe('the ways to fight the Keeper', () => {
  /** Out of 24 fights, with parts of shop tier 5. */
  const wins = (style: Style): number => Array.from({ length: 24 }, (_, i) => simulateKeeper(enterKeeper(i + 1, 4), style)).filter(({ won }) => won).length;

  it('no longer wins by flying up at every sign and coming down again', () => { expect(wins(STYLES.hopper)).toBeLessThanOrEqual(4); });
  it('does not win by leaving to the side at every sign', () => { expect(wins(STYLES.leaver)).toBeLessThanOrEqual(4); });
  it('does not win by staying on its back whatever happens', () => { expect(wins(STYLES.careless)).toBeLessThanOrEqual(2); });
  it('wins most of the time for a driver who does what each sign asks for', () => {
    const won = wins(STYLES.careful);
    expect(won).toBeGreaterThanOrEqual(14);
    expect(won).toBeLessThanOrEqual(22);
  });

  it('takes 10 breaching charges and not fewer', () => {
    for (const [charges, won] of [[9, false], [10, true]] as const) expect(bombKeeper(enterKeeper(1, 5), charges, 2.4)).toMatchObject({ won, lost: false });
  });

  it('begins again with full health for a rig that left', () => {
    const g = facing(SPINES, 0);
    const k = keeperOf(g);
    k.hp = 300;
    Object.assign(g.rig, { y: CEILING - 60 });
    run(g, 0.1);
    expect(keeperOf(g)).toMatchObject({ hp: keeperHealth(0), lastMove: null, repeats: 0, paired: false });
  });
});

describe('the red arrow', () => {
  const aim = (attack: Attack, at: number, up = 0): unknown => dangerAt(facing(attack, at, up));

  it('points at half the spines only for a rig that they reach', () => {
    for (const attack of [LEFT_HALF, { kind: 'spines', side: -1, left: 0.4 }] as const) {
      expect(aim(attack, -1)).toMatchObject({ x: 19, y: FLOOR - 2 * KEEPER.halfHeight });
      expect(aim(attack, 0)).not.toBeNull();
      expect(aim(attack, 1.2)).toBeNull();
    }
  });

  it('points at the back that comes up under a rig in the air, and at nothing for one that rides it', () => {
    expect(aim(LEAP, 0.5, 2)).toMatchObject({ x: 20, y: FLOOR - 2 * KEEPER.halfHeight });
    expect(aim({ kind: 'leap', vy: -15, ridden: false }, 0.5, 2)).toMatchObject({ x: 20 });
    expect(aim(LEAP, 0.5)).toBeNull();
    expect(aim({ kind: 'leap', vy: -15, ridden: true }, 0.5)).toBeNull();
  });

  it('points up at the lane where dust falls, and at nothing in the free one', () => {
    expect(aim(rubble(1), 0)).toMatchObject({ x: 20, y: CEILING });
    expect(aim(rubble(1), -LANE, 2)).toMatchObject({ x: 20 - LANE, y: CEILING });
    expect(aim(rubble(1), LANE)).toBeNull();
    expect(aim(rubble(1), LANE, 2)).toBeNull();
  });
});

describe('a save in the middle of the fight', () => {
  const load = (g: Game, edit: (fight: Record<string, unknown>) => void = () => {}): Game => {
    const data = JSON.parse(serialize(g));
    edit(data.fight);
    const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
    if (loaded.kind !== 'loaded') throw new Error('it did not load');
    return loaded.game;
  };
  const ATTACKS = [
    SPINES, LEFT_HALF, LEAP, rubble(-1), { kind: 'spines', left: 0.4, side: 1 }, { kind: 'spines', left: 0.4 },
    { kind: 'leap', vy: -12, ridden: true }, { kind: 'leap', vy: -12, ridden: false },
  ] as const satisfies readonly Attack[];

  it.each(ATTACKS)('goes on in the same way: %j', (attack) => {
    const g = facing(attack, 0.4);
    Object.assign(g.rig, { hull: maxHull(g), fuel: 50 });
    const copy = load(g);
    expect(keeperOf(copy)).toEqual(keeperOf(g));
    for (const it of [g, copy]) run(it, 6, { down: true });
    expect(keeperOf(copy)).toEqual(keeperOf(g));
    expect(copy.rig.hull).toBe(g.rig.hull);
  });

  it('goes on in the same way while rocks fall on its back, and in the middle of a pair', () => {
    const g = facing(rubble(-1), -LANE);
    const k = keeperOf(g);
    until(g, () => k.rocks.length > 0);
    Object.assign(k, { paired: true, repeats: 2, lastMove: 'rubble' });
    const copy = load(g);
    expect(keeperOf(copy)).toEqual(k);
    for (const it of [g, copy]) run(it, 6, { down: true });
    expect(keeperOf(copy)).toEqual(k);
  });

  it('from before it had more than spines keeps the whole spines, and has them first', () => {
    for (const attack of [SPINES, { kind: 'spines', left: 0.8 }] as const) {
      const g = facing(attack, 1);
      const copy = load(g, (fight) => { for (const key of ['lastMove', 'repeats', 'paired']) delete fight[key]; });
      expect(keeperOf(copy)).toMatchObject({ attack, lastMove: null, repeats: 0, paired: false });
      expect(keeperOf(copy).attack).not.toHaveProperty('side');
      Object.assign(copy.rig, { hull: 1e9 });
      expect(signs(copy, 20, stay).find(({ kind }) => BACK_MOVES.some((move) => move === kind))?.kind).toBe('spines');
    }
  });

  it.each([
    ['an endless wait', { attack: { kind: 'stalk', left: 1e12 } }], ['an endless sign', { attack: { kind: 'windup', next: 'leap', left: 1e12 } }],
    ['endless spines', { attack: { kind: 'spines', side: 7, left: 1e12 } }], ['a place far below', { y: 1e12 }], ['a place far above', { y: 0, attack: { kind: 'leap', vy: -1e12 } }],
    ['a jump that never ends', { attack: { kind: 'slam', vy: -1e12 } }], ['a lane that is not there', { attack: { kind: 'windup', next: 'rubble', left: 0.5, free: 9 } }],
    ['a move that is not there', { lastMove: 'dance', repeats: 1e12, paired: 'yes' }],
  ])('goes on with %s', (_, odd) => {
    const g = load(facing(SPINES, 0), (fight) => { Object.assign(fight, odd); });
    Object.assign(g.rig, { hull: 1e9, fuel: 1e9 });
    const k = keeperOf(g);
    const made = k.attacksMade;
    until(g, () => k.attacksMade > made + 1, {}, 15);
    until(g, () => k.attack.kind === 'stalk', {}, 5);
    expect(k.y).toBe(FLOOR - KEEPER.halfHeight);
  });
});
