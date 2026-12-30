// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { FLIP, RIG, SLAM } from '../src/config';
import { radioFor, radioOf, SHIELD_NEWS } from '../src/data/radio';
import { Effects } from '../src/render/fx';
import { drawFaintArrow, drawTurnClock } from '../src/render/rigArt';
import { CEILING, FLOOR } from '../src/sim/arena';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { maxFuel, maxHull, wreck, type Game, type GameEvent } from '../src/sim/state';
import { fallen } from '../src/sim/slam';
import { CELL, oreCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { TOAST_SECONDS } from '../src/ui/hud';
import { plainGame, putInCell } from './helpers';
import { begin, button, currentGame, down, hold, menuTitle, play, playSlowFrame, playUntil, reload, rigOnScreen, tap, up } from './page';

vi.mock('../src/render/rigArt', { spy: true });

/** The first run of a driver who has beaten the Vise. */
const WITH = 4;
const COLUMN = 20;
const ROW = 60;
let game: Game;
/** The page's clock. It decides what counts as a double tap. */
let clock = 50_000;

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}
const KEYS = '.hotbar .move[title="Wrong way up"]';
const THUMB = '.moves .move[title="Wrong way up"]';
const isShown = (selector: string): boolean => {
  for (let el: HTMLElement | null = find(selector); el; el = el.parentElement) if (el.hidden || getComputedStyle(el).display === 'none') return false;
  return true;
};
const sign = (selector: string): { readonly number: string; readonly looks: string } => ({
  number: find(`${selector} .move-wait`).textContent,
  looks: ['ready', 'on', 'ending', 'asked'].filter((name) => find(selector).classList.contains(name)).join(' '),
});
const isOpen = (row: number, column = COLUMN): boolean => getCell(game.world, column, row) === CELL.empty;
const message = (): string => (find('#toast').hidden ? '' : find('#toast').textContent);

function start(bossNumber = WITH): void {
  clock += 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  localStorage.clear();
  game = plainGame(1, bossNumber);
  // A hint waits for the radio, and that has a lot to say at the start of a run.
  game.radioLog.push(SHIELD_NEWS.id, ...radioOf(game).filter(({ trigger }) => !trigger.kind.startsWith('boss')).map(({ id }) => id));
  begin(game);
  Object.assign(game.upgrades, { hull: 4, tank: 4, drill: 4 });
  Object.assign(game.rig, { hull: maxHull(game), fuel: maxFuel(game) });
  game.tremorIn = 1e9;
  putInCell(game, COLUMN, ROW);
  play(0.1);
}
/** Opens the shaft over the rig, so many tiles up. */
const openUp = (tiles: number): void => { for (let i = 1; i <= tiles; i++) setCell(game.world, COLUMN, ROW - i, CELL.empty); };
/** Presses the key, or the button if this is a touchscreen. A key would make a computer of it. */
function press(): void {
  if (!document.body.classList.contains('touch')) tap('KeyQ');
  else find(THUMB).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: false }));
}
const hang = (): number => playUntil(() => game.flip.pull < 0 && game.rig.grounded);
/** A thumb on the joypad. x and y are shares of its radius. */
const thumb = (kind: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): void => {
  find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
  find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 + y * 80 }));
};
/** A finger or the mouse on the game, so many tiles from the rig. */
const point = (kind: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number, pointerType = 'touch'): void => {
  const rig = rigOnScreen();
  find('#game').dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: rig.x + x * rig.tile, clientY: rig.y + y * rig.tile, pointerId: 11, pointerType, isPrimary: true, buttons: 1 }));
};

beforeEach(() => {
  document.body.classList.remove('touch', 'lefty', 'joypad-away');
  start();
});
afterEach(() => {
  // A test that fails must not leave a key down for the next one.
  for (const code of ['ArrowUp', 'ArrowDown', 'KeyW']) up(code);
  vi.restoreAllMocks();
});

describe('Q', () => {
  it('turns the rig over, and Down drills into the ceiling then', () => {
    tap('KeyQ');
    hang();
    expect(game.rig.y).toBeCloseTo(ROW + RIG.halfHeight);
    down('ArrowDown');
    playUntil(() => isOpen(ROW - 1));
    up('ArrowDown');
    expect(isOpen(ROW + 1)).toBe(false);
  });

  it('lets the rig fall back with a second press', () => {
    openUp(3);
    tap('KeyQ');
    hang();
    expect(Math.floor(game.rig.y)).toBe(ROW - 3);
    tap('KeyQ');
    playUntil(() => game.flip.pull > 0 && game.rig.grounded);
    expect(Math.floor(game.rig.y)).toBe(ROW);
  });

  it('does nothing before the driver has beaten the Vise, and shows no button', () => {
    start(3);
    tap('KeyQ');
    play(0.3);
    expect(game.flip.pull).toBe(1);
    expect(isShown(KEYS)).toBe(false);
  });

  it('says at the surface why it does nothing there', () => {
    const words: string[] = [];
    vi.spyOn(Effects.prototype, 'label').mockImplementation((_x, _y, text) => { words.push(text); });
    placeRig(game, COLUMN + 0.5, -RIG.halfHeight);
    play(0.1);
    words.length = 0;
    tap('KeyQ');
    play(0.1);
    expect(game.flip.pull).toBe(1);
    expect(words).toEqual(['Not up here. You would fall into the sky']);
  });

  it('is saved at once, and the turn goes on after a reload', () => {
    openUp(3);
    // Right after one of the saves that come every second.
    const last = localStorage.getItem('gravelheart.save');
    playUntil(() => localStorage.getItem('gravelheart.save') !== last, 2);
    tap('KeyQ');
    play(0.02);
    const saved = loadGame(localStorage);
    if (saved.kind !== 'loaded') throw new Error('nothing was saved');
    expect(saved.game.flip.pull).toBe(-1);
    reload('kill');
    button('continue').click();
    tap('Escape');
    expect(currentGame().flip.pull).toBe(-1);
    playUntil(() => currentGame().rig.grounded);
    expect(Math.floor(currentGame().rig.y)).toBe(ROW - 3);
  });

  it('needs a new press of Down for a slam after it', () => {
    openUp(14);
    down('ArrowDown');
    tap('KeyQ');
    hang();
    // The key was down before the turn, so it is no slam. It drills once the rig has landed.
    expect(isOpen(ROW - 15)).toBe(false);
    playUntil(() => isOpen(ROW - 15));
    expect(isOpen(ROW - 16)).toBe(false);
    up('ArrowDown');
  });
});

