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
import { begin, button, currentGame, down, fitWindow, menuTitle, play, playUntil, reload, rigOnScreen, tap, up } from './page';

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

/** The radio has nothing left to say. A message about a turn waits for it. */
const silence = (): void => { game.radioLog.splice(0, Infinity, ...radioFor(bossAt('understudy')).map(({ id }) => id)); };

/** A thumb on the joypad. x and y are shares of its radius. */
const thumb = (kind: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): void => {
  find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
  find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 + y * 80 }));
};

describe('the words of the radio, by touch', () => {
  type Kind = 'pointerdown' | 'pointermove' | 'pointerup';
  /** A finger on the game, at this place in the chamber. */
  const point = (kind: Kind, x: number, y: number): void => {
    const rig = rigOnScreen();
    const at = { clientX: rig.x + (x - game.rig.x) * rig.tile, clientY: rig.y + (y - game.rig.y) * rig.tile };
    find('#game').dispatchEvent(new PointerEvent(kind, { pointerId: 11, isPrimary: true, pointerType: 'touch', bubbles: true, cancelable: true, buttons: 1, ...at }));
  };
  /** The rig turns over, or falls back from the ceiling, and the claws are there. The camera shows the whole chamber. */
  function meet(by: 'joypad' | 'finger', pull: 1 | -1, age = 0.35): void {
    fitWindow(844, 390);
    silence();
    if (pull > 0) {
      Object.assign(game.flip, { pull: -1, by: 'driver', left: 3, wait: 8 });
      Object.assign(game.rig, { y: CEILING + RIG.halfHeight, grounded: true });
      Object.assign(u, { way: 1, y: standsAt(1), rigWay: -1 });
    }
    u.guard = { what: 'plate', times: 2 };
    play(1);
    tap('KeyQ'); // A key means that there is a keyboard.
    document.body.classList.add('touch');
    document.body.classList.toggle('joypad-away', by === 'finger');
    playUntil(() => u.act.kind === 'cross' && u.act.age > age, 1);
    expect(game.flip.pull).toBe(pull);
  }
  const isOver = (): boolean => u.act.kind !== 'cross' || game.rig.mercy > 0;
  const result = (): readonly unknown[] => [u.act.kind, game.rig.hull];
  const WON = (): readonly unknown[] => ['flung', maxHull(game)];

  it.each([['a turn', -1], ['a turn back', 1]] as const)('one push of the joypad toward it and then steering wins the meeting after %s', (_, pull) => {
    meet('joypad', pull);
    thumb('pointerdown', 0, pull * 0.9);
    play(0.1);
    // A thumb that steers is never exactly level. It also points a bit away from the boss.
    playUntil(() => { thumb('pointermove', Math.sign(u.x + u.vx * 0.2 - game.rig.x) * 0.8, pull * -0.5); return isOver(); }, 3);
    expect(result()).toEqual(WON());
    thumb('pointerup', 0, 0);
  });

  it.each([['a turn', -1], ['a turn back', 1]] as const)('a finger that goes to it and stays on it wins the meeting after %s', (_, pull) => {
    meet('finger', pull);
    point('pointerdown', u.x, u.y);
    playUntil(() => { point('pointermove', u.x, u.y); return isOver(); }, 3);
    expect(result()).toEqual(WON());
    // It still holds the boss when that lies on its back, and drills it.
    const before = u.hp;
    playUntil(() => { point('pointermove', u.x, u.y); return u.hp < before - 15; }, 3);
    point('pointerup', u.x, u.y);
  });

  it('a short tap toward it and then a finger beside the rig do too, also once the rig is past that finger', () => {
    meet('finger', -1);
    point('pointerdown', game.rig.x, game.rig.y - 4);
    play(0.1);
    point('pointerup', game.rig.x, game.rig.y - 4);
    play(0.05);
    const [x, y] = [u.x + Math.sign(u.vx) * 2.5, game.rig.y - 1];
    point('pointerdown', x, y);
    playUntil(isOver, 3);
    expect(result()).toEqual(WON());
    expect(game.rig.y).toBeLessThan(y - 2);
    point('pointerup', x, y);
  });

  it('a finger that the rig passes does not call a slam off that waits for its fall', () => {
    meet('finger', -1, 0.05);
    point('pointerdown', game.rig.x, game.rig.y - 4);
    play(0.05);
    point('pointerup', game.rig.x, game.rig.y - 4);
    play(0.05);
    expect([game.rig.press, game.rig.slamming]).toEqual(['new', false]);
    // The rig already flies to that side, and passes close by the finger.
    game.rig.vx = 2;
    const [x, y] = [game.rig.x + 0.5, game.rig.y - 0.5];
    point('pointerdown', x, y);
    playUntil(() => game.rig.slamming, 1);
    // It is behind the rig by then.
    expect(game.rig.y).toBeLessThan(y - 1);
    point('pointerup', x, y);
  });

  it.each(['joypad', 'finger'] as const)('a push down on the screen after a turn does not: with the %s', (by) => {
    meet(by, -1);
    if (by === 'joypad') thumb('pointerdown', 0, 0.9); else point('pointerdown', game.rig.x, game.rig.y + 4);
    playUntil(isOver, 3);
    expect(u.act.kind).not.toBe('flung');
    if (by === 'joypad') thumb('pointerup', 0, 0); else point('pointerup', game.rig.x, game.rig.y);
  });

  it.each(['joypad', 'finger'] as const)('only a push straight away from it calls a slam off: with the %s', (by) => {
    meet(by, -1);
    /** To the side, and up or down on the screen, as shares of a whole push. */
    const push = (x: number, y: number): void => {
      if (by === 'joypad') thumb('pointerdown', x * 0.9, y * 0.9); else point('pointerdown', game.rig.x + x * 3, game.rig.y + y * 3);
      play(0.1);
    };
    const lift = (): void => { if (by === 'joypad') thumb('pointerup', 0, 0); else point('pointerup', game.rig.x, game.rig.y); };
    push(0, -1);
    playUntil(() => game.rig.slamming, 1);
    lift();
    push(0.7, 0.5);
    expect([game.rig.slamming, game.rig.vx > 0]).toEqual([true, true]);
    lift();
    push(0, 1);
    expect([game.rig.slamming, game.rig.press]).toEqual([false, 'none']);
    lift();
  });
});

