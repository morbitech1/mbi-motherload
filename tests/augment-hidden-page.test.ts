// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { AUGMENT_IDS } from '../src/data/augments';
import { BOSS_KINDS } from '../src/data/bosses';
import { MOVES } from '../src/data/moves';
import { rulesOf } from '../src/sim/augments';
import { cashIn, PROFILE_KEY } from '../src/sim/profile';
import { button, currentGame, menuTitle, reload } from './page';

const text = (): string => document.querySelector('#screen')?.textContent ?? '';
/** The names of augments that are no moves, and what only the pages with augments say. The game of the player had none of it. */
const NEW = [...AUGMENT_IDS.filter((id) => !(id in MOVES)).map((id) => rulesOf(id).name), 'ugment', 'Lends you', 'A win opens', 'You opened Dead', 'You opened Perfect'];

function expectNothingNew(): void {
  for (const words of NEW) expect(text(), menuTitle() ?? '').not.toContain(words);
}

describe('the game of a player who has ended runs and beaten bosses', () => {
  it('asks for the map only, says nothing about augments, and stores nothing about them', () => {
    localStorage.clear();
    const profile = { runsEnded: 3, echoes: 900, bosses: Object.fromEntries(BOSS_KINDS.slice(0, 1).map((kind) => [kind, { wins: 1, strengths: 1 }])) };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    reload('kill');
    button('perks').click();
    expect(text()).toContain('Won from bosses');
    expect(text()).toContain(MOVES.slam.does);
    expectNothingNew();
    button('start').click();
    expect(menuTitle()).toBe('Choose a map');
    expectNothingNew();
    button('map-choir').click();
    expect(menuTitle()).toBeNull();
    const g = currentGame();
    expect([g.boss.kind, g.augments]).toEqual(['choir', null]);

    g.boss.mode = 'fallen';
    g.status = { kind: 'won' };
    cashIn(localStorage, g);
    reload('kill');
    button('story').click();
    for (let page = 0; document.querySelector(`[data-key="next${page}"]`); page++) button(`next${page}`).click();
    expect(menuTitle()).toBe('You beat the Choir');
    expect(text()).toContain(`You got ${MOVES.pitch.name} for every run. ${MOVES.pitch.does}`);
    expectNothingNew();
    expect(localStorage.getItem(PROFILE_KEY)).not.toMatch(/augment|brought/i);
  });
});