describe('a driver who flies home', () => {
  /** Plays for so many seconds and gives the fastest speed down in them. */
  const fastestDown = (seconds: number): number => {
    let most = -Infinity;
    playUntil(() => { most = Math.max(most, game.rig.vy); return (seconds -= 1 / 60) < 0; });
    return most;
  };

  it('falls up with Up held through the turn, and that Up flies on when the turn ends', () => {
    openUp(58);
    down('ArrowUp');
    play(0.5);
    const { y } = game.rig;
    tap('KeyQ');
    playUntil(() => game.flip.pull < 0);
    // A browser sends a held key again and again.
    hold('ArrowUp');
    expect(fastestDown(FLIP.seconds / 2)).toBeLessThan(0);
    expect(game.rig.thrusting).toBe(false);
    expect(game.rig.y).toBeLessThan(y - 20);
    // The second press ends it. The same Up brakes now, as it always did.
    tap('KeyQ');
    playUntil(() => game.flip.pull > 0);
    expect(fastestDown(1)).toBeLessThan(0);
    expect(game.rig.thrusting).toBe(true);
    up('ArrowUp');
  });

  it('flies away from the ceiling with a new press of Up, also with another key for it', () => {
    openUp(20);
    down('ArrowUp');
    play(0.2);
    tap('KeyQ');
    playUntil(() => game.rig.vy < -6);
    down('KeyW');
    play(0.8);
    expect(game.rig.vy).toBeGreaterThan(0);
    up('KeyW');
    playUntil(() => game.rig.vy < -6);
    up('ArrowUp');
    down('ArrowUp');
    play(0.8);
    expect(game.rig.vy).toBeGreaterThan(0);
    up('ArrowUp');
  });

  it('is held in place by an Up that begins in the last second, and does not drop first', () => {
    openUp(12);
    tap('KeyQ');
    hang();
    const { y } = game.rig;
    playUntil(() => game.flip.left < FLIP.warn - 0.1);
    down('ArrowUp');
    let lowest = y;
    const isAfter = (): boolean => { lowest = Math.max(lowest, game.rig.y); return game.flip.pull > 0; };
    playUntil(isAfter);
    for (let i = 0; i < 60; i++) { play(1 / 60); expect(isAfter()).toBe(true); }
    expect(lowest).toBeCloseTo(y, 2);
    up('ArrowUp');
  });

  it('brakes a fall up with an Up from the last second', () => {
    openUp(58);
    tap('KeyQ');
    playUntil(() => game.flip.pull < 0 && game.flip.left < FLIP.warn);
    expect(game.rig.vy).toBe(-RIG.terminalFall);
    down('ArrowUp');
    expect(fastestDown(FLIP.warn - 0.1)).toBeLessThan(0.3);
    expect(game.flip.pull).toBe(-1);
    expect(game.rig.vy).toBeGreaterThan(-0.3);
    // After that, it flies.
    play(1);
    expect(game.rig.vy).toBeLessThan(-3);
    up('ArrowUp');
  });

  it.each(['touch', 'mouse'])('goes on up with a press above the rig that is held through the turn: %s', (pointerType) => {
    openUp(58);
    if (pointerType === 'touch') document.body.classList.add('touch', 'joypad-away');
    play(1);
    point('pointerdown', 0, -4, pointerType);
    playUntil(() => game.rig.vy < -4, 2);
    press();
    playUntil(() => game.flip.pull < 0);
    expect(fastestDown(1)).toBeLessThan(0);
    expect(game.rig.vy).toBeLessThan(-10);
    point('pointerup', 0, -4, pointerType);
  });
});

