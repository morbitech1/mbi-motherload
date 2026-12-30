// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { CUT, RIG } from '../src/config';
import { BUILDINGS } from '../src/data/buildings';
import { radioFor } from '../src/data/radio';
import { Effects } from '../src/render/fx';
import { drawRig, type RigPose } from '../src/render/rigArt';
import { CEILING } from '../src/sim/arena';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { maxFuel, maxHull, type Game, type GameEvent } from '../src/sim/state';
import { CELL, rockCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { coveredByControls } from '../src/ui/touch';
import { plainGame, putInCell } from './helpers';
import { begin, button, currentGame, down, menuTitle, play, playUntil, reload, tap, up } from './page';
import { makeContext } from './recorder';

vi.mock('../src/render/rigArt', { spy: true });

/** The first run of a driver who has beaten the Listener. */
const WITH = 3;
const ROW = 60;
let game: Game;
/** The page's clock. It decides what counts as a double tap. */
let clock = 50_000;

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}
const KEYS = '.hotbar .move';
const THUMB = '.moves .move';
const isShown = (selector: string): boolean => {
  for (let el: HTMLElement | null = find(selector); el; el = el.parentElement) if (el.hidden || getComputedStyle(el).display === 'none') return false;
  return true;
};
const number = (selector: string): string => find(`${selector} .move-wait`).textContent;

function start(bossNumber = WITH): void {
  clock += 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  localStorage.clear();
  game = begin(plainGame(1, bossNumber));
  Object.assign(game.upgrades, { hull: 4, tank: 4, drill: 4 });
  Object.assign(game.rig, { hull: maxHull(game), fuel: maxFuel(game) });
  game.tremorIn = 1e9;
  putInCell(game, 20, ROW);
  play(0.1);
}
const column = (): number => Math.floor(game.rig.x);

