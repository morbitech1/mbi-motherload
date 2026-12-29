import { hash2, pick } from '../../util';
import { disc, type Ctx } from '../canvas';
import { blots, drawRidge, eachPeak, fillSky, line, room, standing, type Look, type Patch, type Point, type Ridge, type SkyView } from './look';

const FAR: Ridge = { foot: 1.6, height: 1.2, follows: 0.1, salt: 231 };
const MIDDLE: Ridge = { foot: 0.7, height: 1.1, follows: 0.2, salt: 239 };
const NEAR: Ridge = { foot: 0.1, height: 0.8, follows: 0.34, salt: 247 };

function drawSun(ctx: Ctx, { w, horizon, camX, tile }: SkyView): void {
  const x = w * 0.3 - camX * tile * 0.04;
  const y = horizon - tile * 4.7;
  const halo = ctx.createRadialGradient(x, y, tile * 0.6, x, y, tile * 5);
  halo.addColorStop(0, 'rgba(255,250,214,0.6)');
  halo.addColorStop(0.4, 'rgba(255,250,214,0.2)');
  halo.addColorStop(1, 'rgba(255,250,214,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(x - tile * 5, y - tile * 5, tile * 10, tile * 10);
  disc(ctx, x, y, tile * 0.95);
  ctx.fillStyle = '#fbf6da';
  ctx.fill();
}

/** Ribs of something large that lies in the moor. */
function drawRibs(ctx: Ctx, seed: number, color: string): void {
  const count = 5 + Math.floor(hash2(seed, 1) * 3);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const along = i / (count - 1);
    const tall = (1.5 + Math.sin(along * Math.PI) * 1.9) * (0.9 + hash2(seed, i + 3) * 0.2);
    const x = (along - 0.5) * count * 0.72;
    const thick = 0.1 + tall * 0.02;
    ctx.beginPath();
    ctx.moveTo(x - thick, 0.5);
    ctx.bezierCurveTo(x - tall * 0.34 - thick, -tall * 0.5, x - tall * 0.12, -tall * 1.04, x + tall * 0.5, -tall * 0.88);
    ctx.bezierCurveTo(x - tall * 0.02, -tall * 0.94, x - tall * 0.3 + thick, -tall * 0.42, x + thick, 0.5);
    ctx.fill();
  }
}

/** A bare tree that leans with the wind. */
function drawTree(ctx: Ctx, seed: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  const branch = (x: number, y: number, turn: number, long: number, width: number, depth: number): void => {
    const endX = x + Math.sin(turn) * long;
    const endY = y - Math.cos(turn) * long;
    ctx.lineWidth = width;
    line(ctx, [[x, y], [endX, endY]]);
    ctx.stroke();
    if (depth === 0) return;
    for (const side of [-1, 1]) {
      const bend = 0.35 + hash2(seed, depth * 7 + side) * 0.5;
      branch(endX, endY, turn + side * bend + 0.12, long * (0.6 + hash2(seed, depth * 5 + side + 40) * 0.2), width * 0.62, depth - 1);
    }
  };
  branch(0, 0.4, 0.1, 1.05, 0.15, 3);
}

function onPeaks(ctx: Ctx, view: SkyView, ridge: Ridge, often: number, size: number, draw: (seed: number) => void): void {
  eachPeak(view, ridge, (k, x, y) => {
    if (hash2(k, ridge.salt + 5) < often * room(view)) standing(ctx, x, y, view.tile * size, 0, () => draw(k));
  });
}

