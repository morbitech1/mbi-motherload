// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { ACHIEVEMENT_IDS } from '../src/data/achievements';
import { PERK_IDS, PERKS } from '../src/data/perks';
import { tremor } from '../src/sim/game';
import { beatenInTurn, buyPerk, cashIn, dropEndedSave, loadProfile, saveProfile, type BossRecord } from '../src/sim/profile';
import { hasSave, holdsSave, loadGame, saveGame, takeSave, type SaveStore } from '../src/sim/save';
import { seal } from '../src/sim/seal';
import { createGame, damageRig, keptEchoes, wreck, type Game } from '../src/sim/state';
import { collectSave, leaveRun, placeSave, readSave, refusalFor, sealSave, storeOf, type Save } from '../src/sim/transfer';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { linkTo, LONGEST_LINK, openPage, slotFor } from '../src/ui/slot';
import { formatTime, makeRng } from '../src/util';
import { makeStore, oldWin, putInCell, run } from './helpers';

// jsdom cannot go to another page.
vi.mock('../src/ui/slot', async (original) => ({ ...await original<typeof import('../src/ui/slot')>(), openPage: vi.fn() }));
const { begin, button, currentGame, down, menuTitle, mouseClick, newGame, play, playUntil, reload, tap, up } = await import('./page');

/** What a player reads, so a no-break space is a space. */
const wordsOf = (part: Element | null | undefined): string => (part?.textContent ?? '').replaceAll('\u00a0', ' ');
/** Without the hidden texts that only keep room. */
function text(selector = '.menu-body'): string {
  const part = document.querySelector(`#screen ${selector}`)?.cloneNode(true);
  if (!(part instanceof Element)) return '';
  for (const ghost of part.querySelectorAll('.ghost')) ghost.remove();
  return wordsOf(part);
}
const keys = (): string[] => [...document.querySelectorAll<HTMLElement>('#screen .menu-body button')].map((b) => b.dataset['key'] ?? '');
const field = (): HTMLInputElement => {
  const found = document.querySelector('#screen input[type="text"]');
  if (!(found instanceof HTMLInputElement)) throw new Error(`no field in ${menuTitle() ?? 'any menu'}`);
  return found;
};
/** What a player sees of the menu that exports, from the top. */
const rowsSeen = (): (string | null)[] => [...document.querySelectorAll<HTMLElement>('#screen .menu-body :is(p, button, input):not(.ghost)')].map((part) => part.dataset['key'] ?? part.tagName);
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
  saveProfile(store, { ...loadProfile(store), echoes, runsEnded: 4, bosses: beatenInTurn(1) });
  saveGame(store, g);
  return collectSave(store, isTest);
}

/** Opens the menu that reads a save, from the title. */
async function goToOpen(): Promise<void> {
  button('move').click();
  await vi.waitFor(() => { expect(menuTitle()).toMatch(/^(Transfer progress|Load from another device)$/); });
  if (menuTitle() === 'Transfer progress') button('open').click();
  expect(menuTitle()).toBe('Load from another device');
}

async function paste(code: string): Promise<void> {
  await goToOpen();
  field().value = code;
  button('paste').click();
}

function picking(): HTMLInputElement {
  const picker = document.querySelector('#screen input[type="file"]');
  if (!(picker instanceof HTMLInputElement)) throw new Error('nothing to pick a file with');
  return picker;
}

/** Picks a file. With `read`, the browser takes that long to read it. */
function pick(content: string | Blob, read?: Promise<string>): void {
  const picker = picking();
  const picked = new File([content], 'save.txt');
  if (read) picked.text = () => read;
  Object.defineProperty(picker, 'files', { value: [picked] });
  picker.dispatchEvent(new Event('change'));
}

function openLink(link: string): void {
  window.history.replaceState(null, '', link);
  window.dispatchEvent(new Event('hashchange'));
}

const follow = (code: string): void => openLink(`/#save=${code}`);

/** Copies something from the menu that exports, which has to be open. */
async function copy(key: 'link' | 'copy'): Promise<string> {
  const before = copied.mock.calls.length;
  button(key).click();
  await vi.waitFor(() => { expect(copied).toHaveBeenCalledTimes(before + 1); });
  return copied.mock.lastCall?.[0] ?? '';
}

/** Goes from the title to a link with everything on this device, and back. */
async function makeLink(): Promise<string> {
  button('move').click();
  await until('Transfer progress');
  const link = await copy('link');
  button('back').click();
  return link;
}

const refuse = (): void => { vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); }); };

/** What another tab does while this one asks. */
function playElsewhere(g: Game): void {
  takeSave(localStorage, 'another tab');
  saveGame(localStorage, g);
}

/** This device has a run and 34 echoes, and shows the title. */
beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(openPage).mockClear();
  copied.mockReset();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 34, runsEnded: 2 });
  saveGame(localStorage, Object.assign(createGame(11), { cash: 60, deepestRow: 30, playTime: 300 }));
  reload('kill');
  expect(menuTitle()).toBe('Gravelheart');
});

