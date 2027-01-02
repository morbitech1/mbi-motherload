import { SIGHT } from '../config';
import { isInShaft, lampDistance, lampPower, lightOf, litWithoutLamp, sightAt } from '../sim/sight';
import type { Game } from '../sim/state';
import { CELL } from '../sim/tiles';
import { getCell } from '../sim/world';
import { lerp, smoothstep } from '../util';
import { makeCanvas, type Ctx } from './canvas';

const RGB = [8, 4, 14] as const;
export const DARK = `rgb(${RGB.join(',')})`;
/** How dark the ground is at the edge of the light, from 0 to 1. A lamp that fails lights little more than an edge, so that is lighter. */
const EDGE = 0.66;
const EDGE_IN_DARK = 0.56;
/** A cell that is this close to its real shade gets it, or it would never be as solid as the dark. */
const CLOSE = 1 / 255;
/** How dark a place with its own light can get, however far away the rig is. */
const OWN_LIGHT = 0.2;
/** The same for the open shaft under the rig. */
const SHAFT_LIGHT = 0.4;

/** How dark a cell is, from 0 to 1. Everything without light is 1, also where the driver has been before. */
export function shadeAt(g: Game, x: number, y: number, light = lightOf(g)): number {
  if (y < SIGHT.openRows) return 0;
  if (sightAt(g, x, y, light) !== 'lit') return 1;
  // Near the surface the lamp is bright almost to its edge. Further down, its light fades sooner.
  const bright = lerp(0.7, 0.3, smoothstep(1, 34, g.rig.y));
  const shade = lerp(EDGE_IN_DARK, EDGE, lampPower(g)) * smoothstep(bright, 1, lampDistance(g, light, x + 0.5, y + 0.5));
  if (litWithoutLamp(g, x, y)) return Math.min(shade, OWN_LIGHT);
  if (isInShaft(light, x, y)) return Math.min(shade, SHAFT_LIGHT);
  // Magma glows in the dark.
  return getCell(g.world, x, y) === CELL.magma ? shade * 0.35 : shade;
}

/** The cells on the screen in one frame, and how dark each of them was, row by row. */
interface Frame {
  readonly x0: number;
  readonly y0: number;
  readonly columns: number;
  readonly rows: number;
  readonly shades: Float32Array;
}

/**
 * Darkness over the ground. It has a pixel for the middle of each cell and for each point halfway to the next
 * one, and the browser smooths them when it scales them up. Where the light ends, the pixel on the border is
 * solid. The dark then fades out inside the lit cell, and shows nothing of the other.
 */
export class Fog {
  private readonly small = makeCanvas(1, 1);
  private image: ImageData | null = null;
  /** The last frame. Its shades follow the real ones, so ground fades in and out. What was not on the screen has none to fade from. */
  private last: Frame | null = null;
  /** The shades of the frame before that one, to write the next ones into. */
  private spare: Float32Array = new Float32Array(0);

  /** Shows the next frame as it is, without fading. */
  clear(): void { this.last = null; }

  /** Whether nothing shows of a cell. One that has just left the light still shows while it fades out. */
  hides(g: Game, x: number, y: number, light = lightOf(g)): boolean {
    return (this.lastShade(x, y) ?? 1) === 1 && sightAt(g, x, y, light) !== 'lit';
  }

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
    }
    const shades = this.spare.length === columns * rows ? this.spare : new Float32Array(columns * rows);
    const follow = 1 - Math.exp(-dt * 12);
    const light = lightOf(g);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        shades[row * columns + column] = this.fade(x0 + column, y0 + row, shadeAt(g, x0 + column, y0 + row, light), follow);
      }
    }
    this.spare = this.last?.shades ?? new Float32Array(0);
    const frame = { x0, y0, columns, rows, shades };
    this.last = frame;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) this.image.data[(y * width + x) * 4 + 3] = Math.round(between(frame, x / 2, y / 2) * 255);
    }
    small.ctx.putImageData(this.image, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(small.canvas, (x0 + 0.25) * tile - left, (y0 + 0.25) * tile - top, (width * tile) / 2, (height * tile) / 2);
  }

  /** How dark a cell was in the last frame, or undefined if it was not on the screen. */
  private lastShade(x: number, y: number): number | undefined {
    if (!this.last) return undefined;
    const { x0, y0, columns, rows, shades } = this.last;
    const [column, row] = [x - x0, y - y0];
    return column >= 0 && column < columns && row >= 0 && row < rows ? shades[row * columns + column] : undefined;
  }

  private fade(x: number, y: number, goal: number, follow: number): number {
    const before = this.lastShade(x, y);
    return before === undefined || Math.abs(goal - before) < CLOSE ? goal : lerp(before, goal, follow);
  }
}

/** The shade of a cell, or of a point halfway between cells. */
function between({ shades, columns }: Frame, column: number, row: number): number {
  const at = (c: number, r: number): number => shades[r * columns + c] ?? 1;
  const a = at(Math.floor(column), Math.floor(row));
  const b = at(Math.ceil(column), Math.floor(row));
  const c = at(Math.floor(column), Math.ceil(row));
  const d = at(Math.ceil(column), Math.ceil(row));
  return Math.max(a, b, c, d) === 1 ? 1 : (a + b + c + d) / 4;
}