/** Round holes, as if something went through the ground, with a pale rim where it pressed. */
function holeMarks({ ctx, side, layer, rng, stamp }: Patch): void {
  const [aside, down] = [rng() * side, rng() * side];
  for (const [x, y, r] of [[1.6, 1.6, 1.05], [4.6, 4.2, 0.8], [4.3, 1.3, 0.42], [1.7, 4.5, 0.5], [3, 3.2, 0.24], [5.6, 2.6, 0.2]] as const) {
    stamp((x + aside) % side, (y + down) % side, r * 1.3, () => {
      const lumps = Math.max(9, Math.round(r * 18));
      ctx.fillStyle = layer.base;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      for (let i = 0; i < lumps; i++) {
        const turn = (i / lumps) * Math.PI * 2;
        const lump = r * (0.13 + hash2(i, Math.round(r * 100), 81) * 0.13);
        ctx.moveTo(Math.cos(turn) * r + lump, Math.sin(turn) * r);
        ctx.arc(Math.cos(turn) * r, Math.sin(turn) * r, lump, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = '#000000';
      disc(ctx, 0, 0, r);
      ctx.fill();
      // The light of the lamp reaches the lower side of the tunnel behind it.
      ctx.clip();
      ctx.fillStyle = layer.base;
      for (const [up, alpha] of [[0.2, 0.34], [0.5, 0.2]] as const) {
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.rect(-r, -r, r * 2, r * 2);
        ctx.arc(-r * up * 0.3, -r * up, r * 0.98, 0, Math.PI * 2);
        ctx.fill('evenodd');
      }
    });
  }
}

/** Peat in long soft layers, with roots through it, and small bones. */
function peat(patch: Patch): void {
  const { ctx, layer, rng, side, stamp } = patch;
  const strands = (color: string, count: number, lo: number, hi: number, width: number, alpha: number): void => {
    for (let i = 0; i < count; i++) {
      const long = lo + rng() * (hi - lo);
      const [a, b, tilt, thick] = [rng() - 0.5, rng() - 0.5, (rng() - 0.5) * 0.5, width * (0.6 + rng() * 0.8)];
      stamp(rng() * side, rng() * side, long + 0.2, () => {
        ctx.rotate(tilt);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineCap = 'round';
        ctx.lineWidth = thick;
        ctx.beginPath();
        ctx.moveTo(-long, 0);
        ctx.bezierCurveTo(-long * 0.3, a * long * 0.6, long * 0.3, b * long * 0.6, long, 0);
        ctx.stroke();
      });
    }
  };
  blots(patch, layer.dark, 34, 0.2, 0.6, 0.5);
  blots(patch, layer.light, 20, 0.14, 0.4, 0.34);
  strands(layer.dark, 60, 0.25, 0.8, 0.1, 0.6);
  strands(layer.light, 46, 0.2, 0.7, 0.07, 0.5);
  for (let i = 0; i < 6; i++) {
    const points = [0, 1, 2, 3, 4].map((k): Point => [(rng() - 0.5) * 0.7, k * 0.42 - 0.84]);
    const turn = (rng() - 0.5) * 2.4;
    stamp(rng() * side, rng() * side, 1.2, () => {
      ctx.rotate(turn);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [color, share, alpha] of [[layer.wall, 1, 0.55], [layer.light, 0.45, 0.6]] as const) {
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        for (let k = 0; k < points.length - 1; k++) {
          ctx.lineWidth = (0.13 - k * 0.028) * share;
          line(ctx, points.slice(k, k + 2));
          ctx.stroke();
        }
      }
    });
  }
  for (let i = 0; i < 20; i++) {
    const r = 0.02 + rng() * 0.035;
    stamp(rng() * side, rng() * side, r * 1.4, () => {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = layer.pebble;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.3, r * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  for (let i = 0; i < 7; i++) {
    const long = 0.06 + rng() * 0.09;
    const turn = rng() * Math.PI;
    stamp(rng() * side, rng() * side, 0.2, () => {
      ctx.rotate(turn);
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = layer.pebble;
      ctx.fillRect(-long, -0.018, long * 2, 0.036);
      for (const x of [-long, long]) {
        for (const y of [-0.022, 0.022]) { disc(ctx, x, y, 0.03); ctx.fill(); }
      }
    });
  }
}

function moss(ctx: Ctx, x: number, y: number, count: number, seed: number, tall: number): void {
  for (let i = 0; i < count; i++) {
    ctx.beginPath();
    ctx.ellipse(x + (i + 0.5) / count, y, 0.62 / count, tall * (0.5 + hash2(seed, i, 71) * 0.6), 0, Math.PI, 0);
    ctx.fillStyle = i % 2 ? '#6f8f3e' : '#8aa84c';
    ctx.fill();
  }
}

export const hushMoor: Look = {
  sky(ctx, view) {
    fillSky(ctx, view, [[0, '#4b5f5b'], [0.45, '#728a7e'], [0.8, '#a5b698'], [1, '#d6d6ae']]);
    drawSun(ctx, view);
  },
  skyline(ctx, view) {
    onPeaks(ctx, view, FAR, 0.2, 1.5, (k) => drawRibs(ctx, k, '#93a48c'));
    drawRidge(ctx, view, FAR, '#8c9f89');
    onPeaks(ctx, view, MIDDLE, 0.2, 1, (k) => drawRibs(ctx, k, '#d5d3b4'));
    drawRidge(ctx, view, MIDDLE, '#6c8170');
    onPeaks(ctx, view, NEAR, 0.4, 1.1, (k) => drawTree(ctx, k, '#3f4f41'));
    drawRidge(ctx, view, NEAR, '#4d6150');
  },
  /** Low fog, which moves slowly to the side. */
  air(ctx, { w, horizon, camX, tile, time }) {
    const fog = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    fog.addColorStop(0, 'rgba(222,230,206,0.34)');
    fog.addColorStop(0.55, 'rgba(222,230,206,0.17)');
    fog.addColorStop(1, 'rgba(222,230,206,0)');
    const wide = w + tile * 14;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, Math.max(0, horizon));
    ctx.clip();
    ctx.fillStyle = fog;
    for (let i = 0; i < 12; i++) {
      const at = hash2(i, 31) * wide + time * tile * (0.12 + hash2(i, 32) * 0.2) - camX * tile * 0.8;
      ctx.save();
      ctx.translate(((at % wide) + wide) % wide - tile * 7, horizon - tile * (0.1 + hash2(i, 33) * 1.1));
      ctx.scale(tile * (3.5 + hash2(i, 34) * 3), tile * (0.5 + hash2(i, 35) * 0.6));
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    ctx.restore();
  },
  /** Moss, and reeds that nod. */
  growth(ctx, x, time) {
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      if (hash2(x, i, 72) > 0.55) continue;
      const foot = x + (i + hash2(x, i, 73) * 0.8) / 4;
      const tall = 0.28 + hash2(x, i, 74) * 0.36;
      const nod = (hash2(x, i, 75) - 0.4) * 0.22 + Math.sin(time * 0.9 + x + i) * 0.03;
      ctx.beginPath();
      ctx.moveTo(foot, 0);
      ctx.quadraticCurveTo(foot, -tall * 0.6, foot + nod, -tall);
      ctx.lineWidth = 0.028;
      ctx.strokeStyle = '#a9a263';
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(foot + nod, -tall, 0.028, 0.075, nod, 0, Math.PI * 2);
      ctx.fillStyle = '#6d4a2c';
      ctx.fill();
    }
    ctx.fillStyle = '#5d7a37';
    ctx.fillRect(x, -0.02, 1, 0.11);
    moss(ctx, x, 0, 5, x, 0.12);
  },
  lamp: '#c4883c',
  /** Moss that grew over the edge. */
  onRoof(ctx, roof) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [up, width, color] of [[-0.01, 0.1, '#5d7a37'], [0.025, 0.06, '#8aa84c']] as const) {
      line(ctx, roof.map(([x, y]): Point => [x, y - up]));
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  },
  soil: peat,
  wallMarks: holeMarks,
  floorLight: 'rgba(196,206,150,0.34)',
  floor(ctx, rng) {
    ctx.fillStyle = '#5d7a37';
    ctx.fillRect(0, 0.93, 1, 0.07);
    moss(ctx, 0, 0.95, 5, Math.floor(rng() * 999), 0.1);
  },
  ceiling(ctx, rng, layer) {
    const count = pick([0, 2, 4], Math.floor(rng() * 3));
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const x = 0.1 + rng() * 0.8;
      const long = 0.14 + rng() * 0.3;
      const bend = (rng() - 0.5) * 0.3;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + bend, long * 0.4, x - bend * 0.6, long * 0.7, x + bend * 0.4, long);
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 0.035;
      ctx.strokeStyle = layer.light;
      ctx.stroke();
    }
  },
};
