// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProfile, saveProfile } from '../src/sim/profile';
import { hasSave, holdsSave, loadGame, saveGame, takeSave } from '../src/sim/save';
import { createGame, damageRig, type Game } from '../src/sim/state';
import { collectSave, placeSave, readSave, sealSave, storeOf, type Save } from '../src/sim/transfer';
import { openPage, slotFor } from '../src/ui/slot';
import { makeStore, putInCell } from './helpers';

// jsdom cannot go to another page.
vi.mock('../src/ui/slot', async (original) => ({ ...await original<typeof import('../src/ui/slot')>(), openPage: vi.fn() }));
const { begin, button, currentGame, down, menuTitle, mouseClick, play, reload, tap, up } = await import('./page');

const text = (selector = '.menu-body'): string => document.querySelector(`#screen ${selector}`)?.textContent ?? '';
const keys = (): string[] => [...document.querySelectorAll<HTMLElement>('#screen .menu-body button')].map((b) => b.dataset['key'] ?? '');
const field = (): HTMLInputElement => {
  const found = document.querySelector('#screen input[type="text"]');
  if (!(found instanceof HTMLInputElement)) throw new Error(`no field in ${menuTitle() ?? 'any menu'}`);
  return found;
};
const until = (title: string): Promise<void> => vi.waitFor(() => { expect(menuTitle()).toBe(title); });
const stored = (): ReadonlyMap<string, string> => new Map(Object.keys(localStorage).sort().map((key) => [key, localStorage.getItem(key) ?? '']));

const copied = vi.fn(async (_: string): Promise<void> => {});
Object.assign(navigator, { clipboard: { writeText: copied } });
let file = { name: '', content: new Blob() };
Object.assign(URL, { createObjectURL: (content: Blob) => { file = { ...file, content }; return 'blob:save'; }, revokeObjectURL: () => {} });
HTMLAnchorElement.prototype.click = function () { file = { ...file, name: this.download }; };

/** A run on another device, with what its driver has. */
function elsewhere(seed: number, change: Partial<Game> = {}, echoes = 90, isTest = false): Save {
  const store = makeStore();
  const g = Object.assign(createGame(seed), { cash: 5_000, deepestRow: 250, playTime: 600 }, change);
  saveProfile(store, { ...loadProfile(store), echoes, runsEnded: 4, bossesBeaten: 1 });
  saveGame(store, g);
  return collectSave(store, isTest);
}

/** Opens the menu that reads a save, from the title. */
async function goToOpen(): Promise<void> {
  button('move').click();
  await vi.waitFor(() => { expect(menuTitle()).toMatch(/^(Move|Open) a save$/); });
  if (menuTitle() === 'Move a save') button('open').click();
  expect(menuTitle()).toBe('Open a save');
}

async function paste(code: string): Promise<void> {
  await goToOpen();
  field().value = code;
  button('paste').click();
}

function pick(content: string | Blob): void {
  const picker = document.querySelector('#screen input[type="file"]');
  if (!(picker instanceof HTMLInputElement)) throw new Error('nothing to pick a file with');
  Object.defineProperty(picker, 'files', { value: [new File([content], 'save.txt')] });
  picker.dispatchEvent(new Event('change'));
}

function follow(code: string): void {
  window.history.replaceState(null, '', `/#save=${code}`);
  window.dispatchEvent(new Event('hashchange'));
}

/** This device has a run and 34 echoes, and shows the title. */
beforeEach(() => {
  vi.mocked(openPage).mockClear();
  copied.mockReset();
  localStorage.clear();
  saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 34, runsEnded: 2 });
  saveGame(localStorage, Object.assign(createGame(11), { cash: 60, deepestRow: 30, playTime: 300 }));
  reload('kill');
  expect(menuTitle()).toBe('Gravelheart');
});

