import { describe, expect, it } from 'vitest';
import { CUT, FLIP, RIG, SLAM, WORLD } from '../src/config';
import { BOSS_KINDS, bossKind, bossName, bossPay, bossStrength, ROUNDS, type BossKind } from '../src/data/bosses';
import { MOVES } from '../src/data/moves';
import { radioFor, type RadioMessage } from '../src/data/radio';
import { bossStory } from '../src/data/stories';
import type { Attack } from '../src/sim/keeper';
import { fallDamage } from '../src/sim/rig';
import { createGame } from '../src/sim/state';
import { bossAt, choirOf, keeperOf, listenerOf, plainGame, putInCell, run } from './helpers';

/** The bosses of a driver who wins and wins. */
const NUMBERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 40, 41, 42, 43, 44] as const;
/** The first of them that is over a boss that has fallen before. */
const AGAIN = BOSS_KINDS.length;
/** What the driver has to know as soon as a boss wakes up. */
const WARNINGS: Readonly<Record<BossKind, RegExp>> = {
  keeper: /back.*drill.*fly up.*spines/s,
  choir: /white.*sings.*gap.*drop.*hum stops.*in the air/s,
  listener: /noise.*any side.*get out of the red.*sideways, up, or down with the drill.*hollow.*drill its throat.*quiet when the rumble stops.*not for long/is,
  vise: /jaws close.*white light.*safe.*orange tooth.*Short cut.*close.*drill the hinge/is,
  understudy: /Turn over.*claws.*press Down, or push toward it once by touch.*steer into them.*plate glows.*out of its way/s,
};
const say = (number: number, id: string): string => radioFor(number).find((message) => message.id === id)?.text ?? '';
const all = (number: number): string => [...radioFor(number).map((message) => message.text), ...bossStory(number)].join('\n');

