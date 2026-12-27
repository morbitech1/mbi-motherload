// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createGame } from '../src/sim/state';
import { ZOOM_STEP } from '../src/ui/zoom';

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
  button('controls').click();
  expect(document.querySelector('.keys')?.textContent).toContain('Small joypad');
});

it('starts with the zoom this device had last', async () => {
  const { begin } = await import('./page');
  begin(createGame(1));
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
  expect(Number(localStorage.getItem('gravelheart.zoom'))).toBeCloseTo(0.9 / ZOOM_STEP);
});
