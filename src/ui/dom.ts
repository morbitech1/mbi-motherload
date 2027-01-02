type Child = Node | string | null;

interface Props {
  readonly class?: string;
  readonly style?: string;
  readonly title?: string;
  /** Lets a menu put focus back on the same button after it redraws. */
  readonly key?: string;
  readonly disabled?: boolean;
  /** What has to come before this button works. Unlike a disabled one it can have the focus, and it says that then. Put it into `withTip`. */
  readonly waits?: Waiting | null;
  /** For a button that is one of several to choose from: whether it is the chosen one. */
  readonly pressed?: boolean;
  /** Whether a click counts even if it can be the second one of a double-click. Only for what the player came for, and loses little with by accident. */
  readonly always?: boolean;
  /** For a button that opens and closes something: whether that is open. */
  readonly expanded?: boolean;
  readonly onClick?: () => void;
}

export interface Waiting {
  readonly text: string;
  /** A button in each row of choices where one is missing. A press leads to the first instead. */
  readonly keys: readonly string[];
}

const MARK = { outline: '3px solid var(--amber)', outlineOffset: '3px' };

/** Gives the focus to the first of these buttons, and marks their rows for a moment. After a tap, the focus alone does not show. */
function leadTo(menu: Element | null, keys: Waiting['keys']): void {
  const buttons = keys.map((key) => menu?.querySelector<HTMLElement>(`[data-key="${key}"]`));
  buttons[0]?.focus({ preventScroll: true });
  // It scrolls only if the button is out of view or close to the row of buttons at the bottom.
  buttons[0]?.scrollIntoView({ block: 'nearest' });
  for (const button of buttons) button?.closest('.choices')?.animate([MARK, { ...MARK, offset: 0.7 }, { ...MARK, outlineColor: 'transparent' }], 1500);
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.style) el.setAttribute('style', props.style);
  if (props.title) el.title = props.title;
  if (props.key) el.dataset['key'] = props.key;
  if (props.always) el.dataset['always'] = '';
  if (props.pressed !== undefined) el.setAttribute('aria-pressed', String(props.pressed));
  if (props.expanded !== undefined) el.setAttribute('aria-expanded', String(props.expanded));
  if (el instanceof HTMLButtonElement) {
    el.type = 'button';
    el.disabled = props.disabled ?? false;
  }
  if (props.waits) el.setAttribute('aria-disabled', 'true');
  const { onClick, waits } = props;
  if (waits) el.addEventListener('click', () => leadTo(el.closest('.menu'), waits.keys));
  else if (onClick) el.addEventListener('click', onClick);
  el.append(...children.filter((c) => c !== null));
  return el;
}

/**
 * A text with room for each of the others, so nothing below it moves when one of them takes its place. Put it into
 * something `roomy`. `look` is a class for the text.
 */
export const withRoom = (tag: 'p' | 'span', text: string, others: readonly string[], look = ''): readonly HTMLElement[] =>
  [h(tag, { class: look }, text), ...[...new Set(others)].map((other) => h(tag, { class: 'ghost' }, other))];

export const roomyText = (text: string, others: readonly string[], look = ''): HTMLElement => h('div', { class: 'roomy dim' }, ...withRoom('p', text, others, look));

/** A button that shows what it waits for, while the pointer or the focus is on it. */
export function withTip(props: Props & { readonly key: string }, text: string): HTMLElement {
  const button = h('button', props, text);
  if (!props.waits) return h('div', { class: 'with-tip' }, button);
  const tip = h('span', { class: 'tip' }, props.waits.text);
  tip.id = `${props.key}-tip`;
  tip.setAttribute('role', 'tooltip');
  button.setAttribute('aria-describedby', tip.id);
  return h('div', { class: 'with-tip' }, button, tip);
}

/** Whether this is a field that the player can write in. */
export const isField = (target: EventTarget | null): boolean => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

export function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el;
}

/** For buttons over the game. They give up the focus, or Space and Enter would press them again. */
export function onPress(button: HTMLButtonElement, act: () => void): void {
  button.addEventListener('click', () => {
    button.blur();
    act();
  });
}
