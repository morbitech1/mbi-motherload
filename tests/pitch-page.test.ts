// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { RIG } from '../src/config';
import { radioFor } from '../src/data/radio';
import { Effects } from '../src/render/fx';
import { drawListenerSigns } from '../src/render/listenerArt';
import { CEILING } from '../src/sim/arena';
import { LISTENER, type Act } from '../src/sim/listener';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { listenerOf, plainGame } from './helpers';
import { begin, button, currentGame, play, playUntil, reload, tap } from './page';
import { makeContext } from './recorder';

const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';
const setProfile = (profile: Record<string, unknown>): void => {
  localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 10, runsEnded: 1, ...profile }));
};

beforeEach(() => { localStorage.clear(); });

describe('the words about Perfect pitch', () => {
  // The first four are from the time of two bosses, when there was only one count.
  it.each([[{ bossesBeaten: 0 }, false], [{ bossesBeaten: 1 }, false], [{ bossesBeaten: 2 }, true], [{ bossesBeaten: 7 }, true], [{ bossWins: { 3: 3 } }, true]])(
    'stand on the Controls page and with the permanent upgrades for %j: %s', (profile, isThere) => {
      setProfile(profile);
      reload('kill');
      button('controls').click();
      const line = [...document.querySelectorAll('.keys dt')].find((dt) => dt.textContent === 'No key')?.nextElementSibling?.textContent ?? '';
      expect(/Perfect pitch.*3 seconds, at most every 20.*15 tiles.*nothing good nearby.*red.*next hit/s.test(line)).toBe(isThere);
      reload('kill');
      button('perks').click();
      expect(/Perfect pitch.*nothing about gas or magma.*From the Choir/s.test(text('#screen'))).toBe(isThere);
    });

  /** Goes on with the run on the page, and says what comes over the radio in this time. */
  function heard(seconds: number): readonly string[] {
    button('continue').click();
    const seen = new Set<string>();
    for (let t = 0; t < seconds; t += 0.5) {
      document.querySelector<HTMLElement>('#screen:not([hidden]) button[data-key="resume"]')?.click();
      play(0.5);
      if (!document.querySelector<HTMLElement>('#radio')?.hidden) seen.add(text('#radio p'));
    }
    return [...seen];
  }

  it('come over the radio in a run that is older than the move, until the driver had the time to read them', () => {
    const TOLD = /splinter of the last bell/;
    const length = radioFor(0).find(({ id }) => id === 'splinter')?.text.length ?? 0;
    const game = begin(plainGame(1, 0));
    game.radioLog.push('start', 'ballast', 'shield');
    placeRig(game, 20, -RIG.halfHeight);
    setProfile({ bossesBeaten: 2 });
    reload();
    expect(heard(4)).toEqual([expect.stringMatching(TOLD)]);
    reload('kill');
    expect(heard(Math.ceil(length / 48 + 7))).toEqual([expect.stringMatching(TOLD)]);
    reload('kill');
    expect(heard(2)).toEqual([]);
    expect(currentGame().radioLog).toContain('splinter');
  });
});

