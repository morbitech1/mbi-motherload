import { hash2 } from '../util';
import { disc, type Ctx } from './canvas';

function ridge(ctx: Ctx, w: number, base: number, height: number, shift: number, salt: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(0, base + height * 3);
  const span = w / 14;
  const first = Math.floor(shift / span);
  for (let i = -1; i <= 16; i++) {
    const k = first + i;
    const x = k * span - shift;
    ctx.lineTo(x, base - hash2(k, salt) * height);
    ctx.lineTo(x + span * 0.55, base - (0.35 + hash2(k, salt + 1) * 0.5) * height);
  }
  ctx.lineTo(w, base + height * 3);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** Draws in screen pixels. `horizon` is the screen y of the ground line. */
export function drawSky(ctx: Ctx, w: number, h: number, horizon: number, camX: number, tile: number, time: number): void {
  const sky = ctx.createLinearGradient(0, horizon - h, 0, horizon);
  sky.addColorStop(0, '#120e24');
  sky.addColorStop(0.45, '#35204f');
  sky.addColorStop(0.78, '#8b3f6c');
  sky.addColorStop(1, '#e88a63');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, Math.max(0, horizon + 2));

  for (let i = 0; i < 110; i++) {
    const x = (((hash2(i, 1) * w * 1.3 - camX * tile * 0.03) % (w * 1.3)) + w * 1.3) % (w * 1.3);
    const y = horizon - h * (0.3 + hash2(i, 2) * 1.1);
    const twinkle = 0.45 + 0.45 * Math.sin(time * (0.6 + hash2(i, 3)) + i);
    ctx.fillStyle = `rgba(255,240,225,${twinkle * (0.4 + hash2(i, 4) * 0.6)})`;
    const s = (0.6 + hash2(i, 5) * 1.6) * (tile / 60);
    ctx.fillRect(x, y, s, s);
  }

  // The ringed planet this moon goes around.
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

  ridge(ctx, w, horizon - tile * 0.9, tile * 2.1, camX * tile * 0.15, 31, '#6a3563');
  ridge(ctx, w, horizon - tile * 0.2, tile * 1.5, camX * tile * 0.32, 47, '#43264f');
}
