// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { GALLERY } from '../src/data/jobs';
import { Fog, shadeAt } from '../src/render/fog';
import { Effects } from '../src/render/fx';
import { buildGroundSprites } from '../src/render/ground';
import { drawPointers, pointerTargets, type Room } from '../src/render/pointers';
import { Scene } from '../src/render/scene';
import { Terrain } from '../src/render/terrain';
import { textScale } from '../src/render/view';
import type { Job } from '../src/sim/jobs';
import { sightAt } from '../src/sim/sight';
import { createGame, type Game } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { plainGame, putInCell, run } from './helpers';

interface Call { readonly name: string; readonly args: readonly unknown[] }
type Recorded = CanvasRenderingContext2D & { readonly calls: Call[] };

/** A 2D context that writes down what is drawn, because jsdom has none. */
function recorder(canvas: HTMLCanvasElement): Recorded {
  const calls: Call[] = [];
  const known: Record<string | symbol, unknown> = {
    canvas, calls,
    measureText: () => ({ width: 0 }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  };
  return new Proxy(Object.create(null), {
    get: (_, key) => known[key] ?? ((...args: unknown[]) => { calls.push({ name: String(key), args }); }),
    set: (_, key, value) => { known[key] = value; return true; },
  });
}

const contexts = new WeakMap<HTMLCanvasElement, Recorded>();
function contextOf(canvas: HTMLCanvasElement): Recorded {
  const ctx = contexts.get(canvas) ?? recorder(canvas);
  contexts.set(canvas, ctx);
  return ctx;
}

beforeEach(() => {
  const getContext: unknown = function (this: HTMLCanvasElement) { return contextOf(this); };
  Object.assign(HTMLCanvasElement.prototype, { getContext });
});
afterEach(() => { vi.restoreAllMocks(); });

function makeContext(width: number, height: number): Recorded {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  return contextOf(canvas);
}

/** The rig in the middle of plain soil, after it looked around. */
function gameAt(x: number, y: number): Game {
  const g = plainGame();
  putInCell(g, x, y);
  run(g, 0.02);
  return g;
}

const ANYWHERE: Room = { left: -100, right: 100, top: -100, bottom: 100 };

/** Pictures drawn on a cell, as the top left corner and the size of each. */
const picturesOn = (ctx: Recorded, left: number, top: number, tile: number): readonly (readonly unknown[])[] =>
  ctx.calls.filter((c) => c.name === 'drawImage').map((c) => c.args.slice(-4)).filter(([x, y]) => x === left && y === top).filter(([, , w]) => w === tile);

describe('how dark the ground is', () => {
  it('is solid where nobody has been, dim where somebody was, and clear around the rig', () => {
    const g = gameAt(10, 60);
    putInCell(g, 30, 60);
    run(g, 0.02);
    expect(shadeAt(g, 20, 60)).toBe(1);
    expect(shadeAt(g, 30, 60)).toBe(0);
    const remembered = shadeAt(g, 10, 60);
    expect(remembered).toBeGreaterThan(0.5);
    expect(remembered).toBeLessThan(0.8);
    for (let x = 30; x < 36; x++) expect(shadeAt(g, x + 1, 60)).toBeGreaterThanOrEqual(shadeAt(g, x, 60));
    expect(shadeAt(g, 36, 60)).toBeGreaterThan(0.5);
  });

  it('is never dark in the sky and in the first two rows', () => {
    const g = gameAt(5, 60);
    for (const y of [-10, -1, 0, 1]) for (const x of [0, 5, 39]) expect(shadeAt(g, x, y)).toBe(0);
    expect(shadeAt(g, 30, 2)).toBe(1);
  });

  it('stays light around an outpost and in the whole chamber around the rig', () => {
    const g = gameAt(5, 60);
    g.outposts.push({ x: 30, row: 60 });
    expect(shadeAt(g, 30, 60)).toBeLessThan(0.3);
    expect(shadeAt(g, 33, 60)).toBeLessThan(0.3);
    expect(shadeAt(g, 35, 60)).toBe(1);
    Object.assign(g.rig, { x: 1, y: WORLD.soilRows + 5 });
    expect(shadeAt(g, 39, WORLD.soilRows + 10)).toBeLessThan(0.3);
  });

  it('lets remembered magma glow, but tells nothing about unseen magma', () => {
    const g = gameAt(10, 60);
    setCell(g.world, 8, 60, CELL.magma);
    setCell(g.world, 20, 60, CELL.magma);
    putInCell(g, 30, 60);
    run(g, 0.02);
    expect(shadeAt(g, 8, 60)).toBeLessThan(shadeAt(g, 7, 60));
    expect(shadeAt(g, 20, 60)).toBe(1);
  });

  it('is not as dark on the way back when the lamp fails, but still darker than in its light', () => {
    const g = plainGame();
    g.seen.fill(1);
    putInCell(g, 20, 300);
    const shade = (lamp: number): number => { g.upgrades.lamp = lamp; return shadeAt(g, 39, 280); };
    expect(shade(0)).toBeLessThan(shade(5) - 0.05);
    expect(shade(0)).toBeGreaterThan(0.5);
    expect(shadeAt(g, 20, 300)).toBe(0);
  });

  it('leaves the open shaft under the rig and magma nearby easy to see, however weak the lamp is', () => {
    const g = plainGame();
    for (let y = 300; y < 305; y++) setCell(g.world, 20, y, CELL.empty);
    setCell(g.world, 24, 300, CELL.magma);
    Object.assign(g.rig, { x: 20.5, y: 300.6 });
    for (let y = 300; y <= 305; y++) for (const x of [19, 20, 21]) expect(shadeAt(g, x, y), `${x}, ${y}`).toBeLessThan(0.45);
    expect(shadeAt(g, 20, 306)).toBe(1);
    expect(shadeAt(g, 24, 300)).toBeLessThan(0.3);
    expect(shadeAt(g, 23, 300)).toBe(1);
  });

  it('is never dark in the chamber during the fight, whatever the lamp is and wherever the rig hides', () => {
    const g = plainGame();
    g.seen.fill(1, WORLD.soilRows * WORLD.width);
    g.keeper.mode = 'fighting';
    for (const y of [WORLD.soilRows - 8, WORLD.soilRows + 1, WORLD.soilRows + 12]) {
      Object.assign(g.rig, { x: 5, y });
      for (const x of [0, 20, 39]) for (const row of [520, 527, 533]) expect(shadeAt(g, x, row), `${x}, ${row} from ${y}`).toBeLessThan(0.3);
    }
  });
});

describe('the fog on the screen', () => {
  /** Draws the fog around a cell and gives back how solid each of its points is, from 0 to 255. */
  function drawFog(fog: Fog, g: Game, dt: number): (x: number, y: number) => number {
    const ctx = makeContext(400, 400);
    fog.draw(ctx, g, { left: 10 * 20, top: 50 * 20, tile: 20 }, dt);
    const picture = ctx.calls.find((c) => c.name === 'drawImage');
    const [small, left, top, width] = picture?.args ?? [];
    if (!(small instanceof HTMLCanvasElement) || typeof left !== 'number' || typeof top !== 'number' || typeof width !== 'number') throw new Error('no fog was drawn');
    const image = contextOf(small).calls.filter((c) => c.name === 'putImageData').at(-1)?.args[0];
    if (typeof image !== 'object' || image === null || !('data' in image) || !(image.data instanceof Uint8ClampedArray)) throw new Error('no fog was painted');
    const { data } = image;
    const size = width / small.width;
    return (x, y) => {
      const column = (x * 20 - 200 - left) / size - 0.5;
      const row = (y * 20 - 1000 - top) / size - 0.5;
      expect([column % 1, row % 1]).toEqual([0, 0]);
      return data[(row * small.width + column) * 4 + 3] ?? -1;
    };
  }

  it('is solid all over an unseen cell, up to its borders, and lets seen cells through', () => {
    const g = gameAt(20, 60);
    const at = drawFog(new Fog(), g, 0);
    let borders = 0;
    for (let y = 52; y < 68; y++) {
      for (let x = 12; x < 28; x++) {
        const unseen = sightAt(g, x, y) === 'unseen';
        if (unseen) {
          for (const dx of [0, 0.5, 1]) for (const dy of [0, 0.5, 1]) expect(at(x + dx, y + dy), `${x + dx}, ${y + dy}`).toBe(255);
          borders += 1;
        } else {
          expect(at(x + 0.5, y + 0.5), `${x}, ${y}`).toBeLessThan(200);
        }
      }
    }
    expect(borders).toBeGreaterThan(50);
    expect(at(20.5, 60.5)).toBe(0);
  });

  it('fades in what comes into sight, and starts over after a trip', () => {
    const g = gameAt(12, 60);
    const fog = new Fog();
    expect(drawFog(fog, g, 0.016)(25.5, 60.5)).toBe(255);
    putInCell(g, 25, 60);
    run(g, 0.02);
    const first = drawFog(fog, g, 0.016)(25.5, 60.5);
    expect(first).toBeGreaterThan(150);
    expect(first).toBeLessThan(255);
    for (let i = 0; i < 60; i++) drawFog(fog, g, 0.016);
    expect(drawFog(fog, g, 0.016)(25.5, 60.5)).toBeLessThan(3);
    putInCell(g, 12, 60);
    run(g, 0.02);
    fog.clear();
    expect(drawFog(fog, g, 0.016)(12.5, 60.5)).toBe(0);
  });
});

describe('the ground on the screen', () => {
  const TILE = 60;
  const corner = { left: 10 * TILE, top: 20 * TILE, tile: TILE };

  it('draws nothing of an unseen cell', () => {
    const g = gameAt(20, 30);
    setCell(g.world, 12, 30, oreCell(0));
    setCell(g.world, 15, 30, oreCell(0));
    for (const cell of [CELL.echo, CELL.gas, CELL.magma, CELL.empty]) {
      setCell(g.world, 12, 31, cell);
      const ctx = makeContext(20 * TILE, 20 * TILE);
      new Terrain().draw(ctx, g, corner, buildGroundSprites(TILE), 0);
      expect(picturesOn(ctx, 2 * TILE, 10 * TILE, TILE)).toHaveLength(0);
      expect(picturesOn(ctx, 2 * TILE, 11 * TILE, TILE)).toHaveLength(0);
      expect(ctx.calls.filter((c) => c.name === 'arc')).toHaveLength(0);
      expect(picturesOn(ctx, 5 * TILE, 10 * TILE, TILE)).toHaveLength(2);
    }
  });

  it('shows remembered ground with everything that is in it now', () => {
    const g = gameAt(20, 30);
    setCell(g.world, 15, 30, oreCell(0));
    putInCell(g, 35, 30);
    expect(sightAt(g, 15, 30)).toBe('remembered');
    const ctx = makeContext(20 * TILE, 20 * TILE);
    new Terrain().draw(ctx, g, corner, buildGroundSprites(TILE), 0);
    expect(picturesOn(ctx, 5 * TILE, 10 * TILE, TILE)).toHaveLength(2);
  });

  describe('with small tiles', () => {
    const SMALL = 20;
    const near = { left: 10 * SMALL, top: 50 * SMALL, tile: SMALL };
    /** Draws one frame, and counts the ready slabs and the single cells in it. */
    const frame = (terrain: Terrain, g: Game, at = near, sprites = small): { slabs: number; cells: number } => {
      const ctx = makeContext(20 * SMALL, 20 * SMALL);
      terrain.draw(ctx, g, at, sprites, 0);
      const pictures = ctx.calls.filter((c) => c.name === 'drawImage').map((c) => c.args.at(-1));
      return { slabs: pictures.filter((size) => size === 10 * at.tile).length, cells: pictures.filter((size) => size === at.tile).length };
    };
    let small: ReturnType<typeof buildGroundSprites>;
    let g: Game;
    beforeEach(() => {
      small = buildGroundSprites(SMALL);
      g = gameAt(20, 60);
      g.seen.fill(1);
    });

    it('prepares a few slabs in each frame, and draws the rest cell by cell until then', () => {
      const terrain = new Terrain();
      const first = frame(terrain, g);
      expect(first.slabs).toBe(4);
      expect(first.cells).toBeGreaterThan(100);
      for (let i = 0; i < 4; i++) frame(terrain, g);
      expect(frame(terrain, g)).toEqual({ slabs: 9, cells: 0 });
    });

    it('paints a slab again when a cell in it or next to it changes', () => {
      const terrain = new Terrain();
      for (let i = 0; i < 4; i++) frame(terrain, g);
      /** Draws a frame, and counts what has gone into the slabs on the screen since they exist. */
      const painted = (): number => {
        const ctx = makeContext(20 * SMALL, 20 * SMALL);
        terrain.draw(ctx, g, near, small, 0);
        return ctx.calls.filter((c) => c.name === 'drawImage').reduce((sum, c) => {
          const [canvas] = c.args;
          return sum + (canvas instanceof HTMLCanvasElement ? contextOf(canvas).calls.length : 0);
        }, 0);
      };
      const before = painted();
      expect(painted()).toBe(before);
      setCell(g.world, 15, 55, oreCell(0));
      const after = painted();
      expect(after).toBeGreaterThan(before);
      // Column 20 is the first of its slab, so the slab to its left shows a new tunnel edge.
      setCell(g.world, 20, 55, CELL.empty);
      expect(painted() - after).toBeGreaterThan((after - before) * 1.5);
    });

    describe('that left the screen', () => {
      const made: HTMLCanvasElement[] = [];
      beforeEach(() => {
        made.length = 0;
        const create = document.createElement.bind(document);
        vi.spyOn(document, 'createElement').mockImplementation((name: string) => {
          const element = create(name);
          if (element instanceof HTMLCanvasElement) made.push(element);
          return element;
        });
      });
      /** All pixels in the canvases of the slabs, without the screen of each frame. */
      const held = (): number => made.reduce((sum, c) => sum + (c.width === 10 * SMALL ? c.width * c.height : 0), 0);
      const work = (): number => made.reduce((sum, c) => sum + (c.width === 10 * SMALL ? contextOf(c).calls.length : 0), 0);
      /** Shows the ground from this row down, until all of its slabs are painted. */
      const goTo = (terrain: Terrain, row: number): void => {
        for (let i = 0; i < 4; i++) frame(terrain, g, { ...near, top: row * SMALL });
      };
      /** Whether the ground from this row down needs no painting. */
      const isReady = (terrain: Terrain, row: number): boolean => {
        const before = work();
        goTo(terrain, row);
        return work() === before;
      };

      it('never leave the screen without ground on a long fall, and hold no more pixels than one more screen', () => {
        const terrain = new Terrain();
        goTo(terrain, 50);
        let most = 0;
        for (let row = 50; row < 450; row++) {
          const { slabs, cells } = frame(terrain, g, { ...near, top: row * SMALL });
          expect(cells, `row ${row}`).toBe(0);
          expect(held(), `row ${row}`).toBeLessThanOrEqual((slabs * 10 * 10 + 20 * 20) * SMALL * SMALL);
          most = Math.max(most, held() - slabs * (10 * SMALL) ** 2);
        }
        expect(most).toBe((20 * SMALL) ** 2);
      });

      it('count as well when the rig drives away to the side', () => {
        const terrain = new Terrain();
        for (const column of [0, 20]) for (let i = 0; i < 4; i++) frame(terrain, g, { ...near, left: column * SMALL });
        const { slabs } = frame(terrain, g, { ...near, left: 20 * SMALL });
        expect(held()).toBe((slabs + 4) * (10 * SMALL) ** 2);
      });

      it('go in the order in which they left it, and not in the order in which they were painted', () => {
        const terrain = new Terrain();
        // Three slabs side by side fit, and one screen has room for four more.
        for (const row of [50, 60, 70, 60, 50]) goTo(terrain, row);
        expect(isReady(terrain, 60)).toBe(true);
        expect(isReady(terrain, 70)).toBe(false);
      });

      it('go at once when the tiles get large', () => {
        const terrain = new Terrain();
        goTo(terrain, 50);
        expect(held()).toBeGreaterThan(0);
        frame(terrain, g, { left: 10 * TILE, top: 50 * TILE, tile: TILE }, buildGroundSprites(TILE));
        expect(held()).toBe(0);
      });
    });

    it('keeps the slabs while the zoom moves, and paints them again once it rests', () => {
      const terrain = new Terrain();
      for (let i = 0; i < 4; i++) frame(terrain, g);
      const moved = { left: 10 * 24, top: 50 * 24, tile: 24 };
      expect(frame(terrain, g, moved).cells).toBe(0);
      const sharp = buildGroundSprites(24);
      for (let i = 0; i < 4; i++) frame(terrain, g, moved, sharp);
      const ctx = makeContext(400, 400);
      terrain.draw(ctx, g, moved, sharp, 0);
      const sizes = ctx.calls.filter((c) => c.name === 'drawImage').map((c) => (c.args[0] instanceof HTMLCanvasElement ? c.args[0].width : 0));
      expect(new Set(sizes)).toEqual(new Set([240]));
    });
  });
});

describe('the scene', () => {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const ratio = window.devicePixelRatio;
  beforeEach(() => { Object.assign(window, { innerWidth: 1280, innerHeight: 760, devicePixelRatio: 1 }); });
  afterEach(() => Object.assign(window, { innerWidth: size.width, innerHeight: size.height, devicePixelRatio: ratio }));

  function frame(scene: Scene, g: Game, fx = new Effects()): void { scene.draw(g, fx, 1, 0.016, null, false); }

  it('hides the Keeper outside the light, and shows all of it once the rig is in the chamber', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const clips = (y: number, mode: 'asleep' | 'fighting' = 'asleep'): number => {
      const g = plainGame();
      g.keeper.mode = mode;
      Object.assign(g.rig, { x: 20, y });
      scene.snapTo(g);
      const { calls } = contextOf(canvas);
      calls.length = 0;
      frame(scene, g);
      return calls.filter((c) => c.name === 'clip').length;
    };
    // The Keeper may have some of its own.
    const usual = clips(WORLD.soilRows + 5);
    expect(clips(WORLD.soilRows - 1)).toBe(usual + 2);
    // In a fight the rig can hide in the shaft, and the Keeper stays in sight.
    expect(clips(WORLD.soilRows - 1, 'fighting')).toBe(clips(WORLD.soilRows + 5, 'fighting'));
  });

  it('glides to a new zoom, and paints new sprites only when it rests there', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = createGame(1);
    scene.snapTo(g);
    const start = scene.corner().tile;
    scene.zoomBy(0.9, g);
    const sheets = (): number => {
      const { calls } = contextOf(canvas);
      const [canvasUsed] = calls.filter((c) => c.name === 'drawImage' && c.args.length === 9).at(-1)?.args ?? [];
      return canvasUsed instanceof HTMLCanvasElement ? canvasUsed.width / 6 : 0;
    };
    const tiles: number[] = [];
    for (let i = 0; i < 12; i++) { frame(scene, g); tiles.push(scene.corner().tile); expect(sheets()).toBe(start); }
    expect(tiles[0]).toBeLessThan(start);
    expect(tiles[0]).toBeGreaterThan(start * 0.9 + 2);
    expect([...tiles].sort((a, b) => b - a)).toEqual(tiles);
    const now = vi.spyOn(performance, 'now');
    let clock = 0;
    now.mockImplementation(() => (clock += 5)); // Every sheet uses up the time of its frame.
    for (let i = 0; i < 20; i++) frame(scene, g);
    expect(scene.corner().tile).toBe(Math.round(start * 0.9));
    expect(sheets()).toBe(start);
    for (let i = 0; i < 80; i++) frame(scene, g);
    expect(sheets()).toBe(Math.round(start * 0.9));
  });

  it('keeps the zoom when the window changes its size', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas, 0.7);
    const g = createGame(1);
    scene.snapTo(g);
    expect(scene.corner().tile).toBe(41);
    Object.assign(window, { innerWidth: 1920, innerHeight: 1080 });
    scene.resize();
    frame(scene, g);
    expect(scene.corner().tile).toBe(58);
  });

  it('shows a new place at once after a trip, without fading', () => {
    const scene = new Scene(document.createElement('canvas'));
    const clear = vi.spyOn(Fog.prototype, 'clear');
    scene.snapTo(plainGame());
    expect(clear).toHaveBeenCalledOnce();
  });

  it('gives magma a glow, but only once it has been seen', () => {
    const glows = (x: number): number => {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas);
      const g = gameAt(20, 60);
      setCell(g.world, x, 60, CELL.magma);
      scene.snapTo(g);
      frame(scene, g);
      const { tile } = scene.corner();
      return contextOf(canvas).calls.filter((c) => c.name === 'drawImage' && c.args.at(-1) === tile * 2.8).length;
    };
    expect(glows(18)).toBe(1);
    expect(glows(12)).toBe(0);
  });

  describe('over the fog', () => {
    const survey = (row: number): Job => ({
      kind: 'survey', pay: 100, accepted: true,
      markers: [{ x: 14, row, reached: true }, { x: 17, row, reached: false }, { x: 26, row, reached: false }],
    });
    /** Things that can be on the screen, each around this row. */
    const THINGS: readonly (readonly [string, (g: Game, fx: Effects, row: number) => void])[] = [
      ['a survey', (g, _, row) => { g.jobs.push(survey(row)); }],
      ['an outpost', (g, _, row) => { g.outposts.push({ x: 22, row }); }],
      ['a charge', (g, _, row) => { g.charges.push({ x: 18, y: row, radius: 2, keeperDamage: 0, maxRock: 1, fuse: 1 }); }],
      ['particles', (_, fx, row) => { fx.burst(20, row, 12, ['#fff'], 3); }],
      ['magma', (g, _, row) => { setCell(g.world, 21, row, CELL.magma); g.seen.fill(1); }],
      ['shards of the Keeper', (g) => { g.keeper.shards.push({ x: 20, y: WORLD.soilRows + 6, vx: 1, vy: 0, left: 1 }); }],
    ];

    it.each([
      ['in the chamber', WORLD.soilRows + 6, WORLD.soilRows - 2, THINGS],
      ['in town', -RIG.halfHeight, 4, THINGS.filter(([name]) => !name.includes('Keeper'))],
    ])('are only labels and arrows %s', (_, y, row, things) => {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas, 0.6);
      const g = plainGame();
      g.jobs.length = 0;
      Object.assign(g.rig, { x: 20, y });
      scene.snapTo(g);
      const fx = new Effects();
      fx.label(20, y, 'Hello', '#fff');

      const { calls } = contextOf(canvas);
      const drawFog = Fog.prototype.draw;
      let fogAt = 0;
      vi.spyOn(Fog.prototype, 'draw').mockImplementation(function (this: Fog, ...args) { drawFog.apply(this, args); fogAt = calls.length; });
      /** Draws a frame and gives back how much of it is under the fog. */
      const check = (name: string): number => {
        calls.length = 0;
        fogAt = 0;
        frame(scene, g, fx);
        const { left, top, tile } = scene.corner();
        expect(top + canvas.height, name).toBeGreaterThan(y * tile);
        expect(top, name).toBeLessThan(row * tile);
        const alone = makeContext(canvas.width, canvas.height);
        alone.setTransform(tile, 0, 0, tile, -left, -top);
        drawPointers(alone, g, textScale(tile, 1), ANYWHERE, new Map());
        fx.drawLabels(alone, textScale(tile, 1));
        expect(alone.calls.map((c) => c.args[0]), name).toContain('Hello');
        expect(calls.slice(fogAt), name).toEqual(alone.calls);
        return fogAt;
      };

      for (let i = 0; i < 20; i++) frame(scene, g, fx); // By then the ground has all its slabs.
      let before = check('nothing else');
      for (const [name, add] of things) {
        add(g, fx, row);
        const now = check(name);
        expect(now, `${name} is on the screen`).toBeGreaterThan(before);
        before = now;
      }
    });
  });

  it('shakes the fog together with the ground', () => {
    const scene = new Scene(document.createElement('canvas'));
    const g = gameAt(20, 60);
    scene.snapTo(g);
    const ground = vi.spyOn(Terrain.prototype, 'draw');
    const fog = vi.spyOn(Fog.prototype, 'draw');
    const fx = new Effects();
    fx.addShake(0.6);
    frame(scene, g, fx);
    const shaken = ground.mock.lastCall?.[2];
    expect(shaken).not.toEqual(scene.corner());
    expect(fog.mock.lastCall?.[2]).toEqual(shaken);
  });

  it('never draws the tip of an arrow past what it points at', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    for (const scale of [1, 2.4]) {
      for (const away of [2, 3, 4, 8]) {
        g.jobs.splice(0, g.jobs.length, { kind: 'survey', markers: [{ x: 20 + away, row: 300, reached: false }], pay: 1, accepted: true });
        const ctx = makeContext(100, 100);
        drawPointers(ctx, g, scale, ANYWHERE, new Map());
        const [x] = ctx.calls.find((c) => c.name === 'translate')?.args ?? [];
        if (typeof x !== 'number') throw new Error('no arrow was drawn');
        // The tip is 0.3 further on.
        expect(x + 0.3 * scale, `${away} away at ${scale}`).toBeLessThan(20.5 + away);
        expect(x, `${away} away at ${scale}`).toBeGreaterThan(20.8);
      }
    }
  });

  /** The arrows and labels as they were drawn, as boxes with half their size, in tiles from the rig. */
  function drawnPointers(g: Game, scale: number, places = new Map<string, number>(), room = ANYWHERE): { arrow: Box; label: Box }[] {
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, scale, room, places);
    return pointersIn(ctx.calls, g, scale);
  }
  function pointersIn(calls: readonly Call[], g: Game, scale: number): { arrow: Box; label: Box }[] {
    const moves = calls.filter((c) => c.name === 'translate').map(({ args: [x, y] }) => [Number(x), Number(y)] as const);
    return calls.filter((c) => c.name === 'fillText').map(({ args: [text] }, i) => {
      const [[x, y] = [NaN, NaN], [aside, down] = [NaN, NaN]] = moves.slice(i * 2);
      const arrow = { x: x - g.rig.x, y: y - g.rig.y, w: 0.2 * scale, h: 0.2 * scale };
      // The widest letters of this size are about 0.14 tiles wide.
      return { arrow, label: { x: arrow.x + aside * scale, y: arrow.y + down * scale, w: String(text).length * 0.065 * scale, h: 0.12 * scale } };
    });
  }
  interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  const cover = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;
  /** A survey and nothing else. */
  const survey = (g: Game, ...cells: readonly (readonly [x: number, row: number])[]): void => {
    g.jobs.splice(0, g.jobs.length, { kind: 'survey', markers: cells.map(([x, row]) => ({ x, row, reached: false })), pay: 1, accepted: true });
  };

  it.each([1, 1.6, 2.4])('keeps every arrow and label free when targets lie close together, and every arrow on the line to its target: size %d', (scale) => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells: [number, number][] = [[20, 320], [20, 330], [21, 331]];
    for (let row = 296; row <= 306; row++) for (let x = 17; x <= 23; x++) if (Math.hypot(x - 20, row - 300) > 2.5) cells.push([x, row]);
    let pairs = 0;
    for (const [i, first] of cells.entries()) for (const second of cells.slice(i + 1)) {
      survey(g, first, second);
      const drawn = drawnPointers(g, scale);
      if (drawn.length < 2) continue;
      pairs++;
      const name = `${first} and ${second}`;
      const [a, b] = drawn;
      if (!a || !b) throw new Error('two arrows were expected');
      expect(cover(a.arrow, b.label) || cover(b.arrow, a.label) || cover(a.label, b.label), name).toBe(false);
      expect(cover(a.arrow, b.arrow), name).toBe(false);
      const targets = pointerTargets(g);
      for (const [k, { arrow }] of drawn.entries()) {
        const { dx, dy } = targets[k] ?? { dx: NaN, dy: NaN };
        const [away, far] = [Math.hypot(arrow.x, arrow.y), Math.hypot(dx, dy)];
        expect((arrow.x * dx + arrow.y * dy) / away / far, name).toBeCloseTo(1, 9);
        expect(away + 0.3 * scale, name).toBeLessThan(far);
      }
    }
    expect(pairs).toBeGreaterThan(1_000);
  });

  it('moves the arrow to the farther of two targets outward, where there is room', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 330], [20, 320]);
    const [closer, farther] = drawnPointers(g, 1).map(({ arrow }) => arrow.y);
    expect(closer).toBeCloseTo(2.5, 9);
    expect(farther).toBeCloseTo(3.8, 9);
  });

  it.each([1, 1.6, 2.4])('keeps every arrow and label off the rig, wherever two close targets are: size %d', (scale) => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const rig: Box = { x: 0, y: 0, w: RIG.halfWidth, h: RIG.halfHeight };
    const cells = [298, 299, 300, 301, 302].flatMap((row) => [16, 17, 18, 19, 20, 21, 22, 23, 24].map((x) => [x, row] as const));
    for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
      survey(g, a, b);
      for (const { arrow, label } of drawnPointers(g, scale)) {
        expect(cover(label, rig), `${a} and ${b}`).toBe(false);
        expect(Math.hypot(arrow.x, arrow.y), `${a} and ${b}`).toBeGreaterThan(0.8 - 1e-9);
      }
    }
  });

  it('moves an arrow inward only as far as it has to, and never onto the rig', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 303], [20, 304]);
    const [inner = NaN, outer = NaN] = drawnPointers(g, 2.4).map(({ arrow }) => Math.hypot(arrow.x, arrow.y) / 2.4);
    expect(outer - inner).toBeGreaterThan(0.5);
    expect(outer - inner).toBeLessThan(0.55 + 1e-9);
    // In the dark, a gallery can be out of the light right below the rig.
    putInCell(g, 20, 500);
    Object.assign(g.rig, { x: 20.4, y: 500.5 });
    g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow: 502, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    expect(drawnPointers(g, 1).map(({ arrow }) => Math.hypot(arrow.x, arrow.y))).toEqual([expect.closeTo(0.8, 9)]);
  });

  it('moves an arrow outward only where a closer one points in nearly the same direction', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const outer = (x: number, row: number): number => {
      survey(g, [20, 320], [x, row]);
      const arrow = drawnPointers(g, 1)[1]?.arrow;
      return Math.hypot(arrow?.x ?? NaN, arrow?.y ?? NaN);
    };
    expect(outer(30, 329)).toBeCloseTo(3.8, 9); // 19 degrees apart
    expect(outer(37, 326)).toBeCloseTo(2.5, 9); // 34 degrees apart
  });

  it('says what each arrow points at, and how far that is', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    g.rig.y = 300.6;
    const labels = (): unknown[] => {
      const ctx = makeContext(100, 100);
      drawPointers(ctx, g, 1, ANYWHERE, new Map());
      return ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    };
    const gallery = (fromRow: number): Job => ({ kind: 'gallery', fromRow, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    g.outposts.push({ x: 20, row: 280 });
    g.jobs.splice(0, g.jobs.length, gallery(310),
      { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 330, side: null, found: [0, 0] }, pay: 1, accepted: true });
    expect(labels()).toEqual(['Gallery 47 m', 'Outpost 101 m', 'Ore 147 m']);
    survey(g, [32, 300]);
    g.jobs.push(gallery(260));
    expect(labels()).toEqual(['60 m', 'Outpost 101 m', `Gallery ${Math.round((40.6 - GALLERY.rows) * 5)} m`]);
  });

  it('has no arrow to a gallery that is done, or whose nearest row is in the light', () => {
    const g = plainGame();
    putInCell(g, 20, 100);
    const count = (fromRow: number, dug = 0): number => {
      const columns = Array.from({ length: dug }, (_, x) => x);
      g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow, tiles: 9, dug, width: 9, columns, pay: 1, accepted: true });
      return pointerTargets(g).length;
    };
    expect([count(120), count(120, 8), count(120, 9)]).toEqual([1, 1, 0]);
    // The light ends inside a band that lies above, so only its last row counts.
    const lit = Array.from({ length: 30 }, (_, up) => 99 - up).filter((row) => sightAt(g, 20, row) === 'lit' && g.rig.y - row - 1 > 0);
    const top = Math.min(...lit);
    expect(sightAt(g, 20, top - GALLERY.rows + 1)).not.toBe('lit');
    expect([count(top - GALLERY.rows + 1), count(top - GALLERY.rows)]).toEqual([0, 1]);
  });

  it('keeps arrows apart that lie on one line, also when others lie next to them', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells = [303, 308, 313, 318, 323].flatMap((row) => [21, 23, 25, 27, 29, 31].map((x) => [x, row] as const));
    for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
      survey(g, a, b);
      g.jobs.push(
        { kind: 'gallery', fromRow: 306, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
        { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 309, side: null, found: [0, 0] }, pay: 1, accepted: true },
      );
      const drawn = drawnPointers(g, 1);
      expect(drawn).toHaveLength(4);
      expect(drawn.some((one, k) => drawn.slice(k + 1).some((other) => cover(one.arrow, other.arrow))), `${a} and ${b}`).toBe(false);
    }
  });

  it.each([[390, 844], [844, 390]])('keeps every arrow and label on the screen and off the controls: %d x %d', (width, height) => {
    const { innerWidth, innerHeight, devicePixelRatio } = window;
    Object.assign(window, { innerWidth: width, innerHeight: height, devicePixelRatio: 2 });
    document.body.classList.add('touch');
    const canvas = document.createElement('canvas');
    const { calls } = contextOf(canvas);
    const g = plainGame();
    const fx = new Effects();
    const upright = height > width;
    let fogAt = 0;
    vi.spyOn(Fog.prototype, 'draw').mockImplementation(() => { fogAt = calls.length; });
    const check = (scene: Scene, x: number, y: number, count: number): void => {
      Object.assign(g.rig, { x, y });
      scene.snapTo(g);
      calls.length = 0;
      frame(scene, g, fx);
      const at = scene.rigOnScreen(g);
      const drawn = pointersIn(calls.slice(fogAt), g, textScale(at.tile, 1));
      const name = `${x}, ${y.toFixed()} at zoom ${scene.zoom}`;
      expect(drawn, name).toHaveLength(count);
      for (const { arrow, label } of drawn) for (const box of [arrow, label]) {
        const [left, right] = [at.x + (box.x - box.w) * at.tile, at.x + (box.x + box.w) * at.tile];
        const [top, bottom] = [at.y + (box.y - box.h) * at.tile, at.y + (box.y + box.h) * at.tile];
        const where = `${name}: ${left.toFixed()} to ${right.toFixed()}, ${top.toFixed()} to ${bottom.toFixed()}`;
        expect(Math.min(left, width - right), where).toBeGreaterThan((upright ? 0 : 162) - 1e-6);
        expect(top, where).toBeGreaterThan(-1e-6);
        expect(bottom, where).toBeLessThan((upright ? height - 162 : height) + 1e-6);
      }
      // Upright and far away, the controls leave room for four arrows in one line, and the fifth is next to the rig.
      const apart = drawn.slice(upright && scene.zoom < 1 ? 1 : 0);
      for (const [i, one] of apart.entries()) for (const other of apart.slice(i + 1)) expect(cover(one.arrow, other.arrow), name).toBe(false);
    };
    for (const zoom of [0.4, 1]) {
      const scene = new Scene(canvas, zoom);
      // In town, far jobs all lie nearly straight below.
      survey(g, [4, 190], [20, 200], [36, 210]);
      g.jobs.push(
        { kind: 'gallery', fromRow: 180, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
        { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 195, side: null, found: [0, 0] }, pay: 1, accepted: true },
      );
      for (let x = 3; x <= 37; x++) check(scene, x, -RIG.halfHeight, 5);
      survey(g, [18, 100], [20, 110], [22, 120]);
      for (const x of [3.5, 20.5, 36.5]) check(scene, x, 300.6, 3);
      survey(g, [0, 300], [39, 300]);
      for (const x of [3.5, 20.5, 36.5]) check(scene, x, 300.6, 2);
    }
    Object.assign(window, { innerWidth, innerHeight, devicePixelRatio });
    document.body.classList.remove('touch');
  });

  it('leaves a label where it was while that place is free, so it does not switch sides on the way', () => {
    const g = plainGame();
    const places = new Map<string, number>();
    const labelsAt = (y: number, known?: Map<string, number>): number[] => {
      Object.assign(g.rig, { x: 20.5, y });
      survey(g, [20, 304], [20, 305]);
      return drawnPointers(g, 1, known).map(({ arrow, label }) => Number((label.x - arrow.x).toFixed(3)));
    };
    expect(labelsAt(300.6, places)).toEqual([0, 0]);
    // Close to both targets there is no room for the first label between the arrows.
    const [aside = NaN, ahead] = labelsAt(301.8, places);
    expect(aside).toBeGreaterThan(0.5);
    expect(ahead).toBe(0);
    expect(labelsAt(300.6, places)).toEqual([aside, 0]);
    expect(labelsAt(300.6)).toEqual([0, 0]);
    // The cell that shows a gallery moves along with the rig, and the label stays all the same.
    const besideGallery = (x: number, y: number): number => {
      Object.assign(g.rig, { x, y });
      g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow: 305, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
        { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 306, side: null, found: [0, 0] }, pay: 1, accepted: true });
      const [first] = drawnPointers(g, 1, places);
      return first ? first.label.x - first.arrow.x : NaN;
    };
    expect(besideGallery(20.9, 300.6)).toBeCloseTo(0, 9);
    expect(besideGallery(20.9, 302.4)).toBeGreaterThan(0.5);
    expect(besideGallery(21.1, 300.6)).toBeGreaterThan(0.5);
  });

  it('keeps the places of the labels from one frame to the next', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    const fx = new Effects();
    const labelAt = (y: number): unknown => {
      Object.assign(g.rig, { x: 20.5, y });
      scene.snapTo(g);
      survey(g, [20, 304], [20, 305]);
      const { calls } = contextOf(canvas);
      calls.length = 0;
      frame(scene, g, fx);
      const text = calls.findIndex((c) => c.name === 'fillText' && String(c.args[0]).endsWith(' m'));
      return calls.slice(0, text).findLast((c) => c.name === 'translate')?.args[0];
    };
    expect(labelAt(300.6)).toBeCloseTo(0, 9);
    const aside = labelAt(301.8);
    expect(aside).toBeGreaterThan(0.5);
    expect(labelAt(300.6)).toBeCloseTo(Number(aside), 9);
  });

  it('puts the label of a single arrow ahead of it on every side', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    for (let turn = 0; turn < 24; turn++) {
      const angle = (turn / 24) * 2 * Math.PI;
      // A long label comes close to its own arrow, and that is fine.
      g.outposts.splice(0, 1, { x: Math.floor(20.5 + 12 * Math.cos(angle)), row: Math.floor(300.6 + 12 * Math.sin(angle)) });
      const [target] = pointerTargets(g);
      const [one] = drawnPointers(g, 1);
      if (!target || !one) throw new Error('no arrow was drawn');
      const far = Math.hypot(target.dx, target.dy);
      expect(one.label.x - one.arrow.x, `turn ${turn}`).toBeCloseTo((target.dx / far) * 0.75, 9);
      expect(one.label.y - one.arrow.y, `turn ${turn}`).toBeCloseTo((target.dy / far) * 0.6, 9);
    }
  });

  it('turns the head of every arrow to its target', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [32, 300], [12, 290], [20, 315]);
    g.outposts.push({ x: 30, row: 280 });
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, 1, ANYWHERE, new Map());
    const turns = ctx.calls.filter((c) => c.name === 'rotate').map((c) => Number(c.args[0]));
    const targets = pointerTargets(g);
    expect(turns).toHaveLength(4);
    for (const [i, { dx, dy }] of targets.entries()) {
      const turn = turns[i] ?? NaN;
      expect([Math.cos(turn), Math.sin(turn)], `${dx}, ${dy}`).toEqual([expect.closeTo(dx / Math.hypot(dx, dy), 9), expect.closeTo(dy / Math.hypot(dx, dy), 9)]);
    }
    // The tip is the first corner, straight ahead, and the three others lie behind it.
    const corners = ctx.calls.filter((c) => c.name === 'moveTo' || c.name === 'lineTo').slice(0, 4).map((c) => c.args.map(Number));
    expect(corners[0]?.[1]).toBe(0);
    for (const [x] of corners.slice(1)) expect(x).toBeLessThan(corners[0]?.[0] ?? NaN);
  });

  it('paints the arrow to an outpost in another color than those to a job', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [32, 300], [12, 290]);
    g.outposts.push({ x: 20, row: 293 });
    const ctx = makeContext(100, 100);
    const colors: unknown[] = [];
    Object.assign(ctx, { fill: () => { colors.push(ctx.fillStyle); } });
    drawPointers(ctx, g, 1, ANYWHERE, new Map());
    expect(pointerTargets(g).map((t) => t.name)).toEqual(['Outpost ', undefined, undefined]);
    expect(colors).toHaveLength(3);
    expect(colors[1]).toBe(colors[2]);
    expect(colors[0]).not.toBe(colors[1]);
  });

  it('finds a free place for each of three labels too, whatever place they had before', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells = [303, 304, 305].flatMap((row) => [18, 19, 20, 21, 22].map((x) => [x, row] as const));
    const places = new Map<string, number>();
    let groups = 0;
    for (const [i, a] of cells.entries()) for (const [j, b] of cells.entries()) for (const c of cells.slice(j + 1)) {
      if (j <= i) continue;
      survey(g, a, b, c);
      const drawn = drawnPointers(g, 1.6, places);
      expect(drawn).toHaveLength(3);
      groups++;
      for (const [k, { label }] of drawn.entries()) {
        const others = drawn.filter((_, other) => other !== k);
        expect(others.some((o) => cover(label, o.label) || cover(label, o.arrow)), `${a} ${b} ${c}`).toBe(false);
      }
    }
    expect(groups).toBe(455);
  });

  it('draws arrows and labels larger than the tiles when the camera is far away', () => {
    const scalesAt = (zoom: number): { readonly scales: unknown[]; readonly scale: number } => {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas, zoom);
      const g = plainGame();
      g.outposts.push({ x: 35, row: 300 });
      putInCell(g, 10, 300);
      scene.snapTo(g);
      const fx = new Effects();
      fx.label(10, 300, 'Hello', '#fff');
      scene.draw(g, fx, 1, 0.016, null, false);
      const { calls } = contextOf(canvas);
      const fogAt = calls.findLastIndex((c) => c.name === 'drawImage');
      return { scales: calls.slice(fogAt).filter((c) => c.name === 'scale').map((c) => c.args[0]), scale: textScale(scene.corner().tile, 1) };
    };
    const far = scalesAt(0.01);
    expect(far.scale).toBeGreaterThan(1.1);
    expect(far.scales).toEqual([far.scale, 0.01, 0.01 * far.scale]);
    expect(scalesAt(1).scales).toEqual([1, 0.01, 0.01]);
  });
});
