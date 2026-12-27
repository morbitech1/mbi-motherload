import type { SaveStore } from './sim/save';

/**
 * The preview of a pull request lies at /<number>/, on the same address as the published game, so both
 * share one localStorage. There, this puts the number in front of every key, for example
 * `16/gravelheart.save`, so a preview never touches the player's real save.
 */
export function storeFor(storage: SaveStore, path: string): SaveStore {
  const number = /^\/(\d+)(?:\/|$)/.exec(path)?.[1];
  if (number === undefined) return storage;
  return {
    getItem: (key) => storage.getItem(`${number}/${key}`),
    setItem: (key, value) => storage.setItem(`${number}/${key}`, value),
    removeItem: (key) => storage.removeItem(`${number}/${key}`),
  };
}
