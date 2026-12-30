// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { Effects } from '../src/render/fx';
import { FLOOR } from '../src/sim/arena';
import { CHOIR, hurtBell } from '../src/sim/choir';
import { KEEPER } from '../src/sim/keeper';
import { createGame, wreck, type Game } from '../src/sim/state';
import { choirOf, keeperOf } from './helpers';
import { begin, menuTitle, play, tap } from './page';
import { makeContext } from './recorder';

let game: Game;
const gray = (): boolean => document.querySelector('.boss')?.classList.contains('braced') ?? false;
const names = (): readonly string[] => [...document.querySelectorAll('.boss > span')].map((name) => name.textContent ?? '');
const visible = (): string => document.body.textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  game = createGame(1);
  game.upgrades.hull = 5;
  game.rig.hull = 1e6;
  game.items.breach = 3;
  Object.assign(game.rig, { x: keeperOf(game).x, y: WORLD.soilRows + WORLD.chamberRows - KEEPER.halfHeight * 2 - 0.5 });
  begin(game);
  play(0.1);
  expect(game.boss.mode).toBe('fighting');
});

describe('the health bar of the Keeper', () => {
  it('is gray from setting a charge until the next one counts', () => {
    expect(gray()).toBe(false);
    tap('Digit4');
    play(0.1);
    expect(gray()).toBe(true);
    play(1);
    expect(keeperOf(game).hp).toBe(KEEPER.maxHp - 140);
    expect(gray()).toBe(true);
    play(2.4);
    expect(gray()).toBe(true);
    play(0.5);
    expect(gray()).toBe(false);
  });

  it('says at the rig after the first charge that the next ones do less, long enough to read it', () => {
    const drawn = vi.spyOn(Effects.prototype, 'drawLabels');
    /** The words over the ground right now. */
    const words = (): readonly unknown[] => {
      const fx = drawn.mock.contexts.at(-1);
      const ctx = makeContext(100, 100);
      if (!(fx instanceof Effects)) throw new Error('the page draws no words');
      fx.drawLabels(ctx, 1);
      return ctx.calls.filter(({ name }) => name === 'fillText').map(({ args }) => args[0]);
    };
    const charge = (): void => {
      const k = keeperOf(game);
      const { hp } = k;
      k.braced = 0;
      game.charges.push({ x: k.x, y: FLOOR - RIG.halfHeight, vy: 0, radius: 1, bossDamage: 50, maxRock: 1, fuse: 0.01, on: null, seenBelow: FLOOR });
      play(0.1);
      expect(k.hp).toBeLessThan(hp);
    };
    const WEAKER = 'Charges hurt it less from now on';
    charge();
    expect(words()).toContain(WEAKER);
    play(2.3);
    expect(words()).toContain(WEAKER);
    play(0.4);
    expect(words()).not.toContain(WEAKER);
    charge();
    expect(words()).not.toContain(WEAKER);
    drawn.mockRestore();
  });

  it('comes with a message when you try again too early', () => {
    tap('Digit4', 2);
    play(0.1);
    expect(game.items.breach).toBe(2);
    expect(visible()).toContain('The Keeper is braced. One blast at a time');
  });
});

describe('the page in a run with the Choir', () => {
  const shares = (): readonly string[] => [...document.querySelectorAll<HTMLElement>('.boss-fill')].map((fill) => fill.style.transform);
  const isShown = (item: string): boolean => document.querySelector<HTMLElement>(`.hotbar button[title^="${item}"]`)?.hidden === false;

  /** Puts the rig next to the bells, or into the ground above them. */
  const open = (row: number): Game => {
    const g = createGame(1, undefined, 1);
    g.upgrades.hull = 5;
    Object.assign(g.items, { fork: 2, outpost: 1, cap: 2 });
    Object.assign(g.rig, { x: 6, y: row, hull: 1e6 });
    begin(g);
    play(0.1);
    return g;
  };

  it('shows its name and one health bar for each bell', () => {
    expect(names()).toEqual(['The Keeper']);
    expect(shares()).toHaveLength(1);
    const g = open(WORLD.soilRows + 5);
    expect(names()).toEqual(['The Choir']);
    expect(shares()).toEqual(['scaleX(1)', 'scaleX(1)', 'scaleX(1)']);
    const c = choirOf(g);
    hurtBell(g, c, c.bells[0]!, CHOIR.bellHp / 2);
    hurtBell(g, c, c.bells[2]!, CHOIR.bellHp);
    play(0.1);
    expect(shares()).toEqual(['scaleX(0.5)', 'scaleX(1)', 'scaleX(0)']);
  });

  it('gives the outpost kit and the tuning fork one place, each where it is of use', () => {
    const g = open(-0.36);
    expect([isShown('Outpost kit'), isShown('Tuning fork')]).toEqual([true, false]);
    g.items.outpost = 0;
    play(8);
    expect([isShown('Outpost kit'), isShown('Tuning fork')]).toEqual([false, true]);
    open(WORLD.soilRows + 5);
    expect([isShown('Outpost kit'), isShown('Tuning fork')]).toEqual([false, true]);
  });

  it('strikes the fork with key 8', () => {
    const g = open(WORLD.soilRows + 5);
    choirOf(g).turn = { kind: 'rest', left: 99 };
    tap('Digit8');
    play(0.1);
    expect(g.items.fork).toBe(1);
    expect(choirOf(g).bells.filter((bell) => bell.place.kind === 'shake')).toHaveLength(1);
  });

  it('names the Choir when a charge is refused, and when it breaks the rig', () => {
    const g = open(WORLD.soilRows + 5);
    tap('Digit3', 2);
    play(0.1);
    expect(visible()).toContain('The Choir is braced. One blast at a time');
    wreck(g, 'choir');
    play(3);
    expect(menuTitle()).not.toBeNull();
    expect(document.querySelector('#screen')?.textContent).toContain('The Choir shook the rig to pieces.');
  });
});
