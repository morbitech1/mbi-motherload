// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { cashIn } from '../src/sim/profile';
import { createGame } from '../src/sim/state';

// The page looks for an ending that nobody has seen while it loads, so this one is there before.
const won = createGame(4, undefined, 1);
won.echoes = 12;
won.boss.mode = 'fallen';
won.status = { kind: 'won' };
cashIn(localStorage, won);
const { button, menuTitle, play } = await import('./page');

it('opens the page with the end of a run that nobody has seen', () => {
  play(0.1);
  expect(menuTitle()).toBe('You beat the Choir');
  expect(document.querySelector('.menu-body')?.textContent).toContain('Its 762 echoes are stored.');
  button('story').click();
  expect(menuTitle()).toBe('After the last note');
});
