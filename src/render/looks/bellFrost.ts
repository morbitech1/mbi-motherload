import { hash2, pick } from '../../util';
import { disc, makeCanvas, poly, type Ctx } from '../canvas';
import { blots, drawRidge, drawStars, eachPeak, fillSky, line, room, standing, type Look, type Patch, type Point, type Ridge, type SkyView } from './look';

const FAR: Ridge = { foot: 1, height: 1.9, follows: 0.12, salt: 131 };
const NEAR: Ridge = { foot: 0.25, height: 0.7, follows: 0.32, salt: 147 };

/** Curtains of light: how far up each one hangs, its height, both in tiles, its color, and how fast it waves. */
const LIGHTS = [
  { y: 7, tall: 5, rgb: '86,240,190', speed: 0.09, salt: 3 },
  { y: 5.4, tall: 3.6, rgb: '110,180,255', speed: 0.13, salt: 7 },
  { y: 8.6, tall: 4.4, rgb: '190,130,255', speed: 0.07, salt: 11 },
] as const;
/** The lights are painted this small, one pixel at a time from left to right, and the browser smooths them. */
const SMALL = { width: 120, height: 72, rows: 14 } as const;
/** Seconds between two paintings. They move so slowly that nobody can see it, and it saves most of the time that they take. */
const REPAINT = 0.1;
let small: ReturnType<typeof makeCanvas> & { time: number; across: number } | null = null;

function paintNorthernLights({ w, camX, tile, time }: SkyView): HTMLCanvasElement {
  const across = w / tile;
  if (small && small.across === across && Math.abs(time - small.time) < REPAINT) return small.canvas;
  small = { ...(small ?? makeCanvas(SMALL.width, SMALL.height)), time, across };
  const { canvas, ctx: paint } = small;
  const unit = SMALL.height / SMALL.rows;
  paint.setTransform(1, 0, 0, 1, 0, 0);
  paint.clearRect(0, 0, SMALL.width, SMALL.height);
  paint.globalCompositeOperation = 'lighter';
  for (const { y, tall, rgb, speed, salt } of LIGHTS) {
    const light = paint.createLinearGradient(0, -tall * unit, 0, unit * 0.6);
    light.addColorStop(0, `rgba(${rgb},0)`);
    light.addColorStop(0.7, `rgba(${rgb},0.34)`);
    light.addColorStop(0.92, `rgba(${rgb},0.75)`);
    light.addColorStop(1, `rgba(${rgb},0)`);
    paint.fillStyle = light;
    for (let i = 0; i < SMALL.width; i++) {
      const at = (i / SMALL.width) * across * 0.32 + camX * 0.02 + salt;
      const fold = Math.sin(at * 1.3 + time * speed * 3) + Math.sin(at * 0.47 - time * speed * 2) * 1.4;
      const strength = 0.5 + 0.5 * Math.sin(at * 0.9 + salt - time * speed * 4);
      const fine = 0.7 + 0.3 * Math.sin(at * 11 + Math.sin(at * 4) * 3 + time * 0.5);
      paint.setTransform(1, 0, 0, 1, i, (SMALL.rows - y - fold * 0.7) * unit);
      paint.globalAlpha = strength * fine;
      paint.fillRect(0, -tall * unit, 1, (tall + 0.6) * unit);
    }
  }
  return canvas;
}

/** Curtains of light that hang in the sky and wave. */
function drawNorthernLights(ctx: Ctx, view: SkyView): void {
  const { w, horizon, tile } = view;
  const canvas = paintNorthernLights(view);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(canvas, 0, horizon - SMALL.rows * tile, w, SMALL.rows * tile);
  ctx.restore();
}

/** A group of crystals. Each has a bright side and a dark one. */
function drawSpires(ctx: Ctx, seed: number, bright: string, dark: string): void {
  const count = 3 + Math.floor(hash2(seed, 1) * 3);
  for (let i = 0; i < count; i++) {
    const middle = i / (count - 1) - 0.5;
    const tall = (1.4 + hash2(seed, i + 2) * 2.4) * (1.1 - Math.abs(middle));
    const half = 0.16 + hash2(seed, i + 9) * 0.16;
    ctx.save();
    ctx.translate(middle * 1.7, 0.4);
    ctx.rotate(middle * 0.7 + (hash2(seed, i + 15) - 0.5) * 0.2);
    poly(ctx, [[-half, 0], [-half, -tall * 0.8], [half * 0.1, -tall], [half * 0.1, 0]]);
    ctx.fillStyle = bright;
    ctx.fill();
    poly(ctx, [[half * 0.1, 0], [half * 0.1, -tall], [half, -tall * 0.72], [half, 0]]);
    ctx.fillStyle = dark;
    ctx.fill();
    ctx.restore();
  }
}

function drawSpireRidge(ctx: Ctx, view: SkyView, ridge: Ridge, often: number, size: number, bright: string, dark: string): void {
  eachPeak(view, ridge, (k, x, y) => {
    if (hash2(k, ridge.salt + 5) > often * room(view)) return;
    standing(ctx, x, y, view.tile * size * (0.7 + hash2(k, ridge.salt + 6) * 0.6), 0, () => drawSpires(ctx, k, bright, dark));
  });
}

