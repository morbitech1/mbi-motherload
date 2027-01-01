import { readFileSync } from 'node:fs';
import html from '../index.html?raw';
import type { PartId } from '../src/data/parts';
import { createGame, type Game } from '../src/sim/state';
import type { RigOnScreen } from '../src/ui/steer';

/**
 * Runs the real game page in jsdom, with its menus, keys, saves and main loop. jsdom cannot draw or
 * play sound, so those calls go to an object that accepts everything and does nothing. Frames run only
 * when a test asks for them. Files that use this start with `// @vitest-environment jsdom`.
 */
const nothing: unknown = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : nothing),
  apply: () => nothing,
  construct: () => Object(nothing),
});

let nextFrame: FrameRequestCallback = () => {};

document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
export const css = readFileSync(`${import.meta.dirname}/../src/ui/style.css`, 'utf8');
const style = document.createElement('style');
style.textContent = css;
document.head.append(style);
Object.assign(HTMLCanvasElement.prototype, { getContext: () => nothing, toDataURL: () => '' });
Object.assign(HTMLElement.prototype, { setPointerCapture: () => {}, scrollIntoView: () => {}, animate: () => ({}) });
Object.assign(window, {
  AudioContext: nothing,
  requestAnimationFrame: (callback: FrameRequestCallback) => { nextFrame = callback; return 0; },
});

await import('../src/main');
// The page starts its own clock while it loads, so this one has to start after it.
let now = performance.now();
const dev: {
  readonly game: Game; begin(game: Game): void; showStart(): void; rigOnScreen(): RigOnScreen;
} = Reflect.get(window, 'dev');

export const currentGame = (): Game => dev.game;
/** Where the camera shows the rig, in CSS pixels. */
export const rigOnScreen = (): RigOnScreen => dev.rigOnScreen();

/** Puts a game on the page and closes any menu. */
export function begin(game: Game): Game {
  dev.begin(game);
  return game;
}

/** Closes the page and opens a new one, which knows only what the browser has stored. */
export function reload(how: 'close' | 'kill' = 'close'): void {
  if (how === 'close') window.dispatchEvent(new Event('pagehide'));
  dev.begin(createGame(0));
  dev.showStart();
}

/** The map that the player has chosen in practice. */
export const chosenMap = (): string | null => document.querySelector<HTMLElement>('#screen .map.selected button')?.dataset['key']?.slice('map-'.length) ?? null;

/** Whether the start in practice does something. */
export const starts = (): boolean => button('start').getAttribute('aria-disabled') === null;

/** What the start in practice waits for, as a screen reader has it. */
export function tip(): string | null {
  const id = button('start').getAttribute('aria-describedby');
  return id === null ? null : document.getElementById(id)?.textContent ?? 'missing';
}

/** Lets the page run for some seconds of game time. */
export function play(seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) {
    now += 1000 / 60;
    nextFrame(now);
  }
}

/** Lets the page run until something is so, and says how many seconds that took. */
export function playUntil(isSo: () => boolean, limit = 20): number {
  for (let t = 0; t < limit; t += 1 / 60) {
    if (isSo()) return t;
    play(1 / 60);
  }
  throw new Error('it never came to that');
}

/**
 * Moves the clock by half a step of the rules. A frame is exactly two steps long, so without this, rounding
 * decides now and then that one frame gets a step more than the same frame of another game.
 */
export function playHalfStep(): void {
  now += 1000 / 240;
  nextFrame(now);
}

/** jsdom never turns its page, so this turns the styles for one way of holding a phone on, and the others off. */
export function holdPhone(way: 'sideways' | 'upright'): void {
  const [on, off] = way === 'upright' ? ['portrait', 'landscape'] : ['landscape', 'portrait'];
  style.textContent = css.replaceAll(`(orientation: ${on})`, 'all').replaceAll(`(orientation: ${off})`, 'not all');
}

/** One frame that takes this long, as on a slow phone. All of its steps come at once. */
export function playSlowFrame(seconds: number): void {
  now += seconds * 1000;
  nextFrame(now);
}

