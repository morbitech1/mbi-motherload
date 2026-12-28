import { WORLD } from '../config';
import { PERK_IDS } from '../data/perks';
import { loadProfile } from '../sim/profile';
import { loadGame, type SaveStore } from '../sim/save';
import { canSeal } from '../sim/seal';
import { keptEchoes, type Game } from '../sim/state';
import { collectSave, isEmpty, placeSave, readSave, refusalFor, sealSave, storedIn, storeOf, unreadableIn, type Refusal, type Save, type Unreadable } from '../sim/transfer';
import { formatEchoes, formatInt, formatMeters, formatTime } from '../util';
import { h } from './dom';
import type { MenuView } from './menu';
import { slotFor } from './slot';

export interface TransferHooks {
  /** Whether this page runs on the slot for test saves. */
  readonly isTest: boolean;
  /** Tells this page from the same game in another tab. */
  readonly page: string;
  readonly openMenu: (render: () => MenuView) => void;
  readonly refresh: () => void;
  /** Tells later whether the menu that is open now still is. */
  readonly watchMenu: () => () => boolean;
  /** Goes to the title of the game that a save was put in. */
  readonly arrive: (isTest: boolean) => void;
}

/** More than any save has. A photo that somebody picks by mistake would take long to read. */
const MOST_BYTES = 1_000_000;

const REFUSALS: Readonly<Record<Refusal, string>> = {
  insecure: 'This page came over plain http, and there the browser cannot sign a save or check one. Open the game at an address with https.',
  foreign: 'This is not a save of this game.',
  damaged: 'This save is damaged, cut off, or changed. Only a whole save that the game has made itself opens.',
  newer: 'This save is from a newer version of the game. Reload this page to get that version, then try again.',
  otherWorld: 'This test save is for another version of the game, with other ground.',
  unreadable: 'This version of the game cannot read the run in this save.',
  ended: 'The run in this save has already ended on this device. A run ends once.',
  older: 'This device has been further in the same run. A save is for going on later, not for going back.',
  notStored: 'The browser refused to store it. Check that this site may keep data, then try again.',
  halfStored: 'The browser stored only a part of this save, and then refused to put back what was here. Check that this site may keep data, then open the save again.',
};

/** For what is not about the save, or has changed something here. */
const TITLES: Readonly<Partial<Record<Refusal, string>>> = { insecure: 'Needs an https address', halfStored: 'Only partly stored' };

const UNREADABLE: Readonly<Record<Unreadable, string>> = { run: 'the run', profile: 'the echoes, upgrades, and achievements' };

/** Says what this version cannot read here, and what happens to it. Null if it can read everything. */
const aboutUnreadable = (parts: readonly Unreadable[], then: string): HTMLElement | null =>
  (parts.length === 0 ? null : h('p', { class: 'bad' }, `This version of the game cannot read ${parts.map((part) => UNREADABLE[part]).join(' and ')} here. ${then}`));

function showRefusal(k: TransferHooks, reason: Refusal, back: () => void): void {
  k.openMenu(() => ({
    title: TITLES[reason] ?? 'Save not opened', onClose: back,
    body: [
      h('p', {}, `${REFUSALS[reason]}${reason in TITLES ? '' : ' Nothing on this device has changed.'}`),
      h('button', { class: 'wide primary', key: 'back', onClick: back }, 'Back'),
    ],
  }));
}