describe('the button', () => {
  it('shows how long the turn lasts, when it ends, and how long the wait is', () => {
    expect([isShown(KEYS), isShown(THUMB)]).toEqual([true, false]);
    expect(find(`${KEYS} .slot-key`).textContent).toBe('Q');
    const both = (): readonly unknown[] => [sign(KEYS), sign(THUMB)];
    const twice = (number: string, looks: string): readonly unknown[] => [{ number, looks }, { number, looks }];
    expect(both()).toEqual(twice('', 'ready'));
    tap('KeyQ');
    playUntil(() => game.flip.pull < 0);
    play(0.05);
    for (let left = FLIP.seconds; left > 0; left--) {
      expect(both()).toEqual(twice(String(left), left <= FLIP.warn ? 'on ending' : 'on'));
      expect(Number(find(KEYS).style.getPropertyValue('--wait'))).toBeCloseTo((left - 0.05) / FLIP.seconds, 1);
      play(1);
    }
    for (let left = FLIP.wait; left > 0; left--) {
      expect(both()).toEqual(twice(String(left), ''));
      expect(Number(find(KEYS).style.getPropertyValue('--wait'))).toBeCloseTo((left - 0.05) / FLIP.wait, 1);
      play(1);
    }
    expect(both()).toEqual(twice('', 'ready'));
    placeRig(game, COLUMN + 0.5, -RIG.halfHeight);
    play(0.1);
    expect(isShown(KEYS)).toBe(false);
  });

  it('turns the rig over when a finger lands on it, and not again when it lifts', () => {
    document.body.classList.add('touch');
    expect([isShown(KEYS), isShown(THUMB)]).toEqual([false, true]);
    press();
    play(0.1);
    expect(game.flip.pull).toBe(-1);
    play(FLIP.sure);
    find(THUMB).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    play(0.1);
    expect(game.flip.pull).toBe(-1);
    // A screen reader sends a click without a pointer.
    find(THUMB).click();
    play(0.1);
    expect(game.flip.pull).toBe(1);
  });

  it.each([['Q', 'KeyQ', 'Wrong way up'], ['E', 'KeyE', 'Short cut']])('shows that a press of %s during a dig waits for its end, and that a menu calls that off', (_, key, name) => {
    game.upgrades.drill = 0;
    const slot = `.hotbar .move[title="${name}"]`;
    const dig = (): void => {
      Object.assign(game.rig, { fuel: maxFuel(game) });
      setCell(game.world, COLUMN, Math.floor(game.rig.y) + 1, CELL.soil);
      down('ArrowDown');
      playUntil(() => game.rig.action.kind === 'digging');
      up('ArrowDown');
      expect(sign(slot).looks).toBe('ready');
      tap(key);
      play(0.1);
      expect(sign(slot).looks).toBe('ready asked');
      expect(sign(`.moves .move[title="${name}"]`).looks).toBe('ready asked');
    };
    dig();
    tap('Escape');
    tap('Escape');
    play(0.1);
    expect([game.rig.action.kind, sign(slot).looks]).toEqual(['digging', 'ready']);
    playUntil(() => game.rig.action.kind !== 'digging');
    play(0.6);
    expect([game.flip.pull, game.cut.wait]).toEqual([1, 0]);
    dig();
    playUntil(() => game.rig.action.kind !== 'digging');
    play(0.1);
    expect([game.flip.pull, game.cut.wait > 0]).toEqual(name === 'Short cut' ? [1, true] : [-1, false]);
    expect(sign(slot).looks).not.toContain('asked');
  });

  it.each([['Q', 'KeyQ', 'Wrong way up'], ['E', 'KeyE', 'Short cut']])('keeps a press of %s when the driver presses again during the same dig', (_, key, name) => {
    game.upgrades.drill = 0;
    down('ArrowDown');
    playUntil(() => game.rig.action.kind === 'digging');
    up('ArrowDown');
    for (let i = 0; i < 2; i++) {
      tap(key);
      play(0.1);
      expect(sign(`.hotbar .move[title="${name}"]`).looks).toBe('ready asked');
    }
    playUntil(() => game.rig.action.kind !== 'digging');
    play(0.6);
    expect([game.flip.pull, game.cut.wait > 0]).toEqual(name === 'Short cut' ? [1, true] : [-1, false]);
  });

  it('does not begin anything after a reload that the driver asked for before it', () => {
    game.upgrades.drill = 0;
    down('ArrowDown');
    playUntil(() => game.rig.action.kind === 'digging');
    up('ArrowDown');
    tap('KeyQ');
    window.dispatchEvent(new Event('blur'));
    reload('kill');
    button('continue').click();
    tap('Escape');
    expect(currentGame().rig.action.kind).toBe('digging');
    play(4);
    expect([currentGame().rig.action.kind, currentGame().flip.pull]).toEqual(['free', 1]);
  });

  it('forgets a press from right before the end of the wait if a menu opens, also after a reload', () => {
    game.flip.wait = 0.4;
    tap('KeyQ');
    window.dispatchEvent(new Event('blur'));
    reload('kill');
    button('continue').click();
    tap('Escape');
    play(1);
    expect([currentGame().flip.wait, currentGame().flip.pull]).toEqual([0, 1]);
  });

  it('does nothing while a menu is open', () => {
    tap('Escape');
    find(THUMB).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true }));
    tap('Escape');
    expect(menuTitle()).toBeNull();
    play(0.2);
    expect(game.flip.pull).toBe(1);
  });
});

describe('the joypad while the rig is upside down', () => {
  beforeEach(() => { document.body.classList.add('touch'); });

  it('goes where the thumb pushes: up drills into the ceiling, and down flies away from it', () => {
    openUp(6);
    press();
    hang();
    thumb('pointerdown', 0, -0.9);
    playUntil(() => isOpen(ROW - 7));
    thumb('pointermove', 0, 0.9);
    playUntil(() => game.rig.action.kind === 'free');
    const { y } = game.rig;
    play(0.3);
    expect(game.rig.y).toBeGreaterThan(y + 0.2);
    thumb('pointerup', 0, 0.9);
    expect(isOpen(ROW + 1)).toBe(false);
  });

  it('changes over at once when gravity turns, with the thumb where it is', () => {
    openUp(6);
    thumb('pointerdown', 0, -0.9);
    play(0.3);
    expect(game.rig.vy).toBeLessThan(0);
    press();
    play(0.1);
    // The thumb that flew up a moment ago now holds the key for the drill.
    expect([game.flip.pull, game.rig.thrusting]).toEqual([-1, false]);
    playUntil(() => isOpen(ROW - 7));
    thumb('pointerup', 0, -0.9);
  });
});