/** Turns on the styles for a window of this size, which jsdom does not look at, and the others off. */
export function fitWindow(width: number, height: number): void {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  const orientation = width >= height ? 'landscape' : 'portrait';
  const ratio = (text: string): number => { const [w = NaN, h = NaN] = text.split('/').map(Number); return w / h; };
  const fits = (condition: string): boolean => {
    const [, name, value = ''] = /^\((.+): (.+)\)$/.exec(condition.trim()) ?? [];
    switch (name) {
      case 'min-width': return width >= Number.parseFloat(value);
      case 'max-width': return width <= Number.parseFloat(value);
      case 'max-height': return height <= Number.parseFloat(value);
      case 'min-aspect-ratio': return width / height >= ratio(value);
      case 'orientation': return value === orientation;
      case 'prefers-reduced-motion': return false;
      case 'hover': return true; // A mouse.
      default: throw new Error(`no idea what ${condition} means`);
    }
  };
  style.textContent = css.replace(/@media ([^{]+) \{/g, (_, query: string) =>
    `@media ${query.split(',').some((part) => part.split(' and ').every(fits)) ? 'all' : 'not all'} {`);
}

let armed: Element | null = null;

/** Presses a key the way a browser does. Enter clicks the focused button, and Space does when it comes up. */
export function down(code: string, repeat = false): void {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', { code, repeat, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  if (event.defaultPrevented || !(target instanceof HTMLButtonElement)) return;
  if (code === 'Enter' || code === 'NumpadEnter') target.click();
  if (code === 'Space') armed = target;
}

export function up(code: string): void {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  if (code !== 'Space') return;
  if (armed === target && target instanceof HTMLButtonElement) target.click();
  armed = null;
}

/** Keeps a key down for a while, with the repeats that a browser sends. */
export function hold(code: string, repeats = 20): void {
  down(code);
  for (let i = 0; i < repeats; i++) down(code, true);
}

export function tap(code: string, times = 1): void {
  for (let i = 0; i < times; i++) { down(code); up(code); }
}

/** The title of the open menu, or null when no menu is open. */
export const menuTitle = (): string | null => document.querySelector('#screen:not([hidden]) h2')?.textContent ?? null;

export function button(key: string): HTMLButtonElement {
  const found = document.querySelector(`#screen button[data-key="${key}"]`);
  if (!(found instanceof HTMLButtonElement)) throw new Error(`no button ${key} in ${menuTitle() ?? 'any menu'}`);
  return found;
}

/** The row of a part in the Works, with its details if they are open. */
export function partRow(id: PartId): HTMLElement {
  const row = button(`augment-${id}`).closest('.part');
  if (!(row instanceof HTMLElement)) throw new Error(`no row for the ${id}`);
  return row;
}

/** Opens the details of a part in the Works, or draws them again. */
export function openPart(id: PartId): void {
  if (button(`augment-${id}`).getAttribute('aria-expanded') === 'true') button(`augment-${id}`).click();
  button(`augment-${id}`).click();
}

/** Takes the augment that is selected, as Enter does, if the page asks for one. It does from the second run on. */
export function bringOne(): void {
  if (menuTitle() !== 'Bring one augment') return;
  const card = document.querySelector('#screen .bring-card.primary');
  if (!(card instanceof HTMLButtonElement)) throw new Error('no augment is selected');
  card.click();
}

/** What the Controls page says for each key in a run from before the augments, whose driver has the wins that the browser has stored. */
export function oldControls(): ReadonlyMap<string, string> {
  const isTouch = document.body.classList.contains('touch');
  begin(createGame(1));
  tap('Escape');
  document.body.classList.toggle('touch', isTouch); // A press of a key switches from the joypad to the keys.
  button('controls').click();
  return new Map([...document.querySelectorAll('.keys dt')].map((key) => [key.textContent ?? '', key.nextElementSibling?.textContent ?? '']));
}

/** Begins a new game on the map that is already selected, as Enter does, and with the augment that is selected. */
export function newGame(key = 'new'): void {
  button(key).click();
  const map = document.querySelector('#screen .map-card.primary');
  if (!(map instanceof HTMLButtonElement)) throw new Error(`no map is selected in ${menuTitle() ?? 'any menu'}`);
  map.click();
  bringOne();
}

/** Clicks a button with the mouse. Unlike `button(key).click()`, this counts as a real click. */
export function mouseClick(key: string, clientX = 0, clientY = 0): void {
  button(key).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY }));
}

/** jsdom has no layout. Arrow keys need one, so tests say where the buttons are. */
export function place(key: string, left: number, top: number, width: number): void {
  button(key).getBoundingClientRect = () => new DOMRect(left, top, width, 40);
}