function saveFile(name: string, text: string): void {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  Object.assign(h('a'), { href: address, download: name }).click();
  // Some browsers read it only after the click.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

/** One line of text in a menu, with its label. Make it once for each menu, or a redraw would empty it. */
function textLine(label: string, value = ''): { readonly row: HTMLElement; readonly input: HTMLInputElement } {
  const input = Object.assign(h('input', { key: 'code' }), { type: 'text', value, readOnly: value !== '', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'go' });
  return { row: h('label', { class: 'line' }, label, input), input };
}

export interface Leaving {
  /** Which game to export. */
  readonly isTest: boolean;
  /** The run on the screen, if there is one. */
  readonly playing?: Game;
  readonly back: () => void;
}

/**
 * Offers everything in a slot as a file and as a code. With `canOpen` it also leads to the menu that opens a
 * save, and goes there at once if there is nothing to export.
 */
export async function showExport(k: TransferHooks, { isTest, playing, back }: Leaving, canOpen = false): Promise<void> {
  if (!canSeal()) { showRefusal(k, 'insecure', back); return; }
  const isStillThere = k.watchMenu();
  const save = collectSave(slotFor(isTest), isTest, playing);
  // The run on the screen counts, and not the one that is stored.
  const unreadable = unreadableIn(slotFor(isTest)).filter((part) => part !== 'run' || !playing);
  if (canOpen && isEmpty(save)) { showImport(k, back); return; }
  // Before the menu opens, because a browser copies and downloads only right after a click.
  const code = await sealSave(save);
  if (!isStillThere()) return;
  const name = `gravelheart-${isTest ? 'test-' : ''}${new Date().toISOString().slice(0, 10)}.txt`;
  const { row, input } = textLine('Code', code);
  let said = '';
  let byHand = false;
  const download = (): void => {
    saveFile(name, code);
    said = `Look for ${name} in your downloads.`;
    k.refresh();
  };
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      said = 'Copied. On the other device, paste it at Move a save, Open a save.';
    } catch {
      byHand = true;
      said = 'The browser did not copy it. Select the code and copy it yourself.';
    }
    k.refresh();
    if (byHand) input.select();
  };
  k.openMenu(() => ({
    title: 'Move a save', onClose: back,
    body: [
      h('p', { class: 'dim' }, `This takes along your ${save.run === null ? '' : 'run, '}echoes, upgrades, and achievements. They stay here too${isTest ? '. It is a test save on the other device as well.' : ', but a run that ends on a device never opens there again.'}`),
      aboutUnreadable(unreadable, 'That stays behind.'),
      said ? h('p', { class: byHand ? 'bad' : 'good' }, said) : null,
      byHand ? row : null,
      h('button', { class: 'wide primary', key: 'file', onClick: download }, 'Download a file'),
      h('button', { class: 'wide', key: 'copy', onClick: () => void copy() }, h('span', {}, 'Copy a code'), h('span', { class: 'dim' }, `${formatInt(code.length)} characters`)),
      canOpen ? h('button', { class: 'wide', key: 'open', onClick: () => showImport(k, back) }, 'Open a save') : null,
      h('button', { class: 'wide', key: 'back', onClick: back }, 'Back'),
    ],
  }));
}

function showImport(k: TransferHooks, back: () => void): void {
  const { row, input } = textLine('Code or link');
  const again = (): void => showImport(k, back);
  const picker = Object.assign(h('input'), { type: 'file', hidden: true });
  picker.setAttribute('aria-label', 'Save file');
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    if (!file) return;
    if (file.size > MOST_BYTES) showRefusal(k, 'foreign', again);
    else void openSave(k, file.text(), again);
  });
  const form = h('form', {}, row, h('button', { class: 'wide', key: 'paste', onClick: () => void openSave(k, input.value, again) }, 'Open the code'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void openSave(k, input.value, again);
  });
  k.openMenu(() => ({
    title: 'Open a save', onClose: back,
    body: [
      h('p', { class: 'dim' }, 'Nothing changes before you have seen what is in it.'),
      picker,
      h('button', { class: 'wide primary', key: 'pick', onClick: () => picker.click() }, 'Choose a file'),
      form,
    ],
  }));
}

/** Reads a save and shows what is in it. Nothing changes until the player says so. */
export async function openSave(k: TransferHooks, text: string | Promise<string>, back: () => void): Promise<void> {
  const isStillThere = k.watchMenu();
  const result = await readSave(await text);
  if (!isStillThere()) return;
  if (result.kind === 'refused') showRefusal(k, result.reason, back);
  else ask(k, result.save, back);
}

/** `isAgain` is for when another tab has changed what is on this device since the last time. */
function ask(k: TransferHooks, save: Save, back: () => void, isAgain = false): void {
  const store = slotFor(save.isTest);
  const reason = refusalFor(store, save);
  if (reason) { showRefusal(k, reason, back); return; }
  const place = (): void => {
    const problem = placeSave(store, save, k.page);
    if (problem) showRefusal(k, problem, back);
    else k.arrive(save.isTest);
  };
  if (save.isTest) k.openMenu(() => testView(save, place, back));
  else showReplace(k, { save, place, back, isAgain });
}

const testView = (save: Save, place: () => void, back: () => void): MenuView => ({
  title: 'Open this test save?', className: 'compare', startsAtTop: true, onClose: back,
  body: [
    save.note ? h('p', { class: 'note' }, save.note) : null,
    h('p', { class: 'dim' }, 'It never touches your own game, and replaces the last test.'),
    contents([['In this test', storeOf(save)]]),
    h('button', { class: 'wide primary', key: 'place', onClick: place }, 'Open the test save'),
    h('button', { class: 'wide', key: 'back', onClick: back }, 'Not now'),
  ],
});