describe('Dead weight toward the ceiling on a phone', () => {
  const ROOF = ROW - 21;
  const isWhole = (): boolean => [0, 1, 2].every((i) => !isOpen(ROOF - i));
  beforeEach(() => {
    document.body.classList.add('touch');
    openUp(20);
    for (const i of [0, 1, 2]) setCell(game.world, COLUMN, ROOF - i, oreCell(1));
  });

  it('does not break the roof after the joypad up, the button, and the joypad up again', () => {
    thumb('pointerdown', 0, -0.9);
    play(0.3);
    thumb('pointerup', 0, -0.9);
    press();
    play(0.3);
    thumb('pointerdown', 0, -0.9);
    hang();
    expect([isWhole(), game.rig.slamming]).toEqual([true, false]);
    // Held on, it drills, and the ore goes into the cargo bay.
    playUntil(() => isOpen(ROOF));
    expect(game.cargo[1]).toBe(1);
    thumb('pointerup', 0, -0.9);
  });

  it('comes with two quick pushes of the joypad, and an arrow asks for the second one', () => {
    const push = (): void => { thumb('pointerdown', 0, -0.9); play(0.1); thumb('pointerup', 0, -0.9); play(0.1); };
    press();
    play(0.8);
    vi.mocked(drawFaintArrow).mockClear();
    push();
    expect(game.rig.slamming).toBe(false);
    expect(drawFaintArrow).toHaveBeenCalled();
    push();
    expect(game.rig.slamming).toBe(true);
    vi.mocked(drawFaintArrow).mockClear();
    playUntil(() => isOpen(ROOF - 2));
    expect(drawFaintArrow).not.toHaveBeenCalled();
  });

  /** The three things that say where to go on the screen, each as a push toward the ceiling that is not over yet. */
  const PUSHES = {
    joypad: (kind: 'pointerdown' | 'pointerup') => { thumb(kind, 0, -0.9); },
    finger: (kind: 'pointerdown' | 'pointerup') => { point(kind, 0, -4); },
    mouse: (kind: 'pointerdown' | 'pointerup') => { point(kind, 0, -4, 'mouse'); },
  } as const;
  const WAYS = Object.keys(PUSHES) as (keyof typeof PUSHES)[];
  /** The page needs a frame between two events of the pointer, or it never sees that the first push was over. */
  const steerBy = (by: keyof typeof PUSHES): void => {
    document.body.classList.toggle('touch', by !== 'mouse');
    document.body.classList.toggle('joypad-away', by === 'finger');
    play(1); // The camera has to get there first.
  };

  it.each(WAYS)('comes with two taps, however short they are and however fast they follow: %s', (by) => {
    for (const held of [0.02, 0.1, 0.2, 0.5]) for (const pause of [0.05, 0.2, 0.4]) {
      start();
      openUp(30);
      steerBy(by);
      press();
      playUntil(() => fallen(game) > SLAM.minFall); // Before that, no arrow asks for the second one.
      PUSHES[by]('pointerdown'); play(held); PUSHES[by]('pointerup');
      play(pause);
      expect(game.rig.slamming, `after one of ${held} s`).toBe(false);
      PUSHES[by]('pointerdown'); play(held); PUSHES[by]('pointerup');
      playUntil(() => game.rig.slamming || game.rig.grounded);
      expect(game.rig.slamming, `${held} s, and ${pause} s between them`).toBe(true);
    }
  });

  it.each(WAYS)('comes with a fast double tap on a screen with 240 frames a second too: %s', (by) => {
    const playFast = (frames: number): void => { for (let i = 0; i < frames; i++) playSlowFrame(1 / 240); };
    // Every second frame is one without a step, so the gap has to fall into each kind. With a slow frame, it can end before the page draws again.
    for (const held of [13, 14]) for (const pause of by === 'finger' ? [1, 10, 11] : [0, 1, 10, 11]) {
      start();
      openUp(30);
      steerBy(by);
      press();
      playUntil(() => fallen(game) > SLAM.minFall + 0.5);
      PUSHES[by]('pointerdown'); playFast(held); PUSHES[by]('pointerup');
      playFast(pause);
      PUSHES[by]('pointerdown'); playFast(13); PUSHES[by]('pointerup');
      play(0.2);
      expect(game.rig.slamming, `down for ${held} frames, and ${pause} between them`).toBe(true);
    }
  });

  it.each(WAYS)('leaves a driver who waits for the arrow 0.6 s to answer it: %s', (by) => {
    for (const isTap of [true, false]) {
      start();
      openUp(30);
      steerBy(by);
      press();
      play(0.1);
      vi.mocked(drawFaintArrow).mockClear();
      PUSHES[by]('pointerdown');
      play(0.1);
      if (isTap) PUSHES[by]('pointerup');
      playUntil(() => vi.mocked(drawFaintArrow).mock.calls.length > 0);
      play(0.6);
      if (!isTap) { PUSHES[by]('pointerup'); play(0.12); }
      PUSHES[by]('pointerdown');
      play(0.15);
      expect(game.rig.slamming, isTap ? 'after a tap' : 'after a long push').toBe(true);
      PUSHES[by]('pointerup');
    }
  });

  it.each(WAYS)('does not come with a push to the side between the two: %s', (by) => {
    const SIDE = { joypad: () => { thumb('pointerdown', 0.9, 0); }, finger: () => { point('pointerdown', 4, 0); }, mouse: () => { point('pointerdown', 4, 0, 'mouse'); } } as const;
    openUp(30);
    steerBy(by);
    press();
    play(0.5);
    for (const push of [() => { PUSHES[by]('pointerdown'); }, SIDE[by], () => { PUSHES[by]('pointerdown'); }]) {
      push();
      play(0.12);
      expect(game.rig.slamming).toBe(false);
      PUSHES[by]('pointerup');
      play(0.1);
    }
    // That was the first one of a new pair.
    PUSHES[by]('pointerdown');
    play(0.12);
    expect(game.rig.slamming).toBe(true);
    PUSHES[by]('pointerup');
  });

  it('does not come from a thumb that slides out of up and back without letting go', () => {
    press();
    play(0.3);
    thumb('pointerdown', 0, -0.9);
    for (const x of [0.75, 0, -0.75, 0, 0.9, 0]) { play(0.12); thumb('pointermove', x, x === 0 ? -0.9 : -0.6); }
    hang();
    expect([isWhole(), game.rig.slamming]).toEqual([true, false]);
    thumb('pointerup', 0, -0.9);
  });

  it('does not come from a finger that a second one brushes, because the first one has not let go', () => {
    const second = (kind: 'pointerdown' | 'pointerup'): void => {
      const rig = rigOnScreen();
      find('#game').dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: rig.x + 60, clientY: rig.y, pointerId: 12, pointerType: 'touch', isPrimary: false }));
    };
    openUp(30);
    steerBy('finger');
    press();
    play(0.5);
    point('pointerdown', 0, -4);
    play(0.2);
    second('pointerdown');
    play(0.1);
    second('pointerup');
    play(0.3);
    expect([game.rig.press, game.rig.slamming]).toEqual(['aimed', false]);
    point('pointerup', 0, -4);
  });

  it.each(['touch', 'mouse'])('leaves a press that is still down after the landing to the drill: %s', (pointerType) => {
    steerBy(pointerType === 'mouse' ? 'mouse' : 'finger');
    game.flip.wait = 0;
    press();
    play(0.4);
    point('pointerdown', 0, -3, pointerType);
    hang();
    expect([isWhole(), game.rig.slamming]).toEqual([true, false]);
    playUntil(() => isOpen(ROOF - 2), 3);
    expect(game.cargo[1]).toBe(3);
    point('pointerup', 0, -3, pointerType);
  });

  it('does not follow from a finger that drills on into a cave', () => {
    for (let i = 1; i < 12; i++) setCell(game.world, COLUMN, ROOF - i, CELL.empty);
    for (const i of [12, 13]) setCell(game.world, COLUMN, ROOF - i, oreCell(1));
    game.upgrades.drill = 6;
    steerBy('finger');
    placeRig(game, COLUMN + 0.5, ROOF + 2);
    play(1);
    press();
    play(0.1);
    point('pointerdown', 0, -3);
    playUntil(() => isOpen(ROOF), 3);
    playUntil(() => game.rig.grounded, 2);
    expect([Math.floor(game.rig.y), isOpen(ROOF - 12), game.rig.slamming]).toEqual([ROOF - 11, false, false]);
    point('pointerup', 0, -3);
  });

  it.each(['the joypad', 'a finger'])('does not come with a push that goes on through the turn, and one more only begins a pair: %s', (from) => {
    const isFinger = from === 'a finger';
    if (isFinger) steerBy('finger');
    placeRig(game, COLUMN + 0.5, ROW - 1);
    const push = (kind: 'pointerdown' | 'pointerup'): void => { PUSHES[isFinger ? 'finger' : 'joypad'](kind); };
    push('pointerdown');
    play(0.12);
    press();
    playUntil(() => game.flip.pull < 0 && fallen(game) > SLAM.minFall + 0.2);
    push('pointerup');
    play(0.1);
    expect([game.rig.again, game.rig.slamming]).toEqual([0, false]);
    push('pointerdown');
    play(0.12);
    expect([game.rig.again > 0, game.rig.slamming]).toEqual([true, false]);
    push('pointerup');
  });

  it('has no arrow before the rig has fallen 3 tiles, because a second push does nothing until then', () => {
    press();
    play(0.1);
    vi.mocked(drawFaintArrow).mockClear();
    thumb('pointerdown', 0, -0.9);
    playUntil(() => fallen(game) >= SLAM.minFall - 0.2);
    expect(game.rig.again).toBeGreaterThan(0);
    expect(drawFaintArrow).not.toHaveBeenCalled();
    play(0.1);
    expect(game.rig.again).toBeGreaterThan(0);
    expect(drawFaintArrow).toHaveBeenCalled();
    thumb('pointerup', 0, -0.9);
  });

  it.each(['touch', 'mouse'])('comes with two presses right above the rig, and not with one: %s', (pointerType) => {
    document.body.classList.toggle('touch', pointerType === 'touch');
    document.body.classList.toggle('joypad-away', pointerType === 'touch');
    play(1);
    press();
    play(0.3);
    point('pointerdown', 0, -3, pointerType);
    play(0.4);
    expect(game.rig.slamming).toBe(false);
    point('pointerup', 0, -3, pointerType);
    play(0.1);
    point('pointerdown', 0, -3, pointerType);
    play(0.4);
    expect(game.rig.slamming).toBe(true);
    point('pointerup', 0, -3, pointerType);
    playUntil(() => isOpen(ROOF - 2));
  });

  it('comes with one press of Down on a keyboard, and no arrow asks for more', () => {
    document.body.classList.remove('touch');
    press();
    play(0.3);
    vi.mocked(drawFaintArrow).mockClear();
    down('ArrowDown');
    play(0.05);
    up('ArrowDown');
    playUntil(() => game.rig.slamming);
    playUntil(() => isOpen(ROOF - 2));
    expect(drawFaintArrow).not.toHaveBeenCalled();
  });

  it('comes with one press of Down while a thumb holds the joypad up, but not with one from before the turn', () => {
    thumb('pointerdown', 0, -0.9);
    press();
    play(0.8);
    expect(game.rig.slamming).toBe(false);
    down('ArrowDown');
    play(0.1);
    expect(game.rig.slamming).toBe(true);
    up('ArrowDown');
    thumb('pointerup', 0, -0.9);
    start();
    openUp(20);
    // In the air, or it would dig.
    placeRig(game, COLUMN + 0.5, ROW - 1);
    down('ArrowDown');
    tap('KeyQ');
    play(0.9);
    expect([game.flip.pull, fallen(game) > SLAM.minFall, game.rig.slamming]).toEqual([-1, true, false]);
    up('ArrowDown');
  });
});

