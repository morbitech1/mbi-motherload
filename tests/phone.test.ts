// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

it('starts with the touch controls on a device that mainly has a touchscreen, on the side it remembers', async () => {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    Object.defineProperty(real(query), 'matches', { value: query === '(pointer: coarse)' }));
  localStorage.setItem('gravelheart.joypad', 'left');
  const { button, menuTitle } = await import('./page');
  expect(menuTitle()).toBe('Gravelheart');
  expect(document.body.classList.contains('touch')).toBe(true);
  expect(document.body.classList.contains('lefty')).toBe(true);
  // The buttons shrink with a narrow screen.
  expect(getComputedStyle(button('new')).width).toContain('100%');
  button('controls').click();
  expect(document.querySelector('.keys')?.textContent).toContain('Joypad down');
});
