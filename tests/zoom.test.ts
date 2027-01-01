// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { PARTS } from '../src/data/parts';
import { Scene } from '../src/render/scene';
import { lampTile, textScale, tileSize, zoomRange } from '../src/render/view';
import { CHOIR } from '../src/sim/choir';
import { serialize, type SaveStore } from '../src/sim/save';
import { createGame, type Game } from '../src/sim/state';
import { coveredByControls } from '../src/ui/touch';
import { loadZooms, saveZooms, screenWay, watchZoom, ZOOM_STEP } from '../src/ui/zoom';
import { choirOf, run } from './helpers';
import { begin, button, down, menuTitle, mouseClick, openPart, partRow, play, tap } from './page';

const KEY = 'gravelheart.zoom';
const stored = (): number => loadZooms(localStorage)[screenWay()];

/** Width and height in CSS pixels, and canvas pixels per CSS pixel. */
const SCREENS = [[320, 568, 2], [375, 667, 2], [390, 844, 2], [667, 331, 2], [844, 390, 2], [1024, 768, 1], [1280, 760, 1], [1920, 1080, 1], [1280, 800, 2], [2560, 1080, 1]] as const;

describe('how far the player can zoom', () => {
  it.each(SCREENS)('goes from about 9 columns to the whole map on a screen of %i x %i, unless tiles get too small', (width, height, ratio) => {
    const [w, h] = [width * ratio, height * ratio];
    const { min, max } = zoomRange(w, h, ratio, 13);
    expect(w / max).toBeGreaterThanOrEqual(8.9);
    expect(h / max).toBeGreaterThanOrEqual(5.9);
    expect(Math.min(w / max - 9, h / max - 6)).toBeLessThan(0.6);
    expect(w / min).toBeLessThanOrEqual(WORLD.width);
    if (width >= 16 * WORLD.width) expect(w / min).toBeGreaterThan(WORLD.width - 2.5);
    else expect(min).toBe(16 * ratio);
  });

  it('always has room for the view the game starts with', () => {
    for (const [width, height, ratio] of SCREENS) {
      const { min, max } = zoomRange(width * ratio, height * ratio, ratio, 13);
      const standard = tileSize(width * ratio, height * ratio);
      expect(min).toBeLessThanOrEqual(standard);
      expect(max).toBeGreaterThanOrEqual(standard);
    }
  });

  it('shows all that the best lamp lights, even on a small phone', () => {
    const { min } = zoomRange(750, 1334, 2, 41);
    expect(750 / min).toBeGreaterThan(38);
    expect(750 / zoomRange(750, 1334, 2, 27).min).toBeGreaterThanOrEqual(26);
  });

  it('has a zoom that shows all that a lamp lights and no more, on every screen', () => {
    for (const [width, height, ratio] of SCREENS) {
      for (const { value } of PARTS.lamp.tiers) {
        const columns = value * 2 + 1;
        const w = width * ratio;
        const tile = lampTile(w, height * ratio, ratio, columns);
        const where = `${width} x ${height}, ${columns} columns`;
        // The best lamp reaches past both edges of the map, and the screen never shows more than the map.
        if (columns < WORLD.width) expect(w / tile, where).toBeGreaterThanOrEqual(columns);
        else expect(w / tile, where).toBeGreaterThan(WORLD.width - 2.5);
        expect(w / (tile + 1), where).toBeLessThan(columns);
        expect(tile, where).toBeGreaterThanOrEqual(zoomRange(w, height * ratio, ratio, columns).min);
      }
    }
  });

  it('keeps text readable when tiles get small', () => {
    expect(textScale(78, 2)).toBe(1);
    expect(textScale(200, 2)).toBe(1);
    for (const tile of [20, 32, 60]) expect(textScale(tile, 2) * tile).toBeCloseTo(76);
  });
});

