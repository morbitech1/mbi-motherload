// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG } from '../src/config';
import { STONE_FINISH } from '../src/data/finish';
import { radioFor } from '../src/data/radio';
import { drawRig } from '../src/render/rigArt';
import { CEILING, FLOOR } from '../src/sim/arena';
import { finishOf, hasStoneFinish, loadProfile, PROFILE_KEY } from '../src/sim/profile';
import { maxFuel, maxHull, type BossHit, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { isLying, standsAt, UNDERSTUDY, type Understudy } from '../src/sim/understudy';
import { setCell } from '../src/sim/world';
import { bossAt, plainGame, understudyOf } from './helpers';
import { begin, button, currentGame, down, fitWindow, menuTitle, play, playUntil, reload, tap, up } from './page';

vi.mock('../src/render/rigArt', { spy: true });

let game: Game;
let u: Understudy;

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}

/** The driver has beaten the Understudy so many times. */
const store = (wins: number, more: object = {}): void =>
  localStorage.setItem(PROFILE_KEY, JSON.stringify({ echoes: 500, perks: {}, runsEnded: wins, endedSeeds: [], bosses: { understudy: { wins, strengths: wins } }, ...more }));

/** The rig on the floor of the chamber with good parts. The Understudy hangs above it and does nothing until a test says something else. */
function start(): void {
  document.body.classList.remove('touch', 'lefty', 'joypad-away');
  game = begin(plainGame(1, bossAt('understudy')));
  game.bossesBeaten = bossAt('understudy');
  Object.assign(game.upgrades, { hull: 4, tank: 4, drill: 4, engine: 4, cooling: 4 });
  Object.assign(game.rig, { x: 20.5, y: FLOOR - RIG.halfHeight, grounded: true, hull: maxHull(game), fuel: maxFuel(game) });
  game.tremorIn = 1e9;
  u = understudyOf(game);
  Object.assign(u, { mode: 'fighting', x: 20.5, act: { kind: 'mirror', left: 1e9 } });
}
beforeEach(() => { localStorage.clear(); start(); });

const typed = (): string => (find('#radio').hidden ? '' : find('#radio p span').textContent);

describe('the keys of the fight', () => {
  it('Q turns the rig over, and Down slams it into the claws', () => {
    u.guard = { what: 'plate', times: 2 };
    tap('KeyQ');
    playUntil(() => u.act.kind === 'cross', 1);
    play(0.1);
    /** Steers over it until something is so. */
    const follow = (isSo: () => boolean): void => {
      playUntil(() => {
        const off = u.x + u.vx * 0.2 - game.rig.x;
        for (const [key, isOn] of [['ArrowRight', off > 0.2], ['ArrowLeft', off < -0.2]] as const) if (isOn) down(key); else up(key);
        return isSo();
      }, 3);
      for (const key of ['ArrowRight', 'ArrowLeft']) up(key);
    };
    down('ArrowDown');
    follow(() => isLying(u));
    up('ArrowDown');
    // Another press drills it.
    const before = u.hp;
    follow(() => game.rig.onBoss);
    down('ArrowDown');
    play(0.5);
    up('ArrowDown');
    expect(u.hp).toBeLessThan(before - 15);
  });
});

describe('what Quill says', () => {
  it('leaves the time to read before anything comes', () => {
    Object.assign(u, { mode: 'asleep', act: { kind: 'wake', left: UNDERSTUDY.wakeSeconds } });
    for (let row = CEILING - 3; row < CEILING; row++) setCell(game.world, 20, row, CELL.empty);
    Object.assign(game.rig, { x: 20.5, y: CEILING - 1, vx: 0, vy: 0, grounded: false });
    const text = radioFor(bossAt('understudy')).find(({ id }) => id === 'wake')!.text;
    playUntil(() => u.mode === 'fighting');
    const whole = playUntil(() => typed() === text);
    const sign = whole + playUntil(() => u.act.kind !== 'wake');
    // That is about 250 words a minute.
    expect(sign).toBeGreaterThan(text.length / 25);
    expect(game.rig.hull).toBeGreaterThan(maxHull(game) - 15);
  });

  it('changes once it is half beaten, and only once', () => {
    play(0.1);
    u.hp *= UNDERSTUDY.halfShare - 0.01;
    const text = radioFor(bossAt('understudy')).find(({ id }) => id === 'half')!.text;
    playUntil(() => typed() === text, 15);
    playUntil(() => typed() === '', 15);
    play(3);
    expect(game.radioLog.filter((id) => id === 'half')).toEqual(['half']);
  });
});

