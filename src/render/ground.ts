import { ORES, RELICS } from '../data/ores';
import { STRATA, type Stratum } from '../data/strata';
import { makeRng, pick } from '../util';
import { disc, makeCanvas, poly, type Ctx } from './canvas';
import { ORE_VARIANTS, paintOreTile, paintRelic } from './ores';

/** Ground textures repeat every this many tiles. */
export const PATCH = 6;

export interface GroundSprites {
  readonly tile: number;
  readonly soil: readonly HTMLCanvasElement[];
  readonly wall: readonly HTMLCanvasElement[];
  /** Rounded inside corners for tunnels, per stratum: top-left, top-right, bottom-right, bottom-left. */
  readonly corners: readonly (readonly HTMLCanvasElement[])[];
  readonly ores: readonly (readonly HTMLCanvasElement[])[];
  readonly relics: readonly HTMLCanvasElement[];
  readonly boulders: readonly HTMLCanvasElement[];
  readonly magma: HTMLCanvasElement;
  readonly glow: HTMLCanvasElement;
}

/** Runs a painter at every wrapped offset, so shapes that cross an edge continue on the other side. */
function wrapped(ctx: Ctx, size: number, x: number, y: number, r: number, paint: (x: number, y: number) => void): void {
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
      ctx.save();
      paint(x + ox, y + oy);
      ctx.restore();
    }
  }
}

function paintPatch(s: Stratum, tile: number, seed: number, wall: boolean): HTMLCanvasElement {
  const size = PATCH * tile;
  const { canvas, ctx } = makeCanvas(size, size);
  const rng = makeRng(seed);
  ctx.fillStyle = wall ? s.wall : s.base;
  ctx.fillRect(0, 0, size, size);

  const blot = (color: string, count: number, lo: number, hi: number, alpha: number): void => {
    for (let i = 0; i < count; i++) {
      const r = (lo + rng() * (hi - lo)) * tile;
      const points = Array.from({ length: 9 }, (_, k): [number, number] => {
        const a = (k / 9) * Math.PI * 2;
        const d = r * (0.65 + rng() * 0.35);
        return [Math.cos(a) * d * 1.5, Math.sin(a) * d * 0.7];
      });
      const tilt = (rng() - 0.5) * 0.5;
      wrapped(ctx, size, rng() * size, rng() * size, r * 1.6, (x, y) => {
        ctx.translate(x, y);
        ctx.rotate(tilt);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        poly(ctx, points);
        ctx.fill();
      });
    }
  };

  if (wall) {
    blot(s.wallLight, 60, 0.14, 0.5, 0.5);
    blot('#000000', 40, 0.12, 0.4, 0.16);
    return canvas;
  }
  blot(s.dark, 70, 0.16, 0.6, 0.55);
  blot(s.light, 48, 0.12, 0.42, 0.42);
  blot(s.dark, 90, 0.04, 0.12, 0.8);
  for (let i = 0; i < 46; i++) {
    const r = (0.025 + rng() * 0.05) * tile;
    wrapped(ctx, size, rng() * size, rng() * size, r * 2, (x, y) => {
      ctx.globalAlpha = 0.7;
      disc(ctx, x, y + r * 0.35, r * 1.1);
      ctx.fillStyle = s.dark;
      ctx.fill();
      disc(ctx, x, y, r);
      ctx.fillStyle = s.pebble;
      ctx.fill();
    });
  }
  return canvas;
}

function paintCorners(s: Stratum, tile: number): HTMLCanvasElement[] {
  const r = tile * 0.3;
  return [0, 1, 2, 3].map((turn) => {
    const { canvas, ctx } = makeCanvas(r, r);
    ctx.translate(r / 2, r / 2);
    ctx.rotate((turn * Math.PI) / 2);
    ctx.translate(-r / 2, -r / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(r, 0);
    ctx.arc(r, r, r, -Math.PI / 2, Math.PI, true);
    ctx.closePath();
    ctx.fillStyle = s.base;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r, r, r, -Math.PI / 2, Math.PI, true);
    ctx.lineWidth = Math.max(1, tile * 0.045);
    ctx.strokeStyle = s.light;
    ctx.stroke();
    return canvas;
  });
}