describe('Dead weight toward the ceiling of a chamber', () => {
  beforeEach(() => {
    document.body.classList.add('touch');
    placeRig(game, COLUMN + 0.5, FLOOR - RIG.halfHeight);
    play(0.1);
    vi.mocked(drawFaintArrow).mockClear();
  });

  it('comes with one push of the joypad, and no arrow asks for more', () => {
    press();
    play(0.2);
    thumb('pointerdown', 0, -0.9);
    play(0.1);
    thumb('pointerup', 0, -0.9);
    play(0.6);
    expect([game.flip.pull, game.rig.slamming]).toEqual([-1, true]);
    expect(drawFaintArrow).not.toHaveBeenCalled();
  });

  it('comes with one press of a finger right above the rig', () => {
    document.body.classList.add('joypad-away');
    play(1);
    game.rig.mercy = 5; // A hit of the Vise would end the push.
    press();
    play(0.2);
    point('pointerdown', 0, -3);
    play(0.6);
    expect([game.flip.pull, game.rig.slamming]).toEqual([-1, true]);
    point('pointerup', 0, -3);
  });

  it.each(['the joypad', 'a finger'])('does not come with a push that goes on through the turn: %s', (from) => {
    const isFinger = from === 'a finger';
    if (isFinger) { document.body.classList.add('joypad-away'); play(1); }
    const hold = (kind: 'pointerdown' | 'pointerup'): void => { if (isFinger) point(kind, 0, -4); else thumb(kind, 0, -0.9); };
    hold('pointerdown');
    play(0.1);
    press();
    playUntil(() => game.flip.pull < 0 && fallen(game) > SLAM.minFall + 0.2);
    expect(game.rig.slamming).toBe(false);
    hold('pointerup');
  });
});