beforeEach(() => {
  document.body.classList.remove('touch', 'lefty', 'joypad-away');
  start();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('E', () => {
  it('shoots the rig to the side that it faces, or that a held key says', () => {
    tap('KeyE');
    play(0.5);
    expect(column()).toBe(20 + CUT.tiles);
    game.cut.wait = 0;
    down('ArrowLeft');
    tap('KeyE');
    play(0.2);
    up('ArrowLeft');
    play(0.3);
    expect(column()).toBe(20);
  });

  it('enters a building instead, or travels from an outpost, and then does not shoot', () => {
    placeRig(game, (BUILDINGS[0]?.x ?? 0) + 1.5, -RIG.halfHeight);
    play(0.1);
    tap('KeyE');
    expect(menuTitle()).not.toBeNull();
    tap('Escape');
    game.outposts.push({ x: 20, row: ROW });
    for (const x of [19, 20, 21]) setCell(game.world, x, ROW + 1, CELL.foundation);
    putInCell(game, 20, ROW);
    play(0.1);
    expect(find('.prompt').textContent).toBe('Press E to go up to town');
    tap('KeyE');
    play(0.1);
    expect(game.rig.y).toBeLessThan(0);
    expect(game.cut).toEqual({ wait: 0, asked: 0 });
    // Down there, the same press must not shoot the rig out of the outpost again.
    playUntil(() => game.rig.grounded);
    tap('KeyE');
    play(0.5);
    expect([column(), Math.floor(game.rig.y)]).toEqual([20, ROW]);
    expect(game.cut).toEqual({ wait: 0, asked: 0 });
  });

  it('is the only key for it. Enter only enters', () => {
    tap('Enter');
    play(0.5);
    expect(column()).toBe(20);
    expect(game.cut.wait).toBe(0);
  });

  it('does nothing before the driver has beaten the Listener, and shows no button', () => {
    start(2);
    tap('KeyE');
    play(0.5);
    expect(column()).toBe(20);
    expect(isShown(KEYS)).toBe(false);
  });

  it('is saved at once, and the charge goes on after a reload', () => {
    // Right after one of the saves that come every second.
    const last = localStorage.getItem('gravelheart.save');
    playUntil(() => localStorage.getItem('gravelheart.save') !== last, 2);
    for (let x = 21; x < 26; x++) setCell(game.world, x, ROW, CELL.empty); // Or the first tile saves it.
    tap('KeyE');
    play(0.02);
    const saved = loadGame(localStorage);
    if (saved.kind !== 'loaded') throw new Error('nothing was saved');
    expect(saved.game.rig.action).toMatchObject({ kind: 'charging', dir: 1 });
    reload('kill');
    button('continue').click();
    tap('Escape');
    play(0.5);
    expect(Math.floor(currentGame().rig.x)).toBe(20 + CUT.tiles);
  });
});

describe('the sign of the wait', () => {
  it('shows below ground only, and counts down the seconds until the move is ready', () => {
    expect([isShown(KEYS), isShown(THUMB)]).toEqual([true, false]);
    expect(find(`${KEYS} .slot-key`).textContent).toBe('E');
    expect(find(KEYS).classList.contains('ready')).toBe(true);
    expect(number(KEYS)).toBe('');
    tap('KeyE');
    playUntil(() => game.cut.wait > 0 && game.rig.action.kind === 'free');
    play(0.05);
    for (let left = CUT.wait; left > 0; left--) {
      expect([number(KEYS), number(THUMB)]).toEqual([String(left), String(left)]);
      expect(find(KEYS).classList.contains('ready')).toBe(false);
      expect(Number(find(KEYS).style.getPropertyValue('--wait'))).toBeCloseTo((left - 0.05) / CUT.wait, 1);
      play(1);
    }
    expect([number(KEYS), find(KEYS).classList.contains('ready')]).toEqual(['', true]);
    placeRig(game, 20.5, -RIG.halfHeight);
    play(0.1);
    expect(isShown(KEYS)).toBe(false);
  });

  it('stays in a fight', () => {
    game.world.cells.fill(0, CEILING * game.world.width);
    Object.assign(game.rig, { x: 20.5, y: CEILING + 3, mercy: 1e9 });
    play(0.2);
    expect(game.boss.mode).toBe('fighting');
    expect(isShown(KEYS)).toBe(true);
    document.body.classList.add('touch');
    expect([isShown(KEYS), isShown(THUMB)]).toEqual([false, true]);
  });

  it('is dim where the key travels instead', () => {
    expect(find(KEYS).classList.contains('taken')).toBe(false);
    game.outposts.push({ x: 20, row: ROW });
    play(0.1);
    expect(find(KEYS).classList.contains('taken')).toBe(true);
    // The button on a touchscreen has only one meaning.
    expect(find(THUMB).classList.contains('taken')).toBe(false);
  });

  it('points to the side that the rig faces', () => {
    const turn = (): string => find(`${THUMB} .icon`).style.transform;
    expect(turn()).toBe('');
    game.rig.facing = -1;
    play(0.1);
    expect(turn()).toBe('scaleX(-1)');
  });

  it('comes with a sound when the move is ready, and with words when something stops it', () => {
    const heard: GameEvent[] = [];
    vi.spyOn(Sound.prototype, 'onEvent').mockImplementation((event) => { heard.push({ ...event }); });
    const words: string[] = [];
    vi.spyOn(Effects.prototype, 'label').mockImplementation((_x, _y, text) => { words.push(text); });
    tap('KeyE');
    play(0.5);
    expect(heard.map(({ kind }) => kind)).toContain('cut');
    tap('KeyE');
    play(0.1);
    expect(words).toEqual([`Ready in ${CUT.wait} s`]);
    expect(heard.some(({ kind }) => kind === 'cutReady')).toBe(false);
    play(CUT.wait);
    expect(heard.filter(({ kind }) => kind === 'cutReady')).toHaveLength(1);
    setCell(game.world, column() + 1, ROW, rockCell(3));
    game.upgrades.drill = 1;
    tap('KeyE');
    play(0.1);
    expect(words).toHaveLength(2);
    expect(game.cut.wait).toBe(0);
  });

  it('goes along with the rig on the screen', () => {
    const pose = (): Pick<RigPose, 'tooth' | 'charging' | 'dig'> | undefined => vi.mocked(drawRig).mock.lastCall?.[1];
    expect(pose()).toMatchObject({ tooth: 1, charging: false, dig: null });
    game.rig.facing = -1;
    tap('KeyE');
    play(0.1);
    expect(pose()).toMatchObject({ charging: true, dig: 'left' });
    play(0.3 + CUT.wait / 2);
    expect(pose()?.charging).toBe(false);
    expect(pose()?.tooth).toBeCloseTo(0.5, 1);
    start(2);
    expect(pose()).toMatchObject({ tooth: null });
  });

  it('is on the rig too: the tooth is dull while it waits, and white once it is ready', () => {
    const POSE: RigPose = { facing: 1, dig: null, thrusting: false, driving: false, time: 0, drillTier: 0, hullTier: 0, engineTier: 0, tilt: 0, tooth: null, charging: false, finish: 'paint' };
    const painted = (more: Partial<RigPose>): readonly unknown[] => {
      const seen: unknown[] = [];
      const ctx = makeContext(100, 100);
      drawRig(new Proxy(ctx, { set: (on, key, value) => { if (key === 'fillStyle') seen.push(value); return Reflect.set(on, key, value); } }), { ...POSE, ...more });
      return seen;
    };
    const colors = (more: Partial<RigPose>): ReadonlySet<unknown> => new Set(painted(more));
    const [WHITE, DULL] = ['#fffaf0', '#8d8089'];
    expect([colors({}).has(WHITE), colors({}).has(DULL)]).toEqual([false, false]);
    expect([colors({ tooth: 1 }).has(WHITE), colors({ tooth: 1 }).has(DULL)]).toEqual([true, false]);
    expect([colors({ tooth: 0.9 }).has(WHITE), colors({ tooth: 0.9 }).has(DULL)]).toEqual([false, true]);
    expect(colors({ tooth: 0, charging: true }).has(WHITE)).toBe(true);
    // The drill and the shell would hide it, so it comes after them.
    const all = painted({ tooth: 1 });
    for (const color of ['#a59a8c', '#3fae9f']) {
      expect(all).toContain(color);
      expect(all.indexOf(WHITE)).toBeGreaterThan(all.indexOf(color));
    }
  });
});

describe('the button above the joypad', () => {
  const press = (init: PointerEventInit = {}): void => {
    find(THUMB).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true, ...init }));
  };
  const lift = (): void => { find(THUMB).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); };
  const thumb = (kind: string, x: number): void => {
    find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
    find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 }));
  };
  beforeEach(() => { document.body.classList.add('touch'); });

  it('shoots when the finger lands, and not again when it lifts', () => {
    press();
    play(0.1);
    expect(game.rig.action.kind).toBe('charging');
    play(0.5);
    expect(column()).toBe(20 + CUT.tiles);
    game.cut.wait = 0;
    lift();
    play(0.5);
    expect(column()).toBe(20 + CUT.tiles);
    expect(game.cut.wait).toBe(0);
  });

  it('goes where the thumb on the joypad steers', () => {
    thumb('pointerdown', -0.9);
    press({ pointerId: 2, isPrimary: false });
    play(0.1);
    thumb('pointerup', -0.9);
    play(0.4);
    expect(column()).toBe(20 - CUT.tiles);
  });

  it('answers a press without a pointer, as a screen reader sends it', () => {
    find(THUMB).click();
    play(0.5);
    expect(column()).toBe(20 + CUT.tiles);
  });

  it('does nothing while a menu is open, and not for the second tap that closed one', () => {
    tap('Escape');
    document.body.classList.add('touch');
    press();
    clock += 1000;
    button('resume').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(menuTitle()).toBeNull();
    press();
    play(0.3);
    expect(column()).toBe(20);
    expect(game.cut.wait).toBe(0);
  });

  it('shoots at an outpost too, because the joypad is there to travel', () => {
    game.outposts.push({ x: 20, row: ROW });
    for (const x of [19, 20, 21]) setCell(game.world, x, ROW + 1, CELL.foundation);
    play(0.1);
    press();
    play(0.5);
    expect(column()).toBe(20 + CUT.tiles);
  });

  it('keeps its place while the joypad is away, and changes sides with it', () => {
    const place = (): readonly string[] => {
      const style = getComputedStyle(find('.moves'));
      return [style.display, style.bottom, style.getPropertyValue('inset-inline-end'), style.direction];
    };
    const before = place();
    expect(before).toEqual(['flex', '163px', '0px', 'ltr']);
    document.body.classList.add('joypad-away');
    expect(place()).toEqual(before);
    document.body.classList.add('lefty');
    expect(place()).toEqual([...before.slice(0, 3), 'rtl']);
  });

  it('makes the camera leave its place at the sides free, on a phone held upright', () => {
    const size = { innerWidth: window.innerWidth, innerHeight: window.innerHeight };
    Object.assign(window, { innerWidth: 390, innerHeight: 844 });
    expect(coveredByControls().sides).toBeCloseTo(Math.min(56, 390 * 0.14));
    placeRig(game, 20.5, -RIG.halfHeight);
    play(0.1);
    expect(coveredByControls().sides).toBe(0);
    Object.assign(window, size);
  });
});

