// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { bossKind, BOSS_KINDS, ROUNDS } from '../src/data/bosses';
import { PART_IDS } from '../src/data/parts';
import { hurtBell } from '../src/sim/choir';
import { practiceGame } from '../src/sim/practice';
import { parseReport } from '../src/sim/report';
import { unseal } from '../src/sim/seal';
import { collectSave, readSave, sealSave, storeOf } from '../src/sim/transfer';
import { loadProfile, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { sightAt } from '../src/sim/sight';
import { createGame, maxFuel, maxHull, wreck } from '../src/sim/state';
import { practiceBoss, practiceStore } from '../src/ui/practice';
import { openPage } from '../src/ui/slot';
import { TURN_KEYS } from '../src/ui/turnHint';
import { choirOf, DT, makeStore, run } from './helpers';

/** What a player has in the browser: a run, echoes, achievements, and settings. */
const STORED = new Map<string, string>();
const stored = (): ReadonlyMap<string, string> => new Map(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key) ?? '']));

const real = createGame(5);
real.cash = 777;
real.echoes = 12;
saveGame(localStorage, real);
saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 34 });
localStorage.setItem('gravelheart.joypad', 'left');
// The end of an earlier run, which the player has not seen yet. It has to wait for the real game.
localStorage.setItem('gravelheart.win', JSON.stringify({ seed: 3, bossNumber: 0, deepestRow: 534, playTime: 60, echoes: 2 }));
for (const [key, value] of stored()) STORED.set(key, value);
window.history.replaceState(null, '', '/?practice=choir');
// The page reads the address while it loads.
vi.mock('../src/ui/slot', async (original) => ({ ...await original<typeof import('../src/ui/slot')>(), openPage: vi.fn() }));
const { begin, button, chosenMap, currentGame, down, menuTitle, play, starts, tap, tip } = await import('./page');

const screen = (): string => document.querySelector('#screen')?.textContent ?? '';
/** Whether an achievement is on the screen, or waits for a place there. */
const hasBanner = (): boolean => !document.querySelector<HTMLElement>('#banner')!.hidden;
const breakAll = (): void => { const c = choirOf(currentGame()); for (const bell of c.bells) hurtBell(currentGame(), c, bell, 1e6); };

