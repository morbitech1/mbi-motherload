// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createGame } from '../src/sim/state';
import { loadZooms, ZOOM_STEP } from '../src/ui/zoom';

// The page reads all of this only once, while it loads.
Object.assign(window, { innerWidth: 390, innerHeight: 844 });
localStorage.setItem('gravelheart.zoom', '{"upright":0.5,"sideways":1.3}');
const { begin, tap } = await import('./page');

it('starts with the upright zoom on a device that is held upright, and changes only that one', () => {
  begin(createGame(1));
  tap('Escape');
  expect(document.querySelector('.pair span')?.textContent).toBe('50%');
  tap('Escape');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
  expect(loadZooms(localStorage)).toEqual({ upright: expect.closeTo(0.5 / ZOOM_STEP), sideways: 1.3 });
});
