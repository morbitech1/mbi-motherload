import { NO_INPUT, type Controls } from '../sim/state';
import { h } from './dom';

/** The thumb has to move this far from the center, as a share of the stick's radius. */
const DEAD_ZONE = 0.28;
/** Degrees from straight up or straight down. */
const UP_ONLY = 25;
const UP = 62;
const DOWN = 42;

/**
 * Turns the thumb's position into the same controls as the arrow keys. Up and sideways work together,
 * to fly at an angle. Down works alone, so a thumb that slips a little while driving never starts a dig.
 */
export function stickControls(x: number, y: number): Controls {
  if (Math.hypot(x, y) < DEAD_ZONE) return NO_INPUT;
  const fromUp = Math.abs(Math.atan2(x, -y)) * (180 / Math.PI);
  if (fromUp > 180 - DOWN) return { ...NO_INPUT, down: true };
  const sideways = fromUp > UP_ONLY;
  return { left: sideways && x < 0, right: sideways && x > 0, up: fromUp < UP, down: false };
}

/** The joypad for touchscreens. */
export class Stick {
  private readonly knob = h('div', { class: 'knob' });
  readonly root = h('div', { class: 'stick' }, h('div', { class: 'stick-base' }, this.knob));
  private finger: number | null = null;

  constructor(private readonly onMove: (controls: Controls) => void) {
    this.root.setAttribute('aria-label', 'Joypad');
    this.root.addEventListener('pointerdown', (e) => {
      // The first finger steers. If the browser never said that it lifted, the next first finger takes over.
      if (this.finger !== null && !e.isPrimary) return;
      this.finger = e.pointerId;
      this.root.setPointerCapture(e.pointerId);
      this.follow(e);
    });
    this.root.addEventListener('pointermove', (e) => { if (e.pointerId === this.finger) this.follow(e); });
    for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.root.addEventListener(kind, (e) => { if (e.pointerId === this.finger) this.release(); });
    }
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.release(); });
    // Windows opens its menu after a long press.
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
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
    this.onMove(stickControls(x, y));
  }

  /** Lets go, also while the finger still rests on the joypad. */
  release(): void {
    this.finger = null;
    this.knob.style.transform = '';
    this.onMove(NO_INPUT);
  }
}