describe('the stored zoom', () => {
  it('comes back, and is the standard one without a good value', () => {
    localStorage.clear();
    const standard = { upright: 1, sideways: 1 };
    expect(loadZooms(localStorage)).toEqual(standard);
    saveZooms(localStorage, { upright: 0.42, sideways: 1.3 });
    expect(loadZooms(localStorage)).toEqual({ upright: 0.42, sideways: 1.3 });
    for (const bad of ['', 'far', '0', '-2', '1e999', 'NaN', 'null', '[0.5]', '{}', '{"upright":"0.5","sideways":-1}']) {
      localStorage.setItem(KEY, bad);
      expect(loadZooms(localStorage), bad).toEqual(standard);
    }
    localStorage.setItem(KEY, '{"upright":0.5,"sideways":null}');
    expect(loadZooms(localStorage)).toEqual({ upright: 0.5, sideways: 1 });
  });

  it('counts for both ways of holding the screen when it is still a single number', () => {
    localStorage.setItem(KEY, '0.42');
    expect(loadZooms(localStorage)).toEqual({ upright: 0.42, sideways: 0.42 });
  });

  it('does no harm when the browser blocks storage', () => {
    const refuse = (): never => { throw new Error('blocked'); };
    const blocked: SaveStore = { getItem: refuse, setItem: refuse, removeItem: refuse };
    expect(loadZooms(blocked)).toEqual({ upright: 1, sideways: 1 });
    expect(() => saveZooms(blocked, { upright: 2, sideways: 2 })).not.toThrow();
  });
});

describe('zooming by hand', () => {
  let factors: number[] = [];
  let canvas: HTMLElement;
  beforeEach(() => {
    factors = [];
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    watchZoom(canvas, (factor) => factors.push(factor));
  });
  const wheel = (init: WheelEventInit): boolean => canvas.dispatchEvent(new WheelEvent('wheel', { cancelable: true, ...init }));
  const finger = (kind: string, pointerId: number, x: number, y = 0, init: PointerEventInit = {}): void => {
    canvas.dispatchEvent(new PointerEvent(kind, { pointerId, pointerType: 'touch', bubbles: true, clientX: x, clientY: y, ...init }));
  };
  afterEach(() => canvas.remove());

  it('follows the mouse wheel, in whatever unit the browser counts', () => {
    wheel({ deltaY: -100 });
    wheel({ deltaY: 100 });
    wheel({ deltaY: 3, deltaMode: 1 });
    expect(factors[0]).toBeCloseTo(1.16, 2);
    expect(factors[1]).toBeCloseTo(0.86, 2);
    expect(factors[2]).toBeCloseTo(0.86, 2);
  });

  it('leaves Ctrl with the wheel to the browser', () => {
    expect(wheel({ deltaY: -100, ctrlKey: true })).toBe(true);
    expect(factors).toEqual([]);
  });

  it('follows two fingers', () => {
    finger('pointerdown', 1, 100, 100, { isPrimary: true });
    finger('pointerdown', 2, 200, 100);
    finger('pointermove', 2, 300, 100);
    finger('pointermove', 1, 200, 100);
    expect(factors).toEqual([2, 0.5]);
    finger('pointerup', 1, 200, 100);
    finger('pointermove', 2, 400, 100);
    expect(factors).toHaveLength(2);
  });

  it('ignores one finger, three fingers, and a mouse', () => {
    finger('pointerdown', 1, 100, 0, { isPrimary: true });
    finger('pointermove', 1, 300);
    finger('pointerdown', 9, 100, 0, { pointerType: 'mouse' });
    finger('pointermove', 9, 500, 0, { pointerType: 'mouse' });
    expect(factors).toEqual([]);
    finger('pointerdown', 2, 200);
    finger('pointerdown', 3, 250);
    finger('pointermove', 3, 600);
    expect(factors).toEqual([]);
  });

  it('starts over with a new first finger when the browser never said that the last ones lifted', () => {
    finger('pointerdown', 1, 100, 0, { isPrimary: true });
    finger('pointerdown', 5, 300, 0, { isPrimary: true });
    finger('pointermove', 5, 600);
    expect(factors).toEqual([]);
  });

  it('starts over as well when that first finger lands on the joypad', () => {
    finger('pointerdown', 1, 100, 0, { isPrimary: true });
    document.body.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 5, pointerType: 'touch', isPrimary: true, bubbles: true }));
    finger('pointerdown', 6, 300);
    finger('pointermove', 6, 600);
    expect(factors).toEqual([]);
  });

  it('forgets a finger that the phone takes away', () => {
    finger('pointerdown', 1, 100, 0, { isPrimary: true });
    finger('pointerdown', 2, 300);
    finger('pointercancel', 1, 100);
    finger('pointermove', 2, 600);
    expect(factors).toEqual([]);
  });

  it('does not jump when the fingers almost touch', () => {
    finger('pointerdown', 1, 100, 0, { isPrimary: true });
    finger('pointerdown', 2, 101);
    finger('pointermove', 2, 120);
    expect(factors).toEqual([1]);
  });
});

