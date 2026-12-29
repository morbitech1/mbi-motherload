import { BUILDINGS, type BuildingId } from '../data/buildings';
import { WORLD } from '../config';
import { box, disc, poly, type Ctx } from './canvas';
import type { Look, Point } from './looks/look';

const INK = '#1d1626';
const CREAM = '#f2e6cf';
const NEAR = '#ffd98a';

function paneWindow(ctx: Ctx, x: number, y: number, w: number, h: number, lamp: string): void {
  box(ctx, x, y, w, h, lamp, 0.04);
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y);
  ctx.lineTo(x + w / 2, y + h);
  ctx.stroke();
}

type Painter = (ctx: Ctx, w: number, time: number, lamp: string) => void;

/** Buildings are drawn from their left edge at x = 0 with the ground at y = 0. */
const PAINTERS: Readonly<Record<BuildingId, Painter>> = {
  depot(ctx, w, time, lamp) {
    box(ctx, 0.2, -0.35, 0.18, 0.35, '#5a5068');
    box(ctx, 1.35, -0.35, 0.18, 0.35, '#5a5068');
    box(ctx, 0, -1.45, 1.75, 1.12, '#d9774a', 0.54);
    ctx.fillStyle = CREAM;
    for (const x of [0.5, 1.05]) ctx.fillRect(x, -1.43, 0.16, 1.08);
    disc(ctx, 0.86, -0.9, 0.24);
    ctx.fillStyle = CREAM;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0.86, -0.9);
    const needle = -2.2 + Math.sin(time * 0.8) * 0.15;
    ctx.lineTo(0.86 + Math.cos(needle) * 0.18, -0.9 + Math.sin(needle) * 0.18);
    ctx.stroke();
    box(ctx, 2.05, -1.25, 0.55, 1.25, '#3b8f8a', 0.12);
    box(ctx, 2.15, -1.12, 0.35, 0.28, lamp, 0.04);
    ctx.beginPath();
    ctx.moveTo(1.7, -1.1);
    ctx.quadraticCurveTo(1.9, -1.75, 2.3, -1.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(2.6, -0.8);
    ctx.bezierCurveTo(w, -0.8, w - 0.05, -0.1, 2.62, -0.25);
    ctx.lineWidth = 0.08;
    ctx.stroke();
  },
  jobs(ctx, w, _, lamp) {
    for (const x of [0.2, w - 0.34]) box(ctx, x, -1.35, 0.14, 1.35, '#8a5a3c', 0.02);
    box(ctx, 0.06, -1.42, w - 0.12, 0.95, '#a8784a', 0.05);
    poly(ctx, [[-0.08, -1.42], [w / 2, -1.82], [w + 0.08, -1.42]]);
    ctx.fillStyle = '#4fa392';
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 0.03;
    for (const [x, y, h, tilt, color] of [[0.22, -1.3, 0.52, -0.06, CREAM], [0.76, -1.24, 0.6, 0.05, lamp], [1.3, -1.3, 0.48, -0.03, CREAM]] as const) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(tilt);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 0.44, h);
      ctx.strokeRect(0, 0, 0.44, h);
      ctx.beginPath();
      for (let line = 0.2; line < h - 0.08; line += 0.1) {
        ctx.moveTo(0.08, line);
        ctx.lineTo(0.36, line);
      }
      ctx.stroke();
      disc(ctx, 0.22, 0.05, 0.04);
      ctx.fillStyle = '#ef6a5b';
      ctx.fill();
      ctx.restore();
    }
  },
  assay(ctx, w, _, lamp) {
    const c = w / 2;
    ctx.beginPath();
    ctx.moveTo(0.15, 0);
    ctx.lineTo(0.15, -0.7);
    ctx.bezierCurveTo(0.2, -2.05, w - 0.2, -2.05, w - 0.15, -0.7);
    ctx.lineTo(w - 0.15, 0);
    ctx.closePath();
    ctx.fillStyle = '#7a6fb8';
    ctx.fill();
    ctx.stroke();
    box(ctx, 0.05, -0.78, w - 0.1, 0.16, CREAM);
    box(ctx, c - 0.32, -0.62, 0.64, 0.62, '#40375e');
    paneWindow(ctx, 0.35, -0.5, 0.38, 0.3, lamp);
    paneWindow(ctx, w - 0.73, -0.5, 0.38, 0.3, lamp);
    // Balance scale on the dome.
    ctx.beginPath();
    ctx.moveTo(c, -0.92);
    ctx.lineTo(c, -1.5);
    ctx.moveTo(c - 0.42, -1.36);
    ctx.lineTo(c + 0.42, -1.44);
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = 0.07;
    ctx.stroke();
    ctx.fillStyle = CREAM;
    for (const [x, y] of [[c - 0.42, -1.18], [c + 0.42, -1.26]] as const) {
      ctx.beginPath();
      ctx.arc(x, y, 0.17, 0, Math.PI);
      ctx.fill();
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.05;
  },
  works(ctx, w, time, lamp) {
    const teeth: [number, number][] = [[0.1, 0], [0.1, -1.2]];
    for (let i = 0; i < 3; i++) teeth.push([0.1 + i * 0.95, -1.75], [0.1 + (i + 1) * 0.95, -1.2]);
    teeth.push([2.95, 0]);
    poly(ctx, teeth);
    ctx.fillStyle = '#c4576a';
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      poly(ctx, [[0.18 + i * 0.95, -1.25], [0.18 + i * 0.95, -1.58], [0.72 + i * 0.95, -1.27]]);
      ctx.fillStyle = lamp;
      ctx.fill();
    }
    box(ctx, 0.55, -0.95, 1.7, 0.95, '#3a3148', 0.03);
    for (let y = -0.8; y < 0; y += 0.2) {
      ctx.beginPath();
      ctx.moveTo(0.58, y);
      ctx.lineTo(2.22, y);
      ctx.strokeStyle = '#584c6c';
      ctx.stroke();
    }
    ctx.strokeStyle = INK;
    // Crane with a swinging hook.
    box(ctx, 3.25, -2.3, 0.2, 2.3, '#e0a13c', 0.03);
    box(ctx, 2.5, -2.42, w - 2.55, 0.18, '#e0a13c', 0.03);
    const swing = Math.sin(time * 1.1) * 0.08;
    ctx.beginPath();
    ctx.moveTo(2.68, -2.24);
    ctx.lineTo(2.68 + swing, -1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(2.68 + swing, -1.75, 0.1, -Math.PI / 2, Math.PI * 0.8);
    ctx.stroke();
  },
  supply(ctx, w, _, lamp) {
    box(ctx, 0.1, -0.92, w - 0.2, 0.92, '#4a86b0', 0.04);
    for (let x = 0.35; x < w - 0.3; x += 0.22) {
      ctx.beginPath();
      ctx.moveTo(x, -0.86);
      ctx.lineTo(x, -0.06);
      ctx.strokeStyle = 'rgba(29,22,38,0.25)';
      ctx.stroke();
    }
    ctx.strokeStyle = INK;
    box(ctx, 0.55, -1.65, w - 1.3, 0.73, '#d8b04a', 0.04);
    paneWindow(ctx, 0.85, -1.46, 0.42, 0.34, lamp);
    box(ctx, 0.75, -0.62, 1.1, 0.62, lamp, 0.03);
    const stripes = 6;
    for (let i = 0; i < stripes; i++) {
      const x = 0.6 + (i * 1.4) / stripes;
      poly(ctx, [[x, -0.82], [x + 1.4 / stripes, -0.82], [x + 1.4 / stripes + 0.02, -0.56], [x - 0.02, -0.56]]);
      ctx.fillStyle = i % 2 ? CREAM : '#ef6a5b';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(0.58, -0.56);
    ctx.lineTo(2.02, -0.56);
    ctx.stroke();
    box(ctx, 2.2, -0.42, 0.42, 0.42, '#a8784a', 0.02);
  },
  bunk(ctx, w, time, lamp) {
    box(ctx, 2.05, -1.95, 0.24, 0.7, '#5a5068', 0.03);
    for (let i = 0; i < 4; i++) {
      const t = (time * 0.28 + i / 4) % 1;
      disc(ctx, 2.17 + Math.sin(t * 5 + i) * 0.12 + t * 0.25, -2.05 - t * 1.3, 0.08 + t * 0.17);
      ctx.fillStyle = `rgba(226,214,236,${0.3 * (1 - t)})`;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(0.1, 0);
    ctx.lineTo(0.1, -0.8);
    ctx.arc(w / 2, -0.8, w / 2 - 0.1, Math.PI, 0);
    ctx.lineTo(w - 0.1, 0);
    ctx.closePath();
    ctx.fillStyle = '#5f8f62';
    ctx.fill();
    ctx.stroke();
    box(ctx, 1.12, -0.85, 0.62, 0.85, '#8a5a3c', 0.28);
    disc(ctx, 1.58, -0.4, 0.04);
    ctx.fillStyle = lamp;
    ctx.fill();
    for (const x of [0.62, 2.32]) {
      disc(ctx, x, -0.72, 0.22);
      ctx.fillStyle = lamp;
      ctx.fill();
      ctx.stroke();
    }
    disc(ctx, w / 2, -1.4, 0.26);
    ctx.fillStyle = lamp;
    ctx.fill();
    ctx.stroke();
  },
};

const between = (n: number, at: (share: number) => Point): readonly Point[] => Array.from({ length: n + 1 }, (_, i) => at(i / n));

/** The lines along the tops of the roofs, for what lies on them. They follow the painters above. */
const ROOFS: Readonly<Record<BuildingId, (w: number) => readonly (readonly Point[])[]>> = {
  depot: () => [[[0.24, -1.46], [1.52, -1.46]], [[2.1, -1.26], [2.56, -1.26]]],
  jobs: (w) => [[[-0.04, -1.44], [w / 2, -1.83], [w + 0.04, -1.44]]],
  assay: (w) => [between(10, (share) => {
    const t = 0.22 + share * 0.56;
    const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
    return [a * 0.15 + b * 0.2 + c * (w - 0.2) + d * (w - 0.15), -0.7 * (a + d) - 2.05 * (b + c)];
  })],
  works: (w) => [...[0, 1, 2].map((i): readonly Point[] => [[0.12 + i * 0.95, -1.75], [0.98 + i * 0.95, -1.25]]), [[2.54, -2.42], [w - 0.1, -2.42]]],
  supply: (w) => [[[0.6, -1.66], [w - 0.8, -1.66]], [[0.16, -0.93], [0.5, -0.93]], [[w - 0.7, -0.93], [w - 0.16, -0.93]]],
  bunk: (w) => [between(10, (share) => {
    const a = Math.PI * (1.12 + share * 0.76);
    return [w / 2 + Math.cos(a) * (w / 2 - 0.1), -0.8 + Math.sin(a) * (w / 2 - 0.1)];
  }), [[2.08, -1.96], [2.26, -1.96]]],
};

function drawPad(ctx: Ctx, time: number, lamp: string): void {
  const left = WORLD.spawnX - WORLD.padWidth / 2;
  const right = left + WORLD.padWidth;
  for (let x = left; x < right; x += 0.5) {
    poly(ctx, [[x, 0], [x + 0.25, 0], [x + 0.4, 0.14], [x + 0.15, 0.14]]);
    ctx.fillStyle = '#e0a13c';
    ctx.fill();
  }
  ctx.lineWidth = 0.05;
  ctx.strokeStyle = INK;
  for (const x of [left + 0.1, right - 0.1]) {
    box(ctx, x - 0.06, -0.3, 0.12, 0.3, '#5a5068', 0.02);
    disc(ctx, x, -0.36, 0.09);
    ctx.fillStyle = Math.sin(time * 3) > 0 ? lamp : '#a8784a';
    ctx.fill();
    ctx.stroke();
  }
}

/** Names that grow more than this run into each other. */
const MOST_NAME_SCALE = 1.7;

/** The landing pad and the buildings, without their names. */
export function drawBuildings(ctx: Ctx, time: number, { lamp, onRoof }: Look): void {
  drawPad(ctx, time, lamp);
  for (const b of BUILDINGS) {
    ctx.save();
    ctx.translate(b.x, 0);
    ctx.lineWidth = 0.05;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    PAINTERS[b.id](ctx, b.width, time, lamp);
    for (const roof of ROOFS[b.id](b.width)) onRoof(ctx, roof);
    ctx.restore();
  }
}

/** `textScale` is 1 at the usual size. */
export function drawTown(ctx: Ctx, time: number, near: BuildingId | null, textScale: number, look: Look): void {
  drawBuildings(ctx, time, look);
  for (const b of BUILDINGS) {
    ctx.save();
    ctx.translate(b.x + b.width / 2, -2.75);
    const size = 0.01 * Math.min(textScale, MOST_NAME_SCALE);
    ctx.scale(size, size);
    ctx.font = '600 30px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(29,22,38,0.75)';
    ctx.fillStyle = b.id === near ? NEAR : CREAM;
    ctx.strokeText(b.name, 0, 0);
    ctx.fillText(b.name, 0, 0);
    ctx.restore();
  }
}