describe('the menu that exports', () => {
  it('is one button on the title and one in the pause menu, and a new player goes right to the menu that opens a save', async () => {
    expect(keys()).toEqual(['continue', 'new', 'perks', 'achievements', 'controls', 'move']);
    button('continue').click();
    play(0.1);
    tap('Escape');
    expect(keys().slice(0, 2)).toEqual(['resume', 'title']);
    expect(keys().filter((key) => key === 'move')).toHaveLength(1);
    localStorage.clear();
    reload('kill');
    button('move').click();
    await until('Open a save');
    button('close').click();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('copies a code and downloads a file with the same text, which holds everything that is stored', async () => {
    button('move').click();
    await until('Move a save');
    expect(text()).toContain('your run, echoes, upgrades, and achievements');
    button('copy').click();
    await vi.waitFor(() => { expect(text('.good')).toContain('Copied'); });
    const code = copied.mock.calls[0]?.[0] ?? '';
    expect(button('copy').textContent).toBe(`Copy a code${code.length.toLocaleString('en-US')} characters`);
    button('file').click();
    expect(await file.content.text()).toBe(code);
    expect(file.name).toMatch(/^gravelheart-\d{4}-\d\d-\d\d\.txt$/);
    expect(text('.good')).toContain(file.name);
    const result = await readSave(code);
    expect(result).toEqual({ kind: 'read', save: {
      isTest: false, note: '', win: null, run: localStorage.getItem('gravelheart.save'), profile: localStorage.getItem('gravelheart.profile'),
    } });
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('shows the code if the browser does not copy it', async () => {
    copied.mockRejectedValue(new Error('denied'));
    button('move').click();
    await until('Move a save');
    button('copy').click();
    await vi.waitFor(() => { expect(text('.bad')).toContain('Select the code and copy it yourself'); });
    expect(field().labels?.[0]?.textContent).toBe('Code');
    expect(field().readOnly).toBe(true);
    expect(field().selectionEnd).toBe(field().value.length);
    expect((await readSave(field().value)).kind).toBe('read');
  });

  it('holds the run as it is on the screen when it opens from the pause menu, and goes back there', async () => {
    button('continue').click();
    play(0.1);
    currentGame().cash = 12_345;
    tap('Escape');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    button('move').click();
    await until('Move a save');
    vi.restoreAllMocks();
    // Another save would take the place of the run that is going on.
    expect(keys()).not.toContain('open');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    const result = await readSave(copied.mock.calls[0]?.[0] ?? '');
    const run = result.kind === 'read' ? loadGame(storeOf(result.save)) : null;
    expect(run).toMatchObject({ kind: 'loaded', game: { cash: 12_345 } });
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
  });

  it('says why there is none on a page without https', async () => {
    vi.stubGlobal('crypto', { getRandomValues: () => {} });
    button('move').click();
    await until('Needs an https address');
    expect(text()).toContain('plain http');
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
    follow('GH1.a.b');
    await until('Needs an https address');
    vi.unstubAllGlobals();
  });
});

describe('the menu that opens a save', () => {
  const rows = (): string[][] => [...document.querySelectorAll('#screen tr')].map((row) => [...row.children].map((cell) => (cell.textContent ?? '').replace('\u00a0', ' ')));

  it('shows both sides first, and keeps this device as it is until you replace it', async () => {
    const before = stored();
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(rows()).toEqual([
      ['', 'In this save', 'On this device'],
      ['Echoes to spend', '90', '34'],
      ['Bosses beaten', '1', '0'],
      ['Runs ended', '4', '2'],
      ['Deepest point of the run', '1,250 m', '150 m'],
      ['Cash of the run', '$5,000', '$60'],
    ]);
    expect(text()).toContain('It replaces everything here');
    expect(document.activeElement).toBe(button('back'));
    expect(stored()).toEqual(before);
    button('back').click();
    expect(menuTitle()).toBe('Open a save');
    expect(stored()).toEqual(before);
  });

  it('puts all of it in the place of what was here, and goes on from there', async () => {
    takeSave(localStorage, 'another tab');
    const save = elsewhere(21);
    await paste(await sealSave(save));
    await until('Open this save?');
    button('place').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(openPage).not.toHaveBeenCalled();
    expect(localStorage.getItem('gravelheart.save')).toBe(save.run);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 90, runsEnded: 4, bossesBeaten: 1 });
    expect(holdsSave(localStorage, 'another tab')).toBe(false);
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 21, cash: 5_000 });
  });

  it('exports what is here first, and comes back with the same question', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    button('export').click();
    await until('Move a save');
    expect(keys()).toEqual(['file', 'copy', 'back']);
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    button('back').click();
    expect(menuTitle()).toBe('Open this save?');
    button('place').click();
    // What it exported brings everything back.
    await paste(copied.mock.calls[0]?.[0] ?? '');
    await until('Open this save?');
    button('place').click();
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 11, cash: 60 });
    expect(loadProfile(localStorage).echoes).toBe(34);
  });

  it('reads a file, and asks less on a device with nothing on it', async () => {
    localStorage.clear();
    reload('kill');
    await goToOpen();
    pick(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(text()).toContain('There is nothing on this device yet');
    expect(rows()[0]).toEqual(['', 'In this save']);
    expect(keys()).toEqual(['place', 'back']);
    expect(document.activeElement).toBe(button('place'));
    button('place').click();
    expect(button('continue')).toBeDefined();
  });

  const WRONG: readonly [name: string, make: () => Promise<string>, says: string][] = [
    ['changed', async () => (await sealSave(elsewhere(21))).replace(/.(?=.{60}$)/, (letter) => (letter === 'a' ? 'b' : 'a')), 'damaged, cut off, or changed'],
    ['cut off', async () => (await sealSave(elsewhere(21))).slice(0, 4_000), 'damaged, cut off, or changed'],
    ['no save', async () => '{"cash":1000000}', 'not a save of this game'],
    ['empty', async () => '', 'not a save of this game'],
    ['older than the run here', () => sealSave(elsewhere(11, { playTime: 299 })), 'going on later, not for going back'],
  ];

  it.each(WRONG)('refuses one that is %s, says why, and changes nothing', async (_, make, says) => {
    const before = stored();
    const code = await make();
    await paste(code);
    await until('Save not opened');
    expect(text()).toContain(says);
    expect(text()).toContain('Nothing on this device has changed.');
    button('back').click();
    expect(menuTitle()).toBe('Open a save');
    pick(code);
    await until('Save not opened');
    expect(text()).toContain(says);
    expect(stored()).toEqual(before);
  });

  it('does not read a file that is far too large', async () => {
    await goToOpen();
    const large = new Blob(['x'.repeat(1_000_001)]);
    const read = vi.spyOn(File.prototype, 'text');
    pick(large);
    await until('Save not opened');
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it('never opens a run again after it was lost here', async () => {
    button('continue').click();
    play(0.1);
    tap('Escape');
    button('move').click();
    await until('Move a save');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    tap('Escape');
    tap('Escape');
    damageRig(currentGame(), 1_000, 'gas');
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    button('title').click();
    const before = stored();
    await paste(copied.mock.calls[0]?.[0] ?? '');
    await until('Save not opened');
    expect(text()).toContain('already ended on this device');
    expect(stored()).toEqual(before);
    expect(hasSave(localStorage)).toBe(false);
  });

  it('does not take a run back in time after a new game', async () => {
    const old = await sealSave(collectSave(localStorage, false));
    button('continue').click();
    play(2);
    tap('Escape');
    button('title').click();
    button('new').click();
    button('replace').click();
    expect(currentGame().seed).not.toBe(11);
    tap('Escape');
    button('title').click();
    await paste(old);
    await until('Save not opened');
    expect(text()).toContain('going on later, not for going back');
  });

  it('says so if the browser refuses to store it, and keeps what was here', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    const before = stored();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    button('place').click();
    vi.restoreAllMocks();
    expect(menuTitle()).toBe('Save not opened');
    expect(text()).toContain('The browser refused to store it');
    expect(stored()).toEqual(before);
  });

  it('works with the keyboard alone, and lets you type every letter', async () => {
    await goToOpen();
    expect(field().labels?.[0]?.textContent).toBe('Code or link');
    expect(document.querySelector('#screen input[type="file"]')?.getAttribute('aria-label')).toBe('Save file');
    field().focus();
    // These close a menu or go to another button elsewhere.
    for (const code of ['KeyE', 'KeyP', 'ArrowLeft', 'ArrowRight', 'Space']) {
      down(code);
      expect(menuTitle(), code).toBe('Open a save');
      expect(document.activeElement, code).toBe(field());
      up(code);
    }
    field().value = 'half a code';
    window.dispatchEvent(new Event('resize')); // The keyboard of a phone does this.
    expect(field().value).toBe('half a code');
    expect(document.activeElement).toBe(field());
    field().value = await sealSave(elsewhere(21));
    field().form?.dispatchEvent(new Event('submit', { cancelable: true }));
    await until('Open this save?');
    tap('Escape');
    expect(menuTitle()).toBe('Open a save');
    field().focus();
    tap('Escape');
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('counts a double-click on its last button once', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    mouseClick('place');
    mouseClick('continue');
    expect(menuTitle()).toBe('Gravelheart');
  });
});

describe('a link with a save', () => {
  it('asks like any other save, and goes out of the address', async () => {
    const before = stored();
    follow(await sealSave(elsewhere(21)));
    expect(window.location.href).not.toContain('save');
    await until('Open this save?');
    expect(stored()).toEqual(before);
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
    reload('kill');
    expect(menuTitle()).toBe('Gravelheart');
    follow('GH1.broken');
    expect(window.location.href).not.toContain('save');
    await until('Save not opened');
  });

  it('saves the run on the screen before it asks', async () => {
    button('continue').click();
    putInCell(currentGame(), 10, 50);
    play(0.1);
    currentGame().cash = 4_242;
    follow(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(rowOf('Cash of the run')).toBe('Cash of the run$5,000$4,242');
    play(3);
    expect(menuTitle()).toBe('Open this save?');
    button('back').click();
    button('continue').click();
    expect(currentGame().cash).toBe(4_242);
  });

  const rowOf = (label: string): string => [...document.querySelectorAll('#screen tr')].map((row) => row.textContent ?? '').find((row) => row.startsWith(label)) ?? '';

  it('leaves any other end of the address alone', () => {
    button('continue').click();
    play(0.1);
    window.history.replaceState(null, '', '/#top');
    window.dispatchEvent(new Event('hashchange'));
    expect(menuTitle()).toBeNull();
    expect(window.location.hash).toBe('#top');
    window.history.replaceState(null, '', '/');
  });

  it('opens a test save next to the real game, and does not touch that or a tab that has it open', async () => {
    takeSave(localStorage, 'another tab');
    const before = stored();
    follow(await sealSave({ ...elsewhere(31, {}, 7, true), note: 'Dig down to the shelf.' }));
    await until('Open this test save?');
    expect(text()).toContain('Dig down to the shelf.');
    expect(text()).toContain('It never touches your own game');
    expect(text()).not.toContain('On this device');
    expect(stored()).toEqual(before);
    button('place').click();
    expect(openPage).toHaveBeenCalledExactlyOnceWith(true);
    const after = stored();
    for (const [key, value] of before) expect(after.get(key), key).toBe(value);
    for (const key of after.keys()) if (!before.has(key)) expect(key).toMatch(/^test\.gravelheart\./);
    expect(loadGame(slotFor(true))).toMatchObject({ kind: 'loaded', game: { seed: 31 } });
    expect(holdsSave(localStorage, 'another tab')).toBe(true);
  });
});

describe('two devices', () => {
  it('pass a run back and forth, and it ends on both', async () => {
    const other = makeStore();
    const send = async (from: Parameters<typeof collectSave>[0]): Promise<Save> => {
      const result = await readSave(await sealSave(collectSave(from, false)));
      if (result.kind !== 'read') throw new Error(result.reason);
      return result.save;
    };
    placeSave(other, await send(localStorage), 'other');
    const there = loadGame(other);
    if (there.kind !== 'loaded') throw new Error('no run');
    begin(there.game); // This page plays the part of both devices.
    play(2);
    there.game.cash = 9_000;
    saveGame(other, there.game);
    reload('kill');
    await paste(await sealSave(collectSave(other, false)));
    await until('Open this save?');
    button('place').click();
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 11, cash: 9_000 });
    damageRig(currentGame(), 1_000, 'gas');
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    expect(placeSave(other, await send(localStorage), 'other')).toBeNull();
    expect(hasSave(other)).toBe(false);
  });
});
