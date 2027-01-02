import { BOSS_NAMES, ROUNDS } from '../data/bosses';
import { canSeal, seal } from '../sim/seal';
import { isCommit, issueOf, KIND_NAMES, MOST_TEXT, REPORT_KINDS, toLine, type Report, type ReportKind } from '../sim/report';
import { loadProfile, PROFILE_KEY } from '../sim/profile';
import { collectSave, copyOf, isEmpty, sealSave, unreadableIn, type Save } from '../sim/transfer';
import { formatInt, list } from '../util';
import { h } from './dom';
import type { PracticeChoice } from './practice';
import { slotFor } from './slot';
import { usesTouch } from './touch';
import { deviceOf, type TransferHooks } from './transfer';

export interface EndedRun {
  /** From just before the end. */
  readonly save: Save;
  /** What was stored about the driver right after the end. */
  readonly profile: string | null;
  /** Only the rig was lost, and the run goes on in town. */
  readonly isLost: boolean;
}

export interface FeedbackOrigin {
  /** The menu that the player comes from, and what it said. */
  readonly place: string;
  /** What the player has chosen in practice, or null in the real game. */
  readonly practice: PracticeChoice | null;
  /** Whether the menu shows the end of a run, or the loss of its rig. */
  readonly isEnd: boolean;
  /** The last run that ended on this page, or that lost its rig. */
  readonly ended: EndedRun | null;
  readonly back: () => void;
}

/** Milliseconds to wait for the Worker, when the page asks whether it takes reports, and when it sends one. */
const ASK = 4_000;
const SEND = 15_000;
/** The page counts the characters from here on. */
const NEAR = MOST_TEXT - 200;

interface Draft {
  readonly about: ReportKind | null;
  readonly text: string;
}
const EMPTY: Draft = { about: null, text: '' };
const DRAFT_KEY = 'gravelheart.feedback';
/** What the player has written and not sent. It is also here in case the browser does not store it. */
let draft = EMPTY;

function keepDraft(next: Draft): void {
  draft = next;
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next));
  } catch { /* It is then gone when the page closes. */ }
}

/** A tab keeps it when the page loads again. */
function readDraft(): Draft {
  try {
    const { about, text }: Record<string, unknown> = Object(JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) ?? 'null'));
    return typeof text === 'string' ? { about: REPORT_KINDS.find((kind) => kind === about) ?? null, text } : draft;
  } catch {
    return draft;
  }
}

/** The address of the published game. Only that one has a Worker, so a preview sends its reports there. */
export const homeOf = ({ protocol, host }: Pick<Location, 'protocol' | 'host'>): string => `${protocol}//${host.replace(/^pr-[1-9]\d*[-.]/, '')}`;

