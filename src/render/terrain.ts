import { WORLD } from '../config';
import { lightOf, sightAt } from '../sim/sight';
import type { Game } from '../sim/state';
import { CELL, tileOf } from '../sim/tiles';
import { getCell, isSolid, type World } from '../sim/world';
import { hash2, pick } from '../util';
import { disc, makeCanvas, type Ctx } from './canvas';
import { DARK } from './fog';
import { CHAMBER, CORNER, PATCH, blendAt, type GroundSprites } from './ground';
import { LOOKS } from './looks';

/** Where the top left corner of the picture is in the world, and the size of a tile, all in canvas pixels. */
export interface Corner {
  readonly left: number;
  readonly top: number;
  readonly tile: number;
}

/** Cells from x0 to x1 and from y0 to y1, including the last ones. */
interface Area {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Whether nothing of a cell shows. */
type Hides = (x: number, y: number) => boolean;

/** Hides everything that has no light. */
function hidesDark(g: Game): Hides {
  const light = lightOf(g);
  return (x, y) => sightAt(g, x, y, light) !== 'lit';
}

/** Faint bubbles are the only warning of gas. */
export const GAS = 'rgba(216,255,170,0.3)';

/** A slab is a square of ground with this many cells on each side. */
const SLAB = 10;
/** With larger tiles there are so few cells on the screen that painting them again each frame costs less than keeping slabs. */
const LARGEST_SLAB_TILE = 48;
/** The most slabs painted in one frame. Ground that has to wait for its slab is painted cell by cell. */
const SLABS_PER_FRAME = 4;

/** A finished picture of some ground, and the cells it shows. Its tunnel edges depend on the cells right around it too. */
interface Slab {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: Ctx;
  readonly area: Area;
  readonly cells: Uint8Array;
  /** What it was painted with. While the zoom moves, the slab is stretched. */
  tile: number;
  sprites: GroundSprites | null;
}

/** Draws the ground, with all that stands still in it. */
export class Terrain {
  /** In the order in which they were last on the screen, so the ones away longest come first. */
  private readonly slabs = new Map<string, Slab>();

  draw(ctx: Ctx, g: Game, corner: Corner, sprites: GroundSprites, time: number, hides = hidesDark(g)): void {
    const { left, top, tile } = corner;
    const seen: Area = {
      x0: Math.floor(left / tile), x1: Math.floor((left + ctx.canvas.width) / tile),
      y0: Math.max(0, Math.floor(top / tile)), y1: Math.floor((top + ctx.canvas.height) / tile),
    };
    if (tile > LARGEST_SLAB_TILE) this.drop([...this.slabs], 0);
    if (seen.y1 < seen.y0) return;
    ctx.fillStyle = DARK;
    ctx.fillRect(0, seen.y0 * tile - top, ctx.canvas.width, ctx.canvas.height);
    if (tile <= LARGEST_SLAB_TILE) {
      this.drawSlabs(ctx, g, hides, corner, seen, sprites);
      const away = [...this.slabs].filter(([, { area }]) => area.x1 < seen.x0 || area.x0 > seen.x1 || area.y1 < seen.y0 || area.y0 > seen.y1);
      this.drop(away, ctx.canvas.width * ctx.canvas.height);
    } else paintCells(ctx, g.world, corner, seen, sprites, hides);
    drawMoving(ctx, g, hides, corner, seen, sprites, time);
  }

  /** Drops slabs from the start of the list until the rest of it has no more pixels than `spare`. */
  private drop(slabs: readonly (readonly [string, Slab])[], spare: number): void {
    let pixels = slabs.reduce((sum, [, { canvas }]) => sum + canvas.width * canvas.height, 0);
    for (const [key, { canvas }] of slabs) {
      if (pixels <= spare) return;
      pixels -= canvas.width * canvas.height;
      this.slabs.delete(key);
      canvas.width = 0; // Some browsers keep the memory of a canvas for a long time after its last use.
    }
  }

