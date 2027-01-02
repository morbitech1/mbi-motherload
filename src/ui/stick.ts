import { NO_INPUT, type Controls, type Pull } from '../sim/state';
import { h, onPress } from './dom';
import { controlIcon, type ControlIcon } from './icons';
import { MAX_SLIP } from './touch';

/** What the player can enter or travel to right now. */
export interface Entry {
  /** Finishes the sentence "Press E to ...". */
  readonly prompt: string;
  /** The short name that fits at the joypad. */
  readonly label: string;
  readonly icon: ControlIcon;
}

/** The middle, as a share of the stick's radius. It is as large as the knob. A thumb in it does not steer. */
const MIDDLE = 0.35;
/** Most milliseconds of a tap. A thumb that stays longer only rests. */
const MAX_TAP = 300;
/** A press this many pixels beside the joypad was meant for it. */
const MISSED = 32;
/** Degrees from straight up or straight down. */
const UP_ONLY = 25;
const UP = 62;
const DOWN = 42;

/**
 * Turns the thumb's position into the same controls as the arrow keys. Up and sideways work together,
 * to fly at an angle. Down works alone, so a thumb that slips a little while driving never starts a dig.
 * y grows toward the feet of the rig. In the middle, the thumb has let go.
 */
export function stickControls(x: number, y: number): Controls {
  if (Math.hypot(x, y) < MIDDLE) return NO_INPUT;
  const fromUp = Math.abs(Math.atan2(x, -y)) * (180 / Math.PI);
  if (fromUp > 180 - DOWN) return { ...NO_INPUT, down: true, byScreen: true };
  const sideways = fromUp > UP_ONLY;
  return { left: sideways && x < 0, right: sideways && x > 0, up: fromUp < UP, down: false, byScreen: true };
}

/** The joypad for touchscreens. A short tap in its middle does what E does on a keyboard. */
export class Stick {
  private readonly knob = h('button', { class: 'knob' });
  private readonly label = h('button', { class: 'stick-label' });
  readonly root = h('div', { class: 'stick' }, h('div', { class: 'stick-base' }, this.knob), this.label);
  private finger: number | null = null;
  /** When and where the thumb went down in the middle. Null once it has moved, because then it steers. */
  private tapFrom: { readonly at: number; readonly x: number; readonly y: number } | null = null;
  /** Where the other fingers on the screen are now. */
  private readonly others = new Map<number, { readonly x: number; readonly y: number }>();
  /** Where they were when this tap began, or where they went down after that. */
  private othersFrom = new Map(this.others);

  /** The driver pushes the thumb where the rig should go, so on the ceiling, up and down swap. */
  constructor(private readonly onMove: (controls: (pull: Pull) => Controls) => void, onTap: () => void) {
    this.offer(null);
    onPress(this.knob, onTap);
    onPress(this.label, onTap);
    // The label is a button on its own. A press on it never steers.
    this.label.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('pointerdown', (e) => {
      // The first finger steers. If the browser never said that it lifted, the next first finger takes over.
      if (this.finger !== null && !e.isPrimary) return;
      this.finger = e.pointerId;
      this.tapFrom = { at: performance.now(), x: e.clientX, y: e.clientY };
      this.othersFrom = new Map(this.others);
      this.root.setPointerCapture(e.pointerId);
      this.follow(e);
    });
    this.root.addEventListener('pointermove', (e) => { if (e.pointerId === this.finger) this.follow(e); });
    this.root.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.finger) return;
      this.follow(e); // A quick flick can end without a move.
      const tapped = this.tapFrom !== null && performance.now() - this.tapFrom.at <= MAX_TAP;
      this.release();
      if (tapped) this.knob.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: e.clientX, clientY: e.clientY }));
    });
    // A tap is one half of a pinch when another finger moves during it.
    for (const kind of ['pointerdown', 'pointermove', 'pointerup'] as const) {
      window.addEventListener(kind, (e) => {
        if (e.pointerType !== 'touch' || e.pointerId === this.finger) return;
        const here = { x: e.clientX, y: e.clientY };
        this.others.set(e.pointerId, here);
        if (kind === 'pointerdown') this.othersFrom.set(e.pointerId, here);
        const from = this.othersFrom.get(e.pointerId);
        if (from && Math.hypot(here.x - from.x, here.y - from.y) > MAX_SLIP) this.tapFrom = null;
      });
    }
    // Each touch can have a new number, so the list would grow without end.
    for (const kind of ['pointerup', 'pointercancel'] as const) window.addEventListener(kind, (e) => this.others.delete(e.pointerId));
    // The browser's own click would come late, and land in the menu that just opened.
    this.root.addEventListener('touchend', (e) => e.preventDefault());
    for (const kind of ['pointercancel', 'lostpointercapture'] as const) {
      this.root.addEventListener(kind, (e) => { if (e.pointerId === this.finger) this.release(); });
    }
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.release(); });
    // Windows opens its menu after a long press.
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Shows on the knob whether a tap enters something, and what. */
  offer(entry: Entry | null): void {
    const title = entry ? entry.prompt.charAt(0).toUpperCase() + entry.prompt.slice(1) : 'Nothing to enter here';
    if (this.knob.title === title) return;
    this.knob.title = title;
    this.label.textContent = entry?.label ?? '';
    this.label.hidden = !entry;
    this.root.classList.toggle('ready', entry !== null);
    this.knob.replaceChildren(...(entry ? [controlIcon(entry.icon)] : []));
  }

  private follow(e: PointerEvent): void {
    const box = this.root.getBoundingClientRect();
    // A key press hides the joypad.
    if (box.width === 0) { this.release(); return; }
    const radius = box.width / 2;
    const x = (e.clientX - box.left - radius) / radius;
    const y = (e.clientY - box.top - box.height / 2) / radius;
    const reach = Math.max(1, Math.hypot(x, y) / 0.6);
    this.knob.style.transform = `translate(${(x / reach) * radius}px, ${(y / reach) * radius}px)`;
    const { tapFrom } = this;
    const slip = tapFrom ? Math.hypot(e.clientX - tapFrom.x, e.clientY - tapFrom.y) : 0;
    if (slip > MAX_SLIP || Math.hypot(x, y) >= MIDDLE) this.tapFrom = null;
    this.onMove((pull) => stickControls(x, y * pull));
  }

  get isHeld(): boolean { return this.finger !== null; }

  /** Whether that is on the joypad or just misses it. While the joypad is away, its place stays the same. */
  isNear({ x, y }: { readonly x: number; readonly y: number }): boolean {
    const { left, top, width, height } = this.root.getBoundingClientRect();
    // It is round. It has no size while the player uses the keyboard.
    return width > 0 && Math.hypot(x - left - width / 2, y - top - height / 2) < width / 2 + MISSED;
  }

  /** Lets go, also while the finger still rests on the joypad. */
  release(): void {
    this.finger = null;
    this.tapFrom = null;
    this.knob.style.transform = '';
    this.onMove(() => NO_INPUT);
  }
}
