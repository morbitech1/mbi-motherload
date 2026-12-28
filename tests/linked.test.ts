// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { cashIn } from '../src/sim/profile';
import { saveGame } from '../src/sim/save';
import { createGame } from '../src/sim/state';
import { collectSave, sealSave } from '../src/sim/transfer';
import { makeStore } from './helpers';

// The page looks for a save in its address and for an ending that nobody has seen while it loads, so both are there before.
const won = createGame(4);
won.boss.mode = 'fallen';
won.status = { kind: 'won' };
cashIn(localStorage, won);
const there = makeStore();
saveGame(there, createGame(8));
window.history.replaceState(null, '', `/?a=1#save=${await sealSave(collectSave(there, false))}`);
const { button, menuTitle } = await import('./page');

it('opens the page with the save from its address, and shows the ending after that', async () => {
  expect(window.location.href).toMatch(/\/\?a=1$/);
  await vi.waitFor(() => { expect(menuTitle()).toBe('Open this save?'); });
  button('back').click();
  expect(menuTitle()).toBe('You beat the Keeper');
});
