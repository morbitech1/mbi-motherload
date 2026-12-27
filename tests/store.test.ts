// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://gravelheart.someone.workers.dev/16/" }
import { beforeEach, describe, expect, it } from 'vitest';
import { hasSave, loadGame, saveGame } from '../src/sim/save';
import { storeFor } from '../src/store';
import { plainGame } from './helpers';
import { begin, play, tap } from './page';

const keys = (): string[] => Object.keys(localStorage).sort();

function save(path: string, cash: number): void {
  const game = plainGame();
  game.cash = cash;
  saveGame(storeFor(localStorage, path), game);
}

function savedCash(path: string): number | null {
  const result = loadGame(storeFor(localStorage, path));
  return result.kind === 'loaded' ? result.game.cash : null;
}

beforeEach(() => localStorage.clear());

describe('the save', () => {
  it.each(['/', '/index.html', '/16x/', '/game/16/'])('keeps its present key at %s', (path) => {
    save(path, 5);
    expect(keys()).toEqual(['gravelheart.save']);
  });

  it('is separate for the published game and for each preview', () => {
    save('/', 1);
    save('/16/', 2);
    save('/17/', 3);
    expect(['/', '/16/', '/17/'].map(savedCash)).toEqual([1, 2, 3]);
    expect(keys()).toEqual(['16/gravelheart.save', '17/gravelheart.save', 'gravelheart.save']);
  });

  it('is not there in a preview when only the published game has one, and removing it there changes nothing', () => {
    save('/', 1);
    expect(hasSave(storeFor(localStorage, '/16/'))).toBe(false);
    storeFor(localStorage, '/16/').removeItem('gravelheart.save');
    expect(savedCash('/')).toBe(1);
  });
});

it('keeps the real save when somebody plays the page of a preview', () => {
  expect(location.pathname).toBe('/16/');
  localStorage.setItem('gravelheart.save', 'the real save');
  const game = begin(plainGame());
  game.rig.x = 25;
  play(0.2);
  tap('KeyE');
  expect(keys()).toEqual(['16/gravelheart.save', 'gravelheart.save']);
  expect(localStorage.getItem('gravelheart.save')).toBe('the real save');
});

it('is the only way to the browser storage', () => {
  const files = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });
  const uses = Object.entries(files).flatMap(([file, text]) => text.split(/\r?\n/)
    .filter((line) => /localStorage|sessionStorage|indexedDB|\.cookie/.test(line) && !/^\s*(\/\*|\*|\/\/)/.test(line))
    .map((line) => `${file}: ${line}`));
  expect(uses).toEqual(['../src/main.ts: const store = storeFor(window.localStorage, window.location.pathname);']);
});
