import { WORLD } from '../../config';
import { hash2, type Rng } from '../../util';
import { disc, poly, type Ctx } from '../canvas';
import { drawBuildings } from '../town';
import { blots, drawRidge, fillSky, line, type Look, type Patch, type Point, type Ridge, type SkyView } from './look';

const SALT = '#f3f4f8';
const SALT_SHADE = '#b9bac4';
const INK = '#1b1c22';

/** Tiles between the ground and the ground in the sky. The roofs of both towns stay clear of each other on a phone too. */
const TWIN_AT = 8.6;
/** The town in the sky is far away, so it moves less than the ground. */
const TWIN_FOLLOWS = 0.82;
const TWIN_SCALE = 0.86;

const RIDGE: Ridge = { foot: 0.15, height: 0.8, follows: 0.1, salt: 611 };

/** The same ridge above and below a line, like a shore in still water. */
function drawShore(ctx: Ctx, view: SkyView): void {
  drawRidge(ctx, view, RIDGE, '#83858f');
  ctx.save();
  ctx.translate(0, (view.horizon - TWIN_AT * view.tile) * 2);
  ctx.scale(1, -1);
  // Turned over, its foot is on the ground in the sky.
  drawRidge(ctx, { ...view, horizon: view.horizon - TWIN_AT * view.tile }, RIDGE, '#4a4b55');
  ctx.restore();
}

/** The town once more, upside down, with the ground that it stands on. */
function drawTwin(ctx: Ctx, { w, horizon, camX, tile, time }: SkyView): void {
  const y = horizon - TWIN_AT * tile;
  const ground = ctx.createLinearGradient(0, y - tile * 3.2, 0, y);
  ground.addColorStop(0, 'rgba(243,244,248,0)');
  ground.addColorStop(0.75, 'rgba(243,244,248,0.55)');
  ground.addColorStop(1, SALT);
  ctx.fillStyle = ground;
  ctx.fillRect(0, y - tile * 3.2, w, tile * 3.2);
  ctx.save();
  ctx.globalAlpha = 0.62;
  ctx.translate(w / 2 + (WORLD.width / 2 - camX) * tile * TWIN_FOLLOWS, y);
  ctx.scale(tile * TWIN_SCALE, -tile * TWIN_SCALE);
  ctx.translate(-WORLD.width / 2, 0);
  // Its clock runs behind, as the Understudy does.
  drawBuildings(ctx, time - 0.5, mirrorFlats);
  ctx.restore();
}

/** A shape and its reflection under a thin line. */
function twinShape({ ctx, rng }: Pick<Patch, 'ctx' | 'rng'>, half: number, tall: number): void {
  const steps = 5;
  const top = Array.from({ length: steps + 1 }, (_, i): Point => {
    const share = i / steps;
    return [(share * 2 - 1) * half, -tall * Math.sin(share * Math.PI) * (0.55 + rng() * 0.45) - 0.03];
  });
  for (const way of [1, -1]) {
    poly(ctx, [[-half, -0.03 * way], ...top.map(([x, y]): [number, number] => [x, y * way]), [half, -0.03 * way]]);
    ctx.fill();
  }
}

/** Level ground with shapes that all lie on their own reflection. */
function mirrored(patch: Patch): void {
  const { ctx, layer, rng, side, stamp } = patch;
  blots(patch, layer.dark, 16, 0.25, 0.55, 0.3);
  for (let i = 0; i < 26; i++) {
    const [half, tall] = [0.16 + rng() * 0.26, 0.08 + rng() * 0.16];
    stamp(rng() * side, rng() * side, half * 1.2, () => {
      ctx.globalAlpha = 0.62;
      ctx.fillStyle = i % 3 ? layer.dark : layer.light;
      twinShape(patch, half, tall);
    });
  }
  for (let i = 0; i < 30; i++) {
    const long = 0.2 + rng() * 0.5;
    stamp(rng() * side, rng() * side, long, () => {
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = i % 2 ? layer.light : layer.wall;
      ctx.lineWidth = 0.022;
      line(ctx, [[-long, 0], [long, 0]]);
      ctx.stroke();
    });
  }
  for (let i = 0; i < 18; i++) {
    const r = 0.025 + rng() * 0.03;
    stamp(rng() * side, rng() * side, r * 4, () => {
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = layer.pebble;
      for (const up of [-1, 1]) { disc(ctx, 0, up * r * 1.5, r); ctx.fill(); }
    });
  }
}