describe('the end of a run in this fight', () => {
  it.each([
    ['understudy', /weight.*plate.*rattles/is], ['rocks', /rock.*dust/is], ['dash', /dust.*rolls back.*behind/is], ['bomb', /charge.*second/is],
  ] as const satisfies readonly (readonly [BossHit, RegExp])[])('says what hit the rig, and how to get away from it: %s', (cause, text) => {
    game.rig.hull = 1;
    const { x } = game.rig;
    if (cause === 'understudy') u.act = { kind: 'whirl', left: 0.1, isFalse: false };
    else if (cause === 'rocks' || cause === 'dash') u.rocks.push({ x, y: CEILING + 3, vy: 0, dust: 0, isTorn: cause === 'dash' });
    else u.bombs.push({ x, y: FLOOR - 0.4, vy: 0, on: 1, fuse: 0.1 });
    playUntil(() => game.status.kind === 'wrecked', 4);
    expect(game.status).toEqual({ kind: 'wrecked', cause });
    play(3);
    expect(find('#screen').textContent).toMatch(text);
  });

  it('is a win when it breaks, with its finish and the end of the story', () => {
    Object.assign(u, { hp: 1, way: 1, y: standsAt(1), act: { kind: 'down', left: 4 } });
    Object.assign(game.rig, { y: FLOOR - UNDERSTUDY.lyingHeight - RIG.halfHeight });
    down('ArrowDown');
    play(0.5);
    up('ArrowDown');
    expect(game.status.kind).toBe('won');
    playUntil(() => menuTitle() !== null, 20);
    for (let i = 0; i < 6 && !find('#screen').textContent.includes(STONE_FINISH.does); i++) {
      const next = document.querySelector('#screen button.primary') ?? document.querySelector('#screen button');
      if (next instanceof HTMLButtonElement) next.click();
    }
    expect(menuTitle()).toBe('You beat the Understudy');
    expect(find('#screen').textContent).toContain(`You got the ${STONE_FINISH.name.toLowerCase()}.`);
    expect(hasStoneFinish(loadProfile(localStorage))).toBe(true);
  });
});

it('a page that closes in the middle of the fight brings back the same fight', () => {
  u.guard = { what: 'claws', times: 2 };
  tap('KeyQ');
  playUntil(() => u.act.kind === 'cross', 1);
  play(0.4);
  const before = structuredClone(u);
  reload();
  button('continue').click();
  expect(understudyOf(currentGame())).toEqual(before);
});

describe('messages in the fight', () => {
  /** Where the styles put something, as text. */
  const placeOf = (selector: string): string => { const { top, bottom, left, right } = getComputedStyle(find(selector)); return [top, bottom, left, right].join(' '); };
  const show = (): void => { play(1 / 60); for (const id of ['#radio', '#toast', '#banner']) find(id).hidden = false; };

  it.each([
    ['a computer', 1280, 720, ''], ['a small window', 844, 390, ''], ['a phone held sideways', 844, 390, 'touch'], ['a phone for the left hand', 844, 390, 'touch lefty'],
  ] as const)('are at the side, and none covers another: %s', (_, width, height, classes) => {
    fitWindow(width, height);
    if (classes) document.body.classList.add(...classes.split(' '));
    show();
    // None is as wide as the window, so the floor and the ceiling stay free.
    for (const id of ['#radio', '#toast', '#banner']) expect(Number.parseFloat(getComputedStyle(find(id)).width), id).toBeLessThanOrEqual(290);
    // A hint is at the bottom. The banner is on the other side of the radio, or below it.
    expect(placeOf('#toast')).toMatch(/^auto \d/);
    expect(placeOf('#radio')).toMatch(/^\d+px auto/);
    const banner = getComputedStyle(find('#banner'));
    if (classes) expect(Number.parseFloat(banner.marginTop)).toBeGreaterThan(125);
    else expect([banner.left, getComputedStyle(find('#radio')).right]).toEqual(['auto', 'auto']);
  });

  it('are at their usual places again after it', () => {
    fitWindow(1280, 720);
    show();
    const inFight = placeOf('#toast');
    u.mode = 'asleep';
    Object.assign(game.rig, { y: 50 });
    show();
    expect(placeOf('#toast')).not.toBe(inFight);
  });
});

describe('the stone finish', () => {
  /** What the rig of the driver wears on the screen. The Understudy is a rig too, but a copy. */
  const worn = (): string | undefined => {
    vi.mocked(drawRig).mockClear();
    play(1 / 60);
    return vi.mocked(drawRig).mock.calls.map(([, { finish }]) => finish).find((finish) => finish !== 'copy');
  };
  const openPerks = (): void => { reload(); button('perks').click(); };

  it('is not there before the first win', () => {
    store(0);
    start();
    expect(worn()).toBe('paint');
    openPerks();
    expect(document.querySelector('#screen button[data-key="finish"]')).toBeNull();
    expect(find('#screen').textContent).not.toContain(STONE_FINISH.name);
  });

  it('is on the rig in every run after it, until the driver takes it off, and that stays so', () => {
    store(1);
    start();
    expect(worn()).toBe('stone');
    openPerks();
    expect(find('#screen').textContent).toContain(STONE_FINISH.does);
    expect(button('finish').textContent).toBe('Take it off');
    button('finish').click();
    expect(button('finish').textContent).toBe('Put it on');
    start();
    expect(worn()).toBe('paint');
    openPerks();
    button('finish').click();
    start();
    expect(worn()).toBe('stone');
  });

  it('survives a damaged profile, and one from before it', () => {
    for (const wantsPaint of [undefined, 'yes', 3, null]) {
      store(2, { wantsPaint });
      expect(finishOf(loadProfile(localStorage)), String(wantsPaint)).toBe('stone');
    }
    store(2, { wantsPaint: true });
    expect(finishOf(loadProfile(localStorage))).toBe('paint');
    // Nobody has it without the win.
    store(0, { wantsPaint: false });
    expect(finishOf(loadProfile(localStorage))).toBe('paint');
  });
});
