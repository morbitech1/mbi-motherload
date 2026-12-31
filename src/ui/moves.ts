import { MOVES } from '../data/moves';
import { cutWait } from '../sim/augments/cut';
import { canCut } from '../sim/cut';
import { canFlip, flipWait, isOwnTurn, turnLeft } from '../sim/flip';
import { isWaiting, type Game } from '../sim/state';
import { clamp } from '../util';
import { h } from './dom';
import { controlIcon } from './icons';
import { showMoves } from './touch';

/** What the button for a move shows. */
interface Sign {
  readonly isThere: boolean;
  /** Seconds until the move is ready, or until it ends while it is on. Null for one that goes on without an end. */
  readonly seconds: number | null;
  /** The same as a share of all of its seconds. */
  readonly share: number;
  /** Whether the move goes on now, and whether it is about to end. */
  readonly isOn?: boolean;
  readonly isEnding?: boolean;
  /** How the picture turns with the rig. */
  readonly turned: string;
  /** Whether the driver has pressed for it, and it begins when the dig ends. */
  readonly isAsked: boolean;
  /** Whether its key does something else here. */
  readonly isTaken?: boolean;
}

/** Shows whether a move is ready and how long it still takes, and is the button for it. */
class MoveButton {
  private readonly wait = h('span', { class: 'move-wait' });
  private readonly icon: HTMLElement;
  readonly root: HTMLElement;
  private last = '';

  /**
   * It acts when the finger lands, because it also gets the rig out of the way of a hit. `isSecondPress` is whether
   * the press is the second half of a double tap that closed a menu.
   */
  constructor(id: 'cut' | 'flip', key: string | null, act: () => void, isSecondPress: () => boolean) {
    this.icon = controlIcon(id);
    this.root = h('button', { class: 'move', title: MOVES[id].name }, h('span', { class: 'move-face' }, this.icon, this.wait));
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

  update({ isThere, seconds, share, isOn = false, isEnding = false, isAsked, turned, isTaken = false }: Sign): void {
    const steps = Math.round(clamp(share, 0, 1) * 60) / 60;
    const count = seconds !== null && seconds > 0 ? String(Math.ceil(seconds)) : '';
    const next = [isThere, steps, count, isOn, isEnding, isAsked, turned, isTaken].join('|');
    if (next === this.last) return;
    this.last = next;
    this.root.hidden = !isThere;
    for (const [name, on] of [['ready', seconds !== null && seconds <= 0], ['on', isOn], ['ending', isEnding], ['asked', isAsked], ['taken', isTaken]] as const) this.root.classList.toggle(name, on);
    this.root.style.setProperty('--wait', String(steps));
    this.wait.textContent = count;
    this.icon.style.transform = turned;
  }
}

function cutSign(g: Game): Sign {
  const seconds = Math.max(0, g.cut.wait);
  return { isThere: canCut(g), seconds, share: seconds / cutWait(g), isAsked: isWaiting(g, 'cut'), turned: g.rig.facing < 0 ? 'scaleX(-1)' : '' };
}

function flipSign(g: Game): Sign {
  const isThere = canFlip(g);
  const { wait } = g.flip;
  const isAsked = isWaiting(g, 'flip');
  if (isOwnTurn(g)) return { isThere, ...turnLeft(g), isOn: true, isAsked, turned: 'scaleY(-1)' };
  return { isThere, seconds: wait, share: wait / flipWait(g), isAsked, turned: '' };
}

interface MoveActions {
  readonly onCut: () => void;
  readonly onFlip: () => void;
}

/** The moves that have a button of their own. They only show where they work. */
export class Moves {
  private readonly cuts: readonly [slot: MoveButton, thumb: MoveButton];
  private readonly flips: readonly [slot: MoveButton, thumb: MoveButton];
  /** Stand with the items, for a player with a keyboard. */
  readonly forKeys: readonly HTMLElement[];
  /** Stands above the joypad, also while that has stepped back. */
  readonly forTouch: HTMLElement;

  constructor({ onCut, onFlip }: MoveActions, isSecondPress: () => boolean) {
    this.cuts = [new MoveButton('cut', 'E', onCut, isSecondPress), new MoveButton('cut', null, onCut, isSecondPress)];
    this.flips = [new MoveButton('flip', 'Q', onFlip, isSecondPress), new MoveButton('flip', null, onFlip, isSecondPress)];
    this.forKeys = [this.cuts[0].root, this.flips[0].root];
    this.forTouch = h('div', { class: 'moves' }, this.cuts[1].root, this.flips[1].root);
  }

  /** `canEnter` is whether E would enter or travel instead. */
  update(g: Game, canEnter: boolean): void {
    const [cut, flip] = [cutSign(g), flipSign(g)];
    this.cuts[0].update({ ...cut, isTaken: canEnter });
    this.cuts[1].update(cut);
    for (const button of this.flips) button.update(flip);
    showMoves(cut.isThere || flip.isThere);
  }
}