describe('zooming on the page', () => {
  let game: Game;
  const press = (key: string, repeat = false): void => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code: 'Slash', repeat, cancelable: true }));
  };
  const touch = (target: Element | null, kind: string, pointerId: number, x: number, isPrimary = false): void => {
    target?.dispatchEvent(new PointerEvent(kind, { pointerId, isPrimary, pointerType: 'touch', bubbles: true, clientX: x, clientY: 80 }));
  };
  beforeEach(() => {
    localStorage.clear();
    game = begin(createGame(1));
    play(0.1);
    for (let i = 0; i < 30; i++) press('+');
    // Every test starts with the camera as close as it gets.
    localStorage.clear();
    press('-');
  });

  it('uses + and -, also while they stay down, and remembers the zoom outside the save', () => {
    const start = stored();
    press('-');
    expect(stored()).toBeCloseTo(start / ZOOM_STEP);
    press('-', true);
    expect(stored()).toBeCloseTo(start / ZOOM_STEP ** 2);
    press('+');
    press('=');
    expect(stored()).toBeCloseTo(start);
    expect(serialize(game)).not.toContain('zoom');
  });

  it('leaves the keys alone in a menu', () => {
    const start = stored();
    tap('Escape');
    press('-');
    expect(stored()).toBe(start);
    tap('Escape');
  });

  it('has buttons in the pause menu, which stay open and keep the focus', () => {
    const start = stored();
    tap('Escape');
    button('zoom-out').focus();
    button('zoom-out').click();
    expect(stored()).toBeCloseTo(start / ZOOM_STEP);
    expect(document.activeElement).toBe(button('zoom-out'));
    expect(document.querySelector('.pair')?.textContent).toContain(`${Math.round(stored() * 100)}%`);
    button('zoom-in').click();
    expect(stored()).toBeCloseTo(start);
    expect(menuTitle()).toBe('Paused');
    tap('Escape');
  });

  it('follows the wheel and two fingers on the game', () => {
    const start = stored();
    const canvas = document.querySelector('#game');
    canvas?.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    expect(stored()).toBeLessThan(start);
    const before = stored();
    touch(canvas, 'pointerdown', 1, 100, true);
    touch(canvas, 'pointerdown', 2, 300);
    touch(canvas, 'pointermove', 2, 200);
    expect(stored()).toBeCloseTo(before / 2);
    touch(canvas, 'pointerup', 1, 100);
    touch(canvas, 'pointerup', 2, 200);
  });

  it('does not zoom with one finger on the joypad and one on the game', () => {
    const start = stored();
    const stick = document.querySelector('.stick');
    touch(stick, 'pointerdown', 1, 80, true);
    touch(document.querySelector('#game'), 'pointerdown', 2, 300);
    touch(document.querySelector('#game'), 'pointermove', 2, 500);
    touch(stick, 'pointermove', 1, 100);
    expect(stored()).toBe(start);
    touch(stick, 'pointerup', 1, 80);
    touch(document.querySelector('#game'), 'pointerup', 2, 500);
  });

  it('explains it in the controls', () => {
    tap('ArrowLeft');
    tap('Escape');
    button('controls').click();
    expect(document.querySelector('.keys')?.textContent).toContain('+ and -');
    window.dispatchEvent(Object.assign(new Event('touchend'), { changedTouches: [], touches: [] }));
    button('ok').click();
    button('controls').click();
    expect(document.querySelector('.keys')?.textContent).toContain('Two fingers');
    down('ArrowLeft');
  });
});

