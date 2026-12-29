import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Input, type Command } from '../src/input';
import { createGame, NO_INPUT } from '../src/sim/state';

class Key extends Event {
  readonly ctrlKey = false;
  readonly metaKey = false;
  readonly altKey = false;
  readonly repeat = false;
  constructor(readonly code: string, type: 'keydown' | 'keyup' = 'keydown') { super(type, { cancelable: true }); }
}

beforeEach(() => { vi.stubGlobal('window', new EventTarget()); });
afterEach(() => { vi.unstubAllGlobals(); });

it('ignores a key press that already closed a menu', () => {
  let menuOpen = true;
  // The menu listens first, as in main.ts.
  window.addEventListener('keydown', (e) => {
    if (!menuOpen) return;
    menuOpen = false;
    e.preventDefault();
  });
  const commands: Command['kind'][] = [];
  new Input(() => !menuOpen, (command) => commands.push(command.kind));

  window.dispatchEvent(new Key('Escape'));
  expect(menuOpen).toBe(false);
  expect(commands).toEqual([]);

  window.dispatchEvent(new Key('Escape'));
  expect(commands).toEqual(['pause']);
});

it('keeps a held key through a menu, until you let go of it', () => {
  let playing = true;
  const input = new Input(() => playing, () => {});
  window.dispatchEvent(new Key('Space'));
  playing = false;
  window.dispatchEvent(new Key('KeyA'));
  playing = true;
  expect(input.controls(createGame(1))).toEqual({ left: true, right: false, up: true, down: false });

  playing = false;
  window.dispatchEvent(new Key('Space', 'keyup'));
  window.dispatchEvent(new Key('KeyA', 'keyup'));
  playing = true;
  expect(input.controls(createGame(1))).toEqual({ left: false, right: false, up: false, down: false });
});

it('says whether a thumb or a finger is down, but not together with a key for Down, because that means Down', () => {
  const input = new Input(() => true, () => {});
  const g = createGame(1);
  const push = { ...NO_INPUT, down: true };
  for (const from of ['stick', 'pointer'] as const) {
    input[from] = () => ({ ...NO_INPUT, byScreen: true });
    expect(input.controls(g)).toEqual({ ...NO_INPUT, byScreen: true });
    input[from] = () => ({ ...push, byScreen: true });
    expect(input.controls(g)).toEqual({ ...push, byScreen: true });
    window.dispatchEvent(new Key('KeyS'));
    expect(input.controls(g)).toEqual(push);
    window.dispatchEvent(new Key('KeyS', 'keyup'));
    // Another key does not change that.
    window.dispatchEvent(new Key('KeyA'));
    expect(input.controls(g)).toEqual({ ...push, left: true, byScreen: true });
    window.dispatchEvent(new Key('KeyA', 'keyup'));
    input[from] = () => NO_INPUT;
    expect(input.controls(g)).toEqual(NO_INPUT);
  }
});