interface Question {
  readonly save: Save;
  readonly place: () => void;
  readonly back: () => void;
  readonly isAgain: boolean;
}

function showReplace(k: TransferHooks, { save, place, back, isAgain }: Question): void {
  const store = slotFor(false);
  /** What was on this device when the menu last told about it. */
  let shown: string | null = null;
  const replace = (): void => {
    if (storedIn(store) === shown) place();
    else ask(k, save, back, true);
  };
  k.openMenu(() => {
    const hasExport = !isEmpty(collectSave(store, false));
    shown = storedIn(store);
    const hasNothing = shown === null;
    return {
      title: 'Open this save?', className: 'compare', startsAtTop: true, onClose: back,
      body: [
        isAgain ? h('p', { class: 'bad' }, 'Another tab has changed what is on this device. Look again.') : null,
        h('p', {}, hasNothing ? 'There is nothing on this device yet, so nothing gets lost.' : 'It replaces everything on this device.'),
        aboutUnreadable(unreadableIn(store), 'An export leaves that out. If you replace it, a copy stays in this browser.'),
        aboutRun(store, storeOf(save)),
        contents([['In this save', storeOf(save)], ...(hasNothing ? [] : [['On this device', store] as const])]),
        hasNothing ? null : h('button', { class: 'wide primary', key: 'back', onClick: back }, 'Keep what is here'),
        hasExport ? h('button', { class: 'wide', key: 'export', onClick: () => void showExport(k, { isTest: false, back: () => ask(k, save, back) }) }, 'Export what is here first') : null,
        h('button', { class: hasNothing ? 'wide primary' : 'wide', key: 'place', onClick: replace }, hasNothing ? 'Open the save' : 'Replace it'),
        hasNothing ? h('button', { class: 'wide', key: 'back', onClick: back }, 'Not now') : null,
      ],
    };
  });
}

/** What happens to the run here when a save takes its place. Null if the menu says enough about it. */
function aboutRun(here: SaveStore, there: SaveStore): HTMLElement | null {
  const [run, other] = [loadGame(here), loadGame(there)];
  if (run.kind !== 'loaded') return null;
  const { seed } = run.game;
  if (loadProfile(there).endedSeeds.includes(seed)) return h('p', {}, 'The run here has ended on another device, so it ends here too.');
  const same = other.kind === 'loaded' && other.game.seed === seed ? other.game : null;
  const lost = keptEchoes(run.game) - (same ? keptEchoes(same) : 0);
  if (lost > 0) return h('p', { class: 'bad' }, `You lose ${formatEchoes(lost)} of the run here. To keep ${lost === 1 ? 'it' : 'them'}, export what is here first.`);
  return same && h('p', {}, 'Both are the same run.');
}

const CONTENTS = ['Echoes to spend', 'Upgrade levels', 'Achievements', 'Bosses beaten', 'Time in the run', 'Depth of the run', 'Echoes in the run'];

/** What is in each of these, side by side. */
function contents(sides: readonly (readonly [name: string, store: SaveStore])[]): HTMLElement {
  const columns = sides.map(([, store]) => {
    const { echoes, perks, achievements, bossesBeaten } = loadProfile(store);
    const run = loadGame(store);
    return [
      ...(unreadableIn(store).includes('profile') ? ['Not readable', '', '', '']
        : [echoes, PERK_IDS.reduce((sum, id) => sum + perks[id], 0), Object.keys(achievements).length, bossesBeaten].map(formatInt)),
      ...(run.kind === 'loaded' ? [formatTime(run.game.playTime), formatMeters(run.game.deepestRow * WORLD.metersPerRow), formatInt(run.game.echoes)]
        : [run.kind === 'broken' ? 'Not readable' : 'No run', '', '']),
    ];
  });
  const row = (label: string, cells: readonly string[], tag: 'th' | 'td' = 'td'): HTMLElement => h('tr', {}, h('th', {}, label), ...cells.map((cell) => h(tag, {}, cell)));
  return h('table', { class: 'contents' },
    row('', sides.map(([name]) => name), 'th'),
    ...CONTENTS.map((label, i) => row(label, columns.map((column) => column[i] ?? ''))));
}
