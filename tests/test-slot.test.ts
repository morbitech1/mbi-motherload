// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buyPerk, loadProfile, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame, type SaveStore } from '../src/sim/save';
import { parseReport } from '../src/sim/report';
import { unseal } from '../src/sim/seal';
import { createGame, damageRig, type Game } from '../src/sim/state';
import { hurtKeeper } from '../src/sim/keeper';
import { collectSave, readSave, sealSave, storeOf } from '../src/sim/transfer';
import { isTestPage, openPage, pageAddress, slotFor, testStore } from '../src/ui/slot';
import { WORLD } from '../src/config';
import { makeTestSave } from '../tools/makeTestSave';
import { keeperOf, makeStore } from './helpers';

vi.mock('../src/ui/slot', async (original) => ({ ...await original<typeof import('../src/ui/slot')>(), openPage: vi.fn() }));

/** What the player owns. Nothing in this file may change any of it. */
saveGame(localStorage, Object.assign(createGame(5), { cash: 777, echoes: 12 }));
saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 34 });
for (const [key, value] of Object.entries({ joypad: 'left', zoom: '1.1', page: 'another tab', win: JSON.stringify({ seed: 3, bossNumber: 0 }), left: '{"9":4}' })) localStorage.setItem(`gravelheart.${key}`, value);
const real = (): ReadonlyMap<string, string> => new Map(Object.keys(localStorage).filter((key) => !key.startsWith('test.')).map((key) => [key, localStorage.getItem(key) ?? '']));
const OWNED = real();

window.history.replaceState(null, '', '/?test');
// The page reads the address while it loads.
const { button, currentGame, down, menuTitle, play, playUntil, reload, tap, up } = await import('./page');
const slot = slotFor(true);
const copied = vi.fn(async (_: string): Promise<void> => {});
Object.assign(navigator, { clipboard: { writeText: copied } });

const text = (selector = '.menu-body'): string => document.querySelector(`#screen ${selector}`)?.textContent ?? '';
const until = (title: string): Promise<void> => vi.waitFor(() => { expect(menuTitle()).toBe(title); });

function testCode(seed: number, note = '', change: Partial<Game> = {}): Promise<string> {
  const store = makeStore();
  saveProfile(store, { ...loadProfile(store), echoes: 50 });
  saveGame(store, Object.assign(createGame(seed), change));
  return sealSave({ ...collectSave(store, true), note });
}

function follow(code: string): void {
  window.history.replaceState(null, '', `/?test#save=${code}`);
  window.dispatchEvent(new Event('hashchange'));
}

async function open(code: string): Promise<void> {
  follow(code);
  await until('Open this test save?');
  button('place').click();
  expect(menuTitle()).toBe('Gravelheart');
}

beforeEach(() => { vi.mocked(openPage).mockClear(); copied.mockClear(); });
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  expect(real()).toEqual(OWNED);
});

it('opens with an empty game that says what it is, and has a way back', () => {
  expect(menuTitle()).toBe('Gravelheart');
  expect(text()).toContain('This is a test. Your own game is untouched.');
  expect(text()).not.toContain('Continue');
  button('leave').click();
  expect(openPage).toHaveBeenCalledExactlyOnceWith(false);
});