describe('the menu that exports', () => {
  it('is one button on the title and one in the pause menu, and a new player goes right to the menu that opens a save', async () => {
    expect(keys()).toEqual(['continue', 'new', 'perks', 'achievements', 'controls', 'move', 'feedback']);
    expect(button('move').textContent).toBe('Transfer progress');
    expect(text()).toMatch(/^The moon hums/);
    button('continue').click();
    play(0.1);
    tap('Escape');
    expect(keys().slice(0, 2)).toEqual(['resume', 'title']);
    expect(keys().filter((key) => key === 'move')).toHaveLength(1);
    expect(button('move').textContent).toBe('Transfer progress');
    localStorage.clear();
    reload('kill');
    button('move').click();
    await until('Load from another device');
    expect(text()).toContain('On the other device or browser, select Transfer progress to get a file, a link, or a code.');
    button('close').click();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('copies a code and downloads a file with the same text, which holds everything that is stored', async () => {
    button('move').click();
    await until('Transfer progress');
    expect(text()).toContain('Make a copy of your run, echoes, upgrades, and achievements for another device or browser. A run that ends on a device never opens there again.');
    // The code and what a button did come only once they are needed.
    expect(rowsSeen()).toEqual(['P', 'file', 'link', 'copy', 'open', 'back']);
    button('copy').click();
    await vi.waitFor(() => { expect(text('.good')).toContain('Copied'); });
    // The same words as on the buttons of the other device.
    expect(button('open').textContent).toBe('Load from another device');
    // The pause menu over there has no button to load, so it names the title.
    expect(text('.good')).toContain(`On the title of the other device, select ${menuTitle()}, then ${button('open').textContent}, and paste it.`);
    const code = copied.mock.calls[0]?.[0] ?? '';
    expect(button('copy').textContent).toBe(`Copy a code${code.length.toLocaleString('en-US')} characters`);
    button('file').click();
    expect(await file.content.text()).toBe(code);
    expect(file.name).toMatch(/^gravelheart-\d{4}-\d\d-\d\d\.txt$/);
    expect(text('.good')).toBe(`Look for ${file.name} in your downloads. To load it, select ${menuTitle()} on the title of the other device.`);
    const result = await readSave(code);
    expect(result).toEqual({ kind: 'read', save: {
      isTest: false, note: '', win: null, run: localStorage.getItem('gravelheart.save'), profile: localStorage.getItem('gravelheart.profile'),
    } });
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('copies a link to this page that opens the same save, and says what to do with it', async () => {
    window.history.replaceState(null, '', '/game/?who=me#top');
    button('move').click();
    await until('Transfer progress');
    expect(keys()).toEqual(['file', 'link', 'copy', 'open', 'back']);
    expect(text('[data-key="link"]')).toBe('Copy a linkWhoever has the link can open a copy of your save.');
    const link = await copy('link');
    await vi.waitFor(() => { expect(text('.good')).toBe('Copied. Open it on the other device. The game there asks before anything changes. Some chat apps cut long links, so send the file if it does not open.'); });
    // A server gets all of an address up to the #.
    expect(link).toBe(`${window.location.origin}/game/#save=${await copy('copy')}`);
    expect(await readSave(link)).toMatchObject({ kind: 'read', save: { isTest: false, run: localStorage.getItem('gravelheart.save'), profile: localStorage.getItem('gravelheart.profile') } });
    expect(window.location.href).toMatch(/\/game\/\?who=me#top$/);
  });

  it('keeps every row and the room for every text, whatever a button did before', async () => {
    button('move').click();
    await until('Transfer progress');
    const body = (): HTMLElement => document.querySelector<HTMLElement>('#screen .menu-body')!;
    /** All that takes room, with the hidden parts. Only the text that shows and the field in a row can differ. */
    const room = (): unknown => [...body().children].map((row) => [row.className, [...row.querySelectorAll('.ghost, button')].map((part) => part.textContent).sort()]);
    const [before, first] = [room(), text()];
    const steps: readonly (readonly ['file' | 'link' | 'copy', isRefused: boolean])[] = [['file', false], ['link', false], ['copy', false], ['link', true], ['copy', true]];
    const seen = new Set<string>([first]);
    // Each of them comes after each other one.
    for (const [key, isRefused] of steps.flatMap((one) => steps.flatMap((other) => [one, other]))) {
      if (isRefused) copied.mockRejectedValue(new Error('denied'));
      else copied.mockResolvedValue();
      // The button that a field has replaced comes back with the next one.
      if (button(key).disabled) button('file').click();
      const calls = copied.mock.calls.length;
      button(key).click();
      await vi.waitFor(() => { expect(copied.mock.calls.length).toBe(calls + (key === 'file' ? 0 : 1)); });
      await new Promise((resolve) => setTimeout(resolve));
      const name = `${key}${isRefused ? ' refused' : ''}`;
      expect(room(), name).toEqual(before);
      expect(rowsSeen(), name).toEqual(['P', 'file', 'link', 'copy', 'open', 'back'].map((row) => (isRefused && row === key ? 'code' : row)));
      expect(document.querySelector('#screen .roomy p')?.className, name).toBe(isRefused ? 'bad' : 'good');
      seen.add(text());
    }
    expect(seen.size).toBe(6);
    // The first text has room for each of them.
    expect([...body().querySelectorAll('.roomy:first-child .ghost')]).toHaveLength(6);
  });

  it('puts the link or the code in the place of its button if the browser does not copy it, until it does', async () => {
    button('move').click();
    await until('Transfer progress');
    const code = await copy('copy');
    copied.mockRejectedValue(new Error('denied'));
    for (const [key, name, label, value] of [['copy', 'code', 'Code', code], ['link', 'link', 'Link', linkTo(code)], ['copy', 'code', 'Code', code]] as const) {
      await copy(key);
      await vi.waitFor(() => { expect(text('.bad')).toBe(`The browser did not copy it. The ${name} is selected, so copy it yourself.`); });
      expect(document.querySelectorAll('#screen input')).toHaveLength(1);
      expect(field().closest('.roomy')?.contains(button(key))).toBe(true);
      // Nobody can see the button or press it, and it only keeps the room.
      expect([getComputedStyle(button(key)).visibility, button(key).disabled]).toEqual(['hidden', true]);
      expect(field().labels?.[0]?.textContent).toBe(label);
      expect(field().readOnly).toBe(true);
      expect(field().value).toBe(value);
      const selected = (): unknown => [document.activeElement === field(), field().selectionStart, field().selectionEnd];
      expect(selected()).toEqual([true, 0, value.length]);
      // The second click of a double-click lands in it.
      field().setSelectionRange(5, 5);
      field().click();
      expect(selected()).toEqual([true, 0, value.length]);
    }
    copied.mockResolvedValue();
    await copy('link');
    await vi.waitFor(() => { expect(text('.good')).toContain('Copied'); });
    expect(document.querySelector('#screen :is(.bad, input)')).toBeNull();
    expect(getComputedStyle(button('copy')).visibility).toBe('visible');
  });

  it('makes no link that is too long to trust, and says what to use instead', async () => {
    const { length } = await makeLink();
    const says = 'Your save is too long for a link. Use the file or the code.';
    for (const [long, isTooLong] of [[LONGEST_LINK, false], [LONGEST_LINK + 1, true]] as const) {
      window.history.replaceState(null, '', `/${'x'.repeat(long - length)}`);
      button('move').click();
      await until('Transfer progress');
      expect(keys()).toEqual(['file', ...(isTooLong ? [] : ['link']), 'copy', 'open', 'back']);
      expect(text().includes(says)).toBe(isTooLong);
      expect((await readSave(await copy('copy'))).kind).toBe('read');
      if (!isTooLong) expect(await copy('link')).toHaveLength(LONGEST_LINK);
      button('back').click();
    }
  });

  it('has a link for every save, also if the ground is so mixed up that nothing packs it', async () => {
    const store = makeStore();
    const g = createGame(5);
    const rng = makeRng(1);
    const kinds = [...new Set(g.world.cells)];
    g.world.cells.forEach((_, i, cells) => { cells[i] = kinds[Math.floor(rng() * kinds.length)] ?? CELL.empty; });
    g.seen.forEach((_, i, seen) => { seen[i] = Math.floor(rng() * 2); });
    saveGame(store, g);
    saveProfile(store, { ...loadProfile(store), achievements: Object.fromEntries(ACHIEVEMENT_IDS.map((id, i) => [id, { at: 1_790_000_000_000 + i * 7_654_321, run: null }])) });
    const link = linkTo(await sealSave(collectSave(store, false)));
    expect(link.length).toBeGreaterThan(25_000);
    expect(link.length).toBeLessThan(LONGEST_LINK - 500); // The game can have a long address.
    run(g, 0.3, { up: true }); // On a trip, the save also says how it was when the rig left.
    expect(g.departure).not.toBeNull();
    saveGame(store, g);
    expect(linkTo(await sealSave(collectSave(store, false))).length).toBeLessThan(LONGEST_LINK - 500);
    // A command line of Windows takes no more, with the path of the browser in front of the link.
    expect(LONGEST_LINK).toBeLessThan(32_767 - 260);
  });

  it('has a link also on a trip on which tremors changed thousands of tiles', async () => {
    const store = makeStore();
    const g = Object.assign(createGame(5), { deepestRow: 500 });
    const rng = makeRng(1);
    g.world.cells.forEach((_, i, cells) => { if (i >= WORLD.width && i < 500 * WORLD.width && rng() < 0.5) cells[i] = CELL.empty; });
    run(g, 0.3, { up: true });
    for (let i = 0; i < 10; i++) tremor(g);
    expect(g.departure?.cells.filter((cell, i) => cell !== g.world.cells[i]).length).toBeGreaterThan(5_000);
    saveGame(store, g);
    expect(linkTo(await sealSave(collectSave(store, false))).length).toBeLessThan(25_000);
    const result = loadGame(store);
    expect(result.kind === 'loaded' && result.game.departure).toEqual(g.departure);
  });

  it('holds the run as it is on the screen when it opens from the pause menu, and goes back there', async () => {
    button('continue').click();
    play(0.1);
    currentGame().cash = 12_345;
    tap('Escape');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    button('move').click();
    await until('Transfer progress');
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

  it('takes the run on the screen along also if nobody can read the stored one or the echoes, and says what stays behind', async () => {
    button('continue').click();
    play(0.1);
    refuse();
    for (const [key, value, says] of [
      ['save', '{"version":2}', []],
      ['profile', '[]', ['This version of the game cannot read the echoes, upgrades, and achievements here. That stays behind.']],
    ] as const) {
      vi.restoreAllMocks();
      localStorage.setItem(`gravelheart.${key}`, value);
      refuse();
      tap('Escape');
      button('move').click();
      await until('Transfer progress');
      expect([...document.querySelectorAll('#screen .bad')].map((p) => p.textContent)).toEqual(says);
      expect(text()).toContain(`Make a copy of your run${says.length > 0 ? '' : ', echoes, upgrades, and achievements'} for another device or browser.`);
      tap('Escape', 2);
    }
    vi.restoreAllMocks();
  });

  it('has no run in it that another tab has ended or gone on with since the pause menu opened', async () => {
    for (const [title, playOn] of [
      ['Open in another tab', () => { saveGame(localStorage, Object.assign(createGame(11), { playTime: 900 })); }],
      ['This run has ended', () => { const g = createGame(11); g.status = { kind: 'wrecked', cause: 'gas' }; cashIn(localStorage, g); }],
    ] as const) {
      button('continue').click();
      play(0.1);
      tap('Escape');
      expect(menuTitle()).toBe('Paused');
      takeSave(localStorage, 'another tab');
      playOn();
      button('move').click();
      expect(menuTitle()).toBe(title);
      button('title').click();
    }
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
  const rows = (): string[][] => [...document.querySelectorAll('#screen tr')].map((row) => [...row.children].map(wordsOf));

  it('shows both sides first, and keeps this device as it is until you replace it', async () => {
    const profile = loadProfile(localStorage);
    saveProfile(localStorage, { ...profile, perks: { ...profile.perks, dig: 5, jobs: 3 }, achievements: { depth100: { at: 1, run: null } } });
    saveGame(localStorage, Object.assign(createGame(11), { cash: 60, deepestRow: 30, playTime: 300, echoes: 17 }));
    const earned = Object.keys(loadProfile(localStorage).achievements).length;
    expect(earned).toBeGreaterThan(0);
    const before = stored();
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(rows()).toEqual([
      ['', 'In this save', 'On this device'],
      ['Echoes to spend', '90', '34'],
      ['Upgrade levels', '0', '8'],
      ['Achievements', '0', String(earned)],
      ['Boss wins', '1', '0'],
      ['Time in the run', '0 h 10 min', '0 h 5 min'],
      ['Depth of the run', '1,250 m', '150 m'],
      ['Echoes in the run', '0', '17'],
    ]);
    expect(text()).toContain('It replaces everything on this device.');
    expect(text('.bad')).toBe(`You lose your run (0 h 5 min, 150 m deep), 17 echoes in it, 8 upgrade levels, and ${earned} achievements. To keep that, copy what is here first.`);
    expect(document.activeElement).toBe(button('back'));
    expect([...document.querySelectorAll('#screen .primary')]).toEqual([button('back')]);
    expect(button('place').textContent).toBe('Replace it');
    expect(stored()).toEqual(before);
    button('back').click();
    expect(menuTitle()).toBe('Load from another device');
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

  it('shows the story of a win in it right away, if nobody has seen that yet', async () => {
    await paste(await sealSave({ ...elsewhere(21), win: JSON.stringify({ seed: 3, bossNumber: 0 }) }));
    await until('Open this save?');
    button('place').click();
    expect(menuTitle()).toBe('You beat the Keeper');
  });

  it('exports what is here first, and comes back with the same question', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    button('export').click();
    await until('Transfer progress');
    expect(keys()).toEqual(['file', 'link', 'copy', 'back']);
    // The question behind this page is about to replace what is here.
    expect(text()).not.toMatch(/stays/);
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
    expect(document.querySelector('#screen .bad')).toBeNull();
    expect(keys()).toEqual(['place', 'back']);
    expect(['place', 'back'].map((key) => button(key).textContent)).toEqual(['Open the save', 'Not now']);
    expect(document.activeElement).toBe(button('place'));
    button('place').click();
    expect(button('continue')).toBeDefined();
  });

  interface Side {
    readonly echoes?: number;
    readonly perks?: Partial<Record<(typeof PERK_IDS)[number], number>>;
    readonly augments?: readonly string[];
    readonly achievements?: readonly string[];
    readonly bosses?: number;
    readonly keeper?: BossRecord;
    readonly ended?: readonly number[];
    readonly run?: Partial<Game> & { readonly seed: number };
    readonly isBossDown?: boolean;
  }

  function fill(store: SaveStore, { echoes = 0, perks = {}, augments = [], achievements = [], bosses = 0, keeper, ended = [], run, isBossDown = false }: Side): SaveStore {
    store.setItem('gravelheart.profile', JSON.stringify({ echoes, perks, boughtAugments: augments, bossesBeaten: bosses, bosses: { keeper }, endedSeeds: ended, achievements: Object.fromEntries(achievements.map((id) => [id, { at: 1, run: null }])) }));
    store.removeItem('gravelheart.save');
    if (!run) return store;
    const g = Object.assign(createGame(run.seed), run);
    if (isBossDown) g.boss.mode = 'fallen';
    saveGame(store, g);
    return store;
  }

  const RUN = { seed: 1, playTime: 9_000, deepestRow: 98 };
  const YOURS = 'your run (2 h 30 min, 490 m deep)';
  const TO_KEEP = 'To keep that, copy what is here first.';
  const FURTHER = 'Your run is further on in this save, so a copy cannot bring back what is here now.';
  const ENDED = 'Your run has ended in this save, so a copy cannot bring back what is here now.';
  const LOSSES: readonly [name: string, here: Side, there: Side, says: string | null][] = [
    ['nothing less', { echoes: 5 }, { echoes: 5, run: { seed: 2 } }, null],
    ['no run here', { echoes: 5 }, { echoes: 1 }, `You lose 4 echoes to spend. ${TO_KEEP}`],
    ['another run', { run: RUN }, { run: { seed: 2 } }, `You lose ${YOURS}. ${TO_KEEP}`],
    ['no run', { run: RUN }, { echoes: 500 }, `You lose ${YOURS}. ${TO_KEEP}`],
    ['less of everything', { echoes: 1_234, perks: { dig: 5, jobs: 3 }, achievements: ['depth100', 'depth500'], bosses: 2, run: { ...RUN, echoes: 40 } }, { echoes: 900, run: { seed: 2 } },
      `You lose ${YOURS}, 40 echoes in it, 334 echoes to spend, 8 upgrade levels, 2 achievements, and 2 boss wins. ${TO_KEEP}`],
    ['one echo of another run, and more echoes to spend', { run: { ...RUN, echoes: 1 } }, { echoes: 500, run: { seed: 2, echoes: 40 } }, `You lose ${YOURS} and 1 echo in it. ${TO_KEEP}`],
    ['a boss that has fallen', { run: { ...RUN, echoes: 3 }, isBossDown: true }, {}, `You lose ${YOURS} and 503 echoes in it. ${TO_KEEP}`],
    ['as many upgrades and achievements, but others', { perks: { dig: 1 }, achievements: ['depth100', 'depth500'], bosses: 1 }, { perks: { jobs: 1 }, achievements: ['depth100', 'wake'], bosses: 1 }, `You lose 1 upgrade level and 1 achievement. ${TO_KEEP}`],
    ['the win over one boss less', { bosses: 2 }, { bosses: 1 }, `You lose 1 boss win. ${TO_KEEP}`],
    ['fewer wins over one boss', { keeper: { wins: 3, strengths: 1 } }, { keeper: { wins: 1, strengths: 1 } }, `You lose 2 boss wins. ${TO_KEEP}`],
    ['as many wins, but over a weaker boss', { keeper: { wins: 3, strengths: 2 } }, { keeper: { wins: 3, strengths: 1 } }, `You lose 1 boss win. ${TO_KEEP}`],
    ['echoes that bought upgrades there', { echoes: 100, perks: { dig: 1 } }, { echoes: 100 - 35 - 12, perks: { dig: 2, jobs: 1 } }, null],
    ['more echoes gone than the upgrades there cost', { echoes: 100, perks: { dig: 1 } }, { echoes: 44, perks: { dig: 2, jobs: 1 } }, `You lose 9 echoes to spend. ${TO_KEEP}`],
    ['echoes that opened an augment there', { echoes: 1_340 }, { echoes: 40, augments: ['freezer'] }, null],
    ['more echoes gone than the augment there cost', { echoes: 1_340 }, { echoes: 33, augments: ['freezer'] }, `You lose 7 echoes to spend. ${TO_KEEP}`],
    ['an augment less that echoes opened', { augments: ['freezer', 'bottomless'] }, { augments: ['bottomless'] }, `You lose 1 open augment. ${TO_KEEP}`],
    ['another augment open, and the echoes for it', { echoes: 100, augments: ['freezer'] }, { echoes: 40, augments: ['bottomless'] }, `You lose 1 open augment. ${TO_KEEP}`],
    ['the same run, further on', { run: { seed: 1, echoes: 5, playTime: 500 } }, { run: { seed: 1, echoes: 9, playTime: 900 } }, FURTHER],
    ['the same run, further on with fewer echoes', { run: { seed: 1, echoes: 12, playTime: 500 } }, { run: { seed: 1, echoes: 4, playTime: 900 } }, `You lose 8 echoes of your run. ${FURTHER}`],
    ['the same run, further on after its boss has fallen', { run: { seed: 1, echoes: 5, playTime: 500 }, isBossDown: true }, { run: { seed: 1, echoes: 5, playTime: 900 }, isBossDown: true }, FURTHER],
    ['the same run at the same moment', { run: { seed: 1, echoes: 5, playTime: 500 } }, { run: { seed: 1, echoes: 5, playTime: 500 } }, null],
    ['the end of the run here', { echoes: 30, run: { ...RUN, echoes: 9 } }, { echoes: 39, ended: [1] }, `You lose ${YOURS}. ${ENDED}`],
    ['the end of the run here, and its echoes in upgrades', { echoes: 30, run: { ...RUN, echoes: 9 } }, { echoes: 27, perks: { jobs: 1 }, ended: [1] }, `You lose ${YOURS}. ${ENDED}`],
    ['the end of the run here with fewer echoes', { echoes: 30, run: { ...RUN, echoes: 9 } }, { echoes: 33, ended: [1], run: { seed: 2 } }, `You lose ${YOURS} and 6 echoes in it. ${ENDED}`],
    ['the end of the run here, and fewer echoes than before that', { echoes: 30, run: { ...RUN, echoes: 9 } }, { echoes: 20, ended: [1] }, `You lose ${YOURS}, 9 echoes in it, and 10 echoes to spend. ${ENDED}`],
  ];

  it.each(LOSSES)('says what you lose if the save has %s', async (_, here, there, says) => {
    fill(localStorage, here);
    follow(await sealSave(collectSave(fill(makeStore(), there), false)));
    await until('Open this save?');
    const [first, ...said] = [...document.querySelectorAll('#screen p')];
    expect(first?.textContent).toBe('It replaces everything on this device.');
    expect(said.map(wordsOf)).toEqual(says === null ? [] : [says]);
    expect(said.map((p) => p.className)).toEqual(says === null ? [] : [says.startsWith('You lose') ? 'bad' : '']);
    expect(button('export').textContent).toBe(says?.includes('cannot bring back') ? 'Copy it for another device' : 'Copy what is here first');
    expect([rows()[5]?.[2], rows()[7]?.[2]]).toEqual(here.run ? [formatTime(here.run.playTime ?? 0), String((here.run.echoes ?? 0) + (here.isBossDown ? 500 : 0))] : ['No run', '']);
  });

  it('asks again if another tab has started a run since it said that nothing gets lost', async () => {
    localStorage.clear();
    reload('kill');
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(text()).toContain('nothing gets lost');
    playElsewhere(Object.assign(createGame(77), { cash: 9_999, playTime: 3_600, echoes: 8 }));
    const before = stored();
    button('place').click();
    expect(menuTitle()).toBe('Open this save?');
    expect(stored()).toEqual(before);
    expect(text()).toContain('What is on this device has changed. Look again.');
    expect(text()).not.toContain('nothing gets lost');
    expect(text()).toContain('You lose your run (1 h 0 min, 0 m deep) and 8 echoes in it.');
    expect(rows()[5]).toEqual(['Time in the run', '0 h 10 min', '1 h 0 min']);
    expect(document.activeElement).toBe(button('back'));
    button('place').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 21 } });
  });

  it('asks again if the run here went on or its echoes were spent in another tab, and refuses the save if it is the older one now', async () => {
    const code = await sealSave(elsewhere(11, { playTime: 301 }));
    await paste(code);
    await until('Open this save?');
    saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 4 });
    button('place').click();
    expect(text()).toContain('Look again');
    expect(rows()[1]).toEqual(['Echoes to spend', '90', '4']);
    playElsewhere(Object.assign(createGame(11), { playTime: 400 }));
    const before = stored();
    button('place').click();
    expect(menuTitle()).toBe('Save not opened');
    expect(text()).toContain('going on later, not for going back');
    expect(stored()).toEqual(before);
    expect(holdsSave(localStorage, 'another tab')).toBe(true);
  });

  it('asks again also if the menu was drawn again since then, and leads back to the safe button', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    button('place').focus();
    playElsewhere(Object.assign(createGame(77), { echoes: 8 }));
    const before = stored();
    window.dispatchEvent(new Event('resize'));
    expect(document.activeElement).toBe(button('place'));
    button('place').click();
    expect(stored()).toEqual(before);
    for (let i = 0; i < 2; i++) {
      expect(text()).toContain('What is on this device has changed. Look again.');
      expect(text()).toContain('You lose your run (0 s, 0 m deep), 8 echoes in it');
      expect(document.activeElement).toBe(button('back'));
      window.dispatchEvent(new Event('resize'));
    }
  });

  it('refuses the save after an export if the run here went further in the meantime', async () => {
    await paste(await sealSave(elsewhere(11, { playTime: 301 })));
    await until('Open this save?');
    button('export').click();
    await until('Transfer progress');
    playElsewhere(Object.assign(createGame(11), { playTime: 400 }));
    button('back').click();
    expect(menuTitle()).toBe('Save not opened');
    expect(text()).toContain('going on later, not for going back');
  });

  it('looks at the device again after an export', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    button('export').click();
    await until('Transfer progress');
    playElsewhere(Object.assign(createGame(77), { playTime: 7_200 }));
    button('back').click();
    expect(rows()[5]).toEqual(['Time in the run', '0 h 10 min', '2 h 0 min']);
    button('place').click();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('counts a run that this version cannot read as something, and keeps a copy of it', async () => {
    const newer = '{"version":2,"seed":5}';
    localStorage.setItem('gravelheart.save', newer);
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(text()).not.toContain('nothing gets lost');
    expect(text('.bad')).toBe('This version of the game cannot read the run here. If you replace it, a copy stays in this browser.');
    expect(rows()[5]).toEqual(['Time in the run', '0 h 10 min', 'Not readable']);
    button('export').click();
    await until('Transfer progress');
    expect(text()).toContain('Make a copy of your echoes, upgrades, and achievements for another device or browser.');
    expect(text('.bad')).toBe('This version of the game cannot read the run here. That stays behind.');
    button('back').click();
    button('place').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(localStorage.getItem('gravelheart.save.unreadable')).toBe(newer);
  });

  it('does not offer to export a device with nothing but such a run, or echoes that nobody can read', async () => {
    localStorage.clear();
    localStorage.setItem('gravelheart.save', '{"version":2}');
    localStorage.setItem('gravelheart.profile', '[]');
    reload('kill');
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(text('.bad')).toContain('cannot read the run and the echoes, upgrades, and achievements here');
    expect(rows().map((row) => row[2])).toEqual(['On this device', 'Not readable', '', '', '', 'Not readable', '', '']);
    expect(keys()).toEqual(['back', 'place']);
    expect(text()).not.toMatch(/copy (what|it)/i);
  });

  it('starts at the top, so nobody misses what gets lost', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await paste(await sealSave(elsewhere(21)));
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });
    window.dispatchEvent(new Event('resize')); // A menu that is drawn again stays where the player has scrolled it.
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    for (const [title, isTest] of [['Open this save?', false], ['Open this test save?', true]] as const) {
      follow(await sealSave(elsewhere(21, {}, 5, isTest)));
      await until(title);
      expect(focus, title).toHaveBeenLastCalledWith({ preventScroll: true });
    }
    focus.mockRestore();
  });

  it('does not open over something else that the player went to in the meantime', async () => {
    button('move').click();
    button('continue').click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(menuTitle()).toBeNull();
    tap('Escape');
    button('title').click();
    await paste(await sealSave(elsewhere(21)));
    button('close').click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('waits for a slow file, but only in the menu where you picked it', async () => {
    const code = await sealSave(elsewhere(21));
    for (const leaves of [false, true]) {
      await goToOpen();
      let finish = (_: string): void => {};
      pick('', new Promise((resolve) => { finish = resolve; }));
      window.dispatchEvent(new Event('resize')); // A redraw is no reason to forget the file.
      if (leaves) button('close').click();
      finish(code);
      if (leaves) await new Promise((resolve) => setTimeout(resolve, 100));
      else await until('Open this save?');
      expect(menuTitle()).toBe(leaves ? 'Gravelheart' : 'Open this save?');
      tap('Escape', 2);
    }
  });

  it('waits on if the player picks no file, and shows only its own button for that', async () => {
    await goToOpen();
    expect(text()).toContain('Nothing changes here before you have seen what is in it.');
    expect(picking().hidden).toBe(true);
    const failed = vi.fn();
    window.addEventListener('error', failed);
    picking().dispatchEvent(new Event('change'));
    window.removeEventListener('error', failed);
    expect(failed).not.toHaveBeenCalled();
    expect(menuTitle()).toBe('Load from another device');
  });

  it('says so if the browser cannot read the file', async () => {
    await goToOpen();
    pick('', Promise.reject(new Error('NotReadableError')));
    await until('Save not opened');
    expect(text()).toContain('The browser could not read this file. Choose it again. Nothing on this device has changed.');
    button('back').click();
    expect(menuTitle()).toBe('Load from another device');
  });

  it('lets Up and Down leave the line with the code', async () => {
    await goToOpen();
    const at = (element: Element, top: number): void => { element.getBoundingClientRect = () => new DOMRect(0, top, 300, 40); };
    at(button('pick'), 0);
    at(field(), 60);
    at(button('paste'), 120);
    field().focus();
    tap('ArrowDown');
    expect(document.activeElement).toBe(button('paste'));
    tap('ArrowUp');
    expect(document.activeElement).toBe(field());
    tap('ArrowUp');
    expect(document.activeElement).toBe(button('pick'));
  });

  const WRONG: readonly [name: string, make: () => Promise<string>, says: string][] = [
    ['changed', async () => (await sealSave(elsewhere(21))).replace(/.(?=.{60}$)/, (letter) => (letter === 'a' ? 'b' : 'a')), 'damaged, cut off, or changed'],
    ['cut off', async () => (await sealSave(elsewhere(21))).slice(0, 4_000), 'damaged, cut off, or changed'],
    ['signed, but with a run that is no JSON', () => seal({ isTest: true, run: 'no JSON' }), 'damaged, cut off, or changed'],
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
    expect(menuTitle()).toBe('Load from another device');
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

  it('never opens a run again after it ended here', async () => {
    button('continue').click();
    play(0.1);
    tap('Escape');
    button('move').click();
    await until('Transfer progress');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    tap('Escape');
    tap('Escape');
    wreck(currentGame(), 'scuttle');
    play(3);
    expect(menuTitle()).toBe('Run over');
    button('title').click();
    const before = stored();
    await paste(copied.mock.calls[0]?.[0] ?? '');
    await until('Save not opened');
    expect(text()).toContain('The run in this save has already ended. A run ends once. Nothing on this device has changed.');
    expect(stored()).toEqual(before);
    expect(hasSave(localStorage)).toBe(false);
  });

  it('does not take a run back in time after a new game', async () => {
    const old = await sealSave(collectSave(localStorage, false));
    button('continue').click();
    play(2);
    tap('Escape');
    button('title').click();
    newGame();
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

  it('does not say that nothing has changed if the browser also refuses to put back what was here', async () => {
    await paste(await sealSave(elsewhere(21)));
    await until('Open this save?');
    const real = Storage.prototype.setItem;
    let writes = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (writes++ > 0) throw new Error('full');
      real.call(this, key, value);
    });
    button('place').click();
    vi.restoreAllMocks();
    expect(menuTitle()).toBe('Only partly stored');
    expect(text()).toBe('The browser stored only a part of this save, and then refused to put back what was here. Check that this site may keep data, then open the save again.Back');
    button('back').click();
    // The same save opens now, and puts everything in order.
    follow(await sealSave(elsewhere(21)));
    await until('Open this save?');
    button('place').click();
    expect(loadProfile(localStorage).echoes).toBe(90);
  });

  it('works with the keyboard alone, and lets you type every letter', async () => {
    await goToOpen();
    expect(field().labels?.[0]?.textContent).toBe('Code or link');
    expect(document.querySelector('#screen input[type="file"]')?.getAttribute('aria-label')).toBe('Save file');
    field().focus();
    // These close a menu or go to another button elsewhere.
    for (const code of ['KeyE', 'KeyP', 'ArrowLeft', 'ArrowRight', 'Space']) {
      down(code);
      expect(menuTitle(), code).toBe('Load from another device');
      expect(document.activeElement, code).toBe(field());
      up(code);
    }
    field().value = 'half a code';
    window.dispatchEvent(new Event('resize')); // The keyboard of a phone does this.
    expect(field().value).toBe('half a code');
    expect(document.activeElement).toBe(field());
    field().value = await sealSave(elsewhere(21));
    const submit = new Event('submit', { cancelable: true });
    field().form?.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true); // Or the page would load again.
    await until('Open this save?');
    tap('Escape');
    expect(menuTitle()).toBe('Load from another device');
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
  it('asks once on a device with nothing on it, for either answer, and leaves nothing to go back to', async () => {
    const save = collectSave(localStorage, false);
    const link = await makeLink();
    localStorage.clear();
    reload('kill');
    const { length } = window.history;
    for (const answer of ['back', 'place']) {
      openLink(link);
      await until('Open this save?');
      expect(text()).toContain('There is nothing on this device yet, so nothing gets lost.');
      expect([hasSave(localStorage), localStorage.getItem('gravelheart.profile')]).toEqual([false, null]);
      button(answer).click();
      expect(menuTitle()).toBe('Gravelheart');
      // The old address would still be there to go back to if this one had come after it.
      expect([window.location.href, window.history.length]).toEqual([`${window.location.origin}/`, length]);
      expect(hasSave(localStorage)).toBe(answer === 'place');
      reload('kill');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(menuTitle()).toBe('Gravelheart');
    }
    expect(collectSave(localStorage, false)).toEqual(save);
  });

  it.each([
    ['ended', () => { wreck(currentGame(), 'scuttle'); play(3); expect(menuTitle()).toBe('Run over'); }, 'The run in this save has already ended. A run ends once.'],
    // A lost rig takes the run back to town, but never its clock. So a copy from before the loss is an old one.
    ['lost its rig', () => { play(2); damageRig(currentGame(), 1_000, 'gas'); play(3); expect(menuTitle()).toBe('Rig lost'); }, 'This device has been further in the same run. A save is for going on later, not for going back.'],
    ['went on', () => { play(2); }, 'This device has been further in the same run. A save is for going on later, not for going back.'],
  ])('does not open an old copy of a run that has %s since', async (_, go, says) => {
    const link = await makeLink();
    button('continue').click();
    play(0.1);
    go();
    openLink(link);
    await until('Save not opened');
    const before = stored();
    expect(text()).toContain(`${says} Nothing on this device has changed.`);
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(stored()).toEqual(before);
  });

  it.each([
    ['a bracket and a period', (link: string) => `${link}).`],
    ['what an app adds to every link', (link: string) => `${link}&fbclid=IwAR0abc_-123`],
    ['the = written as %3D', (link: string) => link.replace('#save=', '#save%3D')],
    ['the = written as %3d', (link: string) => link.replace('#save=', '#save%3d')],
  ])('opens with %s, and goes out of the address', async (_, wrap) => {
    openLink(wrap(await makeLink()));
    expect(window.location.href).toBe(`${window.location.origin}/`);
    await until('Open this save?');
    button('back').click();
  });

  it('opens from the field also with what somebody has pasted around it', async () => {
    const link = await makeLink();
    for (const pasted of [`<${link}>`, `[save](${link})`, `${link} Have fun!`, `My save:\n${link}\nSent from my phone`]) {
      await paste(pasted);
      await until('Open this save?');
      tap('Escape', 2);
      expect(menuTitle()).toBe('Gravelheart');
    }
  });

  it('is only a link with the # and the name as they are', async () => {
    const link = await makeLink();
    for (const other of [link.replace('#', '%23'), link.replace('#save=', '#saved='), link.replace('#save=', '#save%3E'), link.replace('#save=', '#')]) {
      openLink(other);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(menuTitle()).toBe('Gravelheart');
      expect(window.location.href).toBe(other);
    }
  });

  it.each([
    ['cut off early', (link: string) => link.slice(0, 2_000)],
    ['cut off before a bracket', (link: string) => `${link.slice(0, -5)})`],
    ['signed with one other letter', (link: string) => link.slice(0, -1) + (link.endsWith('A') ? 'B' : 'A')],
    ['cut off in its signature', (link: string) => link.slice(0, -1)],
    ['changed', (link: string) => link.replace(/.(?=.{60}$)/, (letter) => (letter === 'a' ? 'b' : 'a'))],
  ])('says so if it is %s, goes out of the address, and changes nothing', async (_, spoil) => {
    const link = await makeLink();
    const before = stored();
    openLink(spoil(link));
    await until('Save not opened');
    expect(text()).toContain('This save is damaged, cut off, or changed. Only a whole save that the game has made itself opens. Nothing on this device has changed.');
    expect(window.location.href).toBe(`${window.location.origin}/`);
    button('back').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(stored()).toEqual(before);
  });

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
    Object.assign(currentGame(), { cash: 4_242, echoes: 6 });
    follow(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(rowOf('Echoes in the run')).toBe('Echoes in the run06');
    play(3);
    expect(menuTitle()).toBe('Open this save?');
    button('back').click();
    button('continue').click();
    expect(currentGame().cash).toBe(4_242);
  });

  const rowOf = (label: string): string => [...document.querySelectorAll('#screen tr')].map((row) => row.textContent ?? '').find((row) => row.startsWith(label)) ?? '';

  it('keeps a run that the browser refused to store until a save takes its place', async () => {
    button('continue').click();
    play(0.1);
    refuse();
    currentGame().cash = 50_000;
    const code = await sealSave(elsewhere(21));
    const isKept = (): void => {
      expect(menuTitle()).toBe('Paused');
      expect(currentGame().cash).toBe(50_000);
    };
    for (const key of ['keep', 'close']) {
      follow(code);
      expect(menuTitle()).toBe('Your run is not stored');
      expect(text('.bad')).toContain('you lose everything since your run was last stored. You can still copy it with Transfer progress in the pause menu.');
      expect(window.location.href).not.toContain('save');
      expect(document.activeElement).toBe(button('keep'));
      button(key).click();
      isKept();
    }
    follow('GH1.broken');
    button('look').click();
    await until('Save not opened');
    button('back').click();
    isKept();
    follow(code);
    button('look').click();
    await until('Open this save?');
    button('back').click();
    isKept();
    follow(code);
    button('look').click();
    await until('Open this save?');
    button('place').click();
    expect(menuTitle()).toBe('Save not opened');
    button('back').click();
    isKept();
    follow(code);
    button('look').click();
    await until('Open this save?');
    vi.restoreAllMocks();
    button('place').click();
    expect(menuTitle()).toBe('Gravelheart');
    window.dispatchEvent(new Event('pagehide')); // The old run must not come back over the save.
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 21, cash: 5_000 });
  });

  /** Plays on in the run of this device while the browser stores nothing, then follows a link up to the question. */
  async function askUnstored(save: Save, change: Partial<Game> = {}): Promise<void> {
    button('continue').click();
    play(0.1);
    refuse();
    Object.assign(currentGame(), { cash: 50_000, playTime: 9_000, deepestRow: 98, echoes: 40 }, change);
    follow(await sealSave(save));
    button('look').click();
    await vi.waitFor(() => { expect(menuTitle()).not.toBe('Your run is not stored'); });
  }

  it('asks about the run on the screen, and not about the older one that is stored, and exports that', async () => {
    await askUnstored(elsewhere(21));
    expect(menuTitle()).toBe('Open this save?');
    expect(text('.bad')).toMatch(/^You lose your run \(2 h 30 min, 490 m deep\), 40 echoes in it, and . achievements\. To keep that, copy/);
    expect([rowOf('Time'), rowOf('Echoes in')]).toEqual(['Time in the run0 h 10 min2 h 30 min', 'Echoes in the run040']);
    button('export').click();
    await until('Transfer progress');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    button('back').click();
    expect(menuTitle()).toBe('Open this save?');
    vi.restoreAllMocks();
    button('place').click();
    follow(copied.mock.calls[0]?.[0] ?? '');
    await until('Open this save?');
    button('place').click();
    button('continue').click();
    expect(currentGame()).toMatchObject({ seed: 11, cash: 50_000, playTime: 9_000, echoes: 40 });
  });

  it.each([['nothing', null], ['a run that nobody can read', '{"version":2}']])('never says that nothing gets lost while a run is on the screen and the browser has only %s', async (_, had) => {
    localStorage.clear();
    if (had) localStorage.setItem('gravelheart.save', had);
    reload('kill');
    refuse();
    newGame();
    if (had) button('replace').click();
    play(0.1);
    follow(await sealSave(elsewhere(21)));
    button('look').click();
    await until('Open this save?');
    expect(text()).toContain('It replaces everything on this device.You lose your run (');
    expect(keys()).toEqual(['back', 'export', 'place']);
  });

  it('does not go back in a run that is further on the screen', async () => {
    await askUnstored(elsewhere(11, { playTime: 8_999 }));
    expect(menuTitle()).toBe('Save not opened');
    expect(text()).toContain('going on later, not for going back');
    button('back').click();
    expect(menuTitle()).toBe('Paused');
  });

  it('does not go back in it later either, once a save has taken its place', async () => {
    await askUnstored(elsewhere(21));
    vi.restoreAllMocks();
    button('place').click();
    follow(await sealSave(elsewhere(11, { playTime: 8_999 })));
    await until('Save not opened');
    expect(text()).toContain('going on later, not for going back');
  });

  it('does not bring a run back that ended on the screen, and pays for it once', async () => {
    await askUnstored(elsewhere(21));
    button('back').click();
    button('resume').click();
    wreck(currentGame(), 'scuttle');
    play(0.1);
    follow(await sealSave(elsewhere(21)));
    button('look').click();
    await until('Open this save?');
    button('export').click();
    await until('Transfer progress');
    button('copy').click();
    await vi.waitFor(() => { expect(copied).toHaveBeenCalled(); });
    button('back').click();
    vi.restoreAllMocks();
    button('place').click();
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 90, endedSeeds: [11] });
    follow(await sealSave(elsewhere(11, { playTime: 9_001 })));
    await until('Save not opened');
    expect(text()).toContain('already ended');
    button('back').click();
    follow(copied.mock.calls[0]?.[0] ?? '');
    await until('Open this save?');
    button('place').click();
    play(8);
    expect(menuTitle()).toBe('Gravelheart');
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 34 + 40, endedSeeds: [11] });
  });

  describe('after a new game that the browser did not store in the place of the run', () => {
    const older = (): Promise<string> => sealSave(elsewhere(11, { playTime: 299 }));
    const isRefused = async (): Promise<void> => {
      await until('Save not opened');
      expect(text()).toContain('going on later, not for going back');
    };

    beforeEach(() => {
      refuse();
      newGame();
      button('replace').click();
      play(0.1);
      expect(currentGame().seed).not.toBe(11);
      expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 11 } });
    });

    it('does not go back in the stored run', async () => {
      follow(await older());
      button('look').click();
      await isRefused();
    });

    it('does not go back in it later either, once a save has taken its place', async () => {
      follow(await sealSave(elsewhere(21)));
      button('look').click();
      await until('Open this save?');
      vi.restoreAllMocks();
      button('place').click();
      expect(menuTitle()).toBe('Gravelheart');
      follow(await older());
      await isRefused();
    });

    it.each([['by itself', () => play(1.5)], ['in the pause menu', () => tap('Escape')]])('does not go back in it later either, once the browser has stored the new game %s', async (_, store) => {
      vi.restoreAllMocks();
      store();
      expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: currentGame().seed } });
      follow(await older());
      await isRefused();
    });
  });

  it('asks again if another tab takes the run on the screen before the answer', async () => {
    await askUnstored(elsewhere(21));
    vi.restoreAllMocks();
    playElsewhere(Object.assign(createGame(77), { playTime: 3_600 }));
    button('place').click();
    expect(text()).toContain('What is on this device has changed. Look again.');
    expect(text()).toContain('You lose your run (1 h 0 min, 0 m deep)');
  });

  it('forgets a run that the player has quit without storing it', async () => {
    await askUnstored(elsewhere(21));
    button('back').click();
    button('title').click();
    expect(menuTitle()).toBe('Gravelheart');
    follow(await sealSave(elsewhere(21)));
    await until('Open this save?');
    expect(text()).not.toContain('2 h 30 min');
  });

  it('does not drop the end of a run either, but one that is stored needs no question', async () => {
    const code = await sealSave(elsewhere(21));
    button('continue').click();
    play(0.1);
    currentGame().echoes = 7;
    wreck(currentGame(), 'scuttle');
    refuse();
    play(0.1);
    follow(code);
    expect(menuTitle()).toBe('Your run is not stored');
    expect(text()).not.toContain('pause menu');
    play(5); // The end of the run waits for the answer.
    expect(menuTitle()).toBe('Your run is not stored');
    button('look').click();
    await until('Open this save?');
    expect(rowOf('Echoes to')).toBe('Echoes to spend9041');
    expect(rowOf('Time')).toMatch(/No run$/);
    button('back').click();
    expect(menuTitle()).toBe('Echoes not stored');
    // It must not come twice.
    const menu = document.querySelector('#screen .menu');
    play(5);
    expect(document.querySelector('#screen .menu')).toBe(menu);
    vi.restoreAllMocks();
    button('retry').click();
    expect(menuTitle()).toBe('Run over');
    expect(loadProfile(localStorage).echoes).toBe(34 + 7);
    follow(code);
    await until('Open this save?');
  });

  it('asks nothing while the rig falls apart, because the run is stored in town already, unless the browser refused that', async () => {
    const code = await sealSave(elsewhere(21));
    const lose = (): void => {
      button('continue').click();
      currentGame().rig.grounded = false;
      play(0.1);
      wreck(currentGame(), 'gas');
    };
    lose();
    play(0.1);
    follow(code);
    await until('Open this save?');
    expect(rowOf('Time')).not.toMatch(/No run$/);
    button('back').click();
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 11, status: { kind: 'active' } } });
    lose();
    refuse();
    play(0.1);
    follow(code);
    expect(menuTitle()).toBe('Your run is not stored');
    button('look').click();
    await until('Open this save?');
    expect(rowOf('Time')).not.toMatch(/No run$/); // The run goes on, and this knows it.
    button('back').click();
    expect(menuTitle()).toBe('Rig lost');
    vi.restoreAllMocks();
    button('continue').click();
    play(1.1);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 11, status: { kind: 'active' } } });
  });

  it('leaves the story of a win to come in a run that goes on', async () => {
    begin(oldWin(createGame(11)));
    play(0.1);
    refuse();
    follow(await sealSave(elsewhere(21)));
    button('keep').click();
    button('resume').click();
    play(7);
    expect(menuTitle()).toBe('Under the crystal');
  });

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

