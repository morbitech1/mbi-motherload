import { SIGHT, WORLD } from '../config';
import { isInShaft, lampDistance, lampPower, lightOf, litWithoutLamp, sightAt } from '../sim/sight';
import type { Game } from '../sim/state';
import { CELL } from '../sim/tiles';
import { getCell } from '../sim/world';
import { lerp, smoothstep } from '../util';
import { makeCanvas, type Ctx } from './canvas';

const RGB = [8, 4, 14] as const;
export const DARK = `rgb(${RGB.join(',')})`;
/** How dark remembered ground is, from 0 to 1. It is lighter with a lamp that fails, so the way back stays easy to see. */
const REMEMBERED = 0.66;
const REMEMBERED_IN_DARK = 0.56;
/** How dark a place with its own light can get, however far away the rig is. */
const OWN_LIGHT = 0.2;
/** The same for the open shaft under the rig. */
const SHAFT_LIGHT = 0.4;

/** How dark a cell is, from 0 to 1. Only ground the driver has never seen is 1. */
export function shadeAt(g: Game, x: number, y: number, light = lightOf(g)): number {
  if (y < SIGHT.openRows) return 0;
  if (sightAt(g, x, y, light) === 'unseen') return 1;
  // Near the surface the lamp is bright almost to its edge. Further down, its light fades sooner.
  const bright = lerp(0.7, 0.3, smoothstep(1, 34, g.rig.y));
  const shade = lerp(REMEMBERED_IN_DARK, REMEMBERED, lampPower(g)) * smoothstep(bright, 1, lampDistance(g, light, x + 0.5, y + 0.5));
  if (litWithoutLamp(g, x, y)) return Math.min(shade, OWN_LIGHT);
  if (isInShaft(light, x, y)) return Math.min(shade, SHAFT_LIGHT);
  // Magma glows in the dark.
  return getCell(g.world, x, y) === CELL.magma ? shade * 0.35 : shade;
}

/**
 * Darkness over the ground. It has a pixel for the middle of each cell and for each point halfway to the next
 * one, and the browser smooths them when it scales them up. Where unseen ground begins, the pixel on the border
 * is solid. The dark then fades out inside the cell that was seen, and shows nothing of the other.
 */
export class Fog {
  private readonly small = makeCanvas(1, 1);
  private image: ImageData | null = null;
  /** The shades on the screen in this frame, row by row. */
  private cells = new Float32Array(0);
  /** The last shade on the screen for each cell of the map. It follows the real one, so new ground fades in. */
  private readonly shades = new Float32Array(WORLD.width * (WORLD.soilRows + WORLD.chamberRows)).fill(-1);

  /** Shows the next frame as it is, without fading. */
  clear(): void { this.shades.fill(-1); }

  draw(ctx: Ctx, g: Game, corner: { readonly left: number; readonly top: number; readonly tile: number }, dt: number): void {
    const { left, top, tile } = corner;
    const { small } = this;
    const x0 = Math.floor(left / tile) - 1;
    const y0 = Math.floor(top / tile) - 1;
    const columns = Math.ceil(ctx.canvas.width / tile) + 3;
    const rows = Math.ceil(ctx.canvas.height / tile) + 3;
    const width = columns * 2 - 1;
    const height = rows * 2 - 1;
    if (!this.image || this.image.width !== width || this.image.height !== height) {
      small.canvas.width = width;
      small.canvas.height = height;
      this.image = small.ctx.createImageData(width, height);
      for (let i = 0; i < width * height; i++) this.image.data.set(RGB, i * 4);
      this.cells = new Float32Array(columns * rows);
    }
    const follow = 1 - Math.exp(-dt * 12);
    const light = lightOf(g);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        this.cells[row * columns + column] = this.fade(x0 + column, y0 + row, shadeAt(g, x0 + column, y0 + row, light), follow);
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) this.image.data[(y * width + x) * 4 + 3] = Math.round(this.between(x / 2, y / 2, columns) * 255);
    }
    small.ctx.putImageData(this.image, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(small.canvas, (x0 + 0.25) * tile - left, (y0 + 0.25) * tile - top, (width * tile) / 2, (height * tile) / 2);
  }

  /** The shade of a cell, or of a point halfway between cells. */
  private between(column: number, row: number, columns: number): number {
    const at = (c: number, r: number): number => this.cells[r * columns + c] ?? 1;
    const a = at(Math.floor(column), Math.floor(row));
    const b = at(Math.ceil(column), Math.floor(row));
    const c = at(Math.floor(column), Math.ceil(row));
    const d = at(Math.ceil(column), Math.ceil(row));
    return Math.max(a, b, c, d) === 1 ? 1 : (a + b + c + d) / 4;
  }

  private fade(x: number, y: number, goal: number, follow: number): number {
    const index = y * WORLD.width + x;
    const before = this.shades[index];
    if (x < 0 || x >= WORLD.width || before === undefined) return goal;
    const shade = before < 0 ? goal : lerp(before, goal, follow);
    this.shades[index] = shade;
    return shade;
  }
}
