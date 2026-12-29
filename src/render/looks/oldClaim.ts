import { hash2 } from '../../util';
import { disc, poly, type Ctx } from '../canvas';
import { blots, drawRidge, drawStars, eachPeak, fillSky, line, room, standing, type Look, type Patch, type Ridge, type SkyView } from './look';

const FAR: Ridge = { foot: 0.9, height: 2.1, follows: 0.15, salt: 31 };
const NEAR: Ridge = { foot: 0.2, height: 1.5, follows: 0.32, salt: 47 };

/** The ringed planet this moon goes around. */
function drawPlanet(ctx: Ctx, { w, horizon, camX, tile }: SkyView): void {
  const r = tile * 3;
  const px = w * 0.7 - camX * tile * 0.05;
  const py = horizon - tile * 5.6;
  const ring = (from: number, to: number): void => {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.32);
    for (const [scale, width, color] of [[1.95, 0.2, 'rgba(242,214,178,0.75)'], [1.58, 0.13, 'rgba(214,150,160,0.7)'], [2.25, 0.05, 'rgba(242,214,178,0.45)']] as const) {
      ctx.beginPath();
      ctx.ellipse(0, 0, r * scale, r * scale * 0.24, 0, from, to);
      ctx.lineWidth = r * width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.restore();
  };
  ring(Math.PI, Math.PI * 2);
  ctx.save();
  disc(ctx, px, py, r);
  ctx.clip();
  const planet = ctx.createLinearGradient(px - r, py - r, px + r, py + r);
  planet.addColorStop(0, '#f6c48e');
  planet.addColorStop(0.5, '#c8697a');
  planet.addColorStop(1, '#3c2358');
  ctx.fillStyle = planet;
  ctx.fillRect(px - r, py - r, r * 2, r * 2);
  ctx.translate(px, py);
  ctx.rotate(-0.32);
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(255,230,200,0.13)' : 'rgba(60,20,70,0.16)';
    ctx.fillRect(-r, -r + (i + hash2(i, 8) * 0.4) * r * 0.3, r * 2, r * (0.08 + hash2(i, 6) * 0.12));
  }
  ctx.restore();
  ring(0, Math.PI);
}

/** A rig that nobody came back for, a drill tower, or a rig that sank. All of them are dark against the sky. */
function drawWreck(ctx: Ctx, kind: number, color: string): void {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  if (kind === 0) {
    ctx.beginPath();
    ctx.roundRect(-0.75, -1.05, 1.5, 0.75, 0.14);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-0.2, -1.02, 0.42, Math.PI, 0);
    ctx.fill();
    for (const x of [-0.5, 0.05, 0.55]) { disc(ctx, x, -0.24, 0.24); ctx.fill(); }
    poly(ctx, [[0.72, -0.98], [1.45, -0.55], [0.72, -0.4]]);
    ctx.fill();
    ctx.lineWidth = 0.05;
    line(ctx, [[-0.5, -1.1], [-0.72, -1.8], [-0.52, -1.95]]);
    ctx.stroke();
  } else if (kind === 1) {
    ctx.lineWidth = 0.09;
    line(ctx, [[-0.55, 0.3], [-0.12, -3.1], [0.12, -3.1], [0.55, 0.3]]);
    ctx.stroke();
    ctx.lineWidth = 0.05;
    line(ctx, [[-0.5, -0.1], [0.38, -0.9], [-0.32, -1.6], [0.24, -2.2], [-0.16, -2.8]]);
    ctx.stroke();
    line(ctx, [[0.5, -0.1], [-0.38, -0.9], [0.32, -1.6], [-0.24, -2.2], [0.16, -2.8]]);
    ctx.stroke();
    disc(ctx, 0, -3.15, 0.2);
    ctx.fill();
    line(ctx, [[0.18, -3.15], [0.85, -1.7], [0.8, -1.2]]);
    ctx.stroke();
  } else {
    // It went in backwards, and only its front sticks out.
    ctx.rotate(-0.85);
    ctx.beginPath();
    ctx.roundRect(-1.2, -0.5, 2, 0.95, 0.16);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0.1, -0.46, 0.46, Math.PI, 0);
    ctx.fill();
    for (const x of [-0.2, 0.45]) { disc(ctx, x, 0.55, 0.27); ctx.fill(); }
    poly(ctx, [[0.78, -0.42], [1.75, 0], [0.78, 0.4]]);
    ctx.fill();
  }
}

function drawWrecks(ctx: Ctx, view: SkyView, ridge: Ridge, size: number, color: string): void {
  eachPeak(view, ridge, (k, x, y) => {
    if (hash2(k, ridge.salt + 5) > 0.4 * room(view)) return;
    const tilt = (hash2(k, ridge.salt + 6) - 0.5) * 0.5;
    standing(ctx, x, y + view.tile * 0.4, view.tile * size, tilt, () => drawWreck(ctx, Math.floor(hash2(k, ridge.salt + 7) * 3), color));
  });
}