describe('the page with ?practice=choir', () => {
  it('opened on the practice menu with the map of that boss, waits for a strength, and says that nothing counts', () => {
    expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'choir']);
    expect([starts(), document.querySelector('.strength-row .chosen')]).toEqual([false, null]);
    expect(tip()).toBe('Choose a strength to start.');
    expect(screen()).toContain('Nothing counts here, and your save stays as it is.');
  });

  it('tells about the moves for the boss that it is about, also before the start', () => {
    const tells = (move = 'Dead weight'): boolean => {
      const map = chosenMap();
      button('controls').click();
      const shows = screen().includes(move);
      button('ok').click();
      expect([menuTitle(), chosenMap()]).toEqual(['Practice', map]);
      return shows;
    };
    expect([chosenMap(), tells(), tells('Perfect pitch')]).toEqual(['choir', true, false]);
    button('map-listener').click();
    expect([tells(), tells('Perfect pitch')]).toEqual([true, true]);
    button('map-vise').click();
    expect([tells('Perfect pitch'), tells('Short cut')]).toEqual([true, true]);
    button('map-understudy').click();
    expect(tells('Short cut')).toBe(true);
    button('map-keeper').click();
    expect(tells()).toBe(false);
    // Who meets the Keeper at its second strength has beaten it once, and maybe no other.
    button('strength-2').click();
    expect([tells(), tells('Perfect pitch')]).toEqual([true, false]);
    button('strength-1').click();
    expect(tells()).toBe(false);
    button('map-choir').click();
    expect([chosenMap(), tells()]).toEqual(['choir', true]);
  });

  describe('after the start', () => {
    beforeEach(() => {
      if (menuTitle() !== 'Practice') begin(createGame(1));
      if (menuTitle() === 'Practice') { button('map-choir').click(); button('strength-1').click(); button('start').click(); }
      play(0.2);
    });
    // Leaving the page and coming back is when the real game stores the most.
    afterEach(() => {
      window.dispatchEvent(new Event('pagehide'));
      expect(stored()).toEqual(STORED);
    });

    it('drops the rig into the fight, says that it is practice, and pays for a win with nothing', () => {
      expect(menuTitle()).toBeNull();
      const g = currentGame();
      expect(g.bossNumber).toBe(1);
      g.upgrades.cooling = 0; // A win with this shield would bring achievements in the real game.
      expect(document.querySelector('.purse')?.textContent).toMatch(/^Practice.*Nothing counts/);
      Object.assign(g.rig, { y: WORLD.soilRows + 3, hull: 1e6 });
      play(1);
      expect(g.boss.mode).toBe('fighting');
      expect(hasBanner()).toBe(false);
      play(12);
      expect(hasBanner()).toBe(false);
      breakAll();
      play(1);
      expect(hasBanner()).toBe(false);
      expect(document.querySelector('.boss')?.textContent).toBe('You beat the Choir');
      expect(document.querySelector<HTMLElement>('.echoes')?.hidden).toBe(true);
      play(3);
      expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'choir']);
      expect(screen()).toMatch(/You beat the Choir in \d/);
      expect(button('start').textContent).toBe('Try again');
    });

    it('offers another try after a loss, the other maps, and more strength', () => {
      wreck(currentGame(), 'choir');
      play(3);
      expect(screen()).toContain('The Choir shook the rig to pieces.');
      expect([starts(), document.querySelector('.strength-row .chosen')?.textContent]).toEqual([true, '1']);
      button('map-keeper').click();
      // The line about the last try stays, or the menu would move. The next one is something else.
      expect(screen()).toContain('The Choir shook the rig to pieces.');
      expect([chosenMap(), button('start').textContent]).toEqual(['keeper', 'Start']);
      button('map-choir').click();
      expect([chosenMap(), button('start').textContent]).toEqual(['choir', 'Try again']);
      button('map-keeper').click();
      const says = ['the usual health and speed', '25% more health, attacks 7% faster', '50% more health, attacks 14% faster', '75% more health, attacks 21% faster'];
      for (const [i, line] of says.entries()) {
        button(`strength-${i + 1}`).click();
        expect(document.querySelector('.strengths p')?.textContent).toBe(`Strength ${i + 1}: ${line}.`);
        expect(document.querySelector('.strength-row .chosen')?.textContent).toBe(String(i + 1));
      }
      button('start').click();
      play(0.1);
      expect(currentGame().bossNumber).toBe((ROUNDS - 1) * BOSS_KINDS.length);
      tap('Escape');
      expect(screen()).toContain('This is practice. Nothing counts, and nothing is saved.');
      button('title').click();
      button('strength-1').click();
      expect(screen()).toContain('Strength 1: ');
      button('map-choir').click();
      expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'choir']);
      // Its map is behind the menu already.
      expect(currentGame()).toMatchObject({ bossNumber: 1, boss: { kind: 'choir' } });
    });

    it('has nothing to export, and a link with a save shows what is in the real game', async () => {
      tap('Escape');
      expect(document.querySelector('#screen [data-key="move"]')).toBeNull();
      button('title').click();
      expect(document.querySelector('#screen [data-key="move"]')).toBeNull();
      const there = makeStore();
      saveGame(there, createGame(8));
      window.history.replaceState(null, '', `/?practice=choir#save=${await sealSave(collectSave(there, false))}`);
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => { expect(menuTitle()).toBe('Open this save?'); });
      expect(screen()).toContain('12 echoes in it, and 34 echoes to spend.');
      button('back').click();
      expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'choir']);
    });

    it('goes to the real game after a link with a save has taken its place', async () => {
      const there = makeStore();
      saveGame(there, createGame(8));
      window.history.replaceState(null, '', `/?practice=choir#save=${await sealSave(collectSave(there, false))}`);
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => { expect(menuTitle()).toBe('Open this save?'); });
      expect(openPage).not.toHaveBeenCalled();
      button('place').click();
      expect(openPage).toHaveBeenCalledExactlyOnceWith(false);
      expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 8 } });
      localStorage.clear();
      for (const [key, value] of STORED) localStorage.setItem(key, value);
      begin(createGame(1));
    });

    it.each([
      ['in a fight', () => { play(0.5); }],
      ['right after a loss', () => { wreck(currentGame(), 'choir'); play(0.1); }],
      ['on its menu', () => { tap('Escape'); button('title').click(); }],
    ])('does not ask about the practice run when a link comes %s, also if the browser stores nothing', async (_, go) => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
      go();
      window.history.replaceState(null, '', '/?practice=choir#save=GH1.broken');
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => { expect(menuTitle()).toBe('Save not opened'); });
      vi.restoreAllMocks();
      button('back').click();
      expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'choir']);
    });

    it('keeps the zoom that you choose, because it belongs to the device', () => {
      down('Escape');
      button('zoom-in').click();
      STORED.set('gravelheart.zoom', localStorage.getItem('gravelheart.zoom') ?? 'nothing');
      expect(STORED.get('gravelheart.zoom')).toContain('1.');
      button('again').click();
      play(0.1);
      expect(menuTitle()).toBeNull();
    });

    it.each([
      ['the pause menu', () => { tap('Escape'); }, 'Pause menu. Practice against the Choir, strength 1 of 4.'],
      ['the menu after a loss', () => { wreck(currentGame(), 'choir'); play(3); button('map-listener').click(); button('strength-2').click(); }, 'Practice menu. Practice against the Listener, strength 2 of 4.'],
    ])('sends feedback from %s with the save of the real game, and says which boss it was', async (_, go, place) => {
      const server = vi.fn(async (_url: string, init: RequestInit) => new Response(null, { status: init.method === 'POST' ? 201 : 204 }));
      vi.stubGlobal('fetch', server);
      // A run that has ended elsewhere stays where it is, because practice changes nothing that is stored.
      const ended = { ...loadProfile(localStorage), endedSeeds: [real.seed] };
      if (place.startsWith('Practice menu')) saveProfile(localStorage, ended);
      const before = stored();
      go();
      button('feedback').click();
      await vi.waitFor(() => { expect(menuTitle()).toBe('Send feedback'); });
      expect(screen()).toContain('the save of your real game');
      button('bug').click();
      Object.assign(document.querySelector<HTMLTextAreaElement>('#screen textarea')!, { value: 'It hums.' }).dispatchEvent(new Event('input'));
      button('send').click();
      await vi.waitFor(() => { expect(menuTitle()).toBe('Thank you'); });
      const sealed = await unseal(String(server.mock.calls.at(-1)?.[1].body));
      const report = sealed.kind === 'open' ? parseReport(sealed.content) : null;
      expect(report?.place).toBe(place);
      const result = await readSave(report?.save ?? '');
      if (result.kind !== 'read') throw new Error(result.reason);
      expect(loadGame(storeOf(result.save))).toMatchObject(place.startsWith('Practice menu') ? { kind: 'none' } : { kind: 'loaded', game: { seed: 5, cash: 777 } });
      expect(loadProfile(storeOf(result.save)).echoes).toBe(34);
      expect(stored()).toEqual(before);
      button('back').click();
      expect([menuTitle(), chosenMap()]).toEqual(place.startsWith('Practice menu') ? ['Practice', 'listener'] : ['Paused', null]);
      localStorage.clear();
      for (const [key, value] of STORED) localStorage.setItem(key, value);
      vi.unstubAllGlobals();
    });
  });
});

