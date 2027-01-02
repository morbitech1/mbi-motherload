import { h, onPress } from './dom';
import { controlIcon } from './icons';
import type { Entry } from './stick';

/** What stays in the corner of the joypad once that has stepped back: a button to enter, and one to get the joypad back. */
export class Corner {
  private readonly enter = h('button', { class: 'enter' });
  private readonly back = h('button', { class: 'tool', title: 'Bring back the joypad' }, controlIcon('joypad'));
  readonly root = h('div', { class: 'corner' }, this.enter, this.back);
  private shown: string | null = null;

  constructor(onEnter: () => void, onBack: () => void) {
    this.enter.hidden = true;
    onPress(this.enter, onEnter);
    onPress(this.back, onBack);
  }

  offer(entry: Entry | null): void {
    const label = entry?.label ?? null;
    if (label === this.shown) return;
    this.shown = label;
    this.enter.hidden = !entry;
    this.enter.replaceChildren(...(entry ? [controlIcon(entry.icon), h('span', {}, entry.label)] : []));
  }

  get canEnter(): boolean { return this.shown !== null; }

  /** Does what a tap on the button does, also while another control shows instead of it. `at` is where the player pressed. */
  press({ x, y }: { readonly x: number; readonly y: number }): void {
    this.enter.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
  }
}