describe('a test save on its own page', () => {
  it('runs like the real game, with its note, and saves next to it', async () => {
    await open(await testCode(41, 'Look at the lamp.', { cash: 500 }));
    // It is on the right page already.
    expect(openPage).not.toHaveBeenCalled();
    expect(text()).toContain('Look at the lamp. This is a test. Your own game is untouched.');
    expect(window.location.search).toBe('?test');
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 41, cash: 500 });
    play(1.5);
    currentGame().cash = 650;
    tap('Escape');
    expect(text()).toContain('Saved just now. This is a test. Your own game is untouched.');
    expect(loadGame(slot)).toMatchObject({ kind: 'loaded', game: { cash: 650 } });
    reload();
    button('continue').click();
    expect(currentGame().cash).toBe(650);
  });

  it('shows what is in it, and changes nothing if you say no', async () => {
    await open(await testCode(41));
    follow(await testCode(46));
    await until('Open this test save?');
    expect(text('table')).toContain('Echoes to spend50');
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(loadGame(slot)).toMatchObject({ kind: 'loaded', game: { seed: 41 } });
  });

  it('counts echoes, upgrades, and a win, and starts over when you open it again', async () => {
    const code = await testCode(42, '', { echoes: 6 });
    await open(code);
    button('perks').click();
    button('perk-jobs').click();
    expect(loadProfile(slot)).toMatchObject({ echoes: 38, perks: { jobs: 1 } });
    button('close').click();
    button('continue').click();
    const g = currentGame();
    Object.assign(g.rig, { y: WORLD.soilRows + 3, hull: 1e6 });
    play(1);
    hurtKeeper(g, keeperOf(g), 1e6);
    play(1);
    expect(loadProfile(slot)).toMatchObject({ echoes: 38 + 6 + 500, bossesBeaten: 1, endedSeeds: [42] });
    play(8);
    expect(menuTitle()).toBe('Under the crystal');
    await open(code);
    expect(loadProfile(slot)).toMatchObject({ echoes: 50, bossesBeaten: 0, endedSeeds: [], perks: { jobs: 0 } });
    expect(slot.getItem('gravelheart.win')).toBeNull();
    button('continue').click();
    expect(currentGame().seed).toBe(42);
    damageRig(currentGame(), 1e9, 'gas');
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    await open(code);
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 42, status: { kind: 'active' } });
  });

  it('brings the move from the first boss to a run with the second, also if nobody here has beaten one', async () => {
    for (const beaten of [undefined, '0']) {
      await open(await testCode(42));
      button('continue').click();
      expect(currentGame().bossesBeaten).toBe(0);
      const { code } = await makeTestSave({ boss: '1', row: '40', ...(beaten && { beaten }) });
      await open(code);
      button('continue').click();
      const g = currentGame();
      expect(g).toMatchObject({ bossNumber: 1, bossesBeaten: 1 });
      expect(loadProfile(slot).bossesBeaten).toBe(beaten ? 0 : 1);
      button('resume').click();
      Object.assign(g.rig, { y: g.rig.y - 35, grounded: false }); // Up into its shaft.
      play(0.1);
      down('ArrowDown');
      playUntil(() => g.rig.slamming);
      up('ArrowDown');
    }
    follow(await testCode(43));
    await until('Open this test save?');
    expect(document.querySelector('#screen .menu-body .note')).toBeNull();
    button('place').click();
  });

  it('is still a test save after an export', async () => {
    await open(await testCode(43, 'Try the fork.'));
    button('move').click();
    await until('Transfer progress');
    // A test save does open again after its run has ended.
    expect(text()).toContain('It is a test save on the other device as well.');
    expect(text()).not.toContain('never opens');
    let name = '';
    Object.assign(URL, { createObjectURL: () => 'blob:save', revokeObjectURL: () => {} });
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    button('file').click();
    download.mockRestore();
    expect(name).toMatch(/^gravelheart-test-\d{4}-\d\d-\d\d\.txt$/);
    expect(text('.good')).toContain(name);
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    expect(await readSave(copied.mock.calls[0]?.[0] ?? '')).toMatchObject({ kind: 'read', save: { isTest: true, note: 'Try the fork.' } });
  });

  it('has a link that leads to the page of the own game, and still opens as a test there', async () => {
    await open(await testCode(43, 'Try the fork.'));
    button('move').click();
    await until('Transfer progress');
    button('link').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    const link = copied.mock.calls[0]?.[0] ?? '';
    expect(link).toContain(`${window.location.origin}/#save=GH1.`);
    window.history.replaceState(null, '', link);
    window.dispatchEvent(new Event('hashchange'));
    await until('Open this test save?');
    expect(text()).toContain('Try the fork.It never touches your own game, and replaces the last test.');
    button('back').click();
    window.history.replaceState(null, '', '/?test');
  });

  it('is what the pause menu exports, and never the own game', async () => {
    await open(await testCode(43, 'Try the fork.'));
    button('continue').click();
    play(0.1);
    tap('Escape');
    button('move').click();
    await until('Transfer progress');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    const result = await readSave(copied.mock.calls[0]?.[0] ?? '');
    if (result.kind !== 'read') throw new Error(result.reason);
    expect(result.save).toMatchObject({ isTest: true, note: 'Try the fork.' });
    expect(loadGame(storeOf(result.save))).toMatchObject({ kind: 'loaded', game: { seed: 43 } });
  });

  it('is what goes along with feedback, and never the own game', async () => {
    const server = vi.fn(async (_url: string, init: RequestInit) => new Response(null, { status: init.method === 'POST' ? 201 : 204 }));
    vi.stubGlobal('fetch', server);
    await open(await testCode(43, 'Try the fork.'));
    button('feedback').click();
    await until('Send feedback');
    button('bug').click();
    Object.assign(document.querySelector<HTMLTextAreaElement>('#screen textarea')!, { value: 'It hums.' }).dispatchEvent(new Event('input'));
    button('send').click();
    await until('Thank you');
    vi.unstubAllGlobals();
    const sealed = await unseal(String(server.mock.calls.at(-1)?.[1].body));
    const result = await readSave((sealed.kind === 'open' && parseReport(sealed.content)?.save) || '');
    if (result.kind !== 'read') throw new Error(result.reason);
    expect(result.save).toMatchObject({ isTest: true, note: expect.stringMatching(/^Feedback of /) });
    expect(loadGame(storeOf(result.save))).toMatchObject({ kind: 'loaded', game: { seed: 43 } });
    button('back').click();
  });

  it('breaks a long word in its note, so a phone shows all of it', async () => {
    const note = `https://example.com/${'x'.repeat(150)}`;
    follow(await testCode(45, note));
    await until('Open this test save?');
    const [asked] = document.querySelectorAll('#screen .menu-body p');
    expect(asked?.textContent).toBe(note);
    expect(getComputedStyle(asked!).getPropertyValue('overflow-wrap')).toBe('anywhere');
    button('place').click();
    const [title] = document.querySelectorAll('#screen .menu-body p');
    expect(title?.textContent).toContain(note);
    expect(getComputedStyle(title!).getPropertyValue('overflow-wrap')).toBe('anywhere');
    await open(await testCode(43));
  });

  it('sends a save of the real game to the real game, with what is there', async () => {
    const store = makeStore();
    saveGame(store, createGame(44));
    follow(await sealSave(collectSave(store, false)));
    await until('Open this save?');
    expect(text()).toContain('You lose your run (0 s, 0\u00a0m deep), 12 echoes in it, and 34 echoes to spend.');
    // The question is about the player's own game, so that is what it exports.
    button('export').click();
    await until('Transfer progress');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    const mine = await readSave(copied.mock.lastCall?.[0] ?? '');
    if (mine.kind !== 'read') throw new Error(mine.reason);
    expect(mine.save).toMatchObject({ isTest: false, run: OWNED.get('gravelheart.save'), profile: OWNED.get('gravelheart.profile') });
    button('back').click();
    button('place').click();
    expect(openPage).toHaveBeenCalledExactlyOnceWith(false);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 44 } });
    expect(loadGame(slot)).toMatchObject({ kind: 'loaded', game: { seed: 43 } });
    for (const key of real().keys()) localStorage.removeItem(key);
    for (const [key, value] of OWNED) localStorage.setItem(key, value);
  });
});

