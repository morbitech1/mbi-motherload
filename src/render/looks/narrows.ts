import { hash2, pick } from '../../util';
import { disc, poly, type Ctx } from '../canvas';
import { blots, fillSky, line, type Look, type Patch, type Point, type SkyView } from './look';

/** Two cliffs, one on each side. Across, a unit is the width of the screen, so there is a gap of sky on a phone too. Up, it is a tile. */
interface Cliffs {
  /** How far their feet and their tops are from the middle. */
  readonly foot: number;
  readonly top: number;
  readonly height: number;
  /** How far they move with the camera, as a part of the screen. */
  readonly follows: number;
  readonly salt: number;
  readonly color: string;
  readonly band: string;
}
const CLIFFS: readonly Cliffs[] = [
  { foot: 0.27, top: 0.13, height: 6.2, follows: 0.05, salt: 311, color: '#d99a78', band: '#cb8767' },
  { foot: 0.38, top: 0.2, height: 9.5, follows: 0.1, salt: 317, color: '#b9603f', band: '#a65135' },
  { foot: 0.5, top: 0.3, height: 14.5, follows: 0.17, salt: 331, color: '#7e3324', band: '#6b281c' },
];
/** Shelves of rock in a cliff. */
const SHELVES = 6;

function drawSun(ctx: Ctx, { w, horizon, camX, tile }: SkyView): void {
  const x = w * 0.53 - camX * tile * 0.02;
  const y = horizon - tile * 6.4;
  const halo = ctx.createRadialGradient(x, y, tile * 0.5, x, y, tile * 4.5);
  halo.addColorStop(0, 'rgba(255,252,226,0.9)');
  halo.addColorStop(0.3, 'rgba(255,250,214,0.35)');
  halo.addColorStop(1, 'rgba(255,250,214,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(x - tile * 4.5, y - tile * 4.5, tile * 9, tile * 9);
  disc(ctx, x, y, tile * 0.7);
  ctx.fillStyle = '#fffdf0';
  ctx.fill();
}

/** One cliff. Its shelves stick out toward the other one, a little like teeth. */
function drawCliff(ctx: Ctx, { w, horizon, camX, tile }: SkyView, cliffs: Cliffs, side: -1 | 1): void {
  const { foot, top, height, follows, salt, color, band } = cliffs;
  const middle = w * (0.5 - (camX / 40 - 0.5) * follows * 2);
  const at = (up: number): number => foot + (top - foot) * up;
  const y = (up: number): number => horizon - height * up * tile;
  const x = (part: number): number => middle + side * part * w;
  const outside = 1.2;
  const edge: [number, number][] = [[x(at(0)), horizon + tile * 2]];
  for (let i = 0; i < SHELVES; i++) {
    const shelf = (i + 0.55 + hash2(i, salt, side) * 0.25) / SHELVES;
    const [end, out] = [(i + 1) / SHELVES, 0.012 + hash2(i, salt, side + 3) * 0.03];
    edge.push([x(at(shelf) + 0.012), y(shelf - 0.02)], [x(at(shelf) - out), y(shelf)], [x(at(end) - out * 0.8), y(end - 0.012)], [x(at(end) + 0.008), y(end)]);
  }
  poly(ctx, [...edge, [x(outside), y(1.04)], [x(outside), horizon + tile * 2]]);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = band;
  for (let i = 0; i < SHELVES; i++) {
    const low = (i + hash2(i, salt, 5) * 0.2) / SHELVES;
    const high = low + (0.25 + hash2(i, salt, 6) * 0.25) / SHELVES;
    poly(ctx, [[x(0), y(low)], [x(outside), y(low + 0.04)], [x(outside), y(high + 0.04)], [x(0), y(high)]]);
    ctx.fill();
  }
  ctx.restore();
}

/** Rows of teeth that the walls kept from an earlier bite. One tooth is missing in each. */
function biteMarks({ ctx, side, layer, rng, stamp }: Patch): void {
  const [aside, down] = [rng() * side, rng() * side];
  for (const [x, y, size, tilt] of [[1.5, 1.4, 0.34, -0.12], [4.6, 4.3, 0.28, 0.2], [4.4, 1.3, 0.17, 1.5], [1.6, 4.5, 0.19, -1.3], [3, 3, 0.11, 0.4]] as const) {
    const missing = 1 + Math.floor(rng() * 3);
    stamp((x + aside) % side, (y + down) % side, size * 3.2, () => {
      ctx.rotate(tilt);
      ctx.globalAlpha = 0.46;
      ctx.fillStyle = layer.base;
      for (const up of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          if (up < 0 && i === missing) continue;
          const middle = (i - 2 + up * 0.25) * size;
          poly(ctx, [[middle - size * 0.42, up * size * 1.25], [middle + size * 0.42, up * size * 1.25], [middle + size * 0.1, up * size * 0.12], [middle - size * 0.1, up * size * 0.12]]);
          ctx.fill();
        }
        ctx.fillRect(-size * 2.6, up * size * 1.42 - size * 0.12, size * 5.2, size * 0.24);
      }
    });
  }
}

