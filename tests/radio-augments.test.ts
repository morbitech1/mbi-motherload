import { describe, expect, it } from 'vitest';
import { AUGMENT_IDS, LENT_ON, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import { MOVE_IDS, type MoveId } from '../src/data/moves';
import { radioFor, radioOf, type RadioMessage } from '../src/data/radio';
import { CEILING } from '../src/sim/arena';
import { newAugments } from '../src/sim/augments';
import { startRadio } from '../src/sim/game';
import { loadProfile, newRun } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame, maxFuel, type Game, type GameEvent } from '../src/sim/state';
import { bossAt, makeStore, plainGame, putInCell, run, withAugment } from './helpers';

const LEVELS = [1, 2, 3] as const;
/** The lowest tier of each level, counted from 1. */
const TIERS = [3, 5, 6] as const;
/** Longer than the time between two messages about augments. */
const WAIT = 13;

const heard = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'radio' ? [e.message.id] : []));
const news = (events: readonly GameEvent[]): readonly string[] =>
  events.flatMap((e) => (e.kind === 'radio' && e.message.trigger.kind === 'augment' ? [e.message.id] : []));

/** A rig that stands in the ground, on the map of the Keeper. */
function inGround(g: Game = plainGame()): Game {
  putInCell(g, 20, 10);
  g.rig.fuel = maxFuel(g);
  g.tremorIn = 1e9;
  return g;
}

/** A run with augments on a map, for a driver who has beaten the bosses before it, or this one too. */
const onMap = (kind: BossKind, isAgain: boolean): Game =>
  newRun(1, { ...loadProfile(makeStore()), bossesBeaten: BOSS_KINDS.indexOf(kind) + Number(isAgain) }, kind, 0);
const MAPS = BOSS_KINDS.flatMap((kind) => [false, true].map((isAgain) => [kind, isAgain] as const));
const sayOn = (kind: BossKind, isAgain: boolean, id: string): string => radioOf(onMap(kind, isAgain)).find((message) => message.id === id)?.text ?? '';

/** The messages about this augment that count at a level. */
const newsAt = (id: AugmentId, level: number): readonly RadioMessage[] =>
  radioOf({ ...createGame(1), augments: {} }).filter(({ trigger: t }) => t.kind === 'augment' && t.id === id && t.from <= level && level <= t.to);

describe('the radio in a run with augments', () => {
  it('says something once about an augment that the rig has for the first time, without a bonus', () => {
    const g = withAugment(inGround(), 'rocket', 3);
    const { cash } = g;
    expect(news(run(g, WAIT))).toEqual(['rocket.1']);
    expect(g.radioLog).toContain('rocket.1');
    expect(news(run(g, 2 * WAIT))).toEqual([]);
    expect(g.cash).toBe(cash);
  });

  it('says it again only when another level brings something new', () => {
    const g = withAugment(inGround(), 'rocket', 3);
    run(g, WAIT);
    withAugment(g, 'rocket', 5);
    expect(news(run(g, WAIT))).toEqual([]);
    withAugment(g, 'rocket', 6);
    expect(news(run(g, WAIT))).toEqual(['rocket.3']);
  });

  it('says only the last word to a driver who buys a good part at once', () => {
    expect(news(run(withAugment(inGround(), 'rocket', 6), 3 * WAIT))).toEqual(['rocket.3']);
    expect(news(run(withAugment(inGround(), 'magnet', 6), 3 * WAIT))).toEqual(['magnet.1']);
  });

  it('gives the driver the time to read one message before the next', () => {
    const g = inGround();
    for (const id of ['saw', 'rocket', 'magnet'] as const) withAugment(g, id, 3);
    const seen = [1, 2, 3, 4, 5].map(() => news(run(g, 11)));
    for (const ids of seen) expect(ids.length).toBeLessThanOrEqual(1);
    expect(seen.flat().sort()).toEqual(['magnet.1', 'rocket.1', 'saw.1']);
  });

  it('waits until the rig is below ground', () => {
    const g = withAugment(createGame(1), 'saw', 3);
    g.tremorIn = 1e9;
    expect(news(run(g, 2 * WAIT))).toEqual([]);
    inGround(g);
    expect(news(run(g, WAIT))).toEqual(['saw.1']);
  });

  it('waits until the fight is over, because the panel could cover a sign', () => {
    const g = withAugment(plainGame(), 'saw', 3);
    Object.assign(g.rig, { x: 5.5, y: CEILING + 3, fuel: 1e6, hull: 1e6 });
    g.playTime = 11;
    const events = run(g, 2);
    expect(g.boss.mode).toBe('fighting');
    expect(heard(events)).toContain('wake');
    expect(news(events)).toEqual([]);
  });

  it('says nothing about an augment whose part is too weak, or in a run without augments', () => {
    expect(news(run(withAugment(inGround(), 'saw', 2), 2 * WAIT))).toEqual([]);
    const plain = inGround();
    Object.assign(plain.upgrades, { drill: 5, engine: 5, bay: 5 });
    expect(news(run(plain, 2 * WAIT))).toEqual([]);
    for (const kind of BOSS_KINDS) {
      const kinds = radioOf(createGame(1, undefined, bossAt(kind))).map(({ trigger }) => trigger.kind);
      expect(kinds).not.toContain('augment');
      expect(kinds).not.toContain('brought');
    }
  });

  it('does not repeat a message after a reload', () => {
    const g = withAugment(inGround(), 'saw', 3);
    run(g, WAIT);
    const store = makeStore();
    saveGame(store, g);
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
    expect(loaded.game.radioLog).toEqual(g.radioLog);
    loaded.game.tremorIn = 1e9;
    expect(news(run(loaded.game, 2 * WAIT))).toEqual([]);
  });

  it('is quiet in practice, which marks every message as heard that is not about the boss', () => {
    const g = withAugment(inGround(), 'saw', 3);
    for (const { id, trigger } of radioOf(g)) if (!trigger.kind.startsWith('boss')) g.radioLog.push(id);
    expect(heard(run(g, 2 * WAIT))).toEqual([]);
  });

  it('tells about the augment that came along, right after the first message', () => {
    const start = (brought: AugmentId | null): readonly string[] => {
      const g = newRun(1, { ...loadProfile(makeStore()), runsEnded: 1 }, 'keeper', 0, brought);
      startRadio(g);
      return heard(g.events);
    };
    expect(start('magnet')).toEqual(['start', 'brought']);
    expect(start(null)).toEqual(['start']);
  });

  it('has at most one message for each level of an augment, and an id for each', () => {
    for (const id of AUGMENT_IDS) for (const level of LEVELS) expect(newsAt(id, level).length, `${id} ${level}`).toBeLessThanOrEqual(1);
    for (const [kind, isAgain] of MAPS) {
      const ids = radioOf(onMap(kind, isAgain)).map(({ id }) => id);
      expect(new Set(ids).size, kind).toBe(ids.length);
    }
  });

  it.each(AUGMENT_IDS)('sends the message for each level of %s that has one', (id) => {
    for (const [i, level] of LEVELS.entries()) {
      const g = withAugment(inGround(), id, TIERS[i] ?? 0);
      expect(news(run(g, WAIT)), `level ${level}`).toEqual(newsAt(id, level).map((message) => message.id));
    }
  });

  it('is short and in plain letters', () => {
    for (const [kind, isAgain] of MAPS) for (const { id, trigger, text, bonus } of radioOf(onMap(kind, isAgain))) {
      expect(text, id).toMatch(/^[ -~]+$/);
      if (trigger.kind !== 'augment' && trigger.kind !== 'brought') continue;
      expect(text.length, id).toBeLessThan(200);
      expect(bonus).toBeUndefined();
    }
  });
});