describe('a lamp that lights more than the screen shows', () => {
  const size = { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio };
  let game: Game;
  const hint = (): string | null => document.querySelector('.hint span')?.textContent ?? null;
  const turn = (innerWidth: number, innerHeight: number, devicePixelRatio = 2): void => {
    Object.assign(window, { innerWidth, innerHeight, devicePixelRatio });
    window.dispatchEvent(new Event('resize'));
  };
  const enterWorks = (): void => {
    game.rig.x = 25;
    play(0.1);
    tap('KeyE');
    expect(menuTitle()).toBe('The Works');
  };
  /** Buys one lamp after the other, up to this tier, counted from 0. */
  const buyLamp = (tier: number): void => {
    for (let next = game.upgrades.lamp + 1; next <= tier; next++) button('buy-lamp').click();
    expect(game.upgrades.lamp).toBe(tier);
  };
  const zoomTo = (step: '+' | '-', times: number): void => {
    for (let i = 0; i < times; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: step, code: 'Slash' }));
  };
  beforeEach(() => {
    turn(390, 844);
    game = begin(createGame(1));
    game.cash = 1e7;
    play(0.1);
    zoomTo('+', 30); // About 9 columns.
  });
  afterEach(() => {
    tap('Escape');
    turn(size.innerWidth, size.innerHeight, size.devicePixelRatio);
  });

  it('says so in the Works, with the real numbers, and again right after a better one is bought', () => {
    enterWorks();
    expect(hint()).toBe('It lights 13 tiles across. Your screen shows 9.');
    buyLamp(1);
    expect(hint()).toBe('It lights 17 tiles across. Your screen shows 9.');
    buyLamp(5);
    expect(hint()).toBe('It lights 40 tiles across. Your screen shows 9.');
  });

  it('says so at the lamp, whichever details are open', () => {
    enterWorks();
    const isAtLamp = (): boolean => document.querySelectorAll('#screen .hint').length === 1 && partRow('lamp').querySelector('.hint') !== null;
    expect([document.querySelector('.part.open'), isAtLamp()]).toEqual([null, true]);
    for (const id of ['lamp', 'hull'] as const) {
      openPart(id);
      expect([partRow(id).classList.contains('open'), isAtLamp()], id).toEqual([true, true]);
    }
  });

  it('is sold with the depth down to which it is bright', () => {
    enterWorks();
    const lamps = [
      '6 tiles to each side, bright down to 200\u00a0m.', '8 tiles to each side, bright down to 400\u00a0m.',
      '10 tiles to each side, bright down to 750\u00a0m.', '13 tiles to each side, bright down to 1,350\u00a0m.',
      '16 tiles to each side, bright down to 1,950\u00a0m.', '20 tiles to each side, bright down to 2,600\u00a0m.',
    ];
    for (const [tier, lamp] of lamps.entries()) {
      buyLamp(tier);
      const next = lamps[tier + 1];
      expect(partRow('lamp').querySelector('.part-effect')?.textContent).toBe(`Now: ${lamp}${next === undefined ? '' : ` Next: ${PARTS.lamp.tiers[tier + 1]?.name}, ${next}`}`);
    }
    expect(partRow('hull').querySelector('.part-effect')?.textContent).toBe('Now: 20 hull. Next: Riveted steel, 36 hull.');
  });

  it('offers to zoom out just far enough, and remembers that zoom', () => {
    enterWorks();
    buyLamp(2);
    button('augment-hull').click();
    button('show-light').focus();
    button('show-light').click();
    expect(hint()).toBeNull();
    expect(document.activeElement).toBe(button('augment-lamp'));
    expect(stored() * tileSize(780, 1688)).toBeCloseTo(Math.floor(780 / 21));
    buyLamp(3);
    expect(hint()).toBe('It lights 27 tiles across. Your screen shows 21.');
    buyLamp(5);
    button('show-light').click();
    expect(hint()).toBeNull();
  });

  it('does not let a double tap on that button buy a lamp', () => {
    enterWorks();
    mouseClick('show-light');
    expect(hint()).toBeNull();
    mouseClick('buy-lamp', 200, 200); // The rows move when the button goes away.
    expect(game.upgrades.lamp).toBe(0);
  });

  it('follows a phone that turns while the menu is open', () => {
    enterWorks();
    buyLamp(5);
    turn(844, 390);
    const shown = Math.floor(1688 / Math.round(tileSize(1688, 780) * stored()));
    expect(shown).toBeGreaterThan(9);
    expect(hint()).toBe(`It lights 40 tiles across. Your screen shows ${shown}.`);
    expect(menuTitle()).toBe('The Works');
  });

  /** What the pause menu says, as a tile size in canvas pixels. */
  const tileInPause = (): number => {
    tap('Escape');
    const percent = Number.parseInt(document.querySelector('.pair span')?.textContent ?? '', 10);
    tap('Escape');
    return (percent / 100) * tileSize(window.innerWidth * window.devicePixelRatio, window.innerHeight * window.devicePixelRatio);
  };

  it.each([['a phone', 390, 844, 2], ['a window on a computer', 700, 900, 1]] as const)('keeps one zoom for %s that is higher than wide, and one for the other way', (_, short, long, pixels) => {
    const expectTile = (tile: number): void => expect(Math.abs(tileInPause() - tile), `${tileInPause()} and not ${tile}`).toBeLessThan(1);
    turn(long, short, pixels);
    zoomTo('+', 30);
    const wide = tileInPause();
    turn(short, long, pixels);
    zoomTo('+', 30);
    enterWorks();
    buyLamp(3);
    button('show-light').click();
    expect(hint()).toBeNull();
    const fits = Math.floor((short * pixels) / 27);

    // The menu is still open while the screen turns.
    turn(long, short, pixels);
    expect(hint()).toBe(`It lights 27 tiles across. Your screen shows ${Math.floor((long * pixels) / Math.round(wide))}.`);
    turn(short, long, pixels);
    expect(hint()).toBeNull();
    tap('Escape');
    expectTile(fits);

    turn(long, short, pixels);
    expectTile(wide);
    zoomTo('-', 1);
    expectTile(wide / ZOOM_STEP);
    const canvas = document.querySelector('#game');
    const finger = (kind: string, pointerId: number, clientX: number): void => {
      canvas?.dispatchEvent(new PointerEvent(kind, { pointerId, isPrimary: pointerId === 1, pointerType: 'touch', bubbles: true, clientX, clientY: 80 }));
    };
    for (const [kind, id, x] of [['pointerdown', 1, 100], ['pointerdown', 2, 200], ['pointermove', 2, 180], ['pointerup', 1, 100], ['pointerup', 2, 180]] as const) finger(kind, id, x);
    expectTile((wide / ZOOM_STEP) * 0.8);

    turn(short, long, pixels);
    expectTile(fits);
  });

  it('lets the pause menu show the zoom in use, also for a new rig that cannot zoom out as far', () => {
    game.upgrades.lamp = 5;
    zoomTo('-', 30);
    const percent = (): string | undefined => document.querySelector('.pair span')?.textContent ?? undefined;
    const standard = tileSize(780, 1688);
    tap('Escape');
    expect(percent()).toBe(`${Math.round((20 / standard) * 100)}%`);
    tap('Escape');
    begin(createGame(2));
    tap('Escape');
    expect(percent()).toBe(`${Math.round((32 / standard) * 100)}%`);
    button('zoom-in').click();
    expect(percent()).toBe(`${Math.round((32 / standard) * 100 * ZOOM_STEP)}%`);
  });
});

