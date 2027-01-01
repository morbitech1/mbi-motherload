// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createGame } from '../src/sim/state';
import { loadZooms, ZOOM_STEP } from '../src/ui/zoom';

// The page reads all this while it loads, so it has to be there before.
localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 0, runsEnded: 1, bossesBeaten: 1 }));

it('starts with the touch controls on a device that mainly has a touchscreen, on the side and with the steering it remembers', async () => {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    Object.defineProperty(real(query), 'matches', { value: query === '(pointer: coarse)' }));
  localStorage.setItem('gravelheart.joypad', 'left');
  localStorage.setItem('gravelheart.steering', 'game');
  localStorage.setItem('gravelheart.zoom', '0.9');
  const { button, menuTitle } = await import('./page');
  expect(menuTitle()).toBe('Gravelheart');
  expect(document.body.classList.contains('touch')).toBe(true);
  expect(document.body.classList.contains('lefty')).toBe(true);
  expect(document.body.classList.contains('joypad-away')).toBe(true);
  // The buttons shrink with a narrow screen.
  expect(getComputedStyle(button('new')).width).toContain('100%');
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  button('controls').click();
  expect(document.querySelector('.keys')?.textContent).toContain('Small joypad');
  // The page is long, so without this it would open at its end, where the button is.
  expect(focus.mock.instances.at(-1)).toBe(button('ok'));
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  focus.mockRestore();
});

it('names no move on the Controls page before any run has begun, only where the controls of augments will stand', async () => {
  const { button, menuTitle } = await import('./page');
  if (menuTitle() !== 'Gravelheart') button('ok').click();
  expect(menuTitle()).toBe('Gravelheart');
  button('controls').click();
  expect(document.querySelector('.keys')?.textContent).not.toContain('Dead weight');
  expect(document.querySelector('#screen')?.textContent).toContain('Some augments add controls. Once one of them is on your rig, it stands here too.');
});

it.each([
  [320, 568, 'below'], [390, 844, 'below'], [480, 900, 'below'],
  [481, 900, 'beside'], [568, 320, 'beside'], [844, 390, 'beside'], [1280, 720, 'beside'],
] as const)('puts the text on the Controls page where it has room, at %d by %d %s its name', async (width, height, place) => {
  const { button, fitWindow, menuTitle } = await import('./page');
  if (menuTitle() !== 'Controls') button('controls').click();
  fitWindow(width, height);
  const [list, text] = ['.keys', '.keys dd'].map((selector) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`no ${selector}`);
    return getComputedStyle(element);
  });
  expect(list?.display).toBe(place === 'below' ? 'block' : 'grid');
  // Below each other, there has to be a gap between a text and the next name.
  expect(Number.parseFloat(text?.marginBottom ?? '')).toBe(place === 'below' ? 12 : 0);
  // The names of the keys are short, so the text about those always has room beside them.
  document.body.classList.remove('touch');
  expect(list?.display).toBe('grid');
  document.body.classList.add('touch');
  fitWindow(1024, 768);
});

it('starts with the zoom this device had last, and changes it only for the way the screen is held', async () => {
  const { begin } = await import('./page');
  begin(createGame(1));
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
  expect(loadZooms(localStorage)).toEqual({ sideways: expect.closeTo(0.9 / ZOOM_STEP), upright: 0.9 });
  Object.assign(window, { innerWidth: 390, innerHeight: 844 });
  window.dispatchEvent(new Event('resize'));
  for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
  expect(loadZooms(localStorage)).toEqual({ sideways: expect.closeTo(0.9 / ZOOM_STEP), upright: expect.closeTo(0.9 / ZOOM_STEP ** 2) });
});