describe('the sign of the Listener', () => {
  function meet(): Game {
    const game = begin(plainGame(1, 2));
    Object.assign(game.upgrades, { hull: 4, tank: 4 });
    Object.assign(game.rig, { x: 20.5, y: CEILING + 3, hull: maxHull(game), fuel: maxFuel(game), mercy: 1e9 });
    game.world.cells.fill(0, CEILING * game.world.width);
    play(0.1);
    return game;
  }

  it('says what it does, for those who play without sound', () => {
    const game = meet();
    expect(text('.boss > span')).toBe('The Listener is waking up');
    play(LISTENER.wakeSeconds);
    expect(text('.boss > span')).toBe('The Listener');
    listenerOf(game).act = { kind: 'listen', left: 1, of: 2 };
    play(0.1);
    expect(text('.boss > span')).toBe('The Listener is listening');
    expect(document.querySelector('.boss')?.classList.contains('listening')).toBe(true);
    play(1);
    expect(text('.boss > span')).toBe('The Listener');
    expect(document.querySelector('.boss')?.classList.contains('listening')).toBe(false);
  });

  it.each([
    ['the engine', true, 'The Listener comes for your engine', /came for the hum of your engine.*two silent pauses/],
    ['a noise', false, 'The Listener', /heard you/],
  ] as const)('says that it comes for %s, before it does and after it broke the rig', (_, blind, name, end) => {
    const game = meet();
    const spot = { side: 'below' as const, column: 20, floor: CEILING + 14, top: CEILING + 10 };
    listenerOf(game).act = { kind: 'rise', left: 0.5, spot, blind };
    Object.assign(game.rig, { y: spot.floor - RIG.halfHeight, vy: 0, grounded: true });
    play(0.1);
    expect(text('.boss > span')).toBe(name);
    Object.assign(game.rig, { mercy: 0, hull: 1 });
    play(4);
    expect(text('#screen')).toMatch(end);
  });

  it('says that it heard something from the first noise that it lets pass, and nothing while it lies', () => {
    const game = meet();
    const says = (act: Act, passed = 0): string => {
      Object.assign(listenerOf(game), { act, passed });
      play(0.05);
      return text('.boss > span');
    };
    const spot = { side: 'below' as const, column: 20, floor: CEILING + 14, top: CEILING + 10 };
    expect(says({ kind: 'roam', left: 3 })).toBe('The Listener');
    expect(says({ kind: 'roam', left: 3 }, 1)).toBe('The Listener heard something');
    listenerOf(game).more = 2;
    expect(says({ kind: 'roam', left: 3 })).toBe('The Listener waits for you');
    expect(says({ kind: 'feint', left: 0.5, lie: { ...spot, side: 'left', top: spot.floor - 3 }, spot, blind: false })).toBe('The Listener');
    expect(says({ kind: 'feint', left: 0.5, lie: { ...spot, side: 'left', top: spot.floor - 3 }, spot, blind: true })).toBe('The Listener comes for your engine');
  });

  it('calls a hole "New hollow" only if it is one now and was none before', () => {
    const words = (isNew: boolean): readonly string[] => {
      const fx = new Effects();
      fx.onEvent({ kind: 'burst', x: 20.5, y: CEILING + 8, stuck: false, isNew });
      const ctx = makeContext(100, 100);
      fx.drawLabels(ctx, 1);
      return ctx.calls.filter(({ name }) => name === 'fillText').map(({ args }) => String(args[0]));
    };
    expect(words(true)).toEqual(['New hollow']);
    expect(words(false)).toEqual([]);
  });

  /** A sound output that makes no noise. `levelOf` says how loud what comes through a filter of this frequency is. */
  function silentAudio(): { readonly levelOf: (frequency: number) => number } {
    interface Knob { value: number; setTargetAtTime(value: number): void }
    interface Part { readonly gain: Knob; readonly frequency: Knob; next: Part | null }
    const parts: Part[] = [];
    const knob = (): Knob => ({ value: 0, setTargetAtTime(value) { this.value = value; } });
    const part = (): Part => {
      const made = {
        gain: knob(), frequency: knob(), Q: knob(), delayTime: knob(), next: null as Part | null,
        connect(to: Part) { made.next = to; return to; }, start() {},
      };
      parts.push(made);
      return made;
    };
    vi.stubGlobal('AudioContext', class {
      readonly currentTime = 0;
      readonly sampleRate = 10;
      readonly destination = part();
      createGain = part;
      createDelay = part;
      createBiquadFilter = part;
      createOscillator = part;
      createBufferSource = part;
      createBuffer(_: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
    });
    return { levelOf: (frequency) => parts.find((it) => it.frequency.value === frequency)?.next?.gain.value ?? NaN };
  }

  it('rumbles, shakes the screen, and throws up dust while it moves, and all of that stops while it listens', () => {
    const { levelOf } = silentAudio();
    // The page may have its own sound already, so this one hears what the page tells that one.
    const sound = new Sound();
    sound.start();
    const { update } = Sound.prototype;
    vi.spyOn(Sound.prototype, 'update').mockImplementation((...told) => { update.apply(sound, told); });
    let fx = new Effects();
    const { step } = Effects.prototype;
    vi.spyOn(Effects.prototype, 'step').mockImplementation(function (this: Effects, dt) { fx = this; step.call(this, dt); });
    const signs = (): readonly boolean[] => {
      const ctx = makeContext(100, 100);
      fx.draw(ctx);
      return [levelOf(130) > 0, fx.shake > 0, ctx.calls.some(({ name }) => name === 'arc')];
    };
    const game = meet();
    Object.assign(game.rig, { y: CEILING + 14 - RIG.halfHeight, vy: 0, grounded: true });
    Object.assign(listenerOf(game), { act: { kind: 'roam', left: 9 }, x: 20.5 });
    play(2);
    expect(signs()).toEqual([true, true, true]);
    listenerOf(game).act = { kind: 'listen', left: 1.9, of: 2 };
    play(0.1);
    expect(levelOf(130)).toBe(0);
    play(1.5);
    expect(listenerOf(game).act.kind).toBe('listen');
    expect(signs()).toEqual([false, false, false]);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rumbles louder after each noise that it lets pass, and each one has a higher sound', () => {
    const { levelOf } = silentAudio();
    const sound = new Sound();
    sound.start();
    const game = meet();
    Object.assign(game.rig, { y: CEILING + 14 - RIG.halfHeight, vy: 0, grounded: true });
    const loud = [0, 1, 2].map((passed) => {
      Object.assign(listenerOf(game), { act: { kind: 'roam', left: 9 }, x: 20.5, passed });
      sound.update(game, false);
      return levelOf(130);
    });
    expect(loud[0]).toBeGreaterThan(0);
    expect(loud[1]).toBeGreaterThan(loud[0]!);
    expect(loud[2]).toBeGreaterThan(loud[1]!);
    vi.unstubAllGlobals();
  });

  it('throws up more dust at each noise that it lets pass, and shakes the screen when it shakes its head', () => {
    const drawn = (event: Parameters<Effects['onEvent']>[0]): { readonly specks: number; readonly shake: number } => {
      const fx = new Effects();
      fx.onEvent(event);
      const ctx = makeContext(100, 100);
      fx.draw(ctx);
      return { specks: ctx.calls.filter(({ name }) => name === 'arc').length, shake: fx.shake };
    };
    const [one, two] = [1, 2].map((times) => drawn({ kind: 'stirred', x: 20, y: CEILING + 8, times }));
    expect(one?.specks).toBeGreaterThan(0);
    expect(two?.specks).toBeGreaterThan(one?.specks ?? 0);
    expect(drawn({ kind: 'thrash', x: 20, y: CEILING + 8 }).shake).toBeGreaterThan(0.1);
  });

  describe('on the screen', () => {
    afterEach(() => { vi.restoreAllMocks(); });
    const spot = { side: 'below' as const, column: 20, floor: CEILING + 8, top: CEILING + 4 };
    const shakeIn = (act: Act, x = 20): number => {
      const game = meet();
      Object.assign(listenerOf(game), { act, x });
      const fx = new Effects();
      fx.emitRumble(game, 1 / 60);
      return fx.shake;
    };

    it('is a small shake while it moves, stronger when it is near, and none while it listens', () => {
      const near = shakeIn({ kind: 'roam', left: 3 });
      expect(near).toBeGreaterThan(0);
      expect(near).toBeLessThan(0.15);
      expect(shakeIn({ kind: 'roam', left: 3 }, 2)).toBeLessThan(near);
      expect(shakeIn({ kind: 'rise', left: 1, spot, blind: false })).toBeGreaterThan(0);
      expect(shakeIn({ kind: 'listen', left: 1, of: 2 })).toBe(0);
    });

    it('looks different when it comes for the engine: another color, and teeth that are shut', () => {
      const looks = (blind: boolean): { readonly colors: ReadonlySet<unknown>; readonly lines: number } => {
        const game = meet();
        listenerOf(game).act = { kind: 'rise', left: 0.5, spot, blind };
        const ctx = makeContext(100, 100);
        const colors = new Set<unknown>();
        drawListenerSigns(new Proxy(ctx, { set: (on, key, value) => { if (key === 'strokeStyle') colors.add(value); return Reflect.set(on, key, value); } }), game, listenerOf(game), 0);
        return { colors, lines: ctx.calls.filter(({ name }) => name === 'lineTo').length };
      };
      const [heard, blind] = [looks(false), looks(true)];
      // Every line of the sign that is not the dark outline.
      const bright = ({ colors }: typeof heard): readonly unknown[] => [...colors].filter((color) => /^#[d-f]/.test(String(color)));
      expect(bright(heard).length).toBeGreaterThan(0);
      expect(bright(blind).filter((color) => heard.colors.has(color))).toEqual([]);
      expect(blind.lines).toBeGreaterThan(heard.lines);
    });

    it('does not shake for somebody who asks for less motion', () => {
      const real = window.matchMedia.bind(window);
      vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
        Object.defineProperty(real(query), 'matches', { value: query === '(prefers-reduced-motion: reduce)' }));
      expect(shakeIn({ kind: 'roam', left: 3 })).toBe(0);
    });
  });

  it('is saved at once when it breaks out, when it swallows a charge, and when a hollow falls in', () => {
    const spot = { side: 'below' as const, column: 20, floor: CEILING + 14, top: CEILING + 10 };
    const saved = (): Game => {
      const loaded = loadGame(localStorage);
      if (loaded.kind !== 'loaded') throw new Error('the save did not load');
      return loaded.game;
    };
    const charge = { x: 20.5, y: spot.floor - RIG.halfHeight, vy: 0, radius: 1, bossDamage: 50, maxRock: 0, fuse: 0.5, on: null, seenBelow: spot.floor } as const;
    for (const [name, act, charges, after] of [
      ['a burst', { kind: 'rise', left: 0.02, spot, blind: false }, [], 'burst'],
      ['a charge', { kind: 'rise', left: 0.02, spot, blind: false }, [charge], 'burst'],
      ['a cave-in', { kind: 'gape', left: 0.02, spot, shakeAt: 0 }, [], 'sink'],
    ] as const) {
      const game = meet();
      Object.assign(game.rig, { x: 5.5, y: spot.floor - RIG.halfHeight, vy: 0, grounded: true });
      // Right after one of the saves that come every second, so the next one of those is far away.
      const { hp } = listenerOf(game);
      listenerOf(game).act = { kind: 'roam', left: 9 };
      let last = '';
      play(1);
      last = localStorage.getItem('gravelheart.save') ?? '';
      playUntil(() => localStorage.getItem('gravelheart.save') !== last, 2);
      listenerOf(game).act = { ...act };
      game.charges.push(...charges.map((it) => ({ ...it })));
      play(0.05);
      expect(listenerOf(saved()).act.kind, name).toBe(after);
      if (charges.length > 0) expect([saved().charges.length, listenerOf(saved()).hp < hp], name).toEqual([0, true]);
    }
  });

  it('comes back in the same act after the page was closed', () => {
    const game = meet();
    play(3);
    const { left } = listenerOf(game).act;
    reload('kill');
    button('continue').click();
    tap('Escape');
    const { act } = listenerOf(currentGame());
    expect(act.kind).toBe('wake');
    // The page saves about once a second while nothing happens.
    expect(Math.abs(act.left - left)).toBeLessThan(1.2);
  });
});