describe('what a turn changes in this fight', () => {
  const message = (): string => (find('#toast').hidden ? '' : find('#toast').textContent);
  beforeEach(silence);
  const RUN_OUT = 'In this fight, you can turn over again after at most 8 seconds.';

  it.each([
    ['keys', [], 'You are upside down. Down slams toward the ceiling. To fly away from it, press Up.'],
    ['the joypad', ['touch'], 'You are upside down. Push up to slam toward the ceiling.'],
    ['a finger', ['touch', 'joypad-away'], 'You are upside down. Press right above the rig and hold to slam toward the ceiling.'],
  ])('is a message for %s: a slam instead of the drill, and after the turn how soon the next one is ready', (_, classes, text) => {
    // The one for the ground does not count here.
    localStorage.setItem('gravelheart.turned', 'yes');
    const flip = (): void => { tap('KeyQ'); document.body.classList.add(...classes); play(0.2); };
    flip();
    expect(message()).toBe(text);
    playUntil(() => game.flip.pull > 0);
    play(0.1);
    expect(message()).toBe(RUN_OUT);
    expect(game.flip.wait).toBeGreaterThan(UNDERSTUDY.flipWait - 0.3);
    play(5);
    expect(message()).toBe('');
    // Both were there for long enough to read.
    game.flip.wait = 0;
    flip();
    expect([game.flip.pull, message()]).toEqual([-1, '']);
    playUntil(() => game.flip.pull > 0);
    play(0.1);
    expect(message()).toBe('');
  });

  it('is no message about 8 seconds anywhere else', () => {
    game = begin(plainGame(1, bossAt('understudy')));
    game.bossesBeaten = bossAt('understudy');
    silence();
    Object.assign(game.rig, { x: 20.5, y: 60, fuel: maxFuel(game), hull: maxHull(game) });
    for (let row = 58; row < 63; row++) setCell(game.world, 20, row, CELL.empty);
    tap('KeyQ');
    play(0.2);
    expect(message()).toBe('You are upside down. Down drills into the ceiling. To fly away from it, press Up.');
    playUntil(() => game.flip.pull > 0);
    play(0.2);
    expect(message()).toBe('');
  });
});

