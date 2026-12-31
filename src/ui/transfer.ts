import { WORLD } from '../config';
import { BOSS_KINDS } from '../data/bosses';
import { PERK_IDS } from '../data/perks';
import { loadProfile } from '../sim/profile';
import { loadGame, type SaveStore } from '../sim/save';
import { canSeal } from '../sim/seal';
import { keptEchoes, type Game } from '../sim/state';
import { collectSave, isEmpty, lossFrom, placeSave, readSave, refusalFor, sealSave, storedIn, storeOf, unreadableIn, withRun, type Loss, type Refusal, type Save, type Unreadable } from '../sim/transfer';
import { formatEchoes, formatInt, formatMeters, formatTime } from '../util';
import { h, roomyText } from './dom';
import type { MenuView } from './menu';
import { linkTo, LONGEST_LINK, slotFor } from './slot';

export interface TransferHooks {
  /** Whether this page runs on the slot for test saves. */
  readonly isTest: boolean;
  /** Tells this page from the same game in another tab. */
  readonly page: string;
  readonly openMenu: (render: () => MenuView) => void;
  readonly refresh: () => void;
  /** Tells later whether the menu that is open now still is. */
  readonly watchMenu: () => () => boolean;
  /** The run on the screen, or null if there is none or another tab has it. The browser may have refused to store it. */
  readonly onScreen: () => Game | null;
  /** Goes to the title of the game that a save was put in. */
  readonly arrive: (isTest: boolean) => void;
}

/** More than any save has. A photo that somebody picks by mistake would take long to read. */
const MOST_BYTES = 1_000_000;

type Problem = Refusal | 'noFile';

const PROBLEMS: Readonly<Record<Problem, string>> = {
  insecure: 'This page came over plain http, and there the browser cannot sign a save or check one. Open the game at an address with https.',
  foreign: 'This is not a save of this game.',
  damaged: 'This save is damaged, cut off, or changed. Only a whole save that the game has made itself opens.',
  newer: 'This save is from a newer version of the game. Reload this page to get that version, then try again.',
  otherWorld: 'This test save is for another version of the game, with other ground.',
  unreadable: 'This version of the game cannot read the run in this save.',
  ended: 'The run in this save has already ended. A run ends once.',
  older: 'This device has been further in the same run. A save is for going on later, not for going back.',
  notStored: 'The browser refused to store it. Check that this site may keep data, then try again.',
  halfStored: 'The browser stored only a part of this save, and then refused to put back what was here. Check that this site may keep data, then open the save again.',
  noFile: 'The browser could not read this file. Choose it again.',
};

/** For what is not about the save, or has changed something here. */
const TITLES: Readonly<Partial<Record<Problem, string>>> = { insecure: 'Needs an https address', halfStored: 'Only partly stored' };

const UNREADABLE: Readonly<Record<Unreadable, string>> = { run: 'the run', profile: 'the echoes, upgrades, and achievements' };

/** For example "a, b, and c". */
export const list = (parts: readonly string[]): string => new Intl.ListFormat('en-US').format(parts);

/** Says what this version cannot read here, and what happens to it. Null if it can read everything. */
const aboutUnreadable = (parts: readonly Unreadable[], then: string): HTMLElement | null =>
  (parts.length === 0 ? null : h('p', { class: 'bad' }, `This version of the game cannot read ${parts.map((part) => UNREADABLE[part]).join(' and ')} here. ${then}`));

