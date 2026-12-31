// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUT, FLIP, SLAM } from '../src/config';
import { drawBallast, drawRig, drawTurnClock } from '../src/render/rigArt';
import { CEILING } from '../src/sim/arena';
import { cutTiles, cutWait } from '../src/sim/augments/cut';
import { flipRest, flipSeconds } from '../src/sim/augments/flip';
import { canSmash, slamRows } from '../src/sim/augments/slam';
import { fuelToTurnBack } from '../src/sim/home';
import { loadGame, SAVE_KEY, serialize } from '../src/sim/save';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { makeStore, plainGame, putInCell, withAugment } from './helpers';
import { begin, button, currentGame, play, playUntil, reload, tap } from './page';
import { makeContext } from './recorder';

// The higher levels of these moves only change what these functions say. The rules, the saves, and the screen have to follow.
vi.mock('../src/render/rigArt', { spy: true });
vi.mock('../src/sim/augments/cut', { spy: true });
vi.mock('../src/sim/augments/flip', { spy: true });
vi.mock('../src/sim/augments/slam', { spy: true });

const [COLUMN, ROW] = [20, 60];
let game: Game;

function start(id: 'cut' | 'flip' | 'slam', tier = 6): void {
  localStorage.clear();
  game = plainGame();
  putInCell(game, COLUMN, ROW);
  begin(withAugment(game, id, tier));
  Object.assign(game.upgrades, { hull: 5, tank: 4 });
  Object.assign(game.rig, { hull: maxHull(game), fuel: maxFuel(game) });
  game.tremorIn = 1e9;
  play(0.1);
}

function reloaded(): Game {
  reload();
  button('continue').click();
  return currentGame();
}

const sign = (move: 'cut' | 'flip'): { readonly text: string; readonly share: number; readonly classes: readonly string[] } => {
  const root = document.querySelectorAll<HTMLElement>('.hotbar .move')[move === 'cut' ? 0 : 1]!;
  return { text: root.querySelector('.move-wait')?.textContent ?? '', share: Number(root.style.getPropertyValue('--wait')), classes: [...root.classList] };
};
const clock = (): readonly unknown[] => vi.mocked(drawTurnClock).mock.lastCall?.slice(2, 4) ?? [];

beforeEach(() => { vi.mocked(drawTurnClock).mockClear(); });
afterEach(() => { for (const each of [cutTiles, cutWait, flipRest, flipSeconds, canSmash, slamRows]) vi.mocked(each).mockReset(); });

describe('Wrong way up for 10 seconds', () => {
  beforeEach(() => {
    vi.mocked(flipSeconds).mockReturnValue(10);
    vi.mocked(flipRest).mockReturnValue(7);
    start('flip');
    tap('KeyQ');
    play(1.02);
  });

  it('shows on the button and on the clock around the rig how much of it is left', () => {
    expect(game.flip.left).toBeCloseTo(9, 1);
    expect(sign('flip')).toMatchObject({ text: '9', share: expect.closeTo(0.9, 1) });
    expect(clock()).toEqual([expect.closeTo(0.9, 1), false]);
    playUntil(() => game.flip.left < FLIP.warn);
    expect(clock()[1]).toBe(true);
    playUntil(() => game.flip.pull > 0);
    expect(game.flip.wait).toBeCloseTo(7, 1);
    expect(sign('flip')).toMatchObject({ text: '7', share: expect.closeTo(1, 1) });
  });

  it('goes on after a reload with the time and the wait that it had', () => {
    const { flip } = reloaded();
    expect(flip.pull).toBe(-1);
    expect(flip.left).toBeCloseTo(9, 1);
    expect(flip.wait).toBe(7);
  });

  it('is no longer than at tier 3 once the rig comes into a chamber', () => {
    vi.mocked(flipSeconds).mockImplementation(({ rig }) => (rig.y > CEILING ? 5 : 10));
    Object.assign(game.rig, { y: CEILING + 5, vy: 0 });
    play(0.1);
    expect(game.flip.left).toBeLessThanOrEqual(5);
  });
});

describe('Wrong way up without an end', () => {
  beforeEach(() => {
    vi.mocked(flipSeconds).mockReturnValue(null);
    start('flip');
    tap('KeyQ');
    play(1);
  });

  it('goes on until the driver presses again, and shows no number', () => {
    play(70);
    expect(game.flip.pull).toBe(-1);
    expect(sign('flip')).toMatchObject({ text: '', share: 1 });
    expect(sign('flip').classes).toContain('on');
    expect(sign('flip').classes).not.toContain('ready');
    expect(clock()).toEqual([1, false]);
    tap('KeyQ');
    play(0.1);
    expect(game.flip.pull).toBe(1);
  });

  it('does not end with a double press at its beginning', () => {
    tap('KeyQ');
    play(1);
    expect(game.flip.pull).toBe(1);
    game.flip.wait = 0;
    tap('KeyQ');
    play(0.1);
    tap('KeyQ');
    play(1);
    expect(game.flip.pull).toBe(-1);
  });

  it('goes on after a reload', () => {
    const { flip } = reloaded();
    play(20);
    expect(flip.pull).toBe(-1);
  });

  it('needs no more fuel for the way home than a turn that is about to end', () => {
    const endless = fuelToTurnBack(game);
    vi.mocked(flipSeconds).mockReset();
    game.flip.left = 0;
    expect(endless).toBeCloseTo(fuelToTurnBack(game), 5);
  });

  it('ends with the fuel', () => {
    game.rig.fuel = 1;
    playUntil(() => game.flip.pull > 0, 30);
    expect(game.status.kind).toBe('active');
  });
});