it('asks about the own game also while a test is on the screen that the browser does not store', async () => {
  const store = makeStore();
  saveGame(store, createGame(44));
  const code = await sealSave(collectSave(store, false));
  await open(await testCode(43));
  button('continue').click();
  play(0.1);
  currentGame().echoes = 99;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  follow(code);
  expect(menuTitle()).toBe('Your run is not stored');
  button('look').click();
  await until('Open this save?');
  vi.restoreAllMocks();
  expect(text()).toContain('12 echoes in it, and 34 echoes to spend.');
  button('back').click();
  button('title').click();
});

it('remembers the runs of the own game when an own save takes its place', async () => {
  const [ended, older, other] = await Promise.all(([[7, 100], [5, 99], [21, 10]] as const).map(([seed, playTime]) => {
    const store = makeStore();
    saveGame(store, Object.assign(createGame(seed), { playTime }));
    return sealSave(collectSave(store, false));
  }));
  await open(await testCode(43));
  saveProfile(localStorage, { ...loadProfile(localStorage), endedSeeds: [7] });
  saveGame(localStorage, Object.assign(createGame(5), { playTime: 100 }));
  follow(other ?? '');
  await until('Open this save?');
  button('place').click();
  expect(openPage).toHaveBeenCalledExactlyOnceWith(false);
  for (const [code, says] of [[ended, 'already ended'], [older, 'going on later, not for going back']] as const) {
    follow(code ?? '');
    await until('Save not opened');
    expect(text()).toContain(says);
    button('back').click();
  }
  for (const key of real().keys()) localStorage.removeItem(key);
  for (const [key, value] of OWNED) localStorage.setItem(key, value);
});

describe('the slot for test saves', () => {
  it('starts with the settings of the device, and writes only to keys of its own', () => {
    const device = makeStore();
    for (const key of ['zoom', 'joypad', 'steering', 'save', 'profile', 'page', 'win', 'left']) device.setItem(`gravelheart.${key}`, key);
    const before = new Map(device.data);
    const store: SaveStore = testStore(device);
    for (const key of ['zoom', 'joypad', 'steering']) expect(store.getItem(`gravelheart.${key}`)).toBe(key);
    for (const key of ['save', 'profile', 'page', 'win', 'left']) expect(store.getItem(`gravelheart.${key}`)).toBeNull();
    saveProfile(store, { ...loadProfile(store), echoes: 12 });
    expect(buyPerk(store, 'jobs')).toBe(true);
    store.setItem('gravelheart.joypad', 'right');
    expect(store.getItem('gravelheart.joypad')).toBe('right');
    store.removeItem('gravelheart.save');
    for (const [key, value] of before) expect(device.data.get(key)).toBe(value);
    store.removeItem('gravelheart.joypad');
    store.removeItem('gravelheart.profile');
    expect(device.data).toEqual(before);
  });

  it('is only for an address that asks for it', async () => {
    for (const search of ['?test', '?a=1&test', '?test=1']) expect(isTestPage(search), search).toBe(true);
    for (const search of ['', '?', '?tests', '?a=test', '?practice=choir']) expect(isTestPage(search), search).toBe(false);
    expect([true, false].map(pageAddress)).toEqual(['/?test', '/']);
    const { openPage: open } = await vi.importActual<typeof import('../src/ui/slot')>('../src/ui/slot');
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/', assign } });
    open(true);
    vi.unstubAllGlobals();
    expect(assign).toHaveBeenCalledExactlyOnceWith('/?test');
  });
});
