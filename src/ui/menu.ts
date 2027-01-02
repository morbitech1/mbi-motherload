import { byId, h } from './dom';
import { usesTouch } from './touch';

export interface MenuView {
  readonly title: string;
  readonly className?: string;
  readonly body: (Node | null)[];
  /** Starts at the top, also if that leaves the main button out of view. For text that the player has to see first. */
  readonly startsAtTop?: boolean;
  /** The key of the button that has the focus first. Without it, that is the main button. */
  readonly startsOn?: string;
  /** Runs on Escape. Leave it out for menus the player has to answer. */
  readonly onClose?: () => void;
}

/** Keys that press the focused button again and again while they stay down. */
const PRESS: ReadonlySet<string> = new Set(['Enter', 'NumpadEnter']);
/** Room for the frame around a button with the focus, in pixels. */
const FRAME = 6;

/** Keys that a menu still answers while the player types in it. */
const LEAVES_TEXT: ReadonlySet<string> = new Set(['Escape', 'ArrowUp', 'ArrowDown']);
type Control = HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement;

/** Most milliseconds between the two clicks of a double-click. This is what Windows uses. */
const DOUBLE_CLICK = 500;
/** How far apart its two clicks can be, in pixels. A finger is less exact than a mouse. */
const SAME_SPOT = 30;

/** One menu at a time, drawn over the game. Arrow keys move between buttons. */
export class MenuHost {
  private readonly root = byId('screen');
  private render: (() => MenuView) | null = null;
  private view: MenuView | null = null;
  /** Keys that went down since the menu opened. */
  private readonly fresh = new Set<string>();
  private pressedAt = -Infinity;
  private spot: { readonly x: number; readonly y: number; readonly key: string | undefined } = { x: 0, y: 0, key: undefined };
  /** Where something else has come under the pointer since the last click. A new page is new everywhere, unless whoever opens it says 'here'. */
  private isNew: false | 'here' | 'everywhere' = false;
  /** Where the player was in each menu since the last `open`, by title. A question and its way back change nothing there. */
  private readonly places = new Map<string, { readonly key: string | undefined; readonly scroll: number }>();

  constructor() {
    // The page starts listening before any button does.
    window.addEventListener('click', (e) => {
      if (e.detail === 0) return; // A key pressed the button.
      const button = e.target instanceof Element ? e.target.closest('button') : null;
      const spot = { x: e.clientX, y: e.clientY, key: button?.dataset['key'] };
      // With 'here', a quick click somewhere else is one that the player means. The same button is never somewhere else.
      const isSameButton = spot.key !== undefined && spot.key === this.spot.key;
      const isElsewhere = this.isNew === 'here' && !isSameButton && Math.hypot(spot.x - this.spot.x, spot.y - this.spot.y) > SAME_SPOT;
      if (!this.isSecondClick() || isElsewhere || button?.dataset['always'] !== undefined) {
        this.pressedAt = performance.now();
        this.spot = spot;
        this.isNew = false;
        return;
      }
      e.stopPropagation();
      // The click has moved the focus to its button, and Enter would press that one next.
      this.startButton()?.focus({ preventScroll: true });
    }, { capture: true });
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  get isOpen(): boolean { return this.render !== null; }

  /** Whether a click now is the second one of a double-click whose first one changed the screen. It must not press anything but a button with `always`. */
  isSecondClick(): boolean {
    return this.isNew !== false && performance.now() - this.pressedAt < DOUBLE_CLICK;
  }

  /** Call this when a click changes what comes under the pointer. With 'here', a quick click somewhere else still counts. */
  ignoreSecondClick(where: 'here' | 'everywhere' = 'everywhere'): void { this.isNew = where; }

  open(render: () => MenuView): void {
    this.render = render;
    this.fresh.clear();
    this.places.clear();
    this.refresh(true);
  }

  /** Tells later whether the player is still in the menu that is open now, for work that takes a moment. */
  watch(): () => boolean {
    const { render } = this;
    return () => this.render === render;
  }

  close(): void {
    this.render = null;
    this.view = null;
    this.root.hidden = true;
    this.root.replaceChildren();
    this.isNew = 'everywhere';
  }

  /** Redraws the open menu and keeps focus on the same button where it can. */
  refresh(fresh = false): void {
    if (!this.render) return;
    const active = document.activeElement;
    if (this.view && !fresh) {
      const key = active instanceof HTMLElement ? active.dataset['key'] : undefined;
      this.places.set(this.view.title, { key, scroll: this.root.querySelector('.menu-body')?.scrollTop ?? 0 });
    }
    const view = this.render();
    const place = this.places.get(view.title);
    if (fresh || view.title !== this.view?.title) this.isNew = 'everywhere';
    this.view = view;
    const { onClose } = view;
    const heading = h('h2', {}, view.title);
    const menu = h('div', { class: `menu ${view.className ?? ''}` },
      h('header', {}, heading, onClose ? h('button', { class: 'close', key: 'close', onClick: onClose }, usesTouch() ? 'Close' : 'Esc') : null),
      h('div', { class: 'menu-body' }, ...view.body));
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', view.title);
    this.root.replaceChildren(menu);
    this.root.hidden = false;
    const body = this.root.querySelector('.menu-body');
    if (body && place) body.scrollTop = place.scroll;
    const buttons = this.buttons();
    const same = place?.key ? buttons.find((b) => b.dataset['key'] === place.key) : undefined;
    (same ?? this.startButton())?.focus({ preventScroll: !fresh || view.startsAtTop === true });
  }

  /** The button that the menu names, or the main one. Without one it is the chosen one of several or Esc, so a second tap of Enter never buys or drops anything. */
  private startButton(): Control | undefined {
    const buttons = this.buttons();
    const startsOn = this.view?.startsOn;
    const named = startsOn === undefined ? undefined : buttons.find((b) => b.dataset['key'] === startsOn);
    if (named) return named;
    const main = ['primary', 'on'].map((name) => buttons.find((b) => b.classList.contains(name))).find((b) => b !== undefined);
    return main ?? buttons[0];
  }

  /** With the fields to type in. */
  private buttons(): Control[] {
    return [...this.root.querySelectorAll<Control>('button, input:not([hidden]), textarea')].filter((b) => !b.disabled);
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.view || e.defaultPrevented) return;
    if (e.target instanceof HTMLInputElement && !LEAVES_TEXT.has(e.code)) return;
    const { onClose } = this.view;
    // Where there is a text to write, a player may start before the field has the focus.
    const closes = e.code === 'Escape' || ((e.code === 'KeyE' || e.code === 'KeyP') && !this.root.querySelector('textarea'));
    if (closes && onClose) {
      e.preventDefault();
      if (!e.repeat) onClose();
      return;
    }
    // A held key presses a button once at most, and a key held since before the menu opened does nothing.
    if (e.repeat && (PRESS.has(e.code) || !this.fresh.has(e.code))) { e.preventDefault(); return; }
    this.fresh.add(e.code);
    const direction = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[e.code];
    const isPress = PRESS.has(e.code) || e.code === 'Space';
    if (!direction && !isPress) return;
    // In a menu that starts at the top, the main button can be out of view. Then the first key only shows it.
    const away = this.view.startsAtTop ? this.focusAway() : 0;
    if (away !== 0 && (isPress || direction?.[1] === Math.sign(away))) {
      e.preventDefault();
      const body = this.root.querySelector('.menu-body');
      if (body) body.scrollTop += away;
      return;
    }
    if (!direction) return;
    e.preventDefault();
    this.moveFocus(direction[0] ?? 0, direction[1] ?? 0);
  }