describe('the camera at every zoom', () => {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const ratio = window.devicePixelRatio;
  let game: Game;
  beforeEach(() => { game = createGame(1); });
  afterEach(() => {
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height, devicePixelRatio: ratio });
    vi.restoreAllMocks();
  });

  function scene(width: number, height: number, zoom: number, pixels = 1): Scene {
    Object.assign(window, { innerWidth: width, innerHeight: height, devicePixelRatio: pixels });
    const made = new Scene(document.createElement('canvas'), zoom);
    made.snapTo(game);
    return made;
  }

  const floor = WORLD.soilRows + WORLD.chamberRows - 0.36;
  it.each([
    [375, 553, true], [390, 844, true], [667, 331, true], [844, 390, true], [1280, 800, true], [1280, 760, false], [1920, 1080, false],
  ])('keeps the rig on the screen and clear of the controls at %i x %i (touch: %s)', (width, height, touches) => {
    document.body.classList.toggle('touch', touches);
    Object.assign(window, { innerWidth: width, innerHeight: height });
    // tests/touch.test.ts compares these sizes with the styles.
    const { sides, bottom } = coveredByControls();
    for (const zoom of [0.01, 0.6, 1, 1.5, 100]) {
      for (const lamp of [0, 5]) {
        game.upgrades.lamp = lamp;
        const made = scene(width, height, zoom);
        for (const x of [0.4, 3, 20, 39.6]) {
          for (const y of [-0.36, 4, 30, 300, floor]) {
            Object.assign(game.rig, { x, y });
            made.snapTo(game);
            const at = made.corner();
            const where = `zoom ${zoom}, lamp ${lamp}, ${x}, ${y}`;
            expect((x - 0.36) * at.tile - at.left, where).toBeGreaterThanOrEqual(sides - 1);
            expect((x + 0.36) * at.tile - at.left, where).toBeLessThanOrEqual(width - sides + 1);
            expect((y - 0.36) * at.tile - at.top, where).toBeGreaterThan(0);
            expect((y + 0.36) * at.tile - at.top, where).toBeLessThanOrEqual(height - bottom + 1);
          }
        }
      }
    }
  });

  // Where the health bar of the boss ends, held sideways and upright.
  it.each([[844, 390, 58], [390, 844, 150]])('shows all three bells of the Choir to a rig on the floor at %i x %i, with room between them', (width, height, bar) => {
    document.body.classList.add('touch');
    game = createGame(1, undefined, 1);
    const c = choirOf(game);
    for (const x of [8, 20, 32]) {
      Object.assign(game.rig, { x, y: floor, vx: 0, vy: 0, fuel: 1e9, mercy: 1e9 });
      c.turn = { kind: 'rest', left: 1e6 };
      run(game, 12);
      const made = scene(width, height, 1);
      const { tile, left, top } = made.corner();
      const bells = c.bells.map((bell) => ({
        left: (bell.x - CHOIR.halfWidth) * tile - left, right: (bell.x + CHOIR.halfWidth) * tile - left,
        middle: (bell.y - CHOIR.height / 2) * tile - top, mouth: bell.y * tile - top,
      }));
      for (const [i, bell] of bells.entries()) {
        expect(bell.left, `${x}`).toBeGreaterThanOrEqual(0);
        expect(bell.right, `${x}`).toBeLessThanOrEqual(width);
        expect(bell.middle, `${x}`).toBeGreaterThan(bar);
        expect(bell.mouth, `${x}`).toBeLessThan(height);
        if (i > 0) expect(bell.left - bells[i - 1]!.right, `${x}`).toBeGreaterThan(0.9 * tile);
      }
    }
  });

  it('starts with what the screen shows without a zoom', () => {
    for (const [width, height] of [[375, 667], [844, 390], [1280, 760]] as const) {
      expect(scene(width, height, 1).corner().tile).toBe(tileSize(width, height));
    }
  });

  it('knows the zoom in use when the stored one is damaged', () => {
    const standard = tileSize(1280, 760);
    expect(scene(1280, 760, 1e12).zoomInUse(game)).toBeCloseTo(126 / standard);
    expect(scene(1280, 760, 1e-12).zoomInUse(game)).toBeCloseTo(32 / standard);
    expect(scene(1280, 760, 1).zoomInUse(game)).toBe(1);
  });

  it('stops at both ends, and comes back from there at once', () => {
    const made = scene(1280, 760, 1);
    for (let i = 0; i < 30; i++) made.zoomBy(0.5, game);
    const furthest = made.zoom;
    expect(furthest * tileSize(1280, 760)).toBeCloseTo(32);
    made.zoomBy(2, game);
    expect(made.zoom).toBeCloseTo(furthest * 2);
    for (let i = 0; i < 30; i++) made.zoomBy(2, game);
    expect(made.zoom * tileSize(1280, 760)).toBeCloseTo(126);
  });

  it('can go further out on a phone with a better lamp', () => {
    const furthest = (lamp: number): number => {
      game.upgrades.lamp = lamp;
      return 750 / scene(375, 667, 0.01, 2).corner().tile;
    };
    expect(furthest(0)).toBeLessThan(24);
    expect(furthest(5)).toBeGreaterThan(38);
  });

  it.each([0, 3, 4])('stays as it is while the rig sinks into the dark, and so does the hint about the lamp: tier %i', (lamp) => {
    game.upgrades.lamp = lamp;
    for (const zoom of [0.01, 1, 100]) {
      const made = scene(375, 667, zoom, 2);
      const at = (y: number): unknown => { game.rig.y = y; made.snapTo(game); return [made.corner().tile, made.zoomInUse(game), made.hiddenLight(game)]; };
      const inTown = at(-0.36);
      for (const row of [60, 200, 400, 519]) expect(at(row), `zoom ${zoom}, row ${row}`).toEqual(inTown);
      made.showAllLight(game);
      const all = at(519);
      made.showAllLight(game);
      expect(at(-0.36), `zoom ${zoom}`).toEqual(all);
    }
  });
});
