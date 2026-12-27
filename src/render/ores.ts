import type { Ore, OreShape } from '../data/ores';
import { makeRng, type Rng } from '../util';
import { disc, makeCanvas, poly, type Ctx } from './canvas';

type Painter = (ctx: Ctx, ore: Ore, r: number, rng: Rng) => void;

/** Each painter draws one crystal of radius r around the origin. */
const PAINTERS: Readonly<Record<OreShape, Painter>> = {
  petals(ctx, ore, r, rng) {
    const petals = 5;
    const turn = rng() * 6;
    for (let i = 0; i < petals; i++) {
      const a = turn + (i / petals) * Math.PI * 2;
      disc(ctx, Math.cos(a) * r * 0.58, Math.sin(a) * r * 0.58, r * 0.44);
      ctx.fillStyle = i % 2 ? ore.color : ore.dark;
      ctx.fill();
    }
    disc(ctx, 0, 0, r * 0.36);
    ctx.fillStyle = ore.light;
    ctx.fill();
  },
  cubes(ctx, ore, r, rng) {
    ctx.rotate((rng() - 0.5) * 0.7);
    const s = r * 0.82;
    poly(ctx, [[0, -s], [s, -s * 0.5], [0, 0], [-s, -s * 0.5]]);
    ctx.fillStyle = ore.light;
    ctx.fill();
    poly(ctx, [[-s, -s * 0.5], [0, 0], [0, s], [-s, s * 0.5]]);
    ctx.fillStyle = ore.color;
    ctx.fill();
    poly(ctx, [[s, -s * 0.5], [0, 0], [0, s], [s, s * 0.5]]);
    ctx.fillStyle = ore.dark;
    ctx.fill();
  },
  threads(ctx, ore, r, rng) {
    ctx.rotate(rng() * 3);
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-r, i * r * 0.5);
      ctx.bezierCurveTo(-r * 0.3, i * r * 0.5 - r * 0.7, r * 0.3, i * r * 0.5 + r * 0.7, r, i * r * 0.5);
      ctx.lineWidth = r * 0.34;
      ctx.strokeStyle = ore.dark;
      ctx.stroke();
      ctx.lineWidth = r * 0.18;
      ctx.strokeStyle = i === 0 ? ore.light : ore.color;
      ctx.stroke();
    }
  },
  drops(ctx, ore, r, rng) {
    for (let i = 0; i < 4; i++) {
      const x = (rng() - 0.5) * r * 1.3;
      const y = (rng() - 0.5) * r * 1.3;
      const s = r * (0.34 + rng() * 0.3);
      disc(ctx, x, y + s * 0.12, s * 1.1);
      ctx.fillStyle = ore.dark;
      ctx.fill();
      disc(ctx, x, y, s);
      ctx.fillStyle = ore.color;
      ctx.fill();
      disc(ctx, x - s * 0.3, y - s * 0.3, s * 0.3);
      ctx.fillStyle = ore.light;
      ctx.fill();
    }
  },
  teardrop(ctx, ore, r, rng) {
    ctx.rotate((rng() - 0.5) * 1.4);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.bezierCurveTo(r * 0.5, -r * 0.3, r * 0.85, r * 0.1, r * 0.6, r * 0.6);
    ctx.bezierCurveTo(r * 0.3, r * 1.05, -r * 0.3, r * 1.05, -r * 0.6, r * 0.6);
    ctx.bezierCurveTo(-r * 0.85, r * 0.1, -r * 0.5, -r * 0.3, 0, -r);
    ctx.fillStyle = ore.color;
    ctx.fill();
    ctx.lineWidth = r * 0.12;
    ctx.strokeStyle = ore.dark;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(r * 0.1, r * 0.35, r * 0.24, r * 0.1, 0.7, 0, Math.PI * 2);
    ctx.fillStyle = ore.dark;
    ctx.fill();
    disc(ctx, -r * 0.24, 0, r * 0.15);
    ctx.fillStyle = ore.light;
    ctx.fill();
  },
  prisms(ctx, ore, r, rng) {
    ctx.rotate((rng() - 0.5) * 0.8);
    for (const [x, h, w] of [[-0.5, 0.65, 0.24], [0.48, 0.75, 0.24], [0, 1, 0.32]] as const) {
      const cx = x * r;
      poly(ctx, [[cx - w * r, r * 0.8], [cx - w * r, -h * r * 0.45], [cx, -h * r], [cx, r * 0.8]]);
      ctx.fillStyle = ore.light;
      ctx.fill();
      poly(ctx, [[cx, -h * r], [cx + w * r, -h * r * 0.45], [cx + w * r, r * 0.8], [cx, r * 0.8]]);
      ctx.fillStyle = x === 0 ? ore.color : ore.dark;
      ctx.fill();
    }
  },
  stars(ctx, ore, r, rng) {
    ctx.rotate(rng() * 1.5);
    const star = (outer: number, inner: number): void => {
      poly(ctx, Array.from({ length: 8 }, (_, i): [number, number] => {
        const a = (i / 8) * Math.PI * 2;
        const d = i % 2 ? inner : outer;
        return [Math.cos(a) * d, Math.sin(a) * d];
      }));
    };
    star(r * 1.12, r * 0.4);
    ctx.fillStyle = ore.dark;
    ctx.fill();
    star(r * 0.95, r * 0.3);
    ctx.fillStyle = ore.color;
    ctx.fill();
    star(r * 0.5, r * 0.18);
    ctx.fillStyle = ore.light;
    ctx.fill();
  },
  orb(ctx, ore, r, rng) {
    disc(ctx, 0, 0, r * 0.95);
    ctx.fillStyle = ore.dark;
    ctx.fill();
    ctx.lineWidth = r * 0.17;
    ctx.lineCap = 'round';
    const turn = rng() * 6;
    for (let i = 0; i < 5; i++) {
      const a = turn + (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45);
      ctx.lineTo(Math.cos(a + 0.35) * r * 0.85, Math.sin(a + 0.35) * r * 0.85);
      ctx.strokeStyle = ore.color;
      ctx.stroke();
    }
    disc(ctx, 0, 0, r * 0.28);
    ctx.fillStyle = ore.light;
    ctx.fill();
  },
  pearl(ctx, ore, r) {
    disc(ctx, 0, 0, r * 0.8);
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.05, 0, 0, r * 0.8);
    g.addColorStop(0, ore.light);
    g.addColorStop(0.35, ore.color);
    g.addColorStop(1, ore.dark);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.12, r * 0.3, -0.5, 0, Math.PI * 2);
    ctx.lineWidth = r * 0.1;
    ctx.strokeStyle = ore.light;
    ctx.stroke();
  },
  facet(ctx, ore, r, rng) {
    ctx.rotate((rng() - 0.5) * 0.6);
    const top: [number, number] = [0, -r];
    const left: [number, number] = [-r * 0.8, -r * 0.2];
    const right: [number, number] = [r * 0.8, -r * 0.2];
    const mid: [number, number] = [-r * 0.1, r * 0.05];
    const foot: [number, number] = [0, r];
    const faces: [readonly (readonly [number, number])[], string][] = [
      [[top, left, mid], ore.light],
      [[top, right, mid], ore.color],
      [[left, mid, foot], ore.color],
      [[right, mid, foot], ore.dark],
    ];
    for (const [points, color] of faces) {
      poly(ctx, points);
      ctx.fillStyle = color;
      ctx.fill();
    }
  },
};