describe('the radio in every run', () => {
  it('names a key for a slam at the Understudy only together with what a thumb does, because the joypad goes by the screen', () => {
    for (const number of [bossAt('understudy'), bossAt('understudy', 1)]) {
      for (const id of ['d470', 'wake', 'half', 'fall']) {
        const text = say(number, id);
        if (/\bDown\b/i.test(text)) expect(text, `${number} ${id}`).toMatch(/press Down, or push toward it once by touch\./);
      }
      expect(say(number, 'half')).toMatch(/hinge spins, move.*claws show on its roof.*slam onto them/s);
    }
  });

  it('never says that a boss gets stronger by itself', () => {
    for (const number of NUMBERS) {
      // The end of the whole story says that they can come back stronger, but only for a driver who wants that.
      const text = all(number).replace('It builds them stronger too, if you ask for that.', number === bossAt('understudy') ? '' : '$&');
      expect(text, `boss ${number}`).not.toMatch(/stronger|than the last time|always does|each time/i);
    }
    expect(bossStory(bossAt('understudy')).at(-1)).toMatch(/all five claims hum.*stronger too, if you ask for that/);
  });

  it('sends the same messages at the same moments with the same bonuses', () => {
    const rules = (number: number): readonly Omit<RadioMessage, 'text' | 'from'>[] =>
      radioFor(number).map(({ id, trigger, bonus }) => ({ id, trigger, ...(bonus !== undefined && { bonus }) }));
    for (const number of NUMBERS) {
      // Only the last jaw of the Vise has rules of its own, and they come right after the ones for the first jaw.
      const ids = rules(number).map(({ id }) => id);
      expect(ids.indexOf('last'), `boss ${number}`).toBe(bossKind(number) === 'vise' ? ids.indexOf('half') + 1 : -1);
      expect(rules(number).filter(({ id }) => id !== 'last')).toEqual(rules(0));
    }
    expect(new Set(radioFor(0).map((message) => message.id)).size).toBe(radioFor(0).length);
  });

  it('keeps the advice that a driver needs', () => {
    for (const number of NUMBERS) {
      expect(say(number, 'd45')).toMatch(/Carbide helix/);
      expect(say(number, 'd60')).toMatch(/outpost kit/i);
      expect(say(number, 'dark')).toMatch(/lamp.*The Works.*lamps that reach deeper/s);
      expect(say(number, 'd195')).toMatch(/magma.*shield.*hull/is);
      expect(say(number, 'd255')).toMatch(/bubbles/);
      expect(say(number, 'tremor')).toMatch(/tunnels/i);
      expect(say(number, 'wake')).toContain(`the ${bossName(number)}`);
      expect(say(number, 'wake')).toMatch(WARNINGS[bossKind(number)]);
    }
    // It pays for a better one, and comes when the boss is not far anymore.
    for (const number of NUMBERS) expect(say(number, 'd400'), `boss ${number}`).toMatch(/shield/);
    expect(say(0, 'd400')).toMatch(/hits hard.*thin one.*real fight/);
    expect(say(1, 'd400')).toMatch(/shield first.*thin one.*bell takes a third of your hull, or more/s);
    expect(say(3, 'd400')).toMatch(/shield first.*thin one.*bite takes nearly half of your hull, or more/s);
    expect(say(1, 'half')).toMatch(/bell in the floor is no safer than the floor/);
    // Only the Choir answers one.
    for (const number of NUMBERS) for (const id of ['d255', 'd470']) expect(/tuning fork/i.test(say(number, id)), `${number} ${id}`).toBe(bossKind(number) === 'choir');
    // It is dark there, and only a noise brings it out. A run that has the reward and no bait would be a long one.
    for (const number of [2, bossAt('listener', 1)]) {
      expect(say(number, 'd255')).toMatch(/keep a few charges/i);
      expect(say(number, 'd470')).toMatch(/noise.*move away.*throat.*charge.*a fifth more/is);
      expect(say(number, 'half')).toMatch(/lies.*red arrow/is);
    }
    expect(say(2, 'd470')).toMatch(/blind.*3 tiles.*drill, your ballast, or a charge.*Driving and flying are quiet.*quiet for too long, it goes for your engine/);
  });

  it('tells about the ballast of Quill once the driver has it, and how to use it', () => {
    expect(bossStory(0).join('\n')).toMatch(/Quill unbolts the old ballast.*under yours/s);
    expect(say(1, 'start')).toMatch(/press down while you fall in a deep shaft.*ballast/);
    for (const number of NUMBERS.slice(2)) expect(say(number, 'start')).toMatch(/ballast.*Press down while you fall in a deep shaft/);
    expect(say(1, 'd470')).toMatch(/white one is about to sing.*Fall on its crown.*ballast/);
    expect(say(bossAt('keeper', 1), 'd470')).toMatch(/ballast.*back.*blast cap/);
    expect(say(bossAt('choir', 1), 'd470')).toMatch(/fall on a white one/);
    // Who beats the Keeper again and again has no splinter before the Choir has fallen.
    const starts = (beaten: number): string => radioFor(3, 3, beaten).find(({ id }) => id === 'start')?.text ?? '';
    expect(starts(1)).toMatch(/ballast.*Press down while you fall in a deep shaft/);
    expect(starts(1)).not.toMatch(/splinter/);
    expect(starts(2)).toMatch(/ballast.*splinter.*Press down while you fall in a deep shaft/);
    expect(starts(2)).not.toMatch(/tooth/);
    expect(starts(3)).toMatch(/ballast.*splinter.*tooth.*Press down while you fall in a deep shaft/);
    // The first shelves are where it helps most.
    for (const number of NUMBERS.slice(1)) expect(say(number, 'd45')).toContain(`ballast${number === 1 ? ' does it too,' : ''} after a fall of ${SLAM.smashFall} tiles`);
    // A smash costs hull, and a driver who does not know that can lose the run with it.
    for (const number of NUMBERS) for (const id of number === 0 ? ['ballast'] : ['ballast', 'd45']) expect(say(number, id), `${number} ${id}`).toContain(`about ${Math.round(fallDamage(RIG.terminalFall))} hull`);
    // A run with the first boss only has it in messages for a driver who has it, but is in an old run. The hinge comes after it.
    expect(radioFor(0).filter(({ text }) => /ballast/.test(text)).map(({ id }) => id)).toEqual(['ballast', 'hinge']);
  });

  it('tells about the splinter once the driver has it, and what it does not do', () => {
    expect(bossStory(1).join('\n')).toMatch(/splinter of the bell.*points at the good things.*not warn you of the bad ones/s);
    for (const number of NUMBERS.slice(2)) expect(say(number, 'start'), `boss ${number}`).toMatch(/splinter/);
    expect(say(2, 'start')).toMatch(/not away from magma or gas/);
    for (const number of NUMBERS) expect(say(number, 'splinter')).toMatch(/within 15 tiles.*nothing good nearby.*3 seconds, at most every 20.*nothing about gas or magma.*red.*next hit/s);
    // The first two runs only have it in the message for a driver who has the move, but is in an old run.
    for (const number of [0, 1]) expect(radioFor(number).filter(({ text }) => /splinter/.test(text)).map(({ id }) => id)).toEqual(['splinter']);
  });

  it('tells about the tooth of the Listener once the driver has it, with the numbers of the rules', () => {
    expect(bossStory(2).join('\n')).toMatch(/One of its teeth is now on the front of your rig\./);
    expect(say(3, 'start')).toMatch(/tooth of the Listener is on the front of your rig now.*sideways/);
    expect(say(4, 'start')).toMatch(/splinter, and the tooth still work too/);
    for (const number of NUMBERS.slice(AGAIN)) expect(say(number, 'start'), `boss ${number}`).toMatch(/tooth, and hinge still work.*E to shoot sideways/);
    const rules = new RegExp(`${CUT.tiles} tiles.*ground or air.*cargo bay.*half the fuel.*too hard for your drill.*${CUT.wait} seconds`, 's');
    for (const number of NUMBERS) expect(say(number, 'tooth')).toMatch(rules);
    expect(MOVES.cut.does).toMatch(new RegExp(`${CUT.tiles} tiles.*half the fuel.*${CUT.wait} seconds`, 's'));
    expect(CUT.fuel).toBe(0.5);
    // Drivers who cannot have it yet hear nothing of it but that message, which they never get.
    for (const number of [0, 1, 2]) expect(radioFor(number).filter(({ text }) => /tooth/.test(text)).map(({ id }) => id)).toEqual(['tooth']);
  });

  it('tells about the hinge of the Vise once the driver has it, with the numbers of the rules', () => {
    expect(bossStory(3).join('\n')).toMatch(/keeps one hinge of the Vise.*wire it into your engine.*Down is only a habit.*Below ground.*Hold on to something/s);
    expect(say(4, 'start')).toMatch(/The hinge of the Vise is in your engine now, so you can fall up\./);
    for (const number of NUMBERS.slice(AGAIN)) expect(say(number, 'start'), `boss ${number}`).toMatch(/hinge still work.*Q to fall up/);
    for (const text of [...NUMBERS.map((number) => say(number, 'hinge')), MOVES.flip.does]) {
      expect(text).toMatch(/(ballast|Dead weight).*up there.*press Down once\. On a touchscreen, push up, let go, and push up again soon\./i);
      expect(text).toMatch(new RegExp(`Below ground.*press Q.*second round button.*${FLIP.seconds} seconds you fall up.*everything loose.*on the ceiling.*Press again to stop early.*needs ${FLIP.wait} seconds`, 's'));
      expect(text).toMatch(/twice the fuel of flying/);
    }
    expect(FLIP.fuel).toBe(2);
    // Who beats the Listener again and again has no hinge before the Vise has fallen.
    const starts = (beaten: number): string => radioFor(0, undefined, beaten).find(({ id }) => id === 'start')?.text ?? '';
    expect(starts(3)).toMatch(/tooth still work.*E to shoot sideways/);
    expect(starts(3)).not.toMatch(/hinge|fall up/);
    expect(starts(4)).toMatch(/hinge/);
    // Drivers who cannot have it yet hear nothing of it but that message, which they never get. The Vise has hinges of its own.
    for (const number of [0, 1, 2]) expect(radioFor(number).filter(({ text }) => /hinge/.test(text)).map(({ id }) => id)).toEqual(['hinge']);
  });

  it('tells about the teeth of the Vise when they start to slide, and about the light of the last jaw when it is alone', () => {
    for (const number of [bossAt('vise'), bossAt('vise', 1)]) {
      expect(say(number, 'half')).toMatch(/arrows.*white light.*slide one step/);
      expect(say(number, 'half')).not.toMatch(/orange/);
      expect(say(number, 'last')).toMatch(/One jaw left.*all the way across.*in the white light early and stay, or the orange one stays off/);
      // Both are short, because the fight goes on behind them.
      for (const id of ['half', 'last']) expect(say(number, id).length, id).toBeLessThan(120);
    }
  });

  it('says before the fight what a win costs and what it pays', () => {
    for (const number of NUMBERS) expect(say(number, 'd470'), `boss ${number}`).toMatch(/(run is over|run ends|ends the run).*echoes/s);
    for (const number of NUMBERS) expect(say(number, 'd470'), `boss ${number}`).toMatch(/spend your cash first\./);
  });

  it('says right above every boss what a thin shield means, also to a driver whose drill is too bad for the bonus before that', () => {
    for (const number of NUMBERS) {
      expect(say(number, 'd470'), `boss ${number}`).toMatch(/\. A thin shield makes every hit much harder\.$/);
      const g = plainGame(1, number);
      putInCell(g, 10, 471);
      const texts = run(g, 0.1).flatMap((e) => (e.kind === 'radio' ? [e.message.text] : []));
      expect(texts.filter((text) => /thin shield/i.test(text)), `boss ${number}`).toEqual([say(number, 'd470')]);
    }
  });

  it('tells about the lost rig, the nine years, and the savings of Quill in the first run only', () => {
    const old = /nine years|savings|lost that rig|that is my rig|get me out/i;
    expect(all(0)).toMatch(old);
    for (const number of NUMBERS.slice(1)) expect(all(number), `boss ${number}`).not.toMatch(old);
  });

  it('is short once the driver has met every boss', () => {
    // The ones about the moves and the shield only come to a run from before them, those about a sign only come with the Keeper, and the one about a roof only after a hit there.
    const length = (number: number): number => radioFor(number)
      .filter(({ trigger: { kind } }) => kind !== 'move' && kind !== 'shield' && kind !== 'bossRoof' && (kind !== 'bossSign' || bossKind(number) === 'keeper'))
      .reduce((sum, { text }) => sum + text.length, 0);
    for (const number of NUMBERS.slice(AGAIN)) expect(length(number)).toBeLessThan(length(1) * 0.7);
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
    for (const number of BOSS_KINDS.keys()) expect(bossStory(number + BOSS_KINDS.length)).not.toEqual(bossStory(number));
  });

  it('has only plain letters, and no name that it does not explain', () => {
    for (const number of NUMBERS) expect(all(number)).toMatch(/^[\x20-\x7e\n]+$/);
  });
});

