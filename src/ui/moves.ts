import { CUT } from '../config';
import { MOVES } from '../data/moves';
import { canCut } from '../sim/cut';
import type { Game } from '../sim/state';
import { h } from './dom';
import { controlIcon } from './icons';
import { showMoves } from './touch';

/** Shows whether a move is ready and how long it still takes, and is the button for it. */
class MoveButton {
  private readonly wait = h('span', { class: 'move-wait' });
  private readonly icon = controlIcon('cut');
  readonly root = h('button', { class: 'move' }, h('span', { class: 'move-face' }, this.icon, this.wait));
  private last = '';

  /**
   * It acts when the finger lands, because it also gets the rig out of the way of a hit. `isSecondPress` is whether
   * the press is the second half of a double tap that closed a menu.
   */
  constructor(key: string | null, act: () => void, isSecondPress: () => boolean) {
    this.root.title = MOVES.cut.name;
    if (key) this.root.firstElementChild?.append(h('span', { class: 'slot-key' }, key));
    this.root.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && !isSecondPress()) act();
    });
    // The click after that press comes with a count. One without a count is from a screen reader.
    this.root.addEventListener('click', (e) => {
      this.root.blur(); // Or Space and Enter would press it again.
      if (e.detail === 0) act();
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** `isTaken` is whether its key does something else here. */
  update(isThere: boolean, wait: number, facing: -1 | 1, isTaken = false): void {
    const seconds = Math.ceil(wait);
    const share = Math.round((wait / CUT.wait) * 60) / 60;
    const next = `${isThere}|${share}|${seconds}|${facing}|${isTaken}`;
    if (next === this.last) return;
    this.last = next;
    this.root.hidden = !isThere;
    this.root.classList.toggle('ready', wait <= 0);
    this.root.classList.toggle('taken', isTaken);
    this.root.style.setProperty('--wait', String(share));
    this.wait.textContent = seconds > 0 ? String(seconds) : '';
    this.icon.style.transform = facing < 0 ? 'scaleX(-1)' : '';
  }
}

/** The moves that have a button of their own. They only show where they work. */
export class Moves {
  private readonly slot: MoveButton;
  private readonly thumb: MoveButton;
  /** Stands with the items, for a player with a keyboard. */
  readonly forKeys: HTMLElement;
  /** Stands above the joypad, also while that has stepped back. */
  readonly forTouch: HTMLElement;

  constructor(onCut: () => void, isSecondPress: () => boolean) {
    this.slot = new MoveButton('E', onCut, isSecondPress);
    this.thumb = new MoveButton(null, onCut, isSecondPress);
    this.forKeys = this.slot.root;
    this.forTouch = h('div', { class: 'moves' }, this.thumb.root);
  }

  /** `canEnter` is whether the key would enter or travel instead. */
  update(g: Game, canEnter: boolean): void {
    const isThere = canCut(g);
    const wait = Math.max(0, g.cut.wait);
    this.slot.update(isThere, wait, g.rig.facing, canEnter);
    this.thumb.update(isThere, wait, g.rig.facing);
    this.forTouch.hidden = !isThere;
    showMoves(isThere);
  }
}
