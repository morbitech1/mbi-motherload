import type { Stratum } from '../../data/strata';
import { hash2, type Rng } from '../../util';
import { poly, type Ctx } from '../canvas';

export type Point = readonly [x: number, y: number];

/** The part of the screen above the ground, in canvas pixels. `horizon` is the y of the ground line. */
export interface SkyView {
  readonly w: number;
  readonly h: number;
  readonly horizon: number;
  readonly camX: number;
  readonly tile: number;
  readonly time: number;
}

/** A square of ground that repeats without a seam. */
export interface Patch {
  readonly ctx: Ctx;
  /** Its side in tiles. */
  readonly side: number;
  readonly layer: Stratum;
  readonly rng: Rng;
  /**
   * Paints a shape that reaches `reach` tiles from its middle, and again across each edge of the patch that it
   * crosses. The middle is at the origin then, and one tile is one unit.
   */
  stamp(x: number, y: number, reach: number, paint: () => void): void;
}

/** How a map looks, apart from the colors of its ground. Painters of single things work in tiles. */
export interface Look {
  sky(ctx: Ctx, view: SkyView): void;
  /** What stands on the horizon, in front of the sky and behind the town. A picture of a locked map shows only its outline. */
  skyline(ctx: Ctx, view: SkyView): void;
  /** What drifts in front of the town. The town must stay easy to read behind it. */
  air(ctx: Ctx, view: SkyView): void;
  /** What grows on a tile of the surface that nobody has dug. Its left edge is at x, and the ground line at 0. */
  growth(ctx: Ctx, x: number, time: number): void;
  /** The light in the windows of the town. */
  readonly lamp: string;
  /** What lies on a roof, along the line of its top. */
  onRoof(ctx: Ctx, line: readonly Point[]): void;
  soil(patch: Patch): void;
  /** What the walls of a cave show. It has to stay darker than solid ground. */
  wallMarks(patch: Patch): void;
  /** The light along the floor of a tunnel. */
  readonly floorLight: string;
  /** What lies on the floor of a tunnel, and what hangs from its ceiling, in one open tile with its top left corner at 0. */
  readonly floor: ((ctx: Ctx, rng: Rng, layer: Stratum) => void) | null;
  readonly ceiling: ((ctx: Ctx, rng: Rng, layer: Stratum) => void) | null;
}

export interface Ridge {
  /** Its foot and its largest height, in tiles above the ground line. */
  readonly foot: number;
  readonly height: number;
  /** How far it moves with the camera, from 0 for not at all to 1 for as far as the ground. */
  readonly follows: number;
  readonly salt: number;
}

const PEAKS = 14;

/** Calls back for each peak of a ridge on the screen, with its number and its place in pixels. */
export function eachPeak({ w, horizon, camX, tile }: SkyView, { foot, height, follows, salt }: Ridge, visit: (k: number, x: number, y: number) => void): void {
  const shift = camX * tile * follows;
  const span = w / PEAKS;
  const first = Math.floor(shift / span);
  for (let k = first - 3; k <= first + PEAKS + 3; k++) visit(k, k * span - shift, horizon - (foot + hash2(k, salt) * height) * tile);
}

/** How much room there is between two peaks, compared to a wide screen. A narrow one has them closer together, so fewer things fit on them. */
export const room = ({ w, tile }: SkyView): number => w / PEAKS / tile / 1.6;

/** A line of hills. */
export function drawRidge(ctx: Ctx, view: SkyView, ridge: Ridge, color: string): void {
  const { w, horizon, tile } = view;
  const { foot, height, salt } = ridge;
  const bottom = horizon + tile * 2;
  const points: [number, number][] = [];
  eachPeak(view, ridge, (k, x, y) => {
    points.push([x, y], [x + (w / PEAKS) * 0.55, horizon - (foot + (0.35 + hash2(k, salt + 1) * 0.5) * height) * tile]);
  });
  poly(ctx, [[points[0]?.[0] ?? 0, bottom], ...points, [points.at(-1)?.[0] ?? w, bottom]]);
  ctx.fillStyle = color;
  ctx.fill();
}

/** Draws something in tiles that stands at a point of the screen. */
export function standing(ctx: Ctx, x: number, y: number, tile: number, tilt: number, draw: () => void): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(tile, tile);
  ctx.rotate(tilt);
  draw();
  ctx.restore();
}

export function fillSky(ctx: Ctx, { w, h, horizon }: SkyView, stops: readonly (readonly [number, string])[]): void {
  const sky = ctx.createLinearGradient(0, horizon - h, 0, horizon);
  for (const [at, color] of stops) sky.addColorStop(at, color);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, Math.max(0, horizon + 2));
}

export function drawStars(ctx: Ctx, { w, h, horizon, camX, tile, time }: SkyView, count: number, rgb: string): void {
  for (let i = 0; i < count; i++) {
    const x = (((hash2(i, 1) * w * 1.3 - camX * tile * 0.03) % (w * 1.3)) + w * 1.3) % (w * 1.3);
    const y = horizon - h * (0.3 + hash2(i, 2) * 1.1);
    const twinkle = 0.45 + 0.45 * Math.sin(time * (0.6 + hash2(i, 3)) + i);
    ctx.fillStyle = `rgba(${rgb},${twinkle * (0.4 + hash2(i, 4) * 0.6)})`;
    const s = (0.6 + hash2(i, 5) * 1.6) * (tile / 60);
    ctx.fillRect(x, y, s, s);
  }
}

export function line(ctx: Ctx, points: readonly Point[]): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
}

/** Uneven spots all over a patch. */
export function blots({ ctx, side, rng, stamp }: Patch, color: string, count: number, lo: number, hi: number, alpha: number): void {
  for (let i = 0; i < count; i++) {
    const r = lo + rng() * (hi - lo);
    const points = Array.from({ length: 9 }, (_, k): [number, number] => {
      const a = (k / 9) * Math.PI * 2;
      const d = r * (0.65 + rng() * 0.35);
      return [Math.cos(a) * d * 1.5, Math.sin(a) * d * 0.7];
    });
    const tilt = (rng() - 0.5) * 0.5;
    stamp(rng() * side, rng() * side, r * 1.6, () => {
      ctx.rotate(tilt);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      poly(ctx, points);
      ctx.fill();
    });
  }
}
