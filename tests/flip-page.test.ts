// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { FLIP, RIG } from '../src/config';
import { radioFor } from '../src/data/radio';
import { Effects } from '../src/render/fx';
import { drawTurnClock } from '../src/render/rigArt';
import { CEILING } from '../src/sim/arena';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { maxFuel, maxHull, type Game, type GameEvent } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { plainGame, putInCell } from './helpers';
import { begin, button, currentGame, down, menuTitle, play, playSlowFrame, playUntil, reload, rigOnScreen, tap, up } from './page';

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
  looks: ['ready', 'on', 'ending'].filter((name) => find(selector).classList.contains(name)).join(' '),
});
const isOpen = (row: number, column = COLUMN): boolean => getCell(game.world, column, row) === CELL.empty;
const message = (): string => (find('#toast').hidden ? '' : find('#toast').textContent);

function start(bossNumber = WITH): void {
  clock += 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  localStorage.clear();
  game = begin(plainGame(1, bossNumber));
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

beforeEach(() => {
  document.body.classList.remove('touch', 'lefty', 'joypad-away');
  start();
});
afterEach(() => { vi.restoreAllMocks(); });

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
    find(THUMB).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    play(0.1);
    expect(game.flip.pull).toBe(-1);
    // A screen reader sends a click without a pointer.
    find(THUMB).click();
    play(0.1);
    expect(game.flip.pull).toBe(1);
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
  const thumb = (kind: string, x: number, y: number): void => {
    find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
    find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 + y * 80 }));
  };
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

describe('a finger on the game while the rig is upside down', () => {
  const point = (kind: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): void => {
    const rig = rigOnScreen();
    find('#game').dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: rig.x + x * rig.tile, clientY: rig.y + y * rig.tile, pointerId: 11, pointerType: 'touch', isPrimary: true }));
  };
  beforeEach(() => {
    // After a few presses, the page takes this way of steering for a habit, and says so. A touch of the joypad ends that.
    find('.stick').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 12, pointerType: 'touch', isPrimary: true }));
    find('.stick').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 12, pointerType: 'touch', isPrimary: true }));
    document.body.classList.add('touch', 'joypad-away');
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

  it('is a sound at the turn, one before its last second, and one when the move is ready again', () => {
    const heard: GameEvent[] = [];
    vi.spyOn(Sound.prototype, 'onEvent').mockImplementation((event) => { heard.push({ ...event }); });
    tap('KeyQ');
    play(FLIP.seconds + FLIP.wait + 1);
    expect(heard.map(({ kind }) => kind).filter((kind) => kind === 'turned' || kind === 'turnEnds' || kind === 'flipReady')).toEqual(['turned', 'turnEnds', 'turned', 'flipReady']);
  });

  it.each([
    ['keys', [], 'You are upside down. Down drills into the ceiling, and Up flies away from it.'],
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
    ['keys', [], 'Q', /Down drills into the ceiling/, 'Up or Space'],
    ['the joypad', ['touch'], 'Second round button', /Push the joypad up/, 'Joypad up'],
    ['a finger', ['touch', 'joypad-away'], 'Second round button', /press right above the rig/, null],
  ])('stand on the Controls page for %s, once the Vise has fallen, and nothing says then that nobody can dig up', (_, classes, name, how, fly) => {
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