describe('Short cut over 6 tiles', () => {
  const pose = (): Parameters<typeof drawRig>[1] | undefined => vi.mocked(drawRig).mock.lastCall?.[1];

  beforeEach(() => {
    vi.mocked(cutTiles).mockReturnValue(6);
    vi.mocked(cutWait).mockReturnValue(4);
    start('cut');
  });

  it('goes that far, and the button and the tooth wait as long as it says', () => {
    tap('KeyE');
    playUntil(() => game.rig.action.kind === 'free' && game.cut.wait > 0);
    expect(Math.floor(game.rig.x)).toBe(COLUMN + 6);
    expect(game.cut.wait).toBeCloseTo(4, 1);
    playUntil(() => game.cut.wait <= 1);
    expect(sign('cut')).toMatchObject({ text: '1', share: expect.closeTo(0.25, 1) });
    expect(pose()?.tooth).toBeCloseTo(0.75, 1);
  });

  it('goes on after a reload as far as it would have gone', () => {
    tap('KeyE');
    play(0.03);
    expect(game.rig.action).toMatchObject({ kind: 'charging', left: expect.closeTo(5.6, 0) });
    const next = reloaded();
    tap('Escape');
    playUntil(() => next.rig.action.kind === 'free' && next.cut.wait > 0);
    expect(Math.floor(next.rig.x)).toBe(COLUMN + 6);
  });

  it('can point down, on the screen and in a save, but only from tier 5 on', () => {
    const down = { kind: 'charging', dir: 0, left: 3, elapsed: 0, counts: false } as const;
    for (const [tier, action] of [[5, down], [4, { kind: 'free' }]] as const) {
      start('cut', tier);
      game.rig.action = { ...down };
      play(1 / 60);
      expect(pose()).toMatchObject({ dig: 'down', charging: true });
      game.rig.action = { ...down };
      expect(reloaded().rig.action).toMatchObject({ kind: action.kind, ...(action.kind === 'charging' && { dir: 0 }) });
    }
  });
});

describe('Dead weight for 8 rows', () => {
  it('shows an arrow for each of them while it falls, and breaks them', () => {
    vi.mocked(slamRows).mockReturnValue(8);
    vi.mocked(canSmash).mockReturnValue(true);
    start('slam');
    for (let y = ROW - 14; y <= ROW; y++) setCell(game.world, COLUMN, y, CELL.empty);
    Object.assign(game.rig, { y: ROW - 13.5, fallFrom: ROW - 13.5, vy: 0, grounded: false });
    vi.mocked(drawBallast).mockClear();
    playUntil(() => game.rig.vy > 5);
    tap('ArrowDown');
    playUntil(() => game.rig.slamming);
    play(1 / 60);
    expect(vi.mocked(drawBallast).mock.lastCall?.slice(1, 3)).toEqual([8, true]);
    playUntil(() => !game.rig.slamming);
    expect(Array.from({ length: 9 }, (_, i) => getCell(game.world, COLUMN, ROW + 1 + i) === CELL.empty)).toEqual([...Array.from({ length: 8 }, () => true), false]);
  });

  it('draws no more arrows than the lamp can light', () => {
    const lines = (rows: number): number => {
      const ctx = makeContext(100, 100);
      drawBallast(ctx, rows, false, 0);
      return ctx.calls.filter(({ name }) => name === 'stroke').length;
    };
    expect(lines(3)).toBeGreaterThan(lines(2));
    expect(lines(12)).toBeGreaterThan(lines(11));
    expect(lines(60)).toBe(lines(12));
  });
});

describe('a wait in a save', () => {
  function stored(change: (data: Record<string, unknown>) => void): Game {
    const store = makeStore();
    const data: Record<string, unknown> = JSON.parse(serialize(game));
    change(data);
    store.setItem(SAVE_KEY, JSON.stringify(data));
    const result = loadGame(store);
    if (result.kind !== 'loaded') throw new Error(result.kind);
    return result.game;
  }
  const waits = (seconds: number): readonly [cut: number, flip: number] => {
    const { cut, flip } = stored((data) => { data['cut'] = { wait: seconds, asked: 0 }; data['flip'] = { ...game.flip, wait: seconds }; });
    return [cut.wait, flip.wait];
  };
  beforeEach(() => { game = plainGame(); });

  it('can be as long as the augment says', () => {
    vi.mocked(cutWait).mockReturnValue(40);
    vi.mocked(flipRest).mockReturnValue(50);
    expect(waits(35)).toEqual([35, 35]);
    expect(waits(1e9)).toEqual([40, 50]);
  });

  it('can be left from a chamber, where it is longer', () => {
    vi.mocked(cutWait).mockReturnValue(2);
    vi.mocked(flipRest).mockReturnValue(3);
    expect(waits(CUT.wait)).toEqual([CUT.wait, CUT.wait]);
    expect(waits(1e9)).toEqual([CUT.wait, FLIP.wait]);
  });

  it('is the whole one if the save is damaged there', () => {
    vi.mocked(cutWait).mockReturnValue(2);
    vi.mocked(flipRest).mockReturnValue(3);
    const { cut, flip } = stored((data) => { data['cut'] = 7; data['flip'] = 'x'; });
    expect([cut.wait, flip.wait, flip.pull]).toEqual([2, 3, 1]);
  });
});

describe('a run without augments', () => {
  it('has the numbers of tier 3', () => {
    game = plainGame();
    expect([cutTiles(game), cutWait(game), flipSeconds(game), flipRest(game)]).toEqual([CUT.tiles, CUT.wait, FLIP.seconds, FLIP.wait]);
    expect([3, 8, 12, 99].map((tiles) => slamRows(game, tiles))).toEqual([1, 2, SLAM.maxRows, SLAM.maxRows]);
    expect([11, 12].map((tiles) => canSmash(game, tiles))).toEqual([false, true]);
  });
});
