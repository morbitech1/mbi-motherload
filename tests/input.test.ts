import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input, type Command } from '../src/input';
import { createGame, NO_INPUT, type Controls } from '../src/sim/state';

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

describe('a tap between two steps of the game', () => {
  /** What the next steps get. */
  const steps = (input: Input, count: number): readonly boolean[] => Array.from({ length: count }, () => input.controls(createGame(1)).down);

  it('is there for one step, and so is the gap between two of them: a key', () => {
    const input = new Input(() => true, () => {});
    const turn = (...types: ('keydown' | 'keyup')[]): void => { for (const type of types) window.dispatchEvent(new Key('ArrowDown', type)); };
    turn('keydown', 'keyup');
    expect(steps(input, 3)).toEqual([true, false, false]);
    turn('keydown', 'keyup', 'keydown');
    expect(steps(input, 4)).toEqual([true, false, true, true]);
    turn('keyup', 'keydown');
    expect(steps(input, 3)).toEqual([false, true, true]);
    turn('keyup');
    expect(steps(input, 2)).toEqual([false, false]);
  });

  it.each(['stick', 'pointer'] as const)('is there for one step, and so is the gap between two of them: the %s', (from) => {
    const input = new Input(() => true, () => {});
    const push = (...downs: boolean[]): void => { for (const down of downs) input[from].set({ isOn: down, asks: () => ({ ...NO_INPUT, down }) }); };
    push(true, false);
    expect(steps(input, 3)).toEqual([true, false, false]);
    push(true, false, true);
    expect(steps(input, 4)).toEqual([true, false, true, true]);
    push(false, true);
    expect(steps(input, 3)).toEqual([false, true, true]);
    // A thumb that moves many times between two steps is one push, and only its last place counts.
    input[from].set({ isOn: true, asks: () => ({ ...NO_INPUT, left: true }) });
    input[from].set({ isOn: true, asks: () => ({ ...NO_INPUT, right: true }) });
    expect(input.controls(createGame(1))).toEqual({ ...NO_INPUT, right: true });
  });

  it('is nothing to the rig if it was for a menu, or if the window lost the keys', () => {
    let playing = false;
    const input = new Input(() => playing, () => {});
    const tap = (): void => { for (const type of ['keydown', 'keyup'] as const) window.dispatchEvent(new Key('ArrowDown', type)); };
    tap();
    playing = true;
    expect(steps(input, 2)).toEqual([false, false]);
    // The same for a key that the rig has seen before.
    tap();
    expect(steps(input, 2)).toEqual([true, false]);
    playing = false;
    tap();
    playing = true;
    expect(steps(input, 2)).toEqual([false, false]);
    // One that is still down after the menu works.
    playing = false;
    window.dispatchEvent(new Key('ArrowDown', 'keydown'));
    playing = true;
    expect(steps(input, 2)).toEqual([true, true]);
    // This one closes a menu.
    const close = (e: Event): void => { e.preventDefault(); };
    const later = new EventTarget();
    vi.stubGlobal('window', later);
    later.addEventListener('keydown', close);
    const other = new Input(() => true, () => {});
    tap();
    expect(steps(other, 2)).toEqual([false, false]);
    later.removeEventListener('keydown', close);
    tap();
    window.dispatchEvent(new Event('blur'));
    expect(steps(other, 2)).toEqual([false, false]);
  });
});

it('says whether a thumb or a finger is down, but not together with a key for Down, because that means Down', () => {
  const input = new Input(() => true, () => {});
  const g = createGame(1);
  const push = { ...NO_INPUT, down: true };
  for (const from of ['stick', 'pointer'] as const) {
    const ask = (controls: Controls): void => { input[from].set({ isOn: controls.byScreen === true, asks: () => controls }); };
    ask({ ...NO_INPUT, byScreen: true });
    expect(input.controls(g)).toEqual({ ...NO_INPUT, byScreen: true });
    ask({ ...push, byScreen: true });
    expect(input.controls(g)).toEqual({ ...push, byScreen: true });
    window.dispatchEvent(new Key('KeyS'));
    expect(input.controls(g)).toEqual(push);
    window.dispatchEvent(new Key('KeyS', 'keyup'));
    // Another key does not change that.
    window.dispatchEvent(new Key('KeyA'));
    expect(input.controls(g)).toEqual({ ...push, left: true, byScreen: true });
    window.dispatchEvent(new Key('KeyA', 'keyup'));
    ask(NO_INPUT);
    expect(input.controls(g)).toEqual(NO_INPUT);
  }
});