/** Where crystals sit in a tile, as fractions of its size: x, y, radius. */
const LAYOUTS: readonly (readonly (readonly [number, number, number])[])[] = [
  [[0.35, 0.38, 0.23], [0.7, 0.66, 0.19], [0.74, 0.26, 0.11], [0.28, 0.77, 0.12]],
  [[0.55, 0.5, 0.26], [0.22, 0.26, 0.12], [0.24, 0.76, 0.14], [0.84, 0.82, 0.09]],
  [[0.34, 0.64, 0.22], [0.66, 0.34, 0.21], [0.24, 0.24, 0.1], [0.76, 0.78, 0.12]],
];
export const ORE_VARIANTS = LAYOUTS.length;

export function paintOreTile(ore: Ore, size: number, variant: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  const rng = makeRng(ore.value * 31 + variant);
  for (const [x, y, r] of LAYOUTS[variant % LAYOUTS.length] ?? []) {
    disc(ctx, x * size, (y + 0.02) * size, r * size * 1.22);
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fill();
    ctx.save();
    ctx.translate(x * size, y * size);
    PAINTERS[ore.shape](ctx, ore, r * size, rng);
    ctx.restore();
  }
  return canvas;
}

export function paintOreIcon(ore: Ore, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.translate(size / 2, size / 2);
  PAINTERS[ore.shape](ctx, ore, size * 0.42, makeRng(7));
  return canvas;
}