describe('a move that a boss has brought', () => {
  const CARRIERS: readonly [name: string, make: () => Save][] = [
    ['the profile in the save knows of the win', () => elsewhere(21)],
    ['only the run knows of it', () => { const store = makeStore(); saveGame(store, createGame(21, undefined, 1)); return collectSave(store, false); }],
  ];

  it.each(CARRIERS)('comes to a device without a win, if %s', async (_, make) => {
    button('continue').click();
    expect(currentGame().bossesBeaten).toBe(0);
    follow(await sealSave(make()));
    await until('Open this save?');
    button('place').click();
    button('continue').click();
    const g = currentGame();
    expect(g).toMatchObject({ seed: 21, bossesBeaten: 1 });
    for (let y = 40; y < 70; y++) setCell(g.world, 10, y, CELL.empty);
    putInCell(g, 10, 40);
    play(0.1);
    down('ArrowDown');
    playUntil(() => g.rig.slamming);
    up('ArrowDown');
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
    wreck(currentGame(), 'scuttle');
    play(3);
    expect(menuTitle()).toBe('Run over');
    expect(placeSave(other, await send(localStorage), 'other')).toBeNull();
    expect(hasSave(other)).toBe(false);
  });

  it('keep what the question promises, whatever they have been through', { timeout: 120_000 }, async () => {
    const random = makeRng(9);
    const pickOne = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
    const other = makeStore();
    let seed = 100;
    const live = (store: SaveStore): Game | null => {
      dropEndedSave(store);
      const result = loadGame(store);
      return result.kind === 'loaded' ? result.game : null;
    };
    /** Everything in echoes: the ones to spend, the ones of the run, and what the upgrades cost. */
    const worth = (store: SaveStore): number => {
      const { echoes, perks } = loadProfile(store);
      const run = live(store);
      return echoes + PERK_IDS.flatMap((id) => PERKS[id].levels.slice(0, perks[id])).reduce((sum, { price }) => sum + price, 0) + (run ? keptEchoes(run) : 0);
    };

    /** A few things that happen on one device. */
    function spendTime(store: SaveStore): void {
      let run = live(store);
      for (const what of Array.from({ length: 3 }, () => pickOne(['play', 'play', 'play', 'end', 'buy', 'new']))) {
        if (!run || what === 'new') {
          leaveRun(store);
          run = createGame(seed++);
        } else if (what === 'play') {
          run.playTime += 60 * random();
          run.echoes += pickOne([0, 3, 12]);
        } else if (what === 'end') {
          run.status = { kind: 'wrecked', cause: 'gas' };
          cashIn(store, run);
          run = null;
        } else {
          buyPerk(store, pickOne(PERK_IDS));
        }
        if (run) saveGame(store, run);
      }
    }

    const said = { keeps: 0, cannot: 0, nothing: 0 };
    for (let i = 0; i < 40; i++) {
      for (const store of [localStorage, other]) if (random() < 0.6) spendTime(store);
      if (random() < 0.3) { placeSave(other, collectSave(localStorage, false), 'other'); continue; }
      follow(await sealSave(collectSave(other, false)));
      await vi.waitFor(() => { expect(menuTitle()).not.toBe('Gravelheart'); });
      if (menuTitle() === 'Save not opened') { button('back').click(); continue; }
      const words = text();
      const [mine, had] = [collectSave(localStorage, false), worth(localStorage)];
      button('place').click();
      expect(menuTitle()).toBe('Gravelheart');
      if (!/You lose[^.]* (echo|upgrade)/.test(words)) expect(worth(localStorage), words).toBeGreaterThanOrEqual(had);
      const [was, is] = [live(storeOf(mine)), live(localStorage)];
      expect(words.includes('You lose your run ('), words).toBe(was !== null && was.seed !== is?.seed);
      const cannot = words.includes('a copy cannot bring back');
      said[cannot ? 'cannot' : words.includes('To keep that, copy') ? 'keeps' : 'nothing'] += 1;
      expect(refusalFor(localStorage, mine) !== null, words).toBe(cannot);
      if (random() < 0.7) continue;
      follow(await sealSave(mine));
      await until(cannot ? 'Save not opened' : 'Open this save?');
      button(cannot ? 'back' : 'place').click();
      expect(menuTitle()).toBe('Gravelheart');
      if (!cannot) expect([worth(localStorage), localStorage.getItem('gravelheart.save')]).toEqual([had, mine.run]);
    }
    expect(Math.min(...Object.values(said)), JSON.stringify(said)).toBeGreaterThan(2);
  });
});
