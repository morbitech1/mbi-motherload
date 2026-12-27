import { WORLD } from '../config';
import { KEEPER, type Keeper } from '../sim/keeper';
import { hash2 } from '../util';
import { disc, poly, type Ctx } from './canvas';

const INK = '#1a0f20';
const FLOOR = WORLD.soilRows + WORLD.chamberRows;

function crystal(ctx: Ctx, x: number, y: number, h: number, w: number, lean: number, hot: boolean): void {
  poly(ctx, [[x - w, y], [x - w * 0.8 + lean * 0.5, y - h * 0.6], [x + lean, y - h], [x + lean * 0.5, y]]);
  ctx.fillStyle = hot ? '#fff0c8' : '#ffb3cb';
  ctx.fill();
  poly(ctx, [[x + lean * 0.5, y], [x + lean, y - h], [x + w * 0.9 + lean * 0.5, y - h * 0.55], [x + w, y]]);
  ctx.fillStyle = hot ? '#ff9a4a' : '#d93a72';
  ctx.fill();
}

/** An old mining rig on four legs, grown over with heartstone. */
export function drawKeeper(ctx: Ctx, k: Keeper, time: number): void {
  const { halfWidth: hw, halfHeight: hh } = KEEPER;
  const fallen = k.mode === 'fallen';
  const winding = k.attack.kind === 'windup' ? k.attack.next : null;
  const spinesOut = k.attack.kind === 'spines';
  ctx.save();
  ctx.translate(k.x, k.y);
  if (winding) ctx.translate(Math.sin(time * 70) * 0.04, 0);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;

  // Legs reach the floor even while the body jumps.
  const floor = Math.max(hh, FLOOR - k.y);
  const walk = k.mode === 'fighting' && k.attack.kind === 'stalk' ? time * 6 : 0;
  for (const [i, x] of [-1.9, -1.1, 1.1, 1.9].entries()) {
    const lift = Math.max(0, Math.sin(walk + i * 1.7)) * 0.25;
    const footX = x * (fallen ? 1.45 : 1.2);
    const kneeY = fallen ? 0.9 : 0.15;
    for (const [width, color] of [[0.36, INK], [0.24, '#7d4a3a']] as const) {
      ctx.beginPath();
      ctx.moveTo(x * 0.6, 0.5);
      ctx.lineTo(x * 1.25, kneeY - lift);
      ctx.lineTo(footX, floor - 0.1 - lift);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.strokeStyle = INK;

  // Rusted beetle shell, the same outline as the player's rig.
  const body = (): void => {
    ctx.beginPath();
    ctx.moveTo(-hw * 0.92, 0.95);
    ctx.bezierCurveTo(-hw * 1.05, -0.8, -hw * 0.6, -hh * 0.98, 0, -hh * 0.98);
    ctx.bezierCurveTo(hw * 0.6, -hh * 0.98, hw * 1.05, -0.8, hw * 0.92, 0.95);
    ctx.closePath();
  };
  body();
  ctx.fillStyle = k.hurtFlash > 0 ? '#f7c2b0' : '#8d5140';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(40,18,30,0.4)';
  ctx.fillRect(-hw, 0.45, hw * 2, 0.7);
  ctx.fillStyle = 'rgba(242,230,207,0.5)';
  ctx.fillRect(-hw, 0.3, hw * 2, 0.15);
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    ctx.ellipse((hash2(i, 1) - 0.5) * hw * 2, (hash2(i, 2) - 0.6) * hh * 1.6, 0.12 + hash2(i, 3) * 0.24, 0.1, hash2(i, 4) * 3, 0, 7);
    ctx.fillStyle = i % 3 ? 'rgba(60,24,24,0.4)' : 'rgba(215,130,80,0.45)';
    ctx.fill();
  }
  ctx.restore();
  body();
  ctx.lineWidth = 0.11;
  ctx.stroke();
  for (let i = -4; i <= 4; i++) {
    disc(ctx, i * 0.46, 0.7, 0.05);
    ctx.fillStyle = INK;
    ctx.fill();
  }

  // Cabin.
  const cabin = k.facing * 1.05;
  disc(ctx, cabin, -0.35, 0.5);
  ctx.fillStyle = fallen ? '#ffe3a1' : winding || spinesOut ? '#ffcf5a' : '#ff4f86';
  ctx.fill();
  if (!fallen) {
    disc(ctx, cabin, -0.35, 0.2 + Math.sin(time * 3) * 0.04);
    ctx.fillStyle = '#fff4dc';
    ctx.fill();
  } else {
    // Quill, waving.
    disc(ctx, cabin, -0.05, 0.24);
    ctx.fillStyle = '#4b6a8a';
    ctx.fill();
    disc(ctx, cabin, -0.38, 0.17);
    ctx.fillStyle = '#c98f6b';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cabin + 0.18, -0.1);
    ctx.lineTo(cabin + 0.34, -0.42 + Math.sin(time * 6) * 0.08);
    ctx.lineWidth = 0.09;
    ctx.strokeStyle = '#c98f6b';
    ctx.stroke();
    ctx.strokeStyle = INK;
  }
  disc(ctx, cabin, -0.35, 0.5);
  ctx.lineWidth = 0.12;
  ctx.stroke();

  // Heartstone growth on the back.
  if (!fallen) {
    const reach = spinesOut ? 1 : winding === 'spines' ? 0.42 : 0.24;
    const hot = winding === 'spines' || spinesOut;
    for (let i = 0; i < 9; i++) {
      const t = (i - 4) / 4.4;
      const y = -hh * 0.98 * Math.sqrt(Math.max(0, 1 - t * t * 0.85)) + 0.18;
      crystal(ctx, t * hw * 0.88, y, 0.3 + reach * (0.9 + hash2(i, 9) * 0.5), 0.17, t * 0.2, hot);
    }
  }
  for (const [x, y, h] of [[-1.7, 0.75, 0.7], [-0.4, 0.85, 0.5], [1.75, 0.8, 0.6]] as const) {
    crystal(ctx, x, y, fallen ? h * 0.4 : h, 0.2, x * 0.1, false);
  }
  ctx.restore();
}