export function paintRelic(index: number, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.translate(size / 2, size / 2);
  const s = size / 2;
  disc(ctx, 0, 0, s * 0.78);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fill();
  ctx.lineWidth = s * 0.09;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#2b2118';
  switch (index) {
    case 0: // Lunch tin
      ctx.fillStyle = '#5fa8a0';
      ctx.beginPath();
      ctx.roundRect(-s * 0.55, -s * 0.2, s * 1.1, s * 0.62, s * 0.12);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -s * 0.2, s * 0.26, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = '#f2e6cf';
      ctx.fillRect(-s * 0.09, -s * 0.04, s * 0.18, s * 0.2);
      break;
    case 1: { // Coiled fossil
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const a = (i / 60) * Math.PI * 5;
        const d = s * 0.06 + (i / 60) * s * 0.56;
        ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      }
      ctx.lineWidth = s * 0.26;
      ctx.stroke();
      ctx.lineWidth = s * 0.14;
      ctx.strokeStyle = '#e7cf9f';
      ctx.stroke();
      break;
    }
    case 2: // Survey plate
      ctx.rotate(-0.2);
      ctx.fillStyle = '#c98f4e';
      ctx.fillRect(-s * 0.52, -s * 0.4, s * 1.04, s * 0.8);
      ctx.strokeRect(-s * 0.52, -s * 0.4, s * 1.04, s * 0.8);
      ctx.lineWidth = s * 0.06;
      for (const x of [-0.3, -0.05, 0.25]) {
        ctx.beginPath();
        ctx.moveTo(x * s, -s * 0.28);
        ctx.lineTo(x * s * 0.4, s * 0.26);
        ctx.stroke();
      }
      break;
    default: // Silent bell
      ctx.fillStyle = '#c9d3e8';
      ctx.beginPath();
      ctx.moveTo(-s * 0.55, s * 0.4);
      ctx.quadraticCurveTo(-s * 0.36, s * 0.2, -s * 0.34, -s * 0.12);
      ctx.quadraticCurveTo(-s * 0.3, -s * 0.52, 0, -s * 0.54);
      ctx.quadraticCurveTo(s * 0.3, -s * 0.52, s * 0.34, -s * 0.12);
      ctx.quadraticCurveTo(s * 0.36, s * 0.2, s * 0.55, s * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
  }
  return canvas;
}

/** A split crystal with rings around it, like a sound you can see. */
export function paintEcho(size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.translate(size / 2, size / 2);
  const s = size / 2;
  for (const [r, alpha] of [[0.86, 0.3], [0.66, 0.55]] as const) {
    disc(ctx, 0, 0, s * r);
    ctx.lineWidth = s * 0.06;
    ctx.strokeStyle = `rgba(184,160,255,${alpha})`;
    ctx.stroke();
  }
  ctx.lineWidth = s * 0.08;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#2a1d4a';
  for (const [side, fill] of [[-1, '#8f7bff'], [1, '#d8c4ff']] as const) {
    poly(ctx, [[side * s * 0.05, -s * 0.5], [side * s * 0.34, -s * 0.12], [side * s * 0.26, s * 0.34], [side * s * 0.05, s * 0.46]]);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  }
  return canvas;
}