describe('the address', () => {
  it('names one of the bosses, or it is the real game', () => {
    expect(practiceBoss('?practice=keeper')).toBe('keeper');
    expect(practiceBoss('?practice=choir')).toBe('choir');
    expect(practiceBoss('?practice=listener')).toBe('listener');
    expect(practiceBoss('?practice=vise')).toBe('vise');
    expect(practiceBoss('?a=1&practice=choir')).toBe('choir');
    for (const search of ['', '?', '?practice', '?practice=', '?practice=quill', '?practice=1', '?keeper']) expect(practiceBoss(search), search).toBeNull();
  });
});

describe('the store for practice', () => {
  it('shares the settings with the real one, and nothing else', () => {
    const store = makeStore();
    for (const key of ['zoom', 'joypad', 'steering', 'save', 'profile', 'page', 'achievements']) store.setItem(`gravelheart.${key}`, key);
    const before = new Map(store.data);
    const memory = practiceStore(store);
    expect(['zoom', 'joypad', 'steering'].map((key) => memory.getItem(`gravelheart.${key}`))).toEqual(['zoom', 'joypad', 'steering']);
    for (const key of ['save', 'profile', 'page', 'achievements']) expect(memory.getItem(`gravelheart.${key}`)).toBeNull();
    for (const key of ['save', 'profile', 'page', 'achievements']) memory.setItem(`gravelheart.${key}`, 'new');
    expect(memory.getItem('gravelheart.save')).toBe('new');
    memory.removeItem('gravelheart.save');
    expect(memory.getItem('gravelheart.save')).toBeNull();
    expect(store.data).toEqual(before);
    memory.setItem('gravelheart.joypad', 'left');
    // The hints about gravity come once, in practice or not.
    expect(TURN_KEYS).toEqual(['gravelheart.turned', 'gravelheart.turned.glass', 'gravelheart.turned.wait']);
    for (const key of TURN_KEYS) {
      memory.setItem(key, 'yes');
      expect(store.data.get(key), key).toBe('yes');
      store.data.delete(key);
    }
    memory.removeItem('gravelheart.zoom');
    expect(store.data).toEqual(new Map([...before, ['gravelheart.joypad', 'left']].filter(([key]) => key !== 'gravelheart.zoom') as [string, string][]));
  });

  it('works when the browser lets the page read nothing', () => {
    const refuse = (): never => { throw new Error('denied'); };
    const memory = practiceStore({ getItem: refuse, setItem: refuse, removeItem: refuse });
    memory.setItem('a', 'b');
    expect(memory.getItem('a')).toBe('b');
  });
});