export function drawKeeperAttacks(ctx: Ctx, k: Keeper, time: number): void {
  for (const s of k.shards) {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(Math.atan2(s.vy, s.vx));
    poly(ctx, [[0.34, 0], [0, -0.12], [-0.24, 0], [0, 0.12]]);
    ctx.fillStyle = '#ffd0df';
    ctx.fill();
    ctx.lineWidth = 0.05;
    ctx.strokeStyle = '#ff4f86';
    ctx.stroke();
    ctx.restore();
  }
  for (const w of k.waves) {
    for (let i = 0; i < 4; i++) {
      const x = w.x - w.dir * i * 0.24;
      const h = (0.8 - i * 0.17) * (0.85 + 0.15 * Math.sin(time * 40 + i));
      crystal(ctx, x, FLOOR, h, 0.12, w.dir * 0.12, true);
    }
  }
  for (const r of k.rocks) {
    if (r.warn > 0) {
      ctx.fillStyle = `rgba(255,140,90,${0.12 + 0.08 * Math.sin(time * 24)})`;
      ctx.fillRect(r.x - 0.35, WORLD.soilRows, 0.7, WORLD.chamberRows);
      continue;
    }
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.y * 0.8);
    poly(ctx, [[-0.35, -0.1], [-0.1, -0.36], [0.3, -0.24], [0.36, 0.14], [0.05, 0.36], [-0.3, 0.22]]);
    ctx.fillStyle = '#734a7c';
    ctx.fill();
    ctx.lineWidth = 0.07;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
  }
}

/** The moon's heart, set in the back wall of the chamber. */
export function drawHeart(ctx: Ctx, time: number): void {
  const beat = Math.pow(Math.max(0, Math.sin(time * 2.4)), 6);
  const x = WORLD.width / 2;
  const y = WORLD.soilRows + 5.2;
  const r = 2.6 + beat * 0.18;
  const glow = ctx.createRadialGradient(x, y, 0.4, x, y, r * 3.4);
  glow.addColorStop(0, `rgba(255,110,150,${0.5 + beat * 0.25})`);
  glow.addColorStop(1, 'rgba(255,60,110,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - r * 3.4, WORLD.soilRows, r * 6.8, WORLD.chamberRows);
  const faces: [readonly (readonly [number, number])[], string][] = [
    [[[0, -1], [-0.72, -0.45], [-0.15, -0.05]], '#ff9dbb'],
    [[[0, -1], [0.7, -0.5], [-0.15, -0.05]], '#ff6b98'],
    [[[-0.72, -0.45], [-0.8, 0.35], [-0.15, -0.05]], '#e2437a'],
    [[[-0.8, 0.35], [0, 1], [-0.15, -0.05]], '#b92a5f'],
    [[[0.7, -0.5], [0.82, 0.3], [-0.15, -0.05]], '#d63a70'],
    [[[0.82, 0.3], [0, 1], [-0.15, -0.05]], '#8f1c49'],
  ];
  ctx.globalAlpha = 0.8;
  for (const [points, color] of faces) {
    poly(ctx, points.map(([px, py]): [number, number] => [x + px * r, y + py * r]));
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