describe('the messages of each map in a run with augments', () => {
  /** What the radio calls the four that bosses used to bring for good. */
  const NAMES: Readonly<Record<MoveId, RegExp>> = { slam: /ballast|slam/i, pitch: /splinter/i, cut: /tooth|Short cut/i, flip: /hinge|fall up/i };

  it('come at the same moments with the same bonuses as in a run without', () => {
    const rules = (messages: readonly RadioMessage[]): readonly object[] => messages
      .filter(({ trigger: { kind } }) => kind !== 'move' && kind !== 'brought' && kind !== 'augment')
      .map(({ id, trigger, bonus }) => ({ id, trigger, bonus }));
    for (const [kind, isAgain] of MAPS) {
      const { bossNumber, bossKinds, beatenBefore } = onMap(kind, isAgain);
      expect(rules(radioOf(onMap(kind, isAgain))), kind).toEqual(rules(radioFor(bossNumber, bossKinds, beatenBefore)));
      expect(radioOf(onMap(kind, isAgain)).map(({ trigger }) => trigger.kind)).not.toContain('move');
    }
  });

  it('say at the start how to use what the map lends', () => {
    const HOW: Readonly<Record<MoveId, RegExp>> = { slam: /press down while you fall/i, pitch: /dashboard/, cut: /press E, or its round button/i, flip: /press Q, or its round button/i };
    for (const [kind, isAgain] of MAPS) for (const id of MOVE_IDS) {
      const text = sayOn(kind, isAgain, 'start');
      if (LENT_ON[kind].includes(id)) expect(text, `${kind} ${id}`).toMatch(HOW[id]);
      else expect(text, `${kind} ${id}`).not.toMatch(HOW[id]);
    }
  });

  it('do not say that the rig has what the map does not lend', () => {
    for (const [kind, isAgain] of MAPS) for (const id of MOVE_IDS.filter((move) => !LENT_ON[kind].includes(move))) {
      // Some say where the others are.
      const start = sayOn(kind, isAgain, 'start').replace(/The [a-z ]+ at the Works.*?, unless you brought (it|one)\./, '');
      expect(start, `${kind} start`).not.toMatch(NAMES[id]);
      expect(sayOn(kind, isAgain, 'd45'), `${kind} d45`).not.toMatch(NAMES[id]);
    }
    expect(sayOn('keeper', true, 'd470')).toMatch(/If you have my ballast on/);
    for (const isAgain of [false, true]) expect(sayOn('listener', isAgain, 'd470')).toMatch(/slam, a Short cut,.* burst/);
  });

  it('point a driver who comes back to the Works', () => {
    for (const kind of BOSS_KINDS) expect(sayOn(kind, true, 'start')).toContain('From tier 3 of a part on, the Works puts an augment on it. Echoes and bosses open more of them.');
  });

  it('are ready, because the game asks for them many times a second', () => {
    const g = onMap('keeper', true);
    expect(radioOf(g)).toBe(radioOf(g));
    expect(radioOf({ ...g, augments: newAugments() })).toBe(radioOf(g));
  });
});