function bell(ctx: Ctx, r: number): void {
  ctx.beginPath();
  ctx.moveTo(-r, r * 0.75);
  ctx.quadraticCurveTo(-r * 0.62, r * 0.4, -r * 0.58, -r * 0.2);
  ctx.quadraticCurveTo(-r * 0.5, -r * 0.92, 0, -r * 0.95);
  ctx.quadraticCurveTo(r * 0.5, -r * 0.92, r * 0.58, -r * 0.2);
  ctx.quadraticCurveTo(r * 0.62, r * 0.4, r, r * 0.75);
  ctx.closePath();
}

/** Bells in the ice, with their clappers, and the rings of their sound. */
function bellMarks({ ctx, side, layer, rng, stamp }: Patch): void {
  const [aside, down] = [rng() * side, rng() * side];
  const places = [[1.5, 1.5, 0.95, -0.1], [4.5, 4.3, 0.75, 0.12], [4.3, 1.2, 0.42, 0.2], [1.6, 4.5, 0.36, -0.25], [2.95, 3.1, 0.24, 0.1]] as const;
  for (const [x, y, r, tilt] of places) {
    stamp((x + aside) % side, (y + down) % side, r * 1.7, () => {
      ctx.rotate(tilt);
      ctx.strokeStyle = layer.pebble;
      ctx.lineWidth = 0.025;
      ctx.globalAlpha = 0.13;
      for (const ring of [1.3, 1.6]) {
        ctx.beginPath();
        ctx.arc(0, r * 0.75, r * ring, 0.25, Math.PI - 0.25);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = layer.base;
      disc(ctx, 0, r * 0.8, r * 0.17);
      ctx.fill();
      bell(ctx, r);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = layer.light;
      poly(ctx, [[-r, r], [-r * 0.6, -r], [-r * 0.16, -r], [-r * 0.36, r]]);
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = r * 0.07;
      ctx.strokeStyle = layer.wall;
      line(ctx, [[-r * 0.74, r * 0.46], [r * 0.74, r * 0.46]]);
      ctx.stroke();
    });
  }
}

/** Ice in flat pieces, with cracks between them that catch the light. */
function ice(patch: Patch): void {
  const { ctx, layer, rng, side, stamp } = patch;
  const shards = (color: string, count: number, lo: number, hi: number, alpha: number): void => {
    for (let i = 0; i < count; i++) {
      const r = lo + rng() * (hi - lo);
      const corners = 3 + Math.floor(rng() * 2);
      const turn = rng() * Math.PI * 2;
      const points = Array.from({ length: corners }, (_, k): [number, number] => {
        const a = turn + ((k + rng() * 0.5) / corners) * Math.PI * 2;
        return [Math.cos(a) * r * 1.25, Math.sin(a) * r * 0.85];
      });
      stamp(rng() * side, rng() * side, r * 1.3, () => {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        poly(ctx, points);
        ctx.fill();
      });
    }
  };
  blots(patch, layer.dark, 16, 0.3, 0.7, 0.4);
  shards(layer.dark, 60, 0.2, 0.62, 0.55);
  shards(layer.light, 52, 0.14, 0.5, 0.42);
  for (let i = 0; i < 15; i++) {
    const long = 0.35 + rng() * 0.6;
    const bend = (rng() - 0.5) * 0.5;
    const turn = rng() * Math.PI;
    stamp(rng() * side, rng() * side, long, () => {
      ctx.rotate(turn);
      ctx.globalAlpha = 0.34;
      ctx.strokeStyle = layer.pebble;
      ctx.lineWidth = 0.028;
      line(ctx, [[-long, 0], [-long * 0.2, bend * 0.5], [long * 0.25, -bend * 0.4], [long, bend * 0.3]]);
      ctx.stroke();
    });
  }
  for (let i = 0; i < 24; i++) {
    const r = 0.025 + rng() * 0.035;
    stamp(rng() * side, rng() * side, r * 1.6, () => {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = layer.pebble;
      poly(ctx, [[0, -r * 1.5], [r, 0], [0, r * 1.5], [-r, 0]]);
      ctx.fill();
    });
  }
}

/** A drift of snow that ends at the same height on both sides, so it goes on in the next tile. */
function snow(ctx: Ctx, x: number, top: number, bottom: number, bumps: readonly number[]): void {
  ctx.beginPath();
  ctx.moveTo(x, bottom);
  ctx.lineTo(x, top);
  const width = 1 / bumps.length;
  for (const [i, bump] of bumps.entries()) {
    ctx.quadraticCurveTo(x + (i + 0.5) * width, top - bump, x + (i + 1) * width, top);
  }
  ctx.lineTo(x + 1, bottom);
  ctx.closePath();
}

const SNOW = '#e9f4fa';
const SHADE = '#a9c8da';

function icicle(ctx: Ctx, x: number, y: number, half: number, long: number): void {
  poly(ctx, [[x - half, y], [x + half, y], [x + half * 0.1, y + long]]);
  ctx.fill();
}

export const bellFrost: Look = {
  sky(ctx, view) {
    fillSky(ctx, view, [[0, '#040a1c'], [0.45, '#0a2145'], [0.8, '#1c5274'], [1, '#79c3cf']]);
    drawStars(ctx, view, 190, '225,240,255');
    drawNorthernLights(ctx, view);
  },
  skyline(ctx, view) {
    drawSpireRidge(ctx, view, FAR, 0.6, 1.1, '#3b7898', '#265673');
    drawRidge(ctx, view, FAR, '#2f6785');
    drawSpireRidge(ctx, view, NEAR, 0.38, 0.9, '#b4e2ee', '#5c9dba');
    drawRidge(ctx, view, NEAR, '#8fbdd2');
  },
  /** Glitter that sinks slowly. */
  air(ctx, { w, h, horizon, camX, tile, time }) {
    const wide = w + tile * 2;
    for (let i = 0; i < 90; i++) {
      const near = 0.4 + hash2(i, 25) * 0.6;
      const drift = hash2(i, 21) * wide - camX * tile * near * 0.6 + Math.sin(time * 0.4 + i) * tile * 0.3;
      const x = ((drift % wide) + wide) % wide - tile;
      const y = horizon - (1 - ((hash2(i, 22) + time * 0.02 * near) % 1)) * h;
      const shine = Math.sin(time * (1.2 + hash2(i, 23) * 2) + i * 2.4) ** 4;
      const r = tile * 0.035 * near * (0.7 + shine);
      ctx.fillStyle = `rgba(238,250,255,${0.3 + 0.65 * shine})`;
      poly(ctx, [[x, y - r * 1.7], [x + r, y], [x, y + r * 1.7], [x - r, y]]);
      ctx.fill();
    }
  },
  /** Snow, and here and there a small crystal. */
  growth(ctx, x) {
    if (hash2(x, 3, 61) < 0.3) {
      const at = x + 0.2 + hash2(x, 4, 61) * 0.6;
      for (const [lean, tall] of [[-0.09, 0.26], [0.1, 0.2], [0, 0.38]] as const) {
        poly(ctx, [[at + lean - 0.055, 0], [at + lean * 2, -tall], [at + lean + 0.055, 0]]);
        ctx.fillStyle = lean ? '#7fb9d6' : '#c4ecf8';
        ctx.fill();
      }
    }
    // The crust goes down into the ground, deeper here than there.
    ctx.beginPath();
    ctx.moveTo(x, 0.2);
    for (let i = 0; i < 4; i++) ctx.quadraticCurveTo(x + i / 4 + 0.125, 0.24 + hash2(x, i, 63) * 0.3, x + (i + 1) / 4, 0.2);
    ctx.lineTo(x + 1, 0);
    ctx.lineTo(x, 0);
    ctx.fillStyle = SHADE;
    ctx.fill();
    snow(ctx, x, -0.04, 0.13, [0.05 + hash2(x, 1, 61) * 0.12, 0.05 + hash2(x, 2, 61) * 0.12]);
    ctx.fillStyle = SNOW;
    ctx.fill();
  },
  lamp: '#ffe2a0',
  /** Snow, with icicles where the roof is level. */
  onRoof(ctx, roof) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#cfe9f4';
    for (const [i, [x, y]] of roof.entries()) {
      const [nextX, nextY] = roof[i + 1] ?? [x, NaN];
      if (Math.abs(nextY - y) > 0.01) continue;
      for (let at = x + 0.1, n = 0; at < nextX - 0.05; at += 0.17, n++) icicle(ctx, at, y + 0.02, 0.035, 0.08 + hash2(n, Math.round(x * 10), 62) * 0.16);
    }
    const stroke = (up: number, width: number, color: string): void => {
      line(ctx, roof.map(([x, y]): Point => [x, y - up]));
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    stroke(0.02, 0.14, SHADE);
    stroke(0.05, 0.12, SNOW);
  },
  soil: ice,
  wallMarks: bellMarks,
  floorLight: 'rgba(214,238,250,0.5)',
  floor(ctx, rng) {
    const bumps = [0.03 + rng() * 0.06, 0.03 + rng() * 0.06];
    snow(ctx, 0, 0.93, 1, [0, 0]);
    ctx.fillStyle = SHADE;
    ctx.fill();
    snow(ctx, 0, 0.93, 0.98, bumps);
    ctx.fillStyle = SNOW;
    ctx.fill();
  },
  ceiling(ctx, rng, layer) {
    const count = pick([0, 2, 3], Math.floor(rng() * 3));
    for (let i = 0; i < count; i++) {
      const x = 0.12 + rng() * 0.76;
      const long = 0.1 + rng() * 0.2;
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = layer.pebble;
      icicle(ctx, x, 0, 0.045, long);
    }
  },
};
