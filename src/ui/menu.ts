import { byId, h } from './dom';

export interface MenuView {
  readonly title: string;
  readonly className?: string;
  readonly body: (Node | null)[];
  /** Runs on Escape. Leave it out for menus the player has to answer. */
  readonly onClose?: () => void;
}

/** Keys that press the focused button again and again while they stay down. */
const PRESS: ReadonlySet<string> = new Set(['Enter', 'NumpadEnter']);

/** Milliseconds after a menu opens in which a click still belongs to the double-click that opened it. */
const DOUBLE_CLICK = 350;

/** One menu at a time, drawn over the game. Arrow keys move between buttons. */
export class MenuHost {
  private readonly root = byId('screen');
  private render: (() => MenuView) | null = null;
  private view: MenuView | null = null;
  /** Keys that went down since the menu opened. */
  private readonly fresh = new Set<string>();
  private shownAt = 0;
  /** Where the player was in each menu since the last `open`, by title. A question and its way back change nothing there. */
  private readonly places = new Map<string, { readonly key: string | undefined; readonly scroll: number }>();

  constructor() {
    // Without this, a double-click could press a button of the menu that its first click opened. Keys have no detail.
    this.root.addEventListener('click', (e) => {
      if (e.detail > 0 && performance.now() - this.shownAt < DOUBLE_CLICK) e.stopPropagation();
    }, { capture: true });
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  get isOpen(): boolean { return this.render !== null; }

  open(render: () => MenuView): void {
    this.render = render;
    this.fresh.clear();
    this.places.clear();
    this.refresh(true);
  }

  close(): void {
    this.render = null;
    this.view = null;
    this.root.hidden = true;
    this.root.replaceChildren();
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
    if (view.title !== this.view?.title) this.shownAt = performance.now();
    this.view = view;
    const { onClose } = view;
    const heading = h('h2', {}, view.title);
    const menu = h('div', { class: `menu ${view.className ?? ''}` },
      h('header', {}, heading, onClose ? h('button', { class: 'close', key: 'close', onClick: onClose }, 'Esc') : null),
      h('div', { class: 'menu-body' }, ...view.body));
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', view.title);
    this.root.replaceChildren(menu);
    this.root.hidden = false;
    const body = this.root.querySelector('.menu-body');
    if (body && place) body.scrollTop = place.scroll;
    const buttons = this.buttons();
    const same = place?.key ? buttons.find((b) => b.dataset['key'] === place.key) : undefined;
    // Without a main button, start on the open tab or on Esc, so a second tap of Enter never buys or drops anything.
    const start = ['primary', 'on'].map((name) => buttons.find((b) => b.classList.contains(name))).find((b) => b !== undefined);
    (same ?? start ?? buttons[0])?.focus({ preventScroll: !fresh });
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.root.querySelectorAll('button')].filter((b) => !b.disabled);
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.view || e.defaultPrevented) return;
    const { onClose } = this.view;
    if ((e.code === 'Escape' || e.code === 'KeyE' || e.code === 'KeyP') && onClose) {
      e.preventDefault();
      if (!e.repeat) onClose();
      return;
    }
    // A held key presses a button once at most, and a key held since before the menu opened does nothing.
    if (e.repeat && (PRESS.has(e.code) || !this.fresh.has(e.code))) { e.preventDefault(); return; }
    this.fresh.add(e.code);
    const direction = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[e.code];
    if (!direction) return;
    e.preventDefault();
    this.moveFocus(direction[0] ?? 0, direction[1] ?? 0);
  }

  /** Goes to the nearest button in the pressed direction. If there is none, it scrolls, so long text stays readable. */
  private moveFocus(dx: number, dy: number): void {
    const active = document.activeElement;
    const buttons = this.buttons();
    if (!active || !buttons.some((b) => b === active)) { buttons[0]?.focus(); return; }
    const body = this.root.querySelector('.menu-body');
    const inBody = (b: Element): boolean => body?.contains(b) ?? false;
    const rows = buttons.filter((b) => b !== active && inBody(b));
    // Rows of a scrolled list can lie behind the header, so its button only comes after the first row.
    const next = inBody(active)
      ? nearest(active, rows, dx, dy) ?? (dy < 0 ? buttons.find((b) => !inBody(b)) : undefined)
      : dy > 0 ? nearest(active, rows, dx, dy) : undefined;
    if (next) next.focus();
    else if (body) body.scrollTop += dy * 60;
  }
}

function nearest(start: Element, buttons: readonly HTMLButtonElement[], dx: number, dy: number): HTMLButtonElement | undefined {
  const from = start.getBoundingClientRect();
  let best: HTMLButtonElement | undefined;
  let bestScore = Infinity;
  for (const b of buttons) {
    const r = b.getBoundingClientRect();
    // Gaps count from edge to edge. A wide button above or below is then never to the left or right.
    const ahead = dx ? (dx > 0 ? r.left - from.right : from.left - r.right) : dy > 0 ? r.top - from.bottom : from.top - r.bottom;
    if (ahead < -4) continue;
    const aside = dx ? Math.max(0, r.top - from.bottom, from.top - r.bottom) : Math.max(0, r.left - from.right, from.left - r.right);
    const score = ahead + aside * 2;
    if (score < bestScore) { bestScore = score; best = b; }
  }
  return best;
}
