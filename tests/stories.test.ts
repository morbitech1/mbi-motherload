import { describe, expect, it } from 'vitest';
import { RIG, SLAM, WORLD } from '../src/config';
import { BOSS_KINDS, bossKind, bossName, bossReward, bossStrength, ROUNDS } from '../src/data/bosses';
import { radioFor, type RadioMessage } from '../src/data/radio';
import { bossStory } from '../src/data/stories';
import type { Attack } from '../src/sim/keeper';
import { fallDamage } from '../src/sim/rig';
import { createGame } from '../src/sim/state';
import { choirOf, keeperOf, plainGame, putInCell, run } from './helpers';

/** The bosses of a driver who wins and wins. */
const NUMBERS = [0, 1, 2, 3, 4, 5, 40, 41] as const;
const say = (number: number, id: string): string => radioFor(number).find((message) => message.id === id)?.text ?? '';
const all = (number: number): string => [...radioFor(number).map((message) => message.text), ...bossStory(number)].join('\n');

describe('the radio in every run', () => {
  it('sends the same messages at the same moments with the same bonuses', () => {
    const rules = (number: number): readonly Omit<RadioMessage, 'text' | 'from'>[] =>
      radioFor(number).map(({ id, trigger, bonus }) => ({ id, trigger, ...(bonus !== undefined && { bonus }) }));
    for (const number of NUMBERS) expect(rules(number)).toEqual(rules(0));
    expect(new Set(radioFor(0).map((message) => message.id)).size).toBe(radioFor(0).length);
  });

  it('keeps the advice that a driver needs', () => {
    for (const number of NUMBERS) {
      expect(say(number, 'd45')).toMatch(/Carbide helix/);
      expect(say(number, 'd60')).toMatch(/outpost kit/i);
      expect(say(number, 'dark')).toMatch(/lamp.*The Works.*lamps that reach deeper/s);
      expect(say(number, 'd195')).toMatch(/magma.*cooling.*hull/is);
      expect(say(number, 'd255')).toMatch(/bubbles/);
      expect(say(number, 'tremor')).toMatch(/tunnels/i);
      expect(say(number, 'wake')).toContain(`the ${bossName(number)}`);
      expect(say(number, 'wake')).toMatch(bossKind(number) === 'keeper' ? /back.*spines.*slams/s : /white.*sings.*gap.*drop.*hum stops.*in the air/s);
    }
    expect(say(1, 'd400')).toMatch(/hull first.*bell takes a third/s);
    expect(say(1, 'half')).toMatch(/bell in the floor is no safer than the floor/);
    for (const number of [1, 3, 5]) for (const id of ['d255', 'd470']) expect(say(number, id), `${number} ${id}`).toMatch(/tuning fork/i);
  });

  it('tells about the ballast of Quill once the driver has it, and how to use it', () => {
    expect(bossStory(0).join('\n')).toMatch(/Quill unbolts the old ballast.*under yours/s);
    expect(say(1, 'start')).toMatch(/press down while you fall in a deep shaft.*ballast/);
    for (const number of NUMBERS.slice(2)) expect(say(number, 'start')).toMatch(/ballast.*Press down while you fall in a deep shaft/);
    expect(say(1, 'd470')).toMatch(/white one is about to sing.*Fall on its crown.*ballast/);
    expect(say(2, 'd470')).toMatch(/ballast.*back.*blast cap/);
    expect(say(3, 'd470')).toMatch(/fall on a white one/);
    // The first shelves are where it helps most.
    for (const number of NUMBERS.slice(1)) expect(say(number, 'd45')).toContain(`ballast${number === 1 ? ' does it too,' : ''} after a fall of ${SLAM.smashFall} tiles`);
    // A smash costs hull, and a driver who does not know that can lose the run with it.
    for (const number of NUMBERS) for (const id of number === 0 ? ['ballast'] : ['ballast', 'd45']) expect(say(number, id), `${number} ${id}`).toContain(`about ${Math.round(fallDamage(RIG.terminalFall))} hull`);
    // A run with the first boss only has it in the message for a driver who has the move, but is in an old run.
    expect(radioFor(0).filter(({ text }) => /ballast/.test(text)).map(({ trigger }) => trigger.kind)).toEqual(['move']);
  });

  it('says before the fight what a win costs and what it pays', () => {
    for (const number of NUMBERS) expect(say(number, 'd470'), `boss ${number}`).toMatch(/(run is over|run ends|ends the run).*echoes/s);
    for (const number of NUMBERS) expect(say(number, 'd470'), `boss ${number}`).toMatch(/spend your cash first\.$/);
  });

  it('tells about the lost rig, the nine years, and the savings of Quill in the first run only', () => {
    const old = /nine years|savings|lost that rig|that is my rig|get me out/i;
    expect(all(0)).toMatch(old);
    for (const number of NUMBERS.slice(1)) expect(all(number), `boss ${number}`).not.toMatch(old);
  });

  it('is short once the driver has met both bosses', () => {
    const length = (number: number): number => radioFor(number).reduce((sum, { text }) => sum + text.length, 0);
    for (const number of NUMBERS.slice(2)) expect(length(number)).toBeLessThan(length(1) * 0.7);
  });

  it('comes from the set of the run', () => {
    for (const number of [0, 1, 2, 3]) {
      const g = plainGame(1, number);
      putInCell(g, 10, 24);
      const texts = run(g, 0.1).flatMap((e) => (e.kind === 'radio' ? [e.message.text] : []));
      expect(texts).toEqual([say(number, 'd20')]);
    }
  });

  it('ends no story with a way back into the old run', () => {
    for (const number of NUMBERS) {
      expect(bossStory(number).length).toBeGreaterThan(1);
      expect(all(number)).not.toMatch(/as long as you like/);
      expect(bossStory(number).join(' ')).toMatch(/next (claim|one)/);
    }
    expect(bossStory(2)).not.toEqual(bossStory(0));
    expect(bossStory(3)).not.toEqual(bossStory(1));
  });

  it('has only plain letters, and no name that it does not explain', () => {
    for (const number of NUMBERS) expect(all(number)).toMatch(/^[\x20-\x7e\n]+$/);
  });
});