/** The status of the answer, or null if none came in time. */
async function ask(milliseconds: number, init: RequestInit): Promise<number | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), milliseconds);
  try {
    return (await fetch(`${homeOf(window.location)}/feedback`, { ...init, signal: stop.signal })).status;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Why a report did not arrive. */
function problemOf(status: number | null): string {
  switch (status) {
    case null: return 'No answer came. Check your connection, then try again, or copy the report and pass it on yourself.';
    case 429: return 'Today\'s reports are full. Try again tomorrow, or copy the report and pass it on yourself.';
    case 502:
    case 503: return 'The game could not pass your report on. Try again in a few minutes, or copy it and pass it on yourself.';
    default: return 'The game could not send this report. Copy it and pass it on yourself.';
  }
}

const noteFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' });

interface Collected {
  /** Everything but the words of the player. */
  readonly facts: Omit<Report, 'about' | 'text'>;
  /** What the player calls the save, or nothing if there is none. */
  readonly saveName: string;
  /** What the player and the people who read the report should know about the run. */
  readonly aboutRun: string;
}

const inPractice = ({ map, strength }: PracticeChoice): string =>
  `Practice ${map === null ? 'with no map chosen' : `against the ${BOSS_NAMES[map]}`}, ${strength === null ? 'no strength chosen' : `strength ${strength + 1} of ${ROUNDS}`}.`;

/**
 * Takes everything as it is when the page opens. Practice has no save, so there it is the one of the real game. If no
 * run waits there, the last one that ended goes along, because it may be what the player writes about. But away from the
 * menu of its end, a driver who has changed since goes first, for example one with a new upgrade.
 */
async function collectReport(k: TransferHooks, { place, practice, isEnd, ended }: FeedbackOrigin): Promise<Collected> {
  const here = practice === null ? deviceOf(k, k.isTest) : copyOf(slotFor(k.isTest));
  const unreadable = unreadableIn(here);
  const now = collectSave(here, true);
  const isOver = isEnd || (now.run === null && !unreadable.includes('run'));
  const isEnded = ended !== null && isOver && (isEnd || here.getItem(PROFILE_KEY) === ended.profile);
  const save = isEnded ? ended.save : now;
  const hasSave = !isEmpty(save) && canSeal();
  const aboutRun = !hasSave || !isOver ? '' : isEnded ? `The save is from just before the ${ended.isLost ? 'rig was lost' : 'last run ended'}.`
    : loadProfile(here).runsEnded > 0 ? 'The last run has ended, and it is not in the save.' : '';
  const where = [
    place,
    practice === null ? '' : inPractice(practice),
    aboutRun,
    unreadable.length === 0 ? '' : `This version cannot read the ${unreadable.join(' and the ')} here.`,
  ].filter(Boolean).join(' ');
  const commit = document.querySelector('meta[name="commit"]')?.getAttribute('content');
  const facts = {
    // A test save, so whoever opens it keeps their own game.
    save: hasSave ? await sealSave({ ...save, note: `Feedback of ${noteFormat.format()}.` }) : null,
    place: toLine(where), commit: isCommit(commit) ? commit : 'local',
    width: window.innerWidth, height: window.innerHeight, ratio: window.devicePixelRatio, usesTouch: usesTouch(), browser: toLine(navigator.userAgent),
  };
  return { facts, aboutRun, saveName: !hasSave ? '' : practice === null ? 'your save' : 'the save of your real game' };
}

/** Opens the page to write to the people who make the game. */
export async function showFeedback(k: TransferHooks, origin: FeedbackOrigin): Promise<void> {
  const { back, practice } = origin;
  const isStillThere = k.watchMenu();
  // Before the page opens, because a browser copies only right after a click.
  const { facts, saveName, aboutRun } = await collectReport(k, origin);
  if (!isStillThere()) return;
  draft = readDraft();
  let canSend = canSeal();
  let step: 'writing' | 'sending' | 'failed' = 'writing';
  let said = '';
  let isGood = false;

  const choices = REPORT_KINDS.map((kind) => ({ kind, button: h('button', { class: 'kind', key: kind, onClick: () => choose(kind) }, KIND_NAMES[kind]) }));
  const field = Object.assign(h('textarea', { key: 'text' }), { value: draft.text });
  const counter = h('p', {});
  const problem = h('p', { class: 'bad' });
  const closed = h('p', { class: 'bad' }, canSend ? 'The game cannot send reports from this address. You can copy the report and pass it on yourself.'
    : 'This page came over plain http, so the game cannot send a report or sign a save for it. You can copy the rest and pass it on yourself.');
  const main = h('button', { class: 'wide primary', key: 'send', onClick: () => void (canSend ? send() : copy()) });
  const other = h('button', { class: 'wide', key: 'copy', onClick: () => void copy() }, 'Copy the report');
  const whole = Object.assign(h('textarea', { key: 'whole' }), { readOnly: true });
  const byHand = Object.assign(h('label', { class: 'line' }, 'Report', whole), { hidden: true });
  const holds = [
    'your text', saveName,
    'the version and web address of the game', practice === null ? 'the menu you came from' : 'the menu you came from and the boss there',
    'the size and resolution of your window', 'whether you use touch or keys', 'which browser and system you have',
  ].filter(Boolean);
  const body = [
    closed, h('div', { class: 'kinds' }, ...choices.map(({ button }) => button)),
    h('label', { class: 'line' }, 'What happened, or what could be better?', field),
    counter, problem, main, other, byHand,
    h('p', { class: 'dim' }, [`The report holds ${list(holds)}.`, aboutRun, 'Your name and your own address are not in it.'].filter(Boolean).join(' ')),
  ];

  /** Changes only what is different, so the field keeps the focus while the player writes. */
  const draw = (): void => {
    const isSending = step === 'sending';
    const length = draft.text.trim().length;
    for (const { kind, button } of choices) {
      button.classList.toggle('on', kind === draft.about);
      button.setAttribute('aria-pressed', String(kind === draft.about));
      button.disabled = isSending;
    }
    field.disabled = isSending;
    counter.hidden = length < NEAR;
    counter.className = length > MOST_TEXT ? 'bad' : 'dim';
    counter.textContent = `${formatInt(length)} of ${formatInt(MOST_TEXT)} characters`;
    problem.hidden = said === '';
    problem.className = isGood ? 'good' : 'bad';
    problem.textContent = said;
    closed.hidden = canSend;
    main.disabled = isSending;
    main.textContent = isSending ? 'Sending' : !canSend ? 'Copy the report' : step === 'failed' ? 'Try again' : 'Send';
    other.hidden = step !== 'failed' || !canSend;
  };
  const say = (text: string, good = false): void => {
    said = text;
    isGood = good;
    draw();
  };
  const change = (next: Partial<Draft>): void => {
    keepDraft({ ...draft, ...next });
    byHand.hidden = true; // It shows what the report was before.
    say('');
  };
  function choose(about: ReportKind): void {
    change({ about });
    // On a phone, this would open the keyboard over half of the page.
    if (!usesTouch()) field.focus();
  }
  /** Null if something is missing, which the page then says. */
  const report = (): Report | null => {
    const { about } = draft;
    const text = draft.text.trim();
    if (about && text !== '' && text.length <= MOST_TEXT) return { ...facts, about, text };
    say(!about ? `Choose ${KIND_NAMES.bug} or ${KIND_NAMES.improvement} first.` : text === '' ? 'Write something first.'
      : `A report takes ${formatInt(MOST_TEXT)} characters. Make your text shorter first.`);
    return null;
  };

  async function send(): Promise<void> {
    const ready = step === 'sending' ? null : report();
    if (!ready) return;
    step = 'sending';
    say('');
    k.refresh(); // There is no way out until the answer is here, or the player could send the same again.
    const isStillHere = k.watchMenu();
    const status = await ask(SEND, { method: 'POST', body: await seal(ready) });
    if (status === 201) keepDraft(EMPTY);
    if (!isStillHere()) return;
    if (status === 201) { showThanks(k, back); return; }
    step = 'failed';
    say(problemOf(status));
    k.refresh();
  }

  async function copy(): Promise<void> {
    const ready = report();
    if (!ready) return;
    const { title, body: words } = issueOf(ready, window.location.origin, homeOf(window.location));
    whole.value = `${title}\n\n${words}`;
    try {
      await navigator.clipboard.writeText(whole.value);
      say('Copied. Paste it into a message to the person who gave you the game.', true);
    } catch {
      byHand.hidden = false;
      say('The browser did not copy it. Select the text in the last field and copy it yourself.');
      whole.select();
    }
  }

  field.addEventListener('input', () => change({ text: field.value }));
  // What the player writes must not steer the rig or press anything. Escape belongs to the keyboard while that puts a letter together.
  field.addEventListener('keydown', (e) => { if (e.code !== 'Escape' || e.isComposing) e.stopPropagation(); });
  k.openMenu(() => {
    draw();
    return { title: 'Send feedback', startsAtTop: true, onClose: step === 'sending' ? undefined : back, body };
  });
  choices.find(({ kind }) => kind === (draft.about ?? 'bug'))?.button.focus({ preventScroll: true });
  if (!canSend) return;
  const status = await ask(ASK, {});
  // Without an answer, the connection may be back when the player has written the text.
  canSend = status === null || status === 204;
  draw();
}

function showThanks(k: TransferHooks, back: () => void): void {
  k.openMenu(() => ({
    title: 'Thank you', onClose: back,
    body: [
      h('p', {}, 'Your report has arrived.'),
      h('button', { class: 'wide primary', key: 'back', onClick: back }, 'Back'),
    ],
  }));
}
