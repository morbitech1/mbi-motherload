import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Input, type Command } from '../src/input';

class Key extends Event {
  readonly ctrlKey = false;
  readonly metaKey = false;
  readonly altKey = false;
  readonly repeat = false;
  constructor(readonly code: string) { super('keydown', { cancelable: true }); }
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