describe('the bosses in turn', () => {
  it('are the Keeper and the Choir, and then both again', () => {
    expect(NUMBERS.slice(0, 6).map(bossKind)).toEqual([...BOSS_KINDS, ...BOSS_KINDS, ...BOSS_KINDS]);
    expect(NUMBERS.map((number) => createGame(1, undefined, number).boss.kind)).toEqual(NUMBERS.map(bossKind));
    expect(NUMBERS.map(bossReward)).toEqual([500, 750, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
  });

  it('have a quarter more health and are 7% faster each time around, up to the fourth', () => {
    const strengths = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(bossStrength);
    const expected = [[1, 1], [1.25, 0.93], [1.5, 0.86], [1.75, 0.79], [1.75, 0.79]].flatMap((round) => [round, round]);
    for (const [i, { health, pace }] of strengths.entries()) {
      expect(health, `boss ${i}`).toBeCloseTo(expected[i]![0]!, 6);
      expect(pace, `boss ${i}`).toBeCloseTo(expected[i]![1]!, 6);
    }
  });

  it('get stronger each time around, up to a limit', () => {
    for (let round = 1; round < ROUNDS; round++) {
      const [now, before] = [bossStrength(round * BOSS_KINDS.length), bossStrength(round * BOSS_KINDS.length - 1)];
      expect(now.health).toBeGreaterThan(before.health);
      expect(now.pace).toBeLessThan(before.pace);
    }
    expect(bossStrength(0)).toEqual({ health: 1, pace: 1 });
    expect(bossStrength(1)).toEqual({ health: 1, pace: 1 });
    expect(bossStrength(1_001)).toEqual(bossStrength(BOSS_KINDS.length * ROUNDS - 1));
    expect(keeperOf(createGame(1, undefined, 2)).hp).toBeGreaterThan(keeperOf(createGame(1)).hp);
    expect(choirOf(createGame(1, undefined, 3)).bells[0]!.hp).toBeGreaterThan(choirOf(createGame(1, undefined, 1)).bells[0]!.hp);
  });

  it('come after the rig faster each time around, if it is the Keeper', () => {
    /** Columns that the Keeper walks in one second, calm or angry. */
    const walk = (number: number, share: number): number => {
      const g = plainGame(1, number);
      const k = keeperOf(g);
      Object.assign(g.rig, { x: 4, y: WORLD.soilRows + WORLD.chamberRows - 0.4, fuel: 1e9, hull: 1e9, mercy: 1e9 });
      run(g, 0.05);
      Object.assign(k, { x: 30, hp: k.hp * share, attack: { kind: 'stalk', left: 9 } satisfies Attack });
      run(g, 1);
      return 30 - k.x;
    };
    for (const share of [1, 0.3]) {
      const speeds = [0, 2, 4, 6].map((number) => walk(number, share));
      speeds.slice(1).forEach((speed, i) => expect(speed).toBeGreaterThan(speeds[i]! * 1.05));
    }
  });

  it('get angry at half of the health they have in that round, if it is the Keeper', () => {
    /** Whether it lets rocks fall in the next minute. Only an angry one does. */
    const isAngry = (number: number, share: number): boolean => {
      const g = plainGame(3, number);
      const k = keeperOf(g);
      Object.assign(g.rig, { x: 8, y: WORLD.soilRows + WORLD.chamberRows - 0.4, fuel: 1e9, hull: 1e9, mercy: 1e9 });
      run(g, 0.05);
      k.hp *= share;
      return run(g, 60).some((e) => e.kind === 'bossWindup' && e.attack === 'rockfall');
    };
    for (const number of [0, 2, 4, 6]) expect([0.52, 0.48].map((share) => isAngry(number, share)), `boss ${number}`).toEqual([false, true]);
  });

  it('attack more often each time around', () => {
    const attacks = (number: number): number => {
      const g = plainGame(1, number);
      Object.assign(g.rig, { x: 8, y: WORLD.soilRows + WORLD.chamberRows - 0.4, fuel: 1e9, hull: 1e9, mercy: 1e9 });
      return run(g, 60).filter((e) => e.kind === 'bossWindup').length;
    };
    expect(attacks(2 * ROUNDS - 2)).toBeGreaterThan(attacks(0));
  });
});