/** Sandstone in level layers that wave a little, with flat pebbles between them. */
function sandstone(patch: Patch): void {
  const { ctx, layer, rng, side, stamp } = patch;
  const turn = (Math.PI * 2) / side;
  /** It ends as high as it began, so the next patch goes on with it. */
  const wave = (): ((x: number) => number) => {
    const [a, b, c, d] = [rng() * 9, rng() * 9, 0.05 + rng() * 0.07, 0.02 + rng() * 0.03];
    return (x) => Math.sin(x * turn + a) * c + Math.sin(x * turn * 3 + b) * d;
  };
  const steps = Array.from({ length: 37 }, (_, i) => (i / 36) * side);
  const band = (y: number, thick: number, color: string, alpha: number): void => {
    const [over, under] = [wave(), wave()];
    stamp(0, y, side, () => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      poly(ctx, [...steps.map((x): Point => [x, over(x)]), ...steps.toReversed().map((x): Point => [x, thick + under(x)])]);
      ctx.fill();
    });
  };
  blots(patch, layer.dark, 20, 0.2, 0.5, 0.3);
  const rows = 8;
  for (let i = 0; i < rows; i++) {
    const y = ((i + rng() * 0.4) / rows) * side;
    band(y, 0.2 + rng() * 0.16, layer.dark, 0.62);
    band(y + 0.36, 0.08 + rng() * 0.12, layer.light, 0.55);
    band(y + 0.58, 0.02, layer.wall, 0.3);
  }
  // The sand came in with the wind, so there are slanted lines within a layer.
  for (let i = 0; i < 34; i++) {
    const long = 0.12 + rng() * 0.2;
    stamp(rng() * side, rng() * side, long, () => {
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = i % 3 ? layer.dark : layer.light;
      ctx.lineWidth = 0.03;
      ctx.lineCap = 'round';
      line(ctx, [[-long, long * 0.45], [long * 0.2, 0], [long, -long * 0.3]]);
      ctx.stroke();
    });
  }
  for (let i = 0; i < 26; i++) {
    const r = 0.03 + rng() * 0.04;
    stamp(rng() * side, rng() * side, r * 1.8, () => {
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = layer.pebble;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.6, r * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

const SAND = '#e0a070';
const SAND_SHADE = '#c0744a';

/** A drift of sand that ends at the same height on both sides, so it goes on in the next tile. */
function drift(ctx: Ctx, x: number, y: number, bump: number, crest: number, thick: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y + thick);
  ctx.lineTo(x, y);
  ctx.quadraticCurveTo(x + crest * 0.6, y, x + crest, y - bump);
  ctx.quadraticCurveTo(x + crest + 0.1, y, x + 1, y);
  ctx.lineTo(x + 1, y + thick);
  ctx.closePath();
}

/** A round cactus with a flower. */
function cactus(ctx: Ctx, x: number, tall: number, hasFlower: boolean): void {
  ctx.fillStyle = '#5d8f5c';
  ctx.beginPath();
  ctx.ellipse(x, -tall * 0.5, tall * 0.42, tall * 0.55, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#87b877';
  ctx.lineWidth = 0.02;
  for (const off of [-0.2, 0, 0.2]) {
    ctx.beginPath();
    ctx.ellipse(x + off * tall, -tall * 0.5, tall * 0.05, tall * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (!hasFlower) return;
  ctx.fillStyle = '#f58fb0';
  for (const off of [-0.045, 0.045, 0]) { disc(ctx, x + off, -tall * 1.05 - (off ? 0 : 0.035), 0.04); ctx.fill(); }
}

export const narrows: Look = {
  sky(ctx, view) {
    fillSky(ctx, view, [[0, '#1d7f9c'], [0.45, '#48aebd'], [0.8, '#a3dbd0'], [1, '#f6e9c4']]);
    drawSun(ctx, view);
  },
  skyline(ctx, view) {
    for (const cliffs of CLIFFS) for (const side of [-1, 1] as const) drawCliff(ctx, view, cliffs, side);
  },
  /** Light that falls in from above, and dust in it. */
  air(ctx, { w, h, horizon, camX, tile, time }) {
    if (horizon <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, horizon);
    ctx.clip();
    const top = horizon - Math.min(h, tile * 12);
    for (let i = 0; i < 4; i++) {
      const x = w * (0.32 + i * 0.13 + hash2(i, 41) * 0.05) - (camX - 20) * tile * 0.15;
      const wide = tile * (0.35 + hash2(i, 42) * 0.5);
      const alpha = 0.1 + 0.05 * Math.sin(time * (0.25 + hash2(i, 43) * 0.2) + i * 2);
      const beam = ctx.createLinearGradient(0, top, 0, horizon);
      beam.addColorStop(0, 'rgba(255,246,214,0)');
      beam.addColorStop(0.35, `rgba(255,246,214,${alpha})`);
      beam.addColorStop(1, `rgba(255,246,214,${alpha * 0.4})`);
      ctx.fillStyle = beam;
      poly(ctx, [[x, top], [x + wide, top], [x + wide * 2.4 - tile, horizon], [x - tile * 1.2, horizon]]);
      ctx.fill();
    }
    const wide = w + tile * 2;
    for (let i = 0; i < 46; i++) {
      const near = 0.4 + hash2(i, 45) * 0.6;
      const at = hash2(i, 46) * wide + time * tile * 0.35 * near - camX * tile * near * 0.6;
      const up = hash2(i, 47) * 6 + Math.sin(time * 0.5 + i) * 0.3;
      ctx.fillStyle = `rgba(255,232,190,${0.25 + hash2(i, 48) * 0.35})`;
      disc(ctx, ((at % wide) + wide) % wide - tile, horizon - up * tile, tile * 0.03 * near);
      ctx.fill();
    }
    ctx.restore();
  },
  /** Sand, dry grass, and here and there a cactus. */
  growth(ctx, x) {
    ctx.fillStyle = SAND_SHADE;
    ctx.fillRect(x, 0.02, 1, 0.12);
    if (hash2(x, 1, 91) < 0.22) cactus(ctx, x + 0.25 + hash2(x, 2, 91) * 0.5, 0.26 + hash2(x, 3, 91) * 0.16, hash2(x, 4, 91) < 0.6);
    else if (hash2(x, 1, 91) > 0.55) {
      const foot = x + 0.2 + hash2(x, 5, 91) * 0.6;
      ctx.strokeStyle = '#d9c07a';
      ctx.lineWidth = 0.024;
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        const lean = (i - 2) * 0.05;
        ctx.beginPath();
        ctx.moveTo(foot + lean * 0.4, 0.02);
        ctx.quadraticCurveTo(foot + lean, -0.12, foot + lean * 2.4, -0.16 - hash2(x, i, 92) * 0.14);
        ctx.stroke();
      }
    }
    drift(ctx, x, -0.02, 0.03 + hash2(x, 6, 91) * 0.07, 0.35 + hash2(x, 7, 91) * 0.35, 0.1);
    ctx.fillStyle = SAND;
    ctx.fill();
  },
  lamp: '#c6f1ea',
  /** Sand that nobody has swept away. */
  onRoof(ctx, roof) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [up, width, color] of [[-0.005, 0.09, SAND_SHADE], [0.03, 0.055, SAND]] as const) {
      line(ctx, roof.map(([x, y]): Point => [x, y - up]));
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  },
  soil: sandstone,
  wallMarks: biteMarks,
  floorLight: 'rgba(255,214,160,0.36)',
  floor(ctx, rng) {
    drift(ctx, 0, 0.94, 0.03 + rng() * 0.05, 0.35 + rng() * 0.35, 0.06);
    ctx.fillStyle = SAND_SHADE;
    ctx.fill();
  },
  /** Plates of stone, one below the other. */
  ceiling(ctx, rng, layer) {
    const count = pick([0, 1, 2], Math.floor(rng() * 3));
    for (let i = 0; i < count; i++) {
      const [x, half, long] = [0.25 + rng() * 0.5, 0.12 + rng() * 0.1, 0.05 + rng() * 0.05];
      ctx.globalAlpha = 0.8;
      for (const [k, color] of [layer.light, layer.base].entries()) {
        const size = half * (1 - k * 0.45);
        poly(ctx, [[x - size, k * long], [x + size, k * long], [x + size * 0.8, (k + 1) * long], [x - size * 0.9, (k + 1) * long]]);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
  },
};
