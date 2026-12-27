/** Whether the player uses a touchscreen. The styles read the same class. */
export const usesTouch = (): boolean => document.body.classList.contains('touch');

const setTouch = (on: boolean): void => { document.body.classList.toggle('touch', on); };

export interface Covered {
  readonly left: number;
  readonly bottom: number;
}

/** CSS pixels at the edges of the screen that the joypad and the row of items cover. See `.stick` and `.hotbar` in style.css. */
export function coveredByControls(): Covered {
  if (!usesTouch()) return { left: 0, bottom: 72 };
  return window.innerHeight > window.innerWidth ? { left: 0, bottom: 216 } : { left: 164, bottom: 58 };
}

/** A finger that moves further than this in a menu scrolls it and presses nothing. */
const MAX_SLIP = 12;

/** Starts with what the device mainly has, then follows what the player really uses. */
export function watchTouch(): void {
  setTouch(window.matchMedia('(pointer: coarse)').matches);
  window.addEventListener('keydown', () => setTouch(false), { capture: true });

  const starts = new Map<number, Touch>();
  window.addEventListener('touchstart', (e) => {
    for (const finger of e.changedTouches) starts.set(finger.identifier, finger);
  }, { capture: true, passive: true });
  window.addEventListener('touchend', (e) => {
    const finger = e.changedTouches[0];
    const button = e.target instanceof Element ? e.target.closest('button') : null;
    // Looks at the button before the joypad shows, because that can move it.
    const pressed = finger && button && !button.disabled && isTap(button, finger, starts.get(finger.identifier));
    if (finger) starts.delete(finger.identifier);
    setTouch(true);
    // With one finger on the joypad, a browser sends no click for a second finger. The buttons over the
    // game never wait for one. A menu does when it can, because the browser knows best what was a scroll.
    if (!button || (e.touches.length === 0 && !isOverGame(button))) return;
    e.preventDefault(); // Otherwise a click can follow and count twice.
    if (pressed) button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  }, { capture: true, passive: false });
}

const isOverGame = (button: Element): boolean => button.closest('#hud') !== null;

function isTap(button: Element, end: Touch, start: Touch | undefined): boolean {
  const box = button.getBoundingClientRect();
  const inside = end.clientX >= box.left && end.clientX <= box.right && end.clientY >= box.top && end.clientY <= box.bottom;
  const slip = start ? Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) : 0;
  return inside && (isOverGame(button) || slip <= MAX_SLIP);
}
