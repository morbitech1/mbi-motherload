// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createGame } from '../src/sim/state';
import { noteMeeting } from '../src/sim/met';
import { openPage, slotFor } from '../src/ui/slot';

vi.mock('../src/ui/slot', async (original) => ({ ...await original<typeof import('../src/ui/slot')>(), openPage: vi.fn() }));
noteMeeting(slotFor(true), createGame(3));
window.history.replaceState(null, '', '/?test&practice=keeper');
// The page reads the address while it loads.
const { button, chosenMap, menuTitle } = await import('./page');

it('practices with what is in the slot for test saves, and leads back to it', () => {
  expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'keeper']);
  expect(button('rig').textContent).toBe('Your rigAll of tier 5');
  button('leave').click();
  expect(openPage).toHaveBeenCalledExactlyOnceWith(true);
});
