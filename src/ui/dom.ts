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
  readonly onClick?: () => void;
}

export interface Waiting {
  readonly text: string;
  /** The button in the same menu that a press leads to instead. */
  readonly key: string;
}

/** Puts a button in the middle of the view, away from what lies over the edges of a menu, and gives it the focus. */
function goTo(target: HTMLElement | null | undefined): void {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'center' });
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.style) el.setAttribute('style', props.style);
  if (props.title) el.title = props.title;
  if (props.key) el.dataset['key'] = props.key;
  if (props.pressed !== undefined) el.setAttribute('aria-pressed', String(props.pressed));
  if (el instanceof HTMLButtonElement) {
    el.type = 'button';
    el.disabled = props.disabled ?? false;
  }
  if (props.waits) el.setAttribute('aria-disabled', 'true');
  const { onClick, waits } = props;
  if (waits) el.addEventListener('click', () => goTo(el.closest('.menu')?.querySelector<HTMLElement>(`[data-key="${waits.key}"]`)));
  else if (onClick) el.addEventListener('click', onClick);
  el.append(...children.filter((c) => c !== null));
  return el;
}

/** A text with room for each of the others, so nothing below it moves when one of them takes its place. */
export const roomyText = (text: string, others: readonly string[]): HTMLElement =>
  h('div', { class: 'roomy dim' }, h('p', {}, text), ...[...new Set(others)].map((other) => h('p', { class: 'ghost' }, other)));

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
