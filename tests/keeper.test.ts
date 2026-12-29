import { describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { step } from '../src/sim/game';
import { KEEPER, signOf, type AttackKind } from '../src/sim/keeper';
import { createGame, NO_INPUT, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { enterKeeper } from './keeperPilot';
import { DT, keeperOf, until } from './helpers';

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