function paintBoulder(tile: number, variant: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  const rng = makeRng(900 + variant);
  const c = tile / 2;
  const outline = Array.from({ length: 9 }, (_, i): [number, number] => {
    const a = (i / 9) * Math.PI * 2 + 0.2;
    const d = tile * (0.42 + rng() * 0.07);
    return [c + Math.cos(a) * d, c + Math.sin(a) * d];
  });
  poly(ctx, outline);
  ctx.fillStyle = '#6f7280';
  ctx.fill();
  ctx.save();
  ctx.clip();
  poly(ctx, [[0, 0], [tile, 0], [tile * 0.72, tile * 0.34], [tile * 0.3, tile * 0.42], [0, tile * 0.7]]);
  ctx.fillStyle = '#9498a8';
  ctx.fill();
  poly(ctx, [[tile, tile * 0.3], [tile, tile], [tile * 0.25, tile], [tile * 0.62, tile * 0.68]]);
  ctx.fillStyle = '#4b4e5a';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = tile * 0.05;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#25262e';
  poly(ctx, outline);
  ctx.stroke();
  ctx.lineWidth = tile * 0.03;
  ctx.beginPath();
  ctx.moveTo(tile * (0.35 + rng() * 0.1), tile * 0.4);
  ctx.lineTo(tile * 0.5, tile * 0.56);
  ctx.lineTo(tile * (0.44 + rng() * 0.12), tile * 0.74);
  ctx.stroke();
  return canvas;
}

function paintMagma(tile: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  ctx.beginPath();
  ctx.roundRect(tile * 0.06, tile * 0.06, tile * 0.88, tile * 0.88, tile * 0.3);
  ctx.fillStyle = '#3a0d08';
  ctx.fill();
  const g = ctx.createRadialGradient(tile / 2, tile / 2, tile * 0.05, tile / 2, tile / 2, tile * 0.5);
  g.addColorStop(0, '#ffe08a');
  g.addColorStop(0.45, '#ff8a2a');
  g.addColorStop(1, '#c22a10');
  ctx.beginPath();
  ctx.roundRect(tile * 0.13, tile * 0.13, tile * 0.74, tile * 0.74, tile * 0.24);
  ctx.fillStyle = g;
  ctx.fill();
  const rng = makeRng(77);
  ctx.fillStyle = 'rgba(70,14,6,0.75)';
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    ctx.ellipse(tile * (0.22 + rng() * 0.56), tile * (0.22 + rng() * 0.56), tile * (0.05 + rng() * 0.07), tile * 0.035, rng() * 3, 0, 7);
    ctx.fill();
  }
  return canvas;
}

function paintGlow(): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#ff7a2e';
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

export function buildGroundSprites(tile: number): GroundSprites {
  return {
    tile,
    soil: STRATA.map((s, i) => paintPatch(s, tile, 100 + i, false)),
    wall: STRATA.map((s, i) => paintPatch(s, tile, 200 + i, true)),
    corners: STRATA.map((s) => paintCorners(s, tile)),
    ores: ORES.map((ore) => Array.from({ length: ORE_VARIANTS }, (_, v) => paintOreTile(ore, tile, v))),
    relics: RELICS.map((_, i) => paintRelic(i, tile)),
    boulders: [0, 1, 2].map((v) => paintBoulder(tile, v)),
    magma: paintMagma(tile),
    glow: paintGlow(),
  };
}

/** The stratum for a row, and how far the next one has faded in over the last rows. */
export function blendAt(row: number): { index: number; next: number; amount: number } {
  let index = 0;
  STRATA.forEach((s, i) => { if (row >= s.fromRow) index = i; });
  const next = Math.min(index + 1, STRATA.length - 1);
  const gap = pick(STRATA, next).fromRow - row;
  const amount = next === index || gap > 8 ? 0 : 1 - gap / 9;
  return { index, next, amount };
}
