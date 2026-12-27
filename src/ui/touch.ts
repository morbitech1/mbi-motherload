/** Whether the player uses a touchscreen. The styles read the same class. */
export const usesTouch = (): boolean => document.body.classList.contains('touch');

/** CSS pixels that the joypad and the row of items cover at the bottom of an upright phone. See `.hotbar` in style.css. */
export const coveredBottom = (): number => (usesTouch() && window.innerHeight > window.innerWidth ? 216 : 0);

const setTouch = (on: boolean): void => { document.body.classList.toggle('touch', on); };

/** Starts with what the device mainly has, then follows what the player really uses. */
export function watchTouch(): void {
  setTouch(window.matchMedia('(pointer: coarse)').matches);
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') setTouch(true); }, { capture: true });
  window.addEventListener('keydown', () => setTouch(false), { capture: true });
}

/**
 * Runs when a finger lifts from the button, or on a click. With one finger on the joypad, a browser sends
 * no click for a second finger, so buttons that are used while driving cannot wait for one.
 */
export function onTap(button: HTMLButtonElement, act: () => void): void {
  button.addEventListener('touchend', (e) => {
    e.preventDefault(); // Otherwise a click follows and counts twice.
    const finger = e.changedTouches[0];
    const box = button.getBoundingClientRect();
    if (finger && finger.clientX >= box.left && finger.clientX <= box.right && finger.clientY >= box.top && finger.clientY <= box.bottom) act();
  }, { passive: false });
  button.addEventListener('click', () => {
    // Otherwise Space or Enter would press it again.
    button.blur();
    act();
  });
}