/** Outlines of the rig, each with a second one under it. The stone has practiced here. */
function sketches({ ctx, side, layer, rng, stamp }: Patch): void {
  const [aside, down] = [rng() * side, rng() * side];
  for (const [x, y, size] of [[1.4, 1.3, 1], [4.4, 2.8, 0.75], [2, 4.6, 0.6]] as const) {
    stamp((x + aside) % side, (y + down) % side, size * 1.3, () => {
      ctx.scale(size, size);
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = layer.base;
      ctx.lineWidth = 0.06;
      ctx.lineJoin = 'round';
      line(ctx, [[-0.9, 0], [0.9, 0]]);
      ctx.stroke();
      for (const way of [1, -1]) {
        ctx.save();
        ctx.scale(1, way);
        ctx.beginPath();
        ctx.moveTo(-0.5, -0.3);
        ctx.bezierCurveTo(-0.56, -0.8, -0.3, -1, 0.02, -1);
        ctx.bezierCurveTo(0.34, -1, 0.5, -0.75, 0.46, -0.3);
        ctx.closePath();
        ctx.moveTo(0.46, -0.6);
        ctx.lineTo(0.82, -0.45);
        ctx.lineTo(0.46, -0.32);
        for (const wheel of [-0.32, 0, 0.32]) { ctx.moveTo(wheel + 0.12, -0.16); ctx.arc(wheel, -0.16, 0.12, 0, Math.PI * 2); }
        ctx.stroke();
        ctx.restore();
      }
    });
  }
}

/** Plates of salt with raised edges, one after the other without a gap. */
function saltCrust(ctx: Ctx, x: number, y: number, rise: number): void {
  poly(ctx, [[x, y], [x + 0.06, y - rise], [x + 0.14, y - 0.015], [x + 0.86, y - 0.015], [x + 0.94, y - rise * 0.8], [x + 1, y], [x + 1, y + 0.1], [x, y + 0.1]]);
}

/** Salt that has grown to a small pillar, the same on both sides. */
function pillar(ctx: Ctx, x: number, tall: number): void {
  poly(ctx, [[x - 0.09, 0.02], [x - 0.05, -tall * 0.6], [x - 0.08, -tall * 0.8], [x, -tall], [x + 0.08, -tall * 0.8], [x + 0.05, -tall * 0.6], [x + 0.09, 0.02]]);
  ctx.fillStyle = SALT;
  ctx.fill();
  poly(ctx, [[x, 0.02], [x, -tall], [x + 0.08, -tall * 0.8], [x + 0.05, -tall * 0.6], [x + 0.09, 0.02]]);
  ctx.fillStyle = SALT_SHADE;
  ctx.fill();
}

const crumbs = (ctx: Ctx, rng: Rng, y: number, color: string): void => {
  ctx.fillStyle = color;
  for (let i = 0; i < 3; i++) {
    const [x, r] = [0.15 + rng() * 0.7, 0.03 + rng() * 0.035];
    poly(ctx, [[x - r, y], [x, y - r * 1.4], [x + r, y], [x, y + r * 1.4]]);
    ctx.fill();
  }
};

export const mirrorFlats: Look = {
  sky(ctx, view) {
    fillSky(ctx, view, [[0, '#23242b'], [0.35, '#5a5c67'], [0.72, '#a9abb6'], [1, '#e9eaf0']]);
  },
  skyline(ctx, view) {
    drawShore(ctx, view);
    drawTwin(ctx, view);
  },
  /** Salt dust that falls from both grounds toward the middle. */
  air(ctx, { w, horizon, camX, tile, time }) {
    if (horizon <= 0) return;
    const wide = w + tile * 2;
    for (let i = 0; i < 44; i++) {
      const near = 0.4 + hash2(i, 65) * 0.6;
      const at = hash2(i, 66) * wide + time * tile * 0.12 * near - camX * tile * near * 0.6;
      const fall = (hash2(i, 67) + time * 0.03 * near) % 1;
      const up = i % 2 ? TWIN_AT * 0.5 * (1 - fall) : TWIN_AT * (0.5 + 0.5 * fall);
      ctx.fillStyle = `rgba(255,255,255,${(0.3 + hash2(i, 68) * 0.4) * Math.sin(fall * Math.PI)})`;
      disc(ctx, ((at % wide) + wide) % wide - tile, horizon - up * tile, tile * 0.03 * near);
      ctx.fill();
    }
  },
  growth(ctx, x) {
    if (hash2(x, 1, 97) < 0.24) pillar(ctx, x + 0.25 + hash2(x, 2, 97) * 0.5, 0.2 + hash2(x, 3, 97) * 0.22);
    saltCrust(ctx, x, 0, 0.05 + hash2(x, 4, 97) * 0.04);
    ctx.fillStyle = SALT;
    ctx.fill();
    ctx.fillStyle = SALT_SHADE;
    ctx.fillRect(x, 0.07, 1, 0.05);
  },
  lamp: '#ffffff',
  /** A white line, so that both towns show against a gray sky. */
  onRoof(ctx, roof) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [up, width, color] of [[-0.01, 0.085, SALT_SHADE], [0.02, 0.055, SALT]] as const) {
      line(ctx, roof.map(([x, y]): Point => [x, y - up]));
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.strokeStyle = INK;
  },
  soil: mirrored,
  wallMarks: sketches,
  floorLight: 'rgba(236,240,255,0.34)',
  floor(ctx, rng) {
    crumbs(ctx, rng, 0.95, SALT_SHADE);
  },
  /** The same as on the floor, because nobody knows here which side is up. */
  ceiling(ctx, rng) {
    ctx.globalAlpha = 0.8;
    crumbs(ctx, rng, 0.05, SALT_SHADE);
  },
};