describe('a finger on the game while the rig is upside down', () => {
  beforeEach(() => {
    // After a few presses, the page takes this way of steering for a habit, and says so. A touch of the joypad ends that.
    find('.stick').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 12, pointerType: 'touch', isPrimary: true }));
    find('.stick').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 12, pointerType: 'touch', isPrimary: true }));
    document.body.classList.add('touch', 'joypad-away');
  });

  it('has an arrow on the side of the rig that it goes to, and that points there', () => {
    /** Tiles from the middle of the rig to the arrow, and where that points: 1 is down on the screen. */
    const arrow = (): readonly [number, number] => {
      const [, , y = NaN, angle = NaN] = /translate\(([-\d.]+)px, ([-\d.]+)px\) rotate\(([-\d.]+)rad\)/.exec(find('.steer-arrow').style.transform)?.map(Number) ?? [];
      expect(find('.steer-arrow').hidden).toBe(false);
      return [(y - rigOnScreen().y) / rigOnScreen().tile, Math.sin(angle)];
    };
    openUp(6);
    press();
    hang();
    play(0.3);
    point('pointerdown', 0, 3);
    play(0.2);
    expect(game.rig.vy).toBeGreaterThan(0);
    expect(arrow()[0]).toBeGreaterThan(0.5);
    expect(arrow()[1]).toBeCloseTo(1);
    point('pointerup', 0, 3);
    playUntil(() => game.rig.grounded);
    play(0.5);
    point('pointerdown', 0, -2);
    playUntil(() => game.rig.action.kind === 'digging', 2);
    play(1 / 60);
    expect(arrow()[0]).toBeLessThan(-0.5);
    expect(arrow()[1]).toBeCloseTo(-1);
    point('pointerup', 0, -2);
  });

  it('digs up with a press right above the rig, and flies down with one below it', () => {
    openUp(6);
    press();
    hang();
    play(0.3);
    point('pointerdown', 0, 3);
    play(0.4);
    expect(game.rig.y).toBeGreaterThan(ROW - 6 + RIG.halfHeight + 0.2);
    point('pointerup', 0, 3);
    playUntil(() => game.rig.grounded);
    play(0.3);
    point('pointerdown', 0, -2);
    playUntil(() => isOpen(ROW - 7), 2);
    point('pointerup', 0, -2);
  });

  it('does not drill at once with a new press on the ceiling, as on the ground', () => {
    openUp(6);
    press();
    hang();
    play(0.3);
    point('pointerdown', 0, -2);
    play(0.2);
    expect(game.rig.action.kind).toBe('free');
    play(0.1);
    expect(game.rig.action.kind).toBe('digging');
    point('pointerup', 0, -2);
  });

  it('steers toward the ground from the first frame of every press, also right after another one', () => {
    document.body.classList.remove('touch', 'joypad-away');
    for (const x of [-1, 1]) setCell(game.world, COLUMN + x, ROW, CELL.empty);
    for (const press of [1, 2]) {
      point('pointerdown', 4, 0, 'mouse');
      play(1 / 60);
      expect(game.rig.driving, `press ${press}`).toBe(true);
      point('pointerup', 4, 0, 'mouse');
    }
    play(0.5); // A tap goes on for a moment, and the next test has another rig.
  });

  it('lets go of the drill when gravity turns, so a press below the rig does not fly it into something', () => {
    openUp(6);
    point('pointerdown', 0, 2);
    playUntil(() => game.rig.action.kind === 'digging', 2);
    press();
    playUntil(() => game.flip.pull < 0);
    play(0.3);
    expect(game.rig.thrusting).toBe(false);
    hang();
    // It does not go on up there either.
    play(1);
    expect([Math.floor(game.rig.y), isOpen(ROW - 7)]).toEqual([ROW - 6, false]);
    point('pointerup', 0, 2);
  });

  it('brakes the fall back with the finger that drilled into the ceiling a moment ago', () => {
    openUp(20);
    press();
    hang();
    point('pointerdown', 0, -2);
    playUntil(() => isOpen(ROW - 21), 2);
    Object.assign(game.flip, { left: 0.3 });
    playUntil(() => game.flip.pull > 0);
    play(0.5);
    expect([game.rig.thrusting, game.rig.slamming]).toEqual([true, false]);
    point('pointerup', 0, -2);
  });

  it('waits for the next frame if gravity turns within a slow one', () => {
    openUp(20);
    // The camera has to get there first.
    play(1);
    point('pointerdown', 0, -4);
    playUntil(() => game.rig.vy < -3, 2);
    press();
    playSlowFrame(0.1);
    // What flew up before would push the rig down now.
    expect([game.flip.pull, game.rig.thrusting]).toEqual([-1, false]);
    point('pointerup', 0, -4);
  });
});