describe('the words about Short cut', () => {
  const beaten = (count: number): void => {
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 10, runsEnded: 1, bossWins: { 3: count } }));
  };

  it.each([['keys', [], 'E elsewhere'], ['the joypad', ['touch'], 'Round button'], ['a finger', ['touch', 'joypad-away'], 'Round button']])(
    'stand on the Controls page for %s, once the Listener has fallen', (_, classes, name) => {
      for (const count of [0, 2, 3]) {
        localStorage.clear();
        beaten(count);
        reload('kill');
        document.body.classList.remove('touch', 'joypad-away');
        document.body.classList.add(...classes);
        button('controls').click();
        const line = [...document.querySelectorAll('.keys dt')].find((dt) => dt.textContent === name)?.nextElementSibling?.textContent;
        expect(line === undefined, `${count} beaten`).toBe(count < 3);
        if (line) expect(line).toMatch(new RegExp(`Short cut.*${CUT.tiles} tiles.*ground or air.*${CUT.wait} seconds`));
      }
    });

  it('stand with the permanent upgrades, once the Listener has fallen', () => {
    for (const count of [2, 3]) {
      localStorage.clear();
      beaten(count);
      reload('kill');
      button('perks').click();
      expect(/Short cut.*4 tiles.*From the Listener/s.test(find('#screen').textContent)).toBe(count === 3);
    }
  });

  it('come over the radio in a run that is older than the move', () => {
    const text = radioFor(0).find(({ id }) => id === 'tooth')?.text ?? '';
    game = begin(plainGame(1, 0));
    game.radioLog.push('start', 'shield', 'ballast', 'splinter');
    placeRig(game, 20, -RIG.halfHeight);
    beaten(3);
    reload();
    button('continue').click();
    document.querySelector<HTMLElement>('#screen:not([hidden]) button[data-key="resume"]')?.click();
    play(1);
    expect(find('#radio').hidden).toBe(false);
    expect(find('#radio p').textContent).toBe(text);
  });
});
