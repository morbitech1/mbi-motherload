import { gateAt } from '../sim/outposts';
import type { SaveStore } from '../sim/save';
import type { Game } from '../sim/state';

/** Whether the player uses a touchscreen. The styles read the same class. */
export const usesTouch = (): boolean => document.body.classList.contains('touch');

const setTouch = (on: boolean): void => { document.body.classList.toggle('touch', on); };

/** Where the joypad is. The items, Cargo, and Pause go to the opposite side. */
export type Side = 'left' | 'right';
export const joypadSide = (): Side => (document.body.classList.contains('lefty') ? 'left' : 'right');

const SIDE_KEY = 'gravelheart.joypad';

/** Each device remembers its own side. Anything unreadable means right. */
export function loadSide(store: SaveStore): void {
  let side: string | null = null;
  try {
    side = store.getItem(SIDE_KEY);
  } catch { /* The browser blocks the storage. */ }
  document.body.classList.toggle('lefty', side === 'left');
}

export function switchSide(store: SaveStore): void {
  document.body.classList.toggle('lefty');
  try {
    store.setItem(SIDE_KEY, joypadSide());
  } catch { /* The side still holds until the page closes. */ }
}

/** Whether the joypad has stepped back, because the player steers by touching the game. */
export const joypadIsAway = (): boolean => document.body.classList.contains('joypad-away');

const STEERING_KEY = 'gravelheart.steering';

/** What this device remembers about the joypad. Null means that it never stepped back here. */
function storedSteering(store: SaveStore): string | null {
  try {
    return store.getItem(STEERING_KEY);
  } catch {
    return null;
  }
}

/** Only a device that remembers it starts without the joypad. */
export function loadJoypad(store: SaveStore): void {
  document.body.classList.toggle('joypad-away', storedSteering(store) === 'game');
}

/** Takes the joypad away or brings it back. Returns whether this is the first time on this device. */
export function setJoypadAway(store: SaveStore, away: boolean): boolean {
  const isFirst = storedSteering(store) === null;
  document.body.classList.toggle('joypad-away', away);
  try {
    store.setItem(STEERING_KEY, away ? 'game' : 'joypad');
  } catch { /* It still holds until the page closes. */ }
  return isFirst;
}

export interface Covered {
  readonly sides: number;
  readonly bottom: number;
  /** Rows that stay clear between them and the rig in town. */
  readonly clearRows: number;
}

/** CSS pixels at the edges of the screen that the controls cover, on whichever side they are. See style.css. */
export function coveredByControls(): Covered {
  if (!usesTouch()) return { sides: 0, bottom: 72, clearRows: 1 };
  // Upright, the joypad and the items cover the bottom, and the player presses above them to dig down.
  // Held sideways, they cover the sides, and messages the bottom.
  return window.innerHeight > window.innerWidth ? { sides: 0, bottom: 162, clearRows: 3.5 } : { sides: 162, bottom: 88, clearRows: 1 };
}

/**
 * CSS pixels at the edges of the screen where something would hide an arrow. They change with what is on the screen,
 * because an arrow can get out of its way, and the camera cannot.
 */
export function coveredForArrows(g: Game): { readonly top: number; readonly sides: number; readonly bottom: number } {
  if (usesTouch()) {
    const { sides, bottom } = coveredByControls();
    const isMessage = document.getElementById('radio')?.hidden === false;
    // The jobs are at the top. A message is below them, or at the bottom of a phone held sideways.
    return sides > 0 ? { top: 70, sides, bottom: isMessage ? bottom : 0 } : { top: isMessage ? 215 : 170, sides, bottom };
  }
  // In town the prompt comes and goes with every building, so its place stays free while the rig drives there.
  if ((g.rig.grounded && g.rig.y < 0) || gateAt(g)) return { top: 0, sides: 0, bottom: 132 };
  return { top: 0, sides: 0, bottom: Object.values(g.items).some((count) => count > 0) ? 72 : 0 };
}

/** CSS pixels. A finger that moves further scrolls a menu or steers, and presses nothing. */
export const MAX_SLIP = 12;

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
    const target = e.target instanceof Element ? e.target.closest('button') : null;
    const button = target?.classList.contains('knob') ? null : target; // The joypad finds taps on its knob itself.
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