function showProblem(k: TransferHooks, problem: Problem, back: () => void): void {
  k.openMenu(() => ({
    title: TITLES[problem] ?? 'Save not opened', onClose: back,
    body: [
      h('p', {}, `${PROBLEMS[problem]}${problem in TITLES ? '' : ' Nothing on this device has changed.'}`),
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

interface TextLine {
  readonly row: HTMLElement;
  readonly input: HTMLInputElement;
}

/** One line of text in a menu, with its label. Make it once for each menu, or a redraw would empty it. */
function textLine(label: string, value = ''): TextLine {
  const input = Object.assign(h('input', { key: 'code' }), { type: 'text', value, readOnly: value !== '', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'go' });
  // A second click on the button that this takes the place of lands in it.
  if (input.readOnly) input.addEventListener('click', () => input.select());
  return { row: h('label', { class: 'line' }, label, input), input };
}

export interface Leaving {
  /** Which game to copy. */
  readonly isTest: boolean;
  readonly back: () => void;
}

/** What the player has in a slot, with the run on the screen if this page plays there. */
export function deviceOf(k: TransferHooks, isTest: boolean): SaveStore {
  const g = isTest === k.isTest ? k.onScreen() : null;
  return g ? withRun(slotFor(isTest), g) : slotFor(isTest);
}

/**
 * Offers everything in a slot as a file, a link, and a code, or goes to the menu that opens a save if there is
 * nothing. With `canOpen` it also has a button for that menu.
 */
export async function showExport(k: TransferHooks, { isTest, back }: Leaving, canOpen = false): Promise<void> {
  if (!canSeal()) { showProblem(k, 'insecure', back); return; }
  const isStillThere = k.watchMenu();
  const here = deviceOf(k, isTest);
  const save = collectSave(here, isTest);
  const unreadable = unreadableIn(here);
  if (isEmpty(save)) { showImport(k, back); return; }
  // Before the menu opens, because a browser copies and downloads only right after a click.
  const code = await sealSave(save);
  if (!isStillThere()) return;
  const name = `gravelheart-${isTest ? 'test-' : ''}${new Date().toISOString().slice(0, 10)}.txt`;
  const parts = [save.run === null ? [] : 'run', save.profile === null ? [] : ['echoes', 'upgrades', 'achievements']].flat();
  const link = linkTo(code);
  const lines = { link: textLine('Link', link), code: textLine('Code', code) };
  /** How the menu begins, and what comes of each button. */
  const texts = {
    start: `Make a copy of your ${list(parts)} for another device or browser. ${isTest ? 'It is a test save on the other device as well.' : 'A run that ends on a device never opens there again.'}`,
    file: `Look for ${name} in your downloads. To load it, select Transfer progress on the title of the other device.`,
    link: 'Copied. Open it on the other device. The game there asks before anything changes. Some chat apps cut long links, so send the file if it does not open.',
    code: 'Copied. On the title of the other device, select Transfer progress, then Load from another device, and paste it.',
    linkByHand: 'The browser did not copy it. The link is selected, so copy it yourself.',
    codeByHand: 'The browser did not copy it. The code is selected, so copy it yourself.',
  } as const;
  let shown: keyof typeof texts = 'start';
  const show = (next: keyof typeof texts): void => {
    shown = next;
    k.refresh();
  };
  const download = (): void => {
    saveFile(name, code);
    show('file');
  };
  const copy = async (what: 'link' | 'code'): Promise<void> => {
    const { input } = lines[what];
    try {
      await navigator.clipboard.writeText(input.value);
    } catch {
      show(`${what}ByHand`);
      input.focus({ preventScroll: true });
      input.select();
      return;
    }
    show(what);
  };
  /** A button that copies. If the browser refuses, the field takes its place, and the hidden button keeps the room. */
  const copyRow = (what: 'link' | 'code', key: string, ...label: readonly HTMLElement[]): HTMLElement => {
    const isByHand = shown === `${what}ByHand`;
    return h('div', { class: 'roomy' },
      h('button', { class: isByHand ? 'wide ghost' : 'wide', key, disabled: isByHand, onClick: () => void copy(what) }, ...label),
      isByHand ? lines[what].row : null);
  };
  k.openMenu(() => ({
    title: 'Transfer progress', onClose: back,
    body: [
      roomyText(texts[shown], Object.values(texts), shown === 'start' ? '' : shown.endsWith('ByHand') ? 'bad' : 'good'),
      aboutUnreadable(unreadable, 'That stays behind.'),
      h('button', { class: 'wide primary', key: 'file', onClick: download }, 'Download a file'),
      link.length <= LONGEST_LINK
        ? copyRow('link', 'link', h('span', {}, 'Copy a link', h('small', {}, 'Whoever has the link can open a copy of your save.')))
        : h('p', { class: 'dim' }, 'Your save is too long for a link. Use the file or the code.'),
      copyRow('code', 'copy', h('span', {}, 'Copy a code'), h('span', { class: 'dim' }, `${formatInt(code.length)} characters`)),
      canOpen ? h('button', { class: 'wide', key: 'open', onClick: () => showImport(k, back) }, 'Load from another device') : null,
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
    if (file.size > MOST_BYTES) showProblem(k, 'foreign', again);
    else void openSave(k, file.text(), again);
  });
  const form = h('form', {}, row, h('button', { class: 'wide', key: 'paste', onClick: () => void openSave(k, input.value, again) }, 'Open the code'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void openSave(k, input.value, again);
  });
  k.openMenu(() => ({
    title: 'Load from another device', onClose: back,
    body: [
      h('p', { class: 'dim' }, 'On the other device or browser, select Transfer progress to get a file, a link, or a code. Nothing changes here before you have seen what is in it.'),
      picker,
      h('button', { class: 'wide primary', key: 'pick', onClick: () => picker.click() }, 'Choose a file'),
      form,
    ],
  }));
}

/** Reads a save and shows what is in it. Nothing changes until the player says so. */
export async function openSave(k: TransferHooks, text: string | Promise<string>, back: () => void): Promise<void> {
  const isStillThere = k.watchMenu();
  const result = await Promise.resolve(text).then(readSave, () => null);
  if (!isStillThere()) return;
  if (result?.kind === 'read') ask(k, result.save, back);
  else showProblem(k, result?.reason ?? 'noFile', back);
}

/** `isAgain` is for when something has changed what is on this device since the last time. */
function ask(k: TransferHooks, save: Save, back: () => void, isAgain = false): void {
  const reason = refusalFor(deviceOf(k, save.isTest), save);
  if (reason) { showProblem(k, reason, back); return; }
  const place = (): void => {
    const problem = placeSave(slotFor(save.isTest), save, k.page, deviceOf(k, save.isTest));
    if (problem) showProblem(k, problem, back);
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
  const here = deviceOf(k, false);
  const mine = collectSave(here, false);
  // A redraw shows the same again. So this is what the player has seen, whatever another tab does.
  const shown = storedIn(here);
  const hasNothing = shown === null;
  /** Why a copy of what is here would not open here again. */
  const fault = refusalFor(storeOf(save), mine);
  const replace = (): void => {
    if (storedIn(deviceOf(k, false)) === shown) place();
    else ask(k, save, back, true);
  };
  const body = [
    isAgain ? h('p', { class: 'bad' }, 'What is on this device has changed. Look again.') : null,
    h('p', {}, hasNothing ? 'There is nothing on this device yet, so nothing gets lost.' : 'It replaces everything on this device.'),
    aboutUnreadable(unreadableIn(here), 'If you replace it, a copy stays in this browser.'),
    aboutLoss(lossFrom(here, save), fault),
    contents([['In this save', storeOf(save)], ...(hasNothing ? [] : [['On this device', here] as const])]),
    hasNothing ? null : h('button', { class: 'wide primary', key: 'back', onClick: back }, 'Keep what is here'),
    isEmpty(mine) ? null : h('button', { class: 'wide', key: 'export', onClick: () => void showExport(k, { isTest: false, back: () => ask(k, save, back) }) },
      fault ? 'Copy it for another device' : 'Copy what is here first'),
    h('button', { class: hasNothing ? 'wide primary' : 'wide', key: 'place', onClick: replace }, hasNothing ? 'Open the save' : 'Replace it'),
    hasNothing ? h('button', { class: 'wide', key: 'back', onClick: back }, 'Not now') : null,
  ];
  k.openMenu(() => ({ title: 'Open this save?', className: 'compare', startsAtTop: true, onClose: back, body }));
}

const depthOf = (g: Game): string => formatMeters(g.deepestRow * WORLD.metersPerRow);

/** What the player loses, and whether a copy can bring it back. Null if there is nothing to say. */
function aboutLoss({ run, runEchoes, echoes, levels, achievements, augments, wins }: Loss, fault: Refusal | null): HTMLElement | null {
  const some = (count: number, one: string): string => (count === 0 ? '' : `${count} ${one}${count === 1 ? '' : 's'}`);
  const lost = [
    run ? `your run (${formatTime(run.playTime)}, ${depthOf(run)} deep)` : '',
    runEchoes ? `${formatEchoes(runEchoes)} ${run ? 'in it' : 'of your run'}` : '',
    echoes ? `${formatEchoes(echoes)} to spend` : '',
    some(levels, 'upgrade level'), some(augments, 'open augment'), some(achievements, 'achievement'), some(wins, 'boss win'),
  ].filter(Boolean);
  const said = [
    lost.length > 0 ? `You lose ${list(lost)}.` : '',
    fault ? `Your run ${fault === 'ended' ? 'has ended' : 'is further on'} in this save, so a copy cannot bring back what is here now.`
      : lost.length > 0 ? 'To keep that, copy what is here first.' : '',
  ].filter(Boolean);
  return said.length === 0 ? null : h('p', { class: lost.length > 0 ? 'bad' : '' }, said.join(' '));
}

const CONTENTS = ['Echoes to spend', 'Upgrade levels', 'Achievements', 'Boss wins', 'Time in the run', 'Depth of the run', 'Echoes in the run'];

/** What is in each of these, side by side. */
function contents(sides: readonly (readonly [name: string, store: SaveStore])[]): HTMLElement {
  const columns = sides.map(([, store]) => {
    const { echoes, perks, achievements, bosses } = loadProfile(store);
    const run = loadGame(store);
    return [
      ...(unreadableIn(store).includes('profile') ? ['Not readable', '', '', '']
        : [echoes, PERK_IDS.reduce((sum, id) => sum + perks[id], 0), Object.keys(achievements).length, BOSS_KINDS.reduce((sum, kind) => sum + bosses[kind].wins, 0)].map(formatInt)),
      ...(run.kind === 'loaded' ? [formatTime(run.game.playTime), depthOf(run.game), formatInt(keptEchoes(run.game))]
        : [run.kind === 'broken' ? 'Not readable' : 'No run', '', '']),
    ];
  });
  const row = (label: string, cells: readonly string[], tag: 'th' | 'td' = 'td'): HTMLElement => h('tr', {}, h('th', {}, label), ...cells.map((cell) => h(tag, {}, cell)));
  return h('table', { class: 'contents' },
    row('', sides.map(([name]) => name), 'th'),
    ...CONTENTS.map((label, i) => row(label, columns.map((column) => column[i] ?? ''))));
}
