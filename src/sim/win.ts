import { WORLD } from '../config';
import { payInTurn } from '../data/bosses';
import { count, isRecord, parseBoss, storeBoss, type BossOfRun, type SaveStore } from './save';
import type { Game } from './state';

const KEY = 'gravelheart.win';

/** What the story and the summary after a win tell about the run. */
export type Win = BossOfRun & Pick<Game, 'seed' | 'deepestRow' | 'playTime' | 'echoes'>;

/**
 * Keeps a win until the driver has seen its end, because the page can close before that. It only tells about
 * the run. Its echoes are in the profile already. It has a place of its own, so no older version in another
 * tab touches it.
 */
export function keepWin(store: SaveStore, win: Win): void {
  const { seed, deepestRow, playTime, echoes } = win;
  try {
    store.setItem(KEY, JSON.stringify({ seed, ...storeBoss(win), deepestRow, playTime, echoes }));
  } catch {
    // The ending is then lost if the page closes, but not the echoes.
  }
}

/** The win whose end the driver has not seen. Null if there is none, or if nobody can tell which boss it was. */
export function loadWin(store: SaveStore): Win | null {
  const data = readWin(store);
  if (!isRecord(data)) return null;
  const { seed, bossNumber } = data;
  if (typeof seed !== 'number' || typeof bossNumber !== 'number' || !Number.isSafeInteger(bossNumber) || bossNumber < 0) return null;
  const boss = parseBoss(data);
  if (!boss) return null;
  return {
    seed, ...boss,
    // An older version has paid already, and did not say how much.
    bossPay: isRecord(data['boss']) ? boss.bossPay : payInTurn(boss.bossNumber),
    deepestRow: count(data['deepestRow'], WORLD.soilRows + WORLD.chamberRows),
    playTime: count(data['playTime']), echoes: count(data['echoes']),
  };
}

function readWin(store: SaveStore): unknown {
  try {
    return JSON.parse(store.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** The driver has seen the end of this win. Another tab may have won a different run since, and that one stays. */
export function forgetWin(store: SaveStore, win: Win): void {
  if (loadWin(store)?.seed === win.seed) store.removeItem(KEY);
}

export { KEY as WIN_KEY };
