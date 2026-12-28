import { WORLD } from '../config';
import { loadProfile } from '../sim/profile';
import { loadGame, type SaveStore } from '../sim/save';
import { canSeal } from '../sim/seal';
import { collectSave, isEmpty, placeSave, readSave, refusalFor, sealSave, storeOf, type Refusal, type Save } from '../sim/transfer';
import type { Game } from '../sim/state';
import { formatCash, formatInt, formatMeters } from '../util';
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
};

function showRefusal(k: TransferHooks, reason: Refusal, back: () => void): void {
  k.openMenu(() => ({
    title: reason === 'insecure' ? 'Needs an https address' : 'Save not opened', onClose: back,
    body: [
      h('p', {}, `${REFUSALS[reason]}${reason === 'insecure' ? '' : ' Nothing on this device has changed.'}`),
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
  const save = collectSave(slotFor(isTest), isTest, playing);
  if (canOpen && isEmpty(save)) { showImport(k, back); return; }
  // Before the menu opens, because a browser copies and downloads only right after a click.
  const code = await sealSave(save);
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
      h('p', { class: 'dim' }, `This takes along your ${save.run === null ? '' : 'run, '}echoes, upgrades, and achievements. They stay here too, but a run that ends on a device never opens there again.`),
      said ? h('p', { class: byHand ? 'bad' : 'good' }, said) : null,
      byHand ? row : null,
      h('button', { class: 'wide primary', key: 'file', onClick: download }, 'Download a file'),
      h('button', { class: 'wide', key: 'copy', onClick: () => void copy() }, h('span', {}, 'Copy a code'), h('span', { class: 'dim' }, `${formatInt(code.length)} letters`)),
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
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    if (!file) return;
    if (file.size > MOST_BYTES) showRefusal(k, 'foreign', again);
    else void openSave(k, await file.text(), again);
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
export async function openSave(k: TransferHooks, text: string, back: () => void): Promise<void> {
  const result = await readSave(text);
  if (result.kind === 'refused') { showRefusal(k, result.reason, back); return; }
  const { save } = result;
  const store = slotFor(save.isTest);
  const reason = refusalFor(store, save);
  if (reason) { showRefusal(k, reason, back); return; }
  const place = (): void => {
    const problem = placeSave(store, save, k.page);
    if (problem) showRefusal(k, problem, back);
    else k.arrive(save.isTest);
  };
  if (save.isTest) k.openMenu(() => testView(save, place, back));
  else showReplace(k, save, place, back);
}

const testView = (save: Save, place: () => void, back: () => void): MenuView => ({
  title: 'Open this test save?', onClose: back,
  body: [
    save.note ? h('p', {}, save.note) : null,
    h('p', { class: 'dim' }, 'A test runs next to your own game and never touches it. The last test makes room for this one.'),
    contents([['In this test', storeOf(save)]]),
    h('button', { class: 'wide primary', key: 'place', onClick: place }, 'Open the test save'),
    h('button', { class: 'wide', key: 'back', onClick: back }, 'Not now'),
  ],
});

function showReplace(k: TransferHooks, save: Save, place: () => void, back: () => void): void {
  const store = slotFor(false);
  const hasNothing = isEmpty(collectSave(store, false));
  const again = (): void => showReplace(k, save, place, back);
  k.openMenu(() => ({
    title: 'Open this save?', onClose: back,
    body: [
      h('p', {}, hasNothing ? 'There is nothing on this device yet, so nothing gets lost.'
        : 'It replaces everything on this device: the run, the echoes, the upgrades, and the achievements.'),
      contents([['In this save', storeOf(save)], ...(hasNothing ? [] : [['On this device', store] as const])]),
      hasNothing ? null : h('button', { class: 'wide primary', key: 'back', onClick: back }, 'Keep what is here'),
      hasNothing ? null : h('button', { class: 'wide', key: 'export', onClick: () => void showExport(k, { isTest: false, back: again }) }, 'Export what is here first'),
      h('button', { class: hasNothing ? 'wide primary' : 'wide', key: 'place', onClick: place }, hasNothing ? 'Open the save' : 'Replace it'),
      hasNothing ? h('button', { class: 'wide', key: 'back', onClick: back }, 'Not now') : null,
    ],
  }));
}

/** What is in each of these, side by side. */
function contents(sides: readonly (readonly [name: string, store: SaveStore])[]): HTMLElement {
  const columns = sides.map(([, store]) => {
    const { echoes, bossesBeaten, runsEnded } = loadProfile(store);
    const run = loadGame(store);
    return [
      formatInt(echoes), formatInt(bossesBeaten), formatInt(runsEnded),
      ...(run.kind === 'loaded' ? [`${formatMeters(run.game.deepestRow * WORLD.metersPerRow)}`, formatCash(run.game.cash)] : ['No run', 'None']),
    ];
  });
  const row = (label: string, cells: readonly string[], tag: 'th' | 'td' = 'td'): HTMLElement => h('tr', {}, h('th', {}, label), ...cells.map((cell) => h(tag, {}, cell)));
  return h('table', { class: 'contents' },
    row('', sides.map(([name]) => name), 'th'),
    ...['Echoes to spend', 'Bosses beaten', 'Runs ended', 'Deepest point of the run', 'Cash of the run'].map((label, i) => row(label, columns.map((column) => column[i] ?? ''))));
}