  private drawSlabs(ctx: Ctx, g: Game, hides: Hides, corner: Corner, seen: Area, sprites: GroundSprites): void {
    const { left, top, tile } = corner;
    let budget = SLABS_PER_FRAME;
    for (let sy = Math.floor(seen.y0 / SLAB); sy <= Math.floor(seen.y1 / SLAB); sy++) {
      for (let sx = Math.floor(seen.x0 / SLAB); sx <= Math.floor(seen.x1 / SLAB); sx++) {
        const key = `${sx},${sy}`;
        const kept = this.slabs.get(key);
        if (kept) { this.slabs.delete(key); this.slabs.set(key, kept); }
        let slab = kept && kept.sprites?.map === sprites.map && isCurrent(kept, g.world) ? kept : null;
        const isSharp = slab?.sprites === sprites && slab.tile === tile;
        // The sprites get the size of the tile when the zoom rests. Until then a stretched slab is good enough.
        if (budget > 0 && (!slab || (!isSharp && sprites.tile === tile))) {
          budget -= 1;
          slab = paintSlab(kept ?? newSlab(sx, sy), g.world, sprites, tile);
          this.slabs.set(key, slab);
        }
        const { x0, y0, x1, y1 } = slab?.area ?? slabArea(sx, sy);
        if (slab) {
          ctx.drawImage(slab.canvas, x0 * tile - left, y0 * tile - top, SLAB * tile, SLAB * tile);
        } else {
          const part = { x0: Math.max(x0, seen.x0), y0: Math.max(y0, seen.y0), x1: Math.min(x1, seen.x1), y1: Math.min(y1, seen.y1) };
          paintCells(ctx, g.world, corner, part, sprites, hides);
        }
      }
    }
  }
}

const slabArea = (sx: number, sy: number): Area =>
  ({ x0: sx * SLAB, y0: sy * SLAB, x1: sx * SLAB + SLAB - 1, y1: sy * SLAB + SLAB - 1 });

const newSlab = (sx: number, sy: number): Slab =>
  ({ ...makeCanvas(1, 1), area: slabArea(sx, sy), cells: new Uint8Array((SLAB + 2) ** 2), tile: 0, sprites: null });

/** Calls back for each cell of a slab and right around it, until the callback returns false. */
function everyCell({ area }: Slab, visit: (index: number, x: number, y: number) => boolean): boolean {
  let index = 0;
  for (let y = area.y0 - 1; y <= area.y1 + 1; y++) {
    for (let x = area.x0 - 1; x <= area.x1 + 1; x++) if (!visit(index++, x, y)) return false;
  }
  return true;
}

const isCurrent = (slab: Slab, world: World): boolean => everyCell(slab, (i, x, y) => slab.cells[i] === getCell(world, x, y));

function paintSlab(slab: Slab, world: World, sprites: GroundSprites, tile: number): Slab {
  everyCell(slab, (i, x, y) => { slab.cells[i] = getCell(world, x, y); return true; });
  if (slab.tile !== tile) {
    slab.canvas.width = SLAB * tile;
    slab.canvas.height = SLAB * tile;
  }
  slab.tile = tile;
  slab.sprites = sprites;
  paintCells(slab.ctx, world, { left: slab.area.x0 * tile, top: slab.area.y0 * tile, tile }, slab.area, sprites, () => false);
  return slab;
}

/** Paints ground that stands still, with its tunnels. */
export function paintCells(ctx: Ctx, world: World, { left, top, tile }: Corner, { x0, y0, x1, y1 }: Area, sprites: GroundSprites, skip: Hides): void {
  const edge = Math.max(1, Math.round(tile * 0.05));
  const { floorLight } = LOOKS[sprites.map];
  const patch = (sheets: GroundSprites['soil'], index: number, x: number, y: number, sx: number, sy: number): void => {
    const u = (((x % PATCH) + PATCH) % PATCH) * sprites.tile;
    const v = (y % PATCH) * sprites.tile;
    ctx.drawImage(sheets.at(index), u, v, sprites.tile, sprites.tile, sx, sy, tile, tile);
  };

  for (let y = y0; y <= y1; y++) {
    const { index, next, amount } = blendAt(y);
    for (let x = x0; x <= x1; x++) {
      if (skip(x, y)) continue;
      const sx = x * tile - left;
      const sy = y * tile - top;
      const code = getCell(world, x, y);
      const sheets = code === CELL.empty ? sprites.wall : sprites.soil;
      patch(sheets, code === CELL.empty && y >= WORLD.soilRows ? CHAMBER : index, x, y, sx, sy);
      if (amount > 0) {
        ctx.globalAlpha = amount;
        patch(sheets, next, x, y, sx, sy);
        ctx.globalAlpha = 1;
      }
      if (code !== CELL.empty) drawTileFace(ctx, sprites, code, x, y, sx, sy, tile);
    }
  }

  // Tunnel edges go on top, so they cover the seams between neighboring tiles.
  const size = Math.round(tile * CORNER);
  for (let y = y0; y <= y1; y++) {
    const { index, next, amount } = blendAt(y);
    const layer = amount > 0.5 ? next : index;
    const corners = sprites.corners.at(layer);
    const trim = (sheets: GroundSprites['floor'], x: number, salt: number): void => {
      const pictures = sheets.at(layer);
      if (pictures.length > 0) ctx.drawImage(pick(pictures, Math.floor(hash2(x, y, salt) * pictures.length)), x * tile - left, y * tile - top, tile, tile);
    };
    for (let x = x0; x <= x1; x++) {
      if (isSolid(world, x, y) || skip(x, y)) continue;
      const sx = x * tile - left;
      const sy = y * tile - top;
      const up = isSolid(world, x, y - 1);
      const down = isSolid(world, x, y + 1);
      const west = isSolid(world, x - 1, y);
      const east = isSolid(world, x + 1, y);
      for (let i = 1; i <= 3; i++) {
        const depth = Math.round(tile * 0.09 * i);
        ctx.fillStyle = 'rgba(0,0,0,0.13)';
        if (up) ctx.fillRect(sx, sy, tile, depth);
        if (west) ctx.fillRect(sx, sy, depth, tile);
        if (east) ctx.fillRect(sx + tile - depth, sy, depth, tile);
      }
      if (down) {
        ctx.fillStyle = floorLight;
        ctx.fillRect(sx, sy + tile - edge, tile, edge);
      }
      const spots = [
        [up && west, 0, 0], [up && east, 1, 0], [down && east, 1, 1], [down && west, 0, 1],
      ] as const;
      for (const [turn, [show, cx, cy]] of spots.entries()) {
        if (show) ctx.drawImage(pick(corners, turn), sx + cx * (tile - size), sy + cy * (tile - size), size, size);
      }
      if (up && y < WORLD.soilRows) trim(sprites.ceiling, x, 8);
      if (down) trim(sprites.floor, x, 9);
    }
  }
}

/** What a cell shows on top of plain ground. Echoes and gas move, so `drawMoving` draws those. */
function drawTileFace(ctx: Ctx, sprites: GroundSprites, code: number, x: number, y: number, sx: number, sy: number, tile: number): void {
  const t = tileOf(code);
  switch (t.kind) {
    case 'ore': {
      const sheet = pick(sprites.ores, t.index);
      ctx.drawImage(pick(sheet, Math.floor(hash2(x, y, 3) * sheet.length)), sx, sy, tile, tile);
      return;
    }
    case 'relic': ctx.drawImage(pick(sprites.relics, t.index), sx, sy, tile, tile); return;
    case 'rock': {
      const sheet = pick(sprites.rocks, t.index);
      ctx.drawImage(pick(sheet, Math.floor(hash2(x, y, 4) * sheet.length)), sx, sy, tile, tile);
      return;
    }
    case 'magma': ctx.drawImage(sprites.magma, sx, sy, tile, tile); return;
    case 'foundation':
      ctx.fillStyle = '#8d8598';
      ctx.fillRect(sx, sy, tile, tile * 0.42);
      ctx.fillStyle = '#b3aabd';
      ctx.fillRect(sx, sy, tile, tile * 0.1);
      ctx.fillStyle = 'rgba(29,22,38,0.4)';
      ctx.fillRect(sx, sy + tile * 0.42, tile, tile * 0.05);
      ctx.fillRect(sx, sy + tile * 0.1, Math.max(1, tile * 0.03), tile * 0.32);
      return;
    case 'bedrock':
      ctx.fillStyle = 'rgba(12,8,18,0.62)';
      ctx.fillRect(sx, sy, tile, tile);
      return;
    case 'loose':
      ctx.fillStyle = 'rgba(236,196,204,0.26)';
      ctx.fillRect(sx, sy, tile, tile);
      for (let i = 0; i < 7; i++) {
        const size = tile * (0.1 + hash2(x, y, i + 20) * 0.12);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255,232,220,0.55)' : i % 3 === 1 ? 'rgba(70,34,66,0.5)' : 'rgba(206,150,172,0.6)';
        disc(ctx, sx + tile * (0.12 + hash2(x, y, i) * 0.76), sy + tile * (0.12 + hash2(x, y, i + 10) * 0.76), size / 2);
        ctx.fill();
      }
      return;
    case 'echo':
    case 'gas':
    case 'soil':
    case 'empty':
      return;
    default: {
      const _exhaustive: never = t;
      return _exhaustive;
    }
  }
}

function drawMoving(ctx: Ctx, g: Game, hides: Hides, { left, top, tile }: Corner, { x0, y0, x1, y1 }: Area, sprites: GroundSprites, time: number): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const code = getCell(g.world, x, y);
      if ((code !== CELL.echo && code !== CELL.gas) || hides(x, y)) continue;
      const sx = x * tile - left;
      const sy = y * tile - top;
      if (code === CELL.echo) {
        ctx.globalAlpha = 0.8 + Math.sin(time * 2.6 + x) * 0.2;
        ctx.drawImage(sprites.echo, sx, sy, tile, tile);
      } else {
        ctx.fillStyle = GAS;
        for (let i = 0; i < 3; i++) {
          const rise = (time * (0.16 + hash2(x + i, y, 6) * 0.12) + hash2(x, y + i, 7)) % 1;
          ctx.globalAlpha = Math.sin(rise * Math.PI);
          disc(ctx, sx + tile * (0.25 + 0.5 * hash2(x, y, i + 10)), sy + tile * (0.85 - rise * 0.7), tile * 0.03);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
  }
}