  /** How far the button with the focus is out of view, in pixels. It is below that if this is positive. */
  private focusAway(): number {
    const [active, body] = [document.activeElement, this.root.querySelector('.menu-body')];
    if (!active || !body?.contains(active)) return 0;
    const [button, view] = [active.getBoundingClientRect(), body.getBoundingClientRect()];
    if (button.bottom > view.bottom) return button.bottom - view.bottom + FRAME;
    return button.top < view.top ? button.top - view.top - FRAME : 0;
  }

  /** Goes to the nearest button in the pressed direction. If there is none, it scrolls, so long text stays readable. */
  private moveFocus(dx: number, dy: number): void {
    const active = document.activeElement;
    const buttons = this.buttons();
    if (!active || !buttons.some((b) => b === active)) { buttons[0]?.focus(); return; }
    const body = this.root.querySelector('.menu-body');
    const inBody = (b: Element): boolean => body?.contains(b) ?? false;
    // Left and Right stay with the part of the Works that they are at, also if its other button is gray.
    const part = dx === 0 ? null : active.closest('.part');
    const rows = buttons.filter((b) => b !== active && inBody(b) && (part === null || part.contains(b)));
    // Rows of a scrolled list can lie behind the header, so its button only comes after the first row.
    // It is in the corner. Down from there leads to the first row, also if that ends further to the left.
    const next = inBody(active)
      ? nearest(active, rows, dx, dy) ?? (dy < 0 ? buttons.find((b) => !inBody(b)) : undefined)
      : dy > 0 ? nearest(active, rows, dx, dy, 0.01) : undefined;
    if (next) next.focus();
    else if (body) body.scrollTop += dy * 60;
  }
}

/** The less that `turn` is, the less it matters how far a button is to the side. */
function nearest(start: Element, buttons: readonly Control[], dx: number, dy: number, turn = 2): Control | undefined {
  const from = start.getBoundingClientRect();
  let best: Control | undefined;
  let bestScore = Infinity;
  for (const b of buttons) {
    const r = b.getBoundingClientRect();
    if (r.width === 0) continue; // A hidden one seems to be in the corner.
    // Gaps count from edge to edge. A wide button above or below is then never to the left or right.
    const ahead = dx ? (dx > 0 ? r.left - from.right : from.left - r.right) : dy > 0 ? r.top - from.bottom : from.top - r.bottom;
    if (ahead < -4) continue;
    const aside = dx ? Math.max(0, r.top - from.bottom, from.top - r.bottom) : Math.max(0, r.left - from.right, from.left - r.right);
    const score = ahead + aside * turn;
    if (score < bestScore) { bestScore = score; best = b; }
  }
  return best;
}
