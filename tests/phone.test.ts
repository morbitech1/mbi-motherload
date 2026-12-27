// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

it('starts with the touch controls on a device that mainly has a touchscreen', async () => {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    Object.defineProperty(real(query), 'matches', { value: query === '(pointer: coarse)' }));
  const { button, menuTitle } = await import('./page');
  expect(menuTitle()).toBe('Gravelheart');
  expect(document.body.classList.contains('touch')).toBe(true);
  button('controls').click();
  expect(document.querySelector('.keys')?.textContent).toContain('Joypad down');
});
