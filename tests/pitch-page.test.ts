// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG } from '../src/config';
import { radioFor } from '../src/data/radio';
import { Effects } from '../src/render/fx';
import { CEILING } from '../src/sim/arena';
import { LISTENER, type Act } from '../src/sim/listener';
import { placeRig } from '../src/sim/rig';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { listenerOf, plainGame } from './helpers';
import { begin, button, currentGame, play, reload, tap } from './page';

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
    game.radioLog.push('start', 'ballast');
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
    listenerOf(game).act = { kind: 'listen', left: 1 };
    play(0.1);
    expect(text('.boss > span')).toBe('The Listener is listening');
    expect(document.querySelector('.boss')?.classList.contains('listening')).toBe(true);
    play(1);
    expect(text('.boss > span')).toBe('The Listener');
    expect(document.querySelector('.boss')?.classList.contains('listening')).toBe(false);
  });

  describe('on the screen', () => {
    afterEach(() => { vi.restoreAllMocks(); });
    const spot = { column: 20, floor: CEILING + 8, top: CEILING + 4 };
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
      expect(shakeIn({ kind: 'listen', left: 1 })).toBe(0);
    });

    it('does not shake for somebody who asks for less motion', () => {
      const real = window.matchMedia.bind(window);
      vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
        Object.defineProperty(real(query), 'matches', { value: query === '(prefers-reduced-motion: reduce)' }));
      expect(shakeIn({ kind: 'roam', left: 3 })).toBe(0);
    });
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