describe('what tells the driver that they are upside down', () => {
  // A message from the last run can still be there.
  beforeEach(() => { playUntil(() => message() === ''); });

  it('is a clock around the rig, which says when the last second begins', () => {
    const clocks = (): readonly (readonly [share: number, isEnding: boolean])[] => vi.mocked(drawTurnClock).mock.calls.map(([, , share, isEnding]) => [share, isEnding]);
    vi.mocked(drawTurnClock).mockClear();
    play(0.2);
    expect(clocks()).toEqual([]);
    tap('KeyQ');
    playUntil(() => game.flip.pull < 0);
    vi.mocked(drawTurnClock).mockClear();
    play(1);
    expect(clocks().at(-1)?.[0]).toBeCloseTo((FLIP.seconds - 1) / FLIP.seconds, 1);
    playUntil(() => game.flip.pull > 0);
    const all = clocks();
    const seconds = all.filter(([, isEnding]) => isEnding).length / 60;
    expect(seconds).toBeCloseTo(FLIP.warn, 1);
    expect(all.findIndex(([, isEnding]) => isEnding)).toBe(all.length - Math.round(seconds * 60));
    vi.mocked(drawTurnClock).mockClear();
    play(0.2);
    expect(clocks()).toEqual([]);
  });

  it('is dust that falls the way the rig does', () => {
    const steps = vi.spyOn(Effects.prototype, 'step');
    play(0.1);
    expect(steps.mock.lastCall?.[1]).toBe(1);
    tap('KeyQ');
    play(0.1);
    expect(steps.mock.lastCall?.[1]).toBe(-1);
  });

  it('is a sound at the turn, one before its last second, and one when the move is ready again', () => {
    const heard: GameEvent[] = [];
    vi.spyOn(Sound.prototype, 'onEvent').mockImplementation((event) => { heard.push({ ...event }); });
    tap('KeyQ');
    play(FLIP.seconds + FLIP.wait + 1);
    expect(heard.map(({ kind }) => kind).filter((kind) => kind === 'turned' || kind === 'turnEnds' || kind === 'flipReady')).toEqual(['turned', 'turnEnds', 'turned', 'flipReady']);
  });

  it('is a message that comes back after another one, and at the next turn until the driver had the time to read it', () => {
    const HINT = 'You are upside down. Down drills into the ceiling. To fly away from it, press Up.';
    openUp(12);
    tap('KeyQ');
    hang();
    play(0.1);
    // The landing on the ceiling hurts, and that comes first.
    expect(message()).toBe('Hard landing. Fly away from the ceiling to brake.');
    playUntil(() => message() !== 'Hard landing. Fly away from the ceiling to brake.', TOAST_SECONDS + 0.1);
    expect(message()).toBe(HINT);
    // It is wrong once the rig falls down again.
    playUntil(() => game.flip.pull > 0);
    expect(message()).toBe('');
    playUntil(() => game.rig.grounded);
    play(TOAST_SECONDS + 0.1);
    // Nothing gets in its way now, except for a menu.
    game.flip.wait = 0;
    placeRig(game, COLUMN + 0.5, ROW - 12 + RIG.halfHeight + 0.01);
    tap('KeyQ');
    play(2);
    expect(message()).toBe(HINT);
    tap('Escape');
    play(5);
    tap('Escape');
    play(1.5);
    expect(message()).toBe(HINT);
    play(1);
    expect([message(), game.flip.pull]).toEqual(['', -1]);
    playUntil(() => game.flip.pull > 0);
    play(4);
    game.flip.wait = 0;
    tap('KeyQ');
    play(0.2);
    expect([message(), game.flip.pull]).toEqual(['', -1]);
  });

  it('is a message that waits for the radio, and that nobody has seen until then', () => {
    const isTalking = (): boolean => !find('#radio').hidden;
    const WORDS = { ...SHIELD_NEWS, text: 'A few words.' };
    const talk = (): void => { game.events.push({ kind: 'radio', message: WORDS }); };
    openUp(2); // No hard landing, or the message about that comes first.
    talk();
    play(0.1);
    for (let turn = 0; turn < 4; turn++) {
      game.flip.wait = 0;
      tap('KeyQ');
      play(FLIP.sure + 0.1);
      expect([isTalking(), message(), localStorage.getItem('gravelheart.turned')]).toEqual([true, '', null]);
      tap('KeyQ');
      play(0.5);
    }
    // The radio ends during the next turn.
    playUntil(() => !isTalking());
    talk();
    play(5);
    game.flip.wait = 0;
    tap('KeyQ');
    play(0.1);
    expect([isTalking(), message()]).toEqual([true, '']);
    playUntil(() => !isTalking());
    expect([game.flip.pull, message()]).toEqual([-1, 'You are upside down. Down drills into the ceiling. To fly away from it, press Up.']);
    // It goes for the next message, and does not come back once the turn is over.
    talk();
    play(0.1);
    expect([game.flip.pull, isTalking(), message()]).toEqual([-1, true, '']);
    playUntil(() => !isTalking());
    play(0.1);
    expect([game.flip.pull, message()]).toEqual([1, '']);
  });

  it('leaves the message about a hard landing where it is when the turn ends, because that is still true', () => {
    openUp(12);
    tap('KeyQ');
    playUntil(() => message().startsWith('Hard landing'));
    tap('KeyQ');
    play(0.1);
    expect([game.flip.pull, message()]).toEqual([1, 'Hard landing. Fly away from the ceiling to brake.']);
    playUntil(() => message() !== 'Hard landing. Fly away from the ceiling to brake.');
    expect(message()).not.toContain('You are upside down');
  });

  it('is a message that comes at three turns at most, even if nobody can ever read it to the end', () => {
    const shown = [1, 2, 3, 4].map(() => {
      game.flip.wait = 0;
      tap('KeyQ');
      play(0.5);
      const isThere = message() !== '';
      tap('KeyQ');
      play(0.5);
      expect(message()).toBe('');
      return isThere;
    });
    expect(shown).toEqual([true, true, true, false]);
  });

  it('is not a message in the last second, because Up only brakes then', () => {
    openUp(12);
    tap('KeyQ');
    playUntil(() => message().startsWith('Hard landing'));
    game.flip.left = FLIP.warn + TOAST_SECONDS + 0.4;
    playUntil(() => message().startsWith('You are upside down'));
    playUntil(() => message() === '');
    expect(game.flip.left).toBeCloseTo(FLIP.warn, 1);
    // Nobody had the time to read it, so it comes again.
    playUntil(() => game.flip.pull > 0 && game.rig.grounded);
    play(TOAST_SECONDS + 0.1);
    game.flip.wait = 0;
    tap('KeyQ');
    play(0.2);
    expect(message()).toContain('You are upside down');
  });

  it('is gone on the title screen, and beside the menu about a lost rig', () => {
    tap('KeyQ');
    play(0.2);
    expect(message()).toContain('You are upside down');
    tap('Escape');
    button('title').click();
    play(0.1);
    expect(message()).toBe('');
    start();
    tap('KeyQ');
    play(0.2);
    expect(message()).toContain('You are upside down');
    wreck(game, 'fall');
    playUntil(() => menuTitle() === 'Rig lost', 10);
    expect(message()).toBe('');
  });

  it('is gone in the next run', () => {
    tap('KeyQ');
    play(0.2);
    expect(message()).not.toBe('');
    game = begin(plainGame(2, WITH));
    play(0.1);
    expect(message()).toBe('');
  });

  it('is a message that does not flash between two messages of the radio', () => {
    openUp(2);
    for (const text of ['A few words.', 'And a few more.']) game.events.push({ kind: 'radio', message: { ...SHIELD_NEWS, text } });
    play(0.1);
    tap('KeyQ');
    const seen = new Set<string>();
    let gaps = 0;
    playUntil(() => {
      // The turn goes on for as long as this takes.
      game.flip.left = 3;
      seen.add(message());
      if (find('#radio').hidden) gaps++;
      return gaps > 0 && !find('#radio').hidden && find('#radio').textContent.includes('And a few more.');
    });
    expect([gaps > 0, [...seen]]).toEqual([true, ['']]);
  });

  it.each([
    ['keys', [], 'You are upside down. Down drills into the ceiling. To fly away from it, press Up.'],
    ['the joypad', ['touch'], 'You are upside down. Push up to drill into the ceiling.'],
    ['a finger', ['touch', 'joypad-away'], 'You are upside down. Press right above the rig and hold to drill into the ceiling.'],
  ])('is a message for %s, at the first turn on this device', (_, classes, text) => {
    document.body.classList.add(...classes);
    press();
    play(0.2);
    expect(message()).toBe(text);
    play(FLIP.seconds + 2);
    expect(message()).toBe('');
    game.flip.wait = 0;
    press();
    play(0.2);
    expect(game.flip.pull).toBe(-1);
    expect(message()).toBe('');
  });

  it('is a message about the way to brake, after a hard landing on the ceiling', () => {
    localStorage.setItem('gravelheart.turned', 'yes');
    openUp(12);
    tap('KeyQ');
    hang();
    play(0.1);
    expect(game.rig.hull).toBeLessThan(maxHull(game));
    expect(message()).toBe('Hard landing. Fly away from the ceiling to brake.');
    playUntil(() => game.flip.pull > 0 && game.rig.grounded);
    play(0.1);
    expect(message()).toBe('Hard landing. Fly up to brake before you touch the ground.');
  });

  it.each([['the ground', 1], ['the ceiling', -1]] as const)('is another message after a turn that came too late, so the rig hits its head on %s', (_, pull) => {
    localStorage.setItem('gravelheart.turned', 'yes');
    openUp(40);
    if (pull < 0) press();
    else placeRig(game, COLUMN + 0.5, ROW - 30);
    const [from, to] = pull < 0 ? [game.rig.y, ROW - 40] : [ROW - 30, ROW + 1];
    playUntil(() => Math.abs(game.rig.y - from) > 10 && Math.abs(game.rig.y - to) < 0.8);
    press();
    play(0.2);
    expect([game.flip.pull, game.rig.hull < maxHull(game)]).toEqual([-pull, true]);
    expect(message()).toBe('Hard landing on the head. Slow down before gravity turns over.');
  });

  it('is all there in a fight too', () => {
    game.world.cells.fill(0, CEILING * game.world.width);
    Object.assign(game.rig, { x: COLUMN + 0.5, y: CEILING + 3, mercy: 1e9 });
    play(0.2);
    expect(game.boss.mode).toBe('fighting');
    expect(isShown(KEYS)).toBe(true);
    tap('KeyQ');
    hang();
    expect(sign(KEYS).looks).toBe('on');
  });
});

