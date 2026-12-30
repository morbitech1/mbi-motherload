import { WORLD } from '../config';
import type { BossKind } from '../data/bosses';
import { CELL, oreCell } from '../sim/tiles';
import { createEmptyWorld, getCell, layFoundations, setCell, type World } from '../sim/world';
import { makeCanvas, type Ctx } from './canvas';
import { buildGroundSprites, withMap, type GroundSprites } from './ground';
import { LOOKS, type SkyView } from './looks';
import { drawRig } from './rigArt';
import { paintCells } from './terrain';
import { drawBuildings } from './town';

/** The size of a picture and of a tile in it, in CSS pixels. The picture shows the town from the column `left` on. */
const PICTURE = { width: 352, height: 198, tile: 15, left: 9.2, horizon: 124 } as const;
const TIME = 12;

/** The cave under the town, row by row. */
const CAVE: readonly (readonly [from: number, to: number])[] = [[0, -1], [17, 22], [15, 24], [15, 26]];

function smallWorld(): World {
  const world = createEmptyWorld();
  for (let y = 0; y < 8; y++) {
    const [from, to] = CAVE[y] ?? [0, -1];
    for (let x = 0; x < WORLD.width; x++) setCell(world, x, y, x >= from && x <= to ? CELL.empty : CELL.soil);
  }
  layFoundations(world);
  for (const [x, y, ore] of [[11, 2, 0], [13, 4, 1], [27, 1, 0], [28, 4, 1], [30, 2, 0]] as const) setCell(world, x, y, oreCell(ore));
  return world;
}

/** Paints with the shapes of something and nothing of its colors: a line around it, and the inside darker than that. */
function drawOutline(ctx: Ctx, line: number, paint: (ctx: Ctx) => void): void {
  const { width, height } = ctx.canvas;
  const filled = (color: string): HTMLCanvasElement => {
    const { canvas, ctx: shape } = makeCanvas(width, height);
    paint(shape);
    shape.setTransform(1, 0, 0, 1, 0, 0);
    shape.globalAlpha = 1;
    shape.globalCompositeOperation = 'source-in';
    shape.fillStyle = color;
    shape.fillRect(0, 0, width, height);
    return canvas;
  };
  const around = filled('#7d6b92');
  for (let i = 0; i < 8; i++) ctx.drawImage(around, Math.cos((i / 4) * Math.PI) * line, Math.sin((i / 4) * Math.PI) * line);
  ctx.drawImage(filled('#1b1424'), 0, 0);
}

/** Paints small pictures of the maps, with the same code as the game. Each picture is painted once. */
export class MapPictures {
  private readonly pictures = new Map<string, HTMLCanvasElement>();
  private readonly world = smallWorld();
  private sprites: GroundSprites | null = null;

  /** A locked map shows no more than its outline. */
  of(map: BossKind, isOpen: boolean): HTMLCanvasElement {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const key = `${map} ${isOpen} ${ratio}`;
    const picture = this.pictures.get(key) ?? this.paint(map, isOpen, ratio);
    this.pictures.set(key, picture);
    return picture;
  }

  private paint(map: BossKind, isOpen: boolean, ratio: number): HTMLCanvasElement {
    const { canvas, ctx } = makeCanvas(PICTURE.width * ratio, PICTURE.height * ratio);
    const tile = Math.round(PICTURE.tile * ratio);
    const [w, h, horizon] = [canvas.width, canvas.height, Math.round(PICTURE.horizon * ratio)];
    const look = LOOKS[map];
    const view: SkyView = { w, h, horizon, camX: WORLD.spawnX, tile, time: TIME };
    const left = Math.round(PICTURE.left * tile);
    const toWorld = (on: Ctx): void => on.setTransform(tile, 0, 0, tile, -left, horizon);
    if (!isOpen) {
      ctx.fillStyle = '#120d19';
      ctx.fillRect(0, 0, w, h);
      const line = 1.2 * ratio;
      drawOutline(ctx, line, (on) => {
        look.skyline(on, view);
        on.clearRect(0, horizon, w, h); // It reaches below the ground, and would show in the cave.
      });
      drawOutline(ctx, line, (on) => {
        toWorld(on);
        drawBuildings(on, TIME, look);
        for (let y = 0; y < 8; y++) for (let x = 0; x < WORLD.width; x++) if (getCell(this.world, x, y) !== CELL.empty) on.fillRect(x, y, 1, 1);
      });
      return canvas;
    }
    if (this.sprites?.tile !== tile) this.sprites = buildGroundSprites(tile, map);
    if (this.sprites.map !== map) this.sprites = withMap(this.sprites, map);
    look.sky(ctx, view);
    look.skyline(ctx, view);
    paintCells(ctx, this.world, { left, top: -horizon, tile }, { x0: Math.floor(PICTURE.left), y0: 0, x1: WORLD.width - 1, y1: 7 }, this.sprites, () => false);
    toWorld(ctx);
    for (let x = 0; x < WORLD.width; x++) if (getCell(this.world, x, 0) !== CELL.empty) look.growth(ctx, x, TIME);
    drawBuildings(ctx, TIME, look);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    look.air(ctx, view);
    toWorld(ctx);
    ctx.translate(20.5, CAVE.length - 0.36);
    drawRig(ctx, { facing: 1, dig: null, thrusting: false, driving: true, time: TIME, drillTier: 0, hullTier: 0, engineTier: 0, tilt: 0, tooth: null, charging: false, finish: 'paint' });
    return canvas;
  }
}