describe('the rig for practice', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('stands right above the chamber with the parts for boss %i, and digs into it in seconds', (number) => {
    const g = practiceGame(1, number);
    for (const id of PART_IDS) expect(g.upgrades[id]).toBe(4);
    expect([g.rig.fuel, g.rig.hull]).toEqual([maxFuel(g), maxHull(g)]);
    expect(g.items.fork > 0).toBe(bossKind(number) === 'choir');
    const events = run(g, 6, { down: true });
    expect(g.boss.mode).toBe('fighting');
    // Only what is about the boss, and no bonus for the way down.
    const messages = events.flatMap((e) => (e.kind === 'radio' ? [e.message.id] : []));
    expect(messages.slice(0, 2)).toEqual(['d470', 'wake']);
    expect(messages).not.toContain('dark');
    expect(events.filter((e) => e.kind === 'job')).toEqual([]);
    for (const [x, row] of [[0, 520], [39, 520], [0, 533], [39, 533]] as const) expect(sightAt(g, x, row)).toBe(g.boss.kind === 'listener' ? 'unseen' : 'lit');
    expect(g.cash).toBe(20);
  });

  it('can fly out of the fight again', () => {
    const g = practiceGame(1, 1);
    run(g, 4, { down: true });
    for (let t = 0; t < 12 && g.rig.y > WORLD.soilRows - 14; t += DT) {
      const gap = WORLD.spawnX - g.rig.x;
      g.rig.mercy = 1;
      run(g, DT / 2, { up: true, left: gap < -0.1, right: gap > 0.1 });
    }
    run(g, 0.05);
    expect(g.boss.mode).toBe('asleep');
    expect(g.status.kind).toBe('active');
  });
});
