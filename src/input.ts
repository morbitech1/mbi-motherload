import { ITEM_IDS, type ItemId } from './data/items';
import { NO_INPUT, type Controls } from './sim/state';

export type Command =
  | { readonly kind: 'dock' }
  /** Enters or travels where there is something for it, and is Short cut everywhere else. */
  | { readonly kind: 'use' }
  | { readonly kind: 'cut' }
  | { readonly kind: 'cargo' }
  | { readonly kind: 'pause' }
  | { readonly kind: 'mute' }
  | { readonly kind: 'zoom'; readonly closer: boolean }
  | { readonly kind: 'item'; readonly id: ItemId };

const HELD: Readonly<Record<string, keyof Controls>> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', Space: 'up',
  ArrowDown: 'down', KeyS: 'down',
};

function commandFor(code: string, key: string): Command | null {
  // The place of these two depends on the keyboard, so what they type counts. On some, + shares a key with =.
  if (key === '+' || key === '=') return { kind: 'zoom', closer: true };
  if (key === '-') return { kind: 'zoom', closer: false };
  switch (code) {
    case 'KeyE': return { kind: 'use' };
    case 'Enter': return { kind: 'dock' };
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

/**
 * Tracks held keys and passes single presses on. `isPlaying` is false while a menu is open. Held keys
 * count through a menu too, so a rig that was flying when you paused still flies when you resume.
 */
export class Input {
  private readonly held = new Set<string>();
  /** What the joypad on a touchscreen asks for. It adds to the keys. */
  stick: Controls = NO_INPUT;
  /** What a finger or the mouse on the game asks for. */
  pointer: Controls = NO_INPUT;

  constructor(isPlaying: () => boolean, onCommand: (command: Command) => void) {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (HELD[e.code]) this.held.add(e.code);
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
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
  }

  get controls(): Controls {
    const { stick, pointer } = this;
    const on = {
      left: stick.left || pointer.left, right: stick.right || pointer.right,
      up: stick.up || pointer.up, down: stick.down || pointer.down,
    };
    for (const code of this.held) {
      const key = HELD[code];
      if (key) on[key] = true;
    }
    return on;
  }
}