/** Parts of the rigs that the ground has kept: a wheel, a plate, a girder, and a bit. */
function wreckMarks({ ctx, side, layer, rng, stamp }: Patch): void {
  const [aside, down] = [rng() * side, rng() * side];
  const paint = (x: number, y: number, reach: number, draw: () => void): void => {
    const turn = rng() * Math.PI * 2;
    stamp((x + aside) % side, (y + down) % side, reach, () => {
      ctx.rotate(turn);
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = layer.base;
      ctx.strokeStyle = layer.base;
      ctx.lineJoin = 'round';
      draw();
    });
  };
  const wheel = (r: number) => (): void => {
    ctx.lineWidth = r * 0.26;
    disc(ctx, 0, 0, r * 0.74);
    ctx.stroke();
    for (let i = 0; i < 10; i++) {
      ctx.rotate(Math.PI / 5);
      ctx.fillRect(-r * 0.12, -r, r * 0.24, r * 0.2);
    }
    ctx.lineWidth = r * 0.13;
    for (let i = 0; i < 3; i++) {
      ctx.rotate(Math.PI / 3);
      line(ctx, [[-r * 0.66, 0], [r * 0.66, 0]]);
      ctx.stroke();
    }
  };
  paint(1.5, 1.4, 0.85, wheel(0.8));
  paint(4.7, 4.4, 0.5, wheel(0.45));
  paint(4.4, 1.5, 0.75, () => {
    ctx.fillRect(-0.55, -0.4, 1.1, 0.8);
    ctx.fillStyle = layer.wall;
    for (const [x, y] of [[-0.43, -0.28], [0.43, -0.28], [-0.43, 0.28], [0.43, 0.28]] as const) { disc(ctx, x, y, 0.055); ctx.fill(); }
    ctx.fillRect(-0.3, -0.06, 0.6, 0.1);
  });
  paint(1.7, 4.5, 1.05, () => {
    ctx.lineWidth = 0.09;
    line(ctx, [[-0.95, -0.2], [0.95, -0.2]]);
    ctx.stroke();
    line(ctx, [[-0.95, 0.2], [0.75, 0.2]]);
    ctx.stroke();
    line(ctx, [[-0.9, 0.2], [-0.5, -0.2], [-0.1, 0.2], [0.3, -0.2], [0.7, 0.2]]);
    ctx.stroke();
  });
  paint(3.1, 3, 0.6, () => {
    poly(ctx, [[-0.26, -0.5], [0.26, -0.5], [0, 0.55]]);
    ctx.fill();
    ctx.strokeStyle = layer.wall;
    ctx.lineWidth = 0.06;
    for (const y of [-0.3, -0.05, 0.2]) { line(ctx, [[-0.3, y], [0.3, y + 0.12]]); ctx.stroke(); }
  });
}

export const oldClaim: Look = {
  sky(ctx, view) {
    fillSky(ctx, view, [[0, '#120e24'], [0.45, '#35204f'], [0.78, '#8b3f6c'], [1, '#e88a63']]);
    drawStars(ctx, view, 110, '255,240,225');
    drawPlanet(ctx, view);
  },
  skyline(ctx, view) {
    drawWrecks(ctx, view, FAR, 0.8, '#6a3563');
    drawRidge(ctx, view, FAR, '#6a3563');
    drawWrecks(ctx, view, NEAR, 1, '#43264f');
    drawRidge(ctx, view, NEAR, '#43264f');
  },
  air() {},
  /** Tufts of lichen. */
  growth(ctx, x) {
    ctx.fillStyle = '#9fc7a4';
    ctx.fillRect(x, -0.02, 1, 0.09);
    for (let i = 0; i < 6; i++) {
      const h = 0.05 + hash2(x, i, 5) * 0.12;
      const px = x + (i + hash2(x, i, 9) * 0.7) / 6;
      ctx.beginPath();
      ctx.ellipse(px, 0, 0.07, h, 0, Math.PI, 0);
      ctx.fillStyle = i % 2 ? '#86b592' : '#b9d9b4';
      ctx.fill();
    }
  },
  lamp: '#ffd98a',
  onRoof() {},
  soil(patch) {
    const { ctx, layer, rng, side, stamp } = patch;
    blots(patch, layer.dark, 70, 0.16, 0.6, 0.55);
    blots(patch, layer.light, 48, 0.12, 0.42, 0.42);
    blots(patch, layer.dark, 90, 0.04, 0.12, 0.8);
    for (let i = 0; i < 46; i++) {
      const r = 0.025 + rng() * 0.05;
      stamp(rng() * side, rng() * side, r * 2, () => {
        ctx.globalAlpha = 0.7;
        disc(ctx, 0, r * 0.35, r * 1.1);
        ctx.fillStyle = layer.dark;
        ctx.fill();
        disc(ctx, 0, 0, r);
        ctx.fillStyle = layer.pebble;
        ctx.fill();
      });
    }
  },
  wallMarks: wreckMarks,
  floorLight: 'rgba(255,235,215,0.3)',
  floor: null,
  ceiling: null,
};