it('a second charge is refused with the true reason while the first one waits for the Understudy', () => {
  const message = (): string => (find('#toast').hidden ? '' : find('#toast').textContent);
  game.items.cap = 3;
  tap('Digit3');
  play(0.1);
  // It lies on the floor, and the Understudy hangs from the ceiling.
  tap('Digit3');
  play(0.1);
  expect([game.items.cap, message()]).toEqual([2, 'Your charge is waiting for the Understudy. One at a time']);
  // On its back, a charge burns, and then it is braced as every boss is.
  game.charges.length = 0;
  u.braced = 2;
  tap('Digit3');
  play(0.1);
  expect([game.items.cap, message()]).toEqual([2, 'The Understudy is braced. One blast at a time']);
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
    // A hint is at the bottom, or over the cash if the bottom has buttons. The banner is on the other side of the radio, or below it.
    expect(placeOf('#toast')).toMatch(classes ? /^8px auto auto 8px/ : /^auto \d/);
    expect(placeOf('#radio')).toMatch(/^\d+px auto/);
    const banner = getComputedStyle(find('#banner'));
    if (classes) expect(Number.parseFloat(banner.marginTop)).toBeGreaterThan(125);
    else expect([banner.left, getComputedStyle(find('#radio')).right]).toEqual(['auto', 'auto']);
  });

  it.each([['upright', 320, 568, true], ['on a computer', 500, 900, false], ['sideways', 844, 390, false]] as const)('in an upright window, make the chamber smaller only while they are there: %s', (_, width, height, isTouch) => {
    fitWindow(width, height);
    if (isTouch) document.body.classList.add('touch');
    const isUpright = height > width;
    find('.boss').getBoundingClientRect = () => new DOMRect(12, 106, 296, 37);
    const at = { '#radio': new DOMRect(), '#banner': new DOMRect() };
    find('#radio').getBoundingClientRect = () => at['#radio'];
    find('#banner').getBoundingClientRect = () => at['#banner'];
    window.dispatchEvent(new Event('resize'));
    const look = (): { readonly tile: number; readonly ceiling: number; readonly floor: number } => {
      for (let i = 0; i < 40; i++) { u.act = { kind: 'mirror', left: 9 }; play(1 / 20); }
      const { y, tile } = rigOnScreen();
      return { tile, ceiling: y + (CEILING - game.rig.y) * tile, floor: y + (FLOOR - game.rig.y) * tile };
    };
    const free = look();
    expect(free.ceiling).toBeGreaterThan(isUpright ? 143 : 0);
    for (const id of ['#radio', '#banner'] as const) {
      at[id] = new DOMRect(12, 150, 296, 75);
      const less = look();
      if (isUpright) {
        expect(less.ceiling, id).toBeGreaterThan(225);
        expect(less.tile, id).toBeLessThan(free.tile - 3);
        expect(less.floor, id).toBeCloseTo(free.floor, -1);
      } else expect(less, id).toEqual(free);
      at[id] = new DOMRect();
      expect(look().tile, id).toBe(free.tile);
    }
  });

  it.each([[320, true], [360, true], [390, false]] as const)('have smaller letters only on the narrowest phones: %i pixels wide', (width, isSmall) => {
    fitWindow(width, 640);
    document.body.classList.add('touch');
    show();
    for (const selector of ['#radio p', '#radio .radio-from']) expect(getComputedStyle(find(selector)).fontSize === '12px', selector).toBe(isSmall);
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

  it('outside of the fight, on an upright phone, a hint goes right above the controls while the radio is below the gauges', () => {
    fitWindow(390, 844);
    document.body.classList.add('touch');
    u.mode = 'asleep';
    Object.assign(game.rig, { y: 50 });
    show();
    find('#banner').hidden = true;
    const toast = find('#toast');
    toast.classList.remove('hint');
    expect([placeOf('#radio'), placeOf('#toast')].map((place) => place.slice(0, 10))).toEqual(['106px auto', '106px auto']);
    toast.classList.add('hint');
    expect(placeOf('#toast')).toMatch(/^auto 172px/);
    find('#radio').hidden = true;
    expect(placeOf('#toast')).toMatch(/^106px auto/);
    toast.classList.remove('hint');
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