describe('the bosses in turn', () => {
  it('are the Keeper, the Choir, the Listener, the Vise, and the Understudy, and then all of them again', () => {
    expect(BOSS_KINDS).toEqual(['keeper', 'choir', 'listener', 'vise', 'understudy']);
    expect(NUMBERS.slice(0, 10).map((number) => bossKind(number))).toEqual([...BOSS_KINDS, ...BOSS_KINDS]);
    expect(NUMBERS.map((number) => createGame(1, undefined, number).boss.kind)).toEqual(NUMBERS.map((number) => bossKind(number)));
  });

  it('pay a quarter more for each strength, rounded up to fives', () => {
    expect(BOSS_KINDS.map((kind) => [0, 1, 2, 3].map((strength) => bossPay(kind, strength)))).toEqual([
      [500, 625, 750, 875], [750, 940, 1_125, 1_315], [1_000, 1_250, 1_500, 1_750], [1_250, 1_565, 1_875, 2_190], [1_500, 1_875, 2_250, 2_625],
    ]);
  });

  it('have a quarter more health and are 7% faster with each strength, up to the fourth', () => {
    const expected = [[1, 1], [1.25, 0.93], [1.5, 0.86], [1.75, 0.79], [1.75, 0.79]].flatMap((round) => BOSS_KINDS.map(() => round));
    const strengths = expected.map((_, number) => bossStrength(number));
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
    expect(keeperOf(createGame(1, undefined, bossAt('keeper', 1))).hp).toBeGreaterThan(keeperOf(createGame(1)).hp);
    expect(listenerOf(createGame(1, undefined, bossAt('listener', 1))).hp).toBeGreaterThan(listenerOf(createGame(1, undefined, 2)).hp);
    expect(choirOf(createGame(1, undefined, bossAt('choir', 1))).bells[0]!.hp).toBeGreaterThan(choirOf(createGame(1, undefined, 1)).bells[0]!.hp);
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
      const speeds = [0, 1, 2, 3].map((round) => walk(bossAt('keeper', round), share));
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
    for (const number of [0, 1, 2, 3].map((round) => bossAt('keeper', round))) expect([0.52, 0.48].map((share) => isAngry(number, share)), `boss ${number}`).toEqual([false, true]);
  });

  it('attack more often each time around', () => {
    const attacks = (number: number): number => {
      const g = plainGame(1, number);
      Object.assign(g.rig, { x: 8, y: WORLD.soilRows + WORLD.chamberRows - 0.4, fuel: 1e9, hull: 1e9, mercy: 1e9 });
      return run(g, 60).filter((e) => e.kind === 'bossWindup').length;
    };
    expect(attacks(bossAt('keeper', ROUNDS - 1))).toBeGreaterThan(attacks(0));
  });
});