describe('the words about Wrong way up', () => {
  const beaten = (count: number): void => {
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 10, runsEnded: 1, bossWins: { 4: count } }));
  };

  it.each([
    ['keys', [], 'Q', /Down drills into the ceiling/, 'Up or Space', 'Press down for Dead weight, also while you fall up. After a fall'],
    ['the joypad', ['touch'], 'Second round button', /Push the joypad up/, 'Joypad up', 'Push down for Dead weight, or up twice while you fall up, and let go in between. In the chamber of a boss, once is enough. After a fall'],
    ['a finger', ['touch', 'joypad-away'], 'Second round button', /press right above the rig/, null, 'Hold below the rig for Dead weight, or above it twice while you fall up, and let go in between. In the chamber of a boss, once is enough. After a fall'],
  ])('stand on the Controls page for %s, once the Vise has fallen, and nothing says then that nobody can dig up', (_, classes, name, how, fly, slam) => {
    for (const count of [0, 3, 4]) {
      localStorage.clear();
      beaten(count);
      reload('kill');
      document.body.classList.remove('touch', 'joypad-away');
      document.body.classList.add(...classes);
      button('controls').click();
      const line = (of: string): string | undefined => [...document.querySelectorAll('.keys dt')].find((dt) => dt.textContent === of)?.nextElementSibling?.textContent;
      const own = line(name);
      expect(own === undefined, `${count} beaten`).toBe(count < 4);
      if (own) {
        expect(own).toMatch(new RegExp(`Wrong way up.*fall up for ${FLIP.seconds} seconds.*${FLIP.wait} seconds`));
        expect(own).toMatch(how);
      }
      expect(line('In the air')?.startsWith(slam) ?? false, `${count} beaten`).toBe(count === 4);
      if (fly) expect(line(fly)).toBe(count < 4 ? 'Fly. You cannot dig upward' : 'Fly. You only dig upward with Wrong way up');
      expect(/on the ceiling while you are upside down/.test(find('#screen').textContent)).toBe(count === 4);
    }
  });

  it('come over the radio in a run that is older than the move', () => {
    const text = radioFor(0).find(({ id }) => id === 'hinge')?.text ?? '';
    game = begin(plainGame(1, 0));
    game.radioLog.push('start', 'shield', 'ballast', 'splinter', 'tooth');
    placeRig(game, COLUMN, -RIG.halfHeight);
    beaten(4);
    reload();
    button('continue').click();
    document.querySelector<HTMLElement>('#screen:not([hidden]) button[data-key="resume"]')?.click();
    play(1);
    expect(find('#radio').hidden).toBe(false);
    expect(find('#radio p').textContent).toBe(text);
  });
});
