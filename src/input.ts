import { FLIP } from './config';
import { ITEM_IDS, type ItemId } from './data/items';
import { NO_INPUT, type Controls, type Game, type Pull } from './sim/state';

export type Command =
  | { readonly kind: 'dock' }
  /** Enters or travels where there is something for it, and is Short cut everywhere else. */
  | { readonly kind: 'use' }
  | { readonly kind: 'cut' }
  | { readonly kind: 'flip' }
  | { readonly kind: 'cargo' }
  | { readonly kind: 'pause' }
  | { readonly kind: 'mute' }
  | { readonly kind: 'zoom'; readonly closer: boolean }
  | { readonly kind: 'item'; readonly id: ItemId };

const HELD: Readonly<Record<string, Exclude<keyof Controls, 'byScreen'>>> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', Space: 'up',
  ArrowDown: 'down', KeyS: 'down',
};

/**
 * What a held key does. A key for Up that was down before the rig began to fall up `waits` until the driver lets go,
 * because they hold it to go up, and it would push the rig down now. One that goes down in the last second only `brakes`,
 * because the driver gets ready for the fall back. It must not push the rig off the ceiling first.
 */
type HeldKey = 'new' | 'works' | 'waits' | 'brakes';

function commandFor(code: string, key: string): Command | null {
  // The place of these two depends on the keyboard, so what they type counts. On some, + shares a key with =.
  if (key === '+' || key === '=') return { kind: 'zoom', closer: true };
  if (key === '-') return { kind: 'zoom', closer: false };
  switch (code) {
    case 'KeyE': return { kind: 'use' };
    case 'Enter': return { kind: 'dock' };
    case 'KeyQ': return { kind: 'flip' };
    case 'KeyC':
    case 'Tab': return { kind: 'cargo' };
    case 'Escape':
    case 'KeyP': return { kind: 'pause' };
    case 'KeyM': return { kind: 'mute' };
    default: {
      const digit = /^(?:Digit|Numpad)([1-8])$/.exec(code)?.[1];
      const id = digit ? ITEM_IDS[Number(digit) - 1] : undefined;
      return id ? { kind: 'item', id } : null;
    }
  }
}

/** Whether a key, a thumb, or a finger is down, and what it asks for. */
interface Push<T> {
  readonly isOn: boolean;
  readonly asks: T;
}

/**
 * What one key, the joypad, or the pointer does. A fast tap, or the gap between two of them, can begin and end between two
 * steps of the game. So each change waits here until a step has seen it.
 */
export class Pushes<T> {
  private next: Push<T>[] = [];
  constructor(private now: Push<T>) {}

  get isOn(): boolean { return (this.next.at(-1) ?? this.now).isOn; }

  set(push: Push<T>): void {
    // A thumb that only moves on is still the same push.
    const isSame = push.isOn === this.isOn;
    if (isSame && this.next.length === 0) { this.now = push; return; }
    if (isSame) this.next.pop();
    this.next.push(push);
  }

  /** What is on for the next step. */
  read(): Push<T> {
    this.now = this.next.shift() ?? this.now;
    return this.now;
  }

  /** Something has changed for a push that is still on. */
  change(asks: T): void { this.now = { ...this.now, asks }; }
}

type Ask = (pull: Pull) => Controls;
const nothing = (): Pushes<Ask> => new Pushes<Ask>({ isOn: false, asks: () => NO_INPUT });

/**
 * Tracks held keys and passes single presses on. `isPlaying` is false while a menu is open. Held keys
 * count through a menu too, so a rig that was flying when you paused still flies when you resume.
 */
export class Input {
  private readonly held = new Map<string, Pushes<HeldKey>>();
  private pull: Pull = 1;
  /** What the joypad on a touchscreen asks for. It adds to the keys. */
  readonly stick = nothing();
  /** What a finger or the mouse on the game asks for. */
  readonly pointer = nothing();

  constructor(isPlaying: () => boolean, onCommand: (command: Command) => void) {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (HELD[e.code] && !this.held.get(e.code)?.isOn) this.press(e.code, isPlaying() && !e.defaultPrevented);
      // A key that just closed a menu has been used. Without this check it would open the menu again.
      if (e.defaultPrevented || !isPlaying()) return;
      if (HELD[e.code]) {
        e.preventDefault();
        return;
      }
      const command = commandFor(e.code, e.key);
      if (!command) return;
      e.preventDefault();
      if (!e.repeat || command.kind === 'zoom') onCommand(command);
    });
    window.addEventListener('keyup', (e) => this.held.get(e.code)?.set({ isOn: false, asks: 'new' }));
    window.addEventListener('blur', () => this.held.clear());
  }

  /** Only a press for the rig waits for a step. A tap in a menu is over when the game goes on. */
  private press(code: string, isForRig: boolean): void {
    const old = isForRig ? this.held.get(code) : undefined;
    const key = old ?? new Pushes<HeldKey>({ isOn: !isForRig, asks: 'new' });
    if (isForRig) key.set({ isOn: true, asks: 'new' });
    this.held.set(code, key);
  }

  /**
   * Down is toward the feet of the rig, so with a pull of -1 it is up on the screen. The keys mean that. The joypad and
   * the pointer say where to go on the screen, so what they ask for depends on the pull. Call this before each step.
   */
  controls({ flip: { pull, left }, rig: { vy } }: Pick<Game, 'flip' | 'rig'>): Controls {
    const hasTurned = pull !== this.pull;
    this.pull = pull;
    const [stick, pointer] = [this.stick.read().asks(pull), this.pointer.read().asks(pull)];
    const on = {
      left: stick.left || pointer.left, right: stick.right || pointer.right,
      up: stick.up || pointer.up, down: stick.down || pointer.down,
    };
    let byScreen = stick.byScreen === true || pointer.byScreen === true;
    for (const [code, pushes] of this.held) {
      const key = HELD[code];
      const { isOn, asks: was } = pushes.read();
      if (!key || !isOn) continue;
      const now = key !== 'up' || pull > 0 ? 'works' : hasTurned ? 'waits' : was !== 'new' ? was : left <= FLIP.warn ? 'brakes' : 'works';
      pushes.change(now);
      if (now === 'works' || (now === 'brakes' && vy * pull > 0)) on[key] = true;
      if (key === 'down') byScreen = false;
    }
    return byScreen ? { ...on, byScreen } : on;
  }
}
