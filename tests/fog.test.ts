// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { PARTS } from '../src/data/parts';
import { ROCKS } from '../src/data/rocks';
import { STRATA } from '../src/data/strata';
import { Fog, shadeAt } from '../src/render/fog';
import { Effects } from '../src/render/fx';
import { buildGroundSprites } from '../src/render/ground';
import { drawPointers } from '../src/render/pointers';
import { Scene } from '../src/render/scene';
import { Terrain } from '../src/render/terrain';
import { textScale } from '../src/render/view';
import type { Job } from '../src/sim/jobs';
import { sightAt } from '../src/sim/sight';
import { createGame, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { pick } from '../src/util';
import { plainGame, putInCell, run, keeperOf } from './helpers';
import { contextOf, makeContext, recordDrawing, type Call, type Recorded } from './recorder';

recordDrawing();

/** The rig in the middle of plain soil, after it looked around. */
function gameAt(x: number, y: number): Game {
  const g = plainGame();
  putInCell(g, x, y);
  run(g, 0.02);
  return g;
}

/** Pictures drawn on a cell, as the top left corner and the size of each. */
const picturesOn = (ctx: Recorded, left: number, top: number, tile: number): readonly (readonly unknown[])[] =>
  ctx.calls.filter((c) => c.name === 'drawImage').map((c) => c.args.slice(-4)).filter(([x, y]) => x === left && y === top).filter(([, , w]) => w === tile);

describe('how dark the ground is', () => {
  it('is solid outside the light, also where the driver has been, and clear around the rig', () => {
    const g = gameAt(10, 60);
    putInCell(g, 30, 60);
    run(g, 0.02);
    expect([sightAt(g, 20, 60), shadeAt(g, 20, 60)]).toEqual(['unseen', 1]);
    expect([sightAt(g, 10, 60), shadeAt(g, 10, 60)]).toEqual(['remembered', 1]);
    expect(shadeAt(g, 30, 60)).toBe(0);
    for (let x = 30; x < 36; x++) expect(shadeAt(g, x + 1, 60)).toBeGreaterThanOrEqual(shadeAt(g, x, 60));
    const edge = Array.from({ length: 10 }, (_, i) => 30 + i).findLast((x) => sightAt(g, x, 60) === 'lit') ?? NaN;
    expect(shadeAt(g, edge, 60)).toBeGreaterThan(0.4);
    expect(shadeAt(g, edge, 60)).toBeLessThan(0.7);
    expect(shadeAt(g, edge + 1, 60)).toBe(1);
  });

  it.each(PARTS.lamp.tiers.map(({ name, value }, lamp) => [name, lamp, value] as const))('depends only on the lamp, and on nothing that the driver has seen before: %s', (_, lamp, tiles) => {
    const g = plainGame();
    g.upgrades.lamp = lamp;
    g.seen.fill(1);
    putInCell(g, 20, 30);
    for (let y = 10; y <= 50; y++) for (let x = 0; x < WORLD.width; x++) {
      const isNear = Math.hypot((x + 0.5 - g.rig.x) / (tiles + 0.5), (y + 0.5 - g.rig.y) / Math.max(6.5, 5 + tiles / 4)) <= 1;
      if (isNear) expect(shadeAt(g, x, y), `${x}, ${y}`).toBeLessThan(0.8);
      else expect(shadeAt(g, x, y), `${x}, ${y}`).toBe(1);
    }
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

  it('tells nothing about magma far away, also where the driver has seen it', () => {
    const g = gameAt(10, 60);
    setCell(g.world, 8, 60, CELL.magma);
    setCell(g.world, 20, 60, CELL.magma);
    putInCell(g, 30, 60);
    run(g, 0.02);
    expect(shadeAt(g, 8, 60)).toBe(1);
    expect(shadeAt(g, 20, 60)).toBe(1);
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

  it.each(BOSS_KINDS.flatMap((kind, number) => kind === 'listener' ? [] : PARTS.lamp.tiers.map((_, lamp) => [kind, number, lamp] as const)))('is never dark in the chamber during the fight with the %s, wherever the rig hides, boss %i, lamp %i', (_, number, lamp) => {
    const g = plainGame(1, number);
    g.upgrades.lamp = lamp;
    g.seen.fill(1, WORLD.soilRows * WORLD.width);
    g.boss.mode = 'fighting';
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

  it('is solid all over a dark cell, up to its borders, and lets lit cells through', () => {
    const g = gameAt(20, 60);
    const at = drawFog(new Fog(), g, 0);
    let borders = 0;
    for (let y = 52; y < 68; y++) {
      for (let x = 12; x < 28; x++) {
        if (sightAt(g, x, y) !== 'lit') {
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

  it('fades out what has left the light, until it is as solid as the dark around it', () => {
    const g = gameAt(12, 60);
    const fog = new Fog();
    expect(drawFog(fog, g, 0.016)(12.5, 60.5)).toBe(0);
    expect(fog.hides(g, 12, 60)).toBe(false);
    putInCell(g, 25, 60);
    run(g, 0.02);
    const first = drawFog(fog, g, 0.016)(12.5, 60.5);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(105);
    expect(fog.hides(g, 12, 60)).toBe(false);
    for (let i = 0; i < 60; i++) drawFog(fog, g, 0.016);
    const at = drawFog(fog, g, 0.016);
    for (const dx of [0, 0.5, 1]) for (const dy of [0, 0.5, 1]) expect(at(12 + dx, 60 + dy), `${dx}, ${dy}`).toBe(255);
    expect(fog.hides(g, 12, 60)).toBe(true);
    expect(fog.hides(g, 25, 60)).toBe(false);
  });

  it('fades the same after a trip as in a new game, also while the camera moves', () => {
    const g = gameAt(12, 60);
    /** How solid the fog is in each of three frames, with the camera one tile further up and to the left each time. */
    const frames = (fog: Fog): readonly (readonly number[])[] => [0, 1, 2].map((moved) => {
      putInCell(g, 20 - 3 * moved, 60 - moved);
      const ctx = makeContext(400, 400);
      fog.draw(ctx, g, { left: (10 - moved) * 20, top: (50 - moved) * 20, tile: 20 }, 0.016);
      const small = ctx.calls.find((c) => c.name === 'drawImage')?.args[0];
      if (!(small instanceof HTMLCanvasElement)) throw new Error('no fog was drawn');
      const image = contextOf(small).calls.filter((c) => c.name === 'putImageData').at(-1)?.args[0];
      if (typeof image !== 'object' || image === null || !('data' in image) || !(image.data instanceof Uint8ClampedArray)) throw new Error('no fog was painted');
      return [...image.data];
    });
    const used = new Fog();
    frames(used);
    used.clear();
    expect(frames(used)).toEqual(frames(new Fog()));
  });

  it('never shows again what left the screen in the light', () => {
    const g = gameAt(12, 60);
    const fog = new Fog();
    expect(drawFog(fog, g, 0.016)(12.5, 60.5)).toBe(0);
    putInCell(g, 12, 200);
    run(g, 0.02);
    fog.draw(makeContext(400, 400), g, { left: 10 * 20, top: 190 * 20, tile: 20 }, 0.016);
    expect(fog.hides(g, 12, 60)).toBe(true);
    expect(drawFog(fog, g, 0.016)(12.5, 60.5)).toBe(255);
  });
});

describe('the ground on the screen', () => {
  const TILE = 60;
  const corner = { left: 10 * TILE, top: 20 * TILE, tile: TILE };
  /** What a frame hides that has nothing to fade out. */
  const hidesAll = (g: Game) => (x: number, y: number): boolean => new Fog().hides(g, x, y);

  it('draws nothing of an unseen cell', () => {
    const g = gameAt(20, 30);
    setCell(g.world, 12, 30, oreCell(0));
    setCell(g.world, 15, 30, oreCell(0));
    for (const cell of [CELL.echo, CELL.gas, CELL.magma, CELL.empty]) {
      setCell(g.world, 12, 31, cell);
      const ctx = makeContext(20 * TILE, 20 * TILE);
      new Terrain().draw(ctx, g, corner, buildGroundSprites(TILE), 0, hidesAll(g));
      expect(picturesOn(ctx, 2 * TILE, 10 * TILE, TILE)).toHaveLength(0);
      expect(picturesOn(ctx, 2 * TILE, 11 * TILE, TILE)).toHaveLength(0);
      expect(ctx.calls.filter((c) => c.name === 'arc')).toHaveLength(0);
      expect(picturesOn(ctx, 5 * TILE, 10 * TILE, TILE)).toHaveLength(2);
    }
  });

  it('draws nothing of ground that the driver has seen, except while it fades out', () => {
    const g = gameAt(20, 30);
    setCell(g.world, 15, 30, oreCell(0));
    setCell(g.world, 15, 31, CELL.gas);
    putInCell(g, 35, 30);
    expect(sightAt(g, 15, 30)).toBe('remembered');
    const drawn = (hides: (x: number, y: number) => boolean): readonly number[] => {
      const ctx = makeContext(20 * TILE, 20 * TILE);
      new Terrain().draw(ctx, g, corner, buildGroundSprites(TILE), 0, hides);
      return [picturesOn(ctx, 5 * TILE, 10 * TILE, TILE).length, ctx.calls.filter((c) => c.name === 'arc').length];
    };
    expect(drawn(hidesAll(g))).toEqual([0, 0]);
    expect(drawn(() => false)).toEqual([2, 3]);
  });

  describe('with small tiles', () => {
    const SMALL = 20;
    const near = { left: 10 * SMALL, top: 50 * SMALL, tile: SMALL };
    /** Draws one frame as if all of it had light, and counts the ready slabs and the single cells in it. */
    const frame = (terrain: Terrain, g: Game, at = near, sprites = small): { slabs: number; cells: number } => {
      const ctx = makeContext(20 * SMALL, 20 * SMALL);
      terrain.draw(ctx, g, at, sprites, 0, () => false);
      const pictures = ctx.calls.filter((c) => c.name === 'drawImage').map((c) => c.args.at(-1));
      return { slabs: pictures.filter((size) => size === 10 * at.tile).length, cells: pictures.filter((size) => size === at.tile).length };
    };
    let small: ReturnType<typeof buildGroundSprites>;
    let g: Game;
    beforeEach(() => {
      small = buildGroundSprites(SMALL);
      g = gameAt(20, 60);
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
        terrain.draw(ctx, g, near, small, 0, () => false);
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
      terrain.draw(ctx, g, moved, sharp, 0, () => false);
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

  it.each(BOSS_KINDS.map((kind, number) => [kind, number] as const).filter(([kind]) => kind !== 'listener'))('hides the %s outside the light, and shows all of it once the rig is in the chamber', (_, number) => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const clips = (y: number, mode: 'asleep' | 'fighting' = 'asleep'): number => {
      const g = plainGame(1, number);
      g.boss.mode = mode;
      Object.assign(g.rig, { x: 20, y });
      scene.snapTo(g);
      const { calls } = contextOf(canvas);
      calls.length = 0;
      frame(scene, g);
      return calls.filter((c) => c.name === 'clip').length;
    };
    // The boss may have some of its own.
    const usual = clips(WORLD.soilRows + 5);
    expect(clips(WORLD.soilRows - 1)).toBe(usual + 2);
    // In a fight the rig can hide in the shaft, and the boss stays in sight.
    expect(clips(WORLD.soilRows - 1, 'fighting')).toBe(clips(WORLD.soilRows + 5, 'fighting'));
  });

  it('fades out ore and the glow of magma as they leave the light, and then shows nothing of them', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = gameAt(20, 30);
    setCell(g.world, 15, 30, oreCell(0));
    setCell(g.world, 15, 32, CELL.magma);
    scene.snapTo(g);
    const ctx = contextOf(canvas);
    /** How many pictures a frame has of the ore, and how many of the glow. */
    const shown = (): readonly number[] => {
      ctx.calls.length = 0;
      frame(scene, g);
      const { left, top, tile } = scene.corner();
      // Smaller tiles come from slabs, which hold the ground in the dark too. There the fog hides it.
      expect(tile).toBeGreaterThan(48);
      return [picturesOn(ctx, 15 * tile - left, 30 * tile - top, tile).length, ctx.calls.filter((c) => c.name === 'drawImage' && c.args.at(-1) === tile * 2.8).length];
    };
    expect(shown()).toEqual([2, 1]);
    putInCell(g, 23, 30);
    run(g, 0.02);
    expect([sightAt(g, 15, 30), sightAt(g, 15, 32)]).toEqual(['remembered', 'remembered']);
    expect(shown()).toEqual([2, 1]);
    for (let i = 0; i < 60; i++) frame(scene, g);
    expect(shown()).toEqual([0, 0]);
  });

  describe('draws a charge', () => {
    const drawn = (y: number, vy: number, x = 14.3, g = gameAt(10, 60)) => {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas);
      scene.snapTo(g);
      g.charges.push({ x, y, vy, radius: 1, bossDamage: 0, maxRock: 1, fuse: 1, on: null, seenBelow: 1e3 });
      const { calls } = contextOf(canvas);
      calls.length = 0;
      frame(scene, g);
      // How many edges cut what is drawn right now, for each save() that is open.
      const cuts = [0];
      const parts = calls.flatMap(({ name, args }) => {
        if (name === 'save') cuts.push(cuts.at(-1) ?? 0);
        if (name === 'restore') cuts.pop();
        if (name === 'clip') cuts.push((cuts.pop() ?? 0) + 1);
        const [left = 0, top = 0, w = 0, h = 0] = args.map(Number);
        const isPart = name === 'fillRect' && cuts.at(-1) === 0 && w < 1 && left < x && left + w > x && Math.abs(top - y) < 3;
        return isPart ? [{ top, bottom: top + h }] : [];
      });
      return { isShown: parts.length > 0, top: Math.min(...parts.map((p) => p.top)), bottom: Math.max(...parts.map((p) => p.bottom)) };
    };

    it('on the ground and not in it, with a trail while it falls', () => {
      const lying = drawn(61 - RIG.halfHeight, 0);
      expect(lying.bottom).toBeCloseTo(61, 6);
      const falling = drawn(61 - RIG.halfHeight, 9);
      expect(falling.bottom).toBeCloseTo(61, 6);
      expect(falling.top).toBeLessThan(lying.top - 0.5);
    });

    it.each([[3, true], [5.9, true], [7.5, false]])('that falls %d rows below the rig in an open shaft, with a lamp that is almost out: %s', (rows, isShown) => {
      const g = gameAt(10, 300);
      for (let y = 300; y < 330; y++) setCell(g.world, 10, y, CELL.empty);
      expect(drawn(g.rig.y + rows, 9, 10.5, g).isShown).toBe(isShown);
    });

    it('only where there is light: of the lamp, of an outpost, or in the chamber', () => {
      const y = 61 - RIG.halfHeight;
      expect(drawn(y, 0).isShown).toBe(true);
      expect(drawn(y, 0, 30.5).isShown).toBe(false);
      const g = gameAt(10, 60);
      g.outposts.push({ x: 30, row: 60 });
      expect(drawn(y, 0, 30.5, g).isShown).toBe(true);
      const inFight = gameAt(10, WORLD.soilRows + 5);
      expect(drawn(WORLD.soilRows + 12, 0, 16.5, inFight).isShown).toBe(true);
    });

    it('not in the dark, also where the driver has been before', () => {
      const g = gameAt(10, 60);
      g.seen.fill(1);
      expect(sightAt(g, 30, 60)).toBe('remembered');
      expect(drawn(61 - RIG.halfHeight, 0, 30.5, g).isShown).toBe(false);
    });

    const play = (g: Game, events: readonly GameEvent[]): Effects => {
      const fx = new Effects();
      for (const event of events) { fx.onEvent(event); fx.onRigEvent(g, event); }
      return fx;
    };

    it.each<[string, GameEvent]>([
      ['Too high. It saw that coming', { kind: 'blastSeen' }],
      ['Obsidian needs a breaching charge', { kind: 'rockHeld', rock: pick(ROCKS, 2) }],
      ['One bell is loose already', { kind: 'hitWasted', why: 'One bell is loose already' }],
    ])('and says at the rig what is wrong, because the charge can be off the screen: %s', (text, event) => {
      const g = gameAt(10, 60);
      const ctx = makeContext(100, 100);
      play(g, [event]).drawLabels(ctx, 1);
      const shown = ctx.calls.findIndex((c) => c.name === 'fillText' && c.args[0] === text);
      expect(shown).toBeGreaterThan(0);
      const [x, y] = ctx.calls.slice(0, shown).filter((c) => c.name === 'translate').at(-1)?.args ?? [];
      expect(x).toBeCloseTo(g.rig.x, 6);
      expect(y).toBeCloseTo(g.rig.y - 0.7, 6);
    });

    /** The middle of the only label. */
    const placeOfLabel = (calls: readonly Call[]): number => {
      const shown = calls.findIndex((c) => c.name === 'fillText' && c.args[0] === 'Swallowed');
      return Number(calls.slice(0, shown).findLast((c) => c.name === 'translate')?.args[0]);
    };

    it.each([[15, 15], [19.5, 17.9], [30, 17.9], [10.5, 12.1], [2, 12.1]])('keeps a label whole at the edge of the screen: from column %d to %d', (x, shown) => {
      const ctx = Object.assign(makeContext(100, 100), { measureText: () => ({ width: 400 }) });
      const fx = new Effects();
      fx.label(x, 60, 'Swallowed', '#fff');
      fx.drawLabels(ctx, 1, 10, 20);
      expect(placeOfLabel(ctx.calls)).toBeCloseTo(shown, 6);
    });

    it('and the scene says where that edge is on a phone', () => {
      Object.assign(window, { innerWidth: 390, innerHeight: 844 });
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas);
      const g = gameAt(20, 60);
      const fx = new Effects();
      fx.label(30, 60, 'Swallowed', '#fff');
      for (let i = 0; i < 20; i++) frame(scene, g, fx);
      const { calls } = contextOf(canvas);
      calls.length = 0;
      frame(scene, g, fx);
      const { left, tile } = scene.corner();
      const edge = (left + canvas.width) / tile;
      expect(edge).toBeLessThan(28);
      expect(placeOfLabel(calls)).toBeCloseTo(edge - 0.1, 6);
    });

    const texts = (fx: Effects): readonly unknown[] => {
      const ctx = makeContext(100, 100);
      fx.drawLabels(ctx, 1);
      return ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    };

    // A driver who still holds Down tries to dig in the same moment. Two reasons at once would cover each other.
    it('and lets the drill say what it needs only after that', () => {
      const g = gameAt(10, 60);
      const blocked: GameEvent = { kind: 'blocked', x: 10.5, y: 61, rock: pick(ROCKS, 1) };
      expect(texts(play(g, [blocked]))).toEqual(['Ironstone needs Twin-cone bore']);
      const fx = play(g, [{ kind: 'hitWasted', why: 'Fall 12 tiles to smash it' }, blocked]);
      expect(texts(fx)).toEqual(['Fall 12 tiles to smash it']);
      for (let t = 0; t < 1.7; t += 0.1) fx.step(0.1);
      fx.onEvent(blocked);
      expect(texts(fx)).toContain('Ironstone needs Twin-cone bore');
    });

    // The Listener swallows a charge near the rig, breaks out, and hits it, all in the same moment.
    it.each([
      ['in the hole', 0, 0], ['beside it', 2.5, 0], ['on the other side, a bit higher', -4, -0.6], ['a bit lower', 3, 0.7], ['just below it', 1, 1],
    ])('and keeps words apart that come at the same time, with the rig %s', (_, dx, dy) => {
      const g = gameAt(10, 60);
      const { x, y } = g.rig;
      const [swallowed, first, hurt] = [{ kind: 'swallowed', x: x - dx, y: y + 0.5 - dy, isBait: true }, { kind: 'firstBlast' }, { kind: 'hurt', amount: 30, cause: 'listener' }] as const satisfies readonly GameEvent[];
      for (const events of [[swallowed, first, hurt], [hurt, swallowed, first]]) for (const scale of [1, 1.6]) {
        const fx = new Effects();
        // The size of the words is known from the frame before.
        fx.drawLabels(makeContext(100, 100), scale);
        for (const event of events) { fx.onEvent(event); fx.onRigEvent(g, event); }
        const ctx = makeContext(100, 100);
        fx.drawLabels(ctx, scale);
        const rows = ctx.calls.filter(({ name }) => name === 'translate').map(({ args }) => Number(args[1])).sort((a, b) => a - b);
        expect(rows).toHaveLength(3);
        for (const [i, row] of rows.slice(1).entries()) expect(row - (rows[i] ?? 0)).toBeGreaterThan(0.3 * scale);
      }
    });

    /** The rows of all labels as they are drawn, in the order in which they came. */
    const rowsOf = (fx: Effects, from?: number, to?: number): readonly number[] => {
      const ctx = makeContext(100, 100);
      fx.drawLabels(ctx, 1, from, to);
      return ctx.calls.filter(({ name }) => name === 'translate').map(({ args }) => Number(args[1]));
    };
    /** A find in row 60, and one more after so many seconds, so far beside it and below it. Gives how far over its own place that starts, and over the first one. */
    const findAgain = (later: number, dx: number, dy: number): { readonly up: number; readonly over: number } => {
      const fx = new Effects();
      fx.label(10, 60, '+1 Iron', '#fff');
      fx.step(later);
      fx.label(10 + dx, 60 + dy, '+1 Iron', '#fff');
      const [first = 0, second = 0] = rowsOf(fx);
      return { up: 60 + dy - second, over: first - second };
    };

    it.each([
      ['at the same moment', 0, 0, 0], ['0.4 seconds later', 0.4, 0, 0], ['half a tile to the side', 0, 0.5, 0], ['a bit higher', 0, 0, -0.2], ['a bit lower', 0, 0, 0.2],
    ])('and puts a second find close by over the first one: %s', (_, later, dx, dy) => {
      expect(findAgain(later, dx, dy).over).toBeGreaterThan(0.3);
    });

    it.each([['half a second later', 0.5, 0, 0], ['a tile higher', 0, 0, -1], ['a tile lower', 0, 0, 1], ['2 tiles to the side', 0, 2, 0]])('but starts it at its own place: %s', (_, later, dx, dy) => {
      expect(findAgain(later, dx, dy).up).toBeCloseTo(0, 6);
    });

    it('so the words of many finds in a row do not climb', () => {
      const fx = new Effects();
      for (let x = 10; x < 25; x++) {
        fx.label(x, 60, '+1 Iron', '#fff');
        expect(60 - (rowsOf(fx).at(-1) ?? 0)).toBeLessThan(1);
        fx.step(0.2);
      }
    });

    // On a phone, a driver who drives away from a charge does not see where the Listener swallows it. The words about it move in to the edge.
    it('and keeps words from outside of the screen off the others', () => {
      const fx = new Effects();
      rowsOf(fx, 10, 19.5);
      fx.label(26, 60, 'Swallowed, so its throat stays shut', '#fff');
      fx.label(14.75, 60.1, 'Charges hurt it less from now on', '#fff');
      const [swallowed = 0, weaker = 0] = rowsOf(fx, 10, 19.5);
      expect(Math.abs(swallowed - weaker)).toBeGreaterThan(0.3);
    });

    it('and names what a slam has lost', () => {
      expect(texts(play(gameAt(10, 60), [{ kind: 'lost', what: 'Cobalt', x: 10.5, y: 61.5 }, { kind: 'lost', what: 'Echo', x: 10.5, y: 62.5 }]))).toEqual(['Cobalt lost', 'Echo lost']);
    });

    it('and says when a slam broke a song', () => {
      expect(texts(play(gameAt(10, 60), [{ kind: 'songBroken', x: 10.5, y: 61 }]))).toEqual(['Song broken']);
    });

    /** The specks that fly through the air, each as its row and its color. */
    function specks(fx: Effects): readonly { readonly y: unknown; readonly color: unknown }[] {
      const seen: { y: unknown; color: unknown }[] = [];
      let row: unknown = null;
      fx.draw(new Proxy(makeContext(100, 100), {
        get: (real, key) => key === 'arc' ? (_: number, y: number) => { row = y; } : key === 'fill' ? () => { seen.push({ y: row, color: real.fillStyle }); } : Reflect.get(real, key),
      }));
      return seen;
    }
    const slam = (rows: number, smashed = false): GameEvent => ({ kind: 'slam', x: 10.5, y: 58, pull: 1, rows, smashed });

    it('and throws up the ground of each row that a slam broke, and more light when it smashed rock', () => {
      const g = gameAt(10, 60);
      // The salt beds begin at row 60.
      for (const [rows, strata] of [[1, [0]], [3, [0, 0, 1]]] as const) {
        const seen = specks(play(g, [slam(rows)]));
        for (const row of [0, 1, 2, 3]) {
          const colors = seen.filter(({ y }) => y === 58.5 + row).map(({ color }) => color);
          expect(colors.length > 5, `row ${row} of ${rows}`).toBe(row < rows);
          const { light, pebble, dark } = pick(STRATA, strata[row] ?? 0);
          for (const color of colors) expect([light, pebble, dark]).toContain(color);
        }
      }
      const atTop = (event: GameEvent): number => specks(play(g, [event])).filter(({ y }) => y === 58).length;
      expect(atTop(slam(2))).toBeGreaterThan(5);
      expect(atTop(slam(2, true))).toBeGreaterThan(atTop(slam(2)));
      expect(atTop({ kind: 'bossSlammed', x: 10.5, y: 58 })).toBeGreaterThan(5);
    });

    it('and shakes the screen more, the more a slam broke', () => {
      const shakes = [slam(1), slam(2), slam(3), slam(2, true)].map((event) => play(gameAt(10, 60), [event]).shake);
      expect(shakes[0]).toBeGreaterThan(0);
      expect(shakes).toEqual([...new Set(shakes)].sort((a, b) => a - b));
      expect(play(gameAt(10, 60), [{ kind: 'bossSlammed', x: 10.5, y: 61 }]).shake).toBeGreaterThan(0);
    });

    it('and shakes the screen less from further away', () => {
      const g = gameAt(10, 60);
      const [near, close, far, gone] = [0, 8, 25, 60].map((rows) => play(g, [{ kind: 'explosion', x: 10.5, y: 60.5 + rows, radius: 1 }]).shake);
      expect(near).toBeCloseTo(0.37);
      expect(close).toBe(near);
      expect(far).toBeGreaterThan(0.05);
      expect(far).toBeLessThan(0.3);
      expect(gone).toBe(0);
    });
  });

  it('shows under a rig that slams how many rows will break, and by its color that it can smash a shelf', () => {
    interface Piece { readonly color: unknown; readonly bottom: number }
    /** All that is painted while a rig falls, piece by piece. */
    const painted = (tiles: number, slamming: boolean): readonly Piece[] => {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas);
      const g = gameAt(10, 60);
      Object.assign(g.rig, { grounded: false, fallFrom: g.rig.y - tiles, slamming });
      scene.snapTo(g);
      const pieces: Piece[] = [];
      let bottom = -Infinity;
      const watched = new Proxy(contextOf(canvas), {
        get: (real, key) => {
          const value: unknown = Reflect.get(real, key);
          if (typeof value !== 'function') return value;
          return (...args: readonly unknown[]): unknown => {
            if (key === 'beginPath') bottom = -Infinity;
            else if (key === 'stroke' || key === 'fill') pieces.push({ color: key === 'fill' ? real.fillStyle : real.strokeStyle, bottom });
            else if (typeof args[1] === 'number') bottom = Math.max(bottom, args[1]);
            return Reflect.apply(value, real, args);
          };
        },
      });
      Object.assign(scene, { ctx: watched });
      frame(scene, g);
      return pieces;
    };
    /** What the slam adds to the picture. */
    const added = (tiles: number): readonly Piece[] => {
      const rest = painted(tiles, false).map((piece) => JSON.stringify(piece));
      return painted(tiles, true).filter((piece) => {
        const at = rest.indexOf(JSON.stringify(piece));
        if (at >= 0) rest.splice(at, 1);
        return at < 0;
      });
    };
    /** The marks of one color that hang below the rig, from the top down. */
    const marks = (tiles: number, color: string): readonly number[] =>
      added(tiles).filter((piece) => piece.color === color && piece.bottom > RIG.halfHeight).map(({ bottom }) => bottom);
    for (const [tiles, gold, white] of [[3, 1, 0], [7.9, 1, 0], [8, 2, 0], [11.9, 2, 0], [12, 0, 3], [30, 0, 3]] as const) {
      expect([marks(tiles, '#ffc14d').length, marks(tiles, '#ffffff').length], `${tiles} tiles`).toEqual([gold, white]);
    }
    // One below the other, or nobody could count them.
    expect(new Set(marks(12, '#ffffff')).size).toBe(3);
    // The ballast itself turns white too, and only the outline keeps its color.
    const colors = (tiles: number): readonly unknown[] => [...new Set(added(tiles).map(({ color }) => color))];
    expect(colors(8).filter((color) => colors(12).includes(color))).toHaveLength(1);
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
      ['a charge', (g) => { g.charges.push({ x: 18, y: g.rig.y + 2, vy: 0, radius: 2, bossDamage: 0, maxRock: 1, fuse: 1, on: null, seenBelow: 1e3 }); }],
      ['particles', (_, fx, row) => { fx.burst(20, row, 12, ['#fff'], 3); }],
      ['magma', (g, _, row) => { setCell(g.world, 21, row, CELL.magma); g.seen.fill(1); }],
      ['shards of the Keeper', (g) => { keeperOf(g).shards.push({ x: 20, y: WORLD.soilRows + 6, vx: 1, vy: 0, left: 1 }); }],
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
        drawPointers(alone, g, textScale(tile, 1));
        fx.drawLabels(alone, textScale(tile, 1));
        expect(alone.calls.map((c) => c.args[0]), name).toContain('Hello');
        // The scene also keeps arrows on the screen, so only their places differ.
        const drawing = (all: readonly Call[]): unknown[] => all.map((c) => (c.name === 'fillText' ? [c.name, c.args[0]] : c.name));
        expect(drawing(calls.slice(fogAt)), name).toEqual(drawing(alone.calls));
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
