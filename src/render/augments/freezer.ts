import { WORLD } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { iceIn, type FreezerCue } from '../../sim/augments/freezer';
import type { Game } from '../../sim/state';
import { disc, type Ctx } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const ICE = ['#ffffff', '#d8f6ff', '#8fd8ff'] as const;
/** Ice further up or down than this is off the screen, or in the dark. */
const ROWS_AROUND = 30;
const MIST = 'rgba(210,242,255,0.4)';

/** A star of ice with six arms. */
function drawFlake(ctx: Ctx, x: number, y: number, size: number, turn: number): void {
  for (const [width, style] of [[0.05, INK], [0.022, '#ffffff']] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const [dx, dy] = [Math.cos(turn + (i * Math.PI) / 3) * size, Math.sin(turn + (i * Math.PI) / 3) * size];
      ctx.moveTo(x - dx, y - dy);
      ctx.lineTo(x + dx, y + dy);
    }
    ctx.stroke();
  }
}

/** A cold flask on the back of the rig, with a rib of ice for each level. */
function drawFlask(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void {
  const back = -g.rig.facing;
  ctx.beginPath();
  ctx.ellipse(back * 0.36, -0.06, 0.09, 0.17, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#5fb8e6';
  ctx.fill();
  ctx.lineWidth = 0.035;
  ctx.strokeStyle = INK;
  ctx.stroke();
  for (let i = 0; i < level; i++) {
    const y = -0.15 + i * 0.09;
    ctx.beginPath();
    ctx.moveTo(back * 0.3, y);
    ctx.lineTo(back * 0.43, y);
    ctx.lineWidth = 0.03;
    ctx.strokeStyle = '#e6fbff';
    ctx.stroke();
  }
  drawFlake(ctx, back * 0.36, -0.27, 0.06 + level * 0.012, time * 0.6);
}

/** Ice around a crystal. Some ores look hot themselves, and this says that nothing here burns. */
function drawIce(ctx: Ctx, x: number, y: number, time: number): void {
  ctx.beginPath();
  ctx.roundRect(x + 0.05, y + 0.05, 0.9, 0.9, 0.2);
  ctx.fillStyle = 'rgba(150,220,255,0.24)';
  ctx.fill();
  ctx.lineWidth = 0.05;
  ctx.strokeStyle = 'rgba(214,246,255,0.8)';
  ctx.stroke();
  // Two edges of the block catch the light.
  ctx.beginPath();
  ctx.moveTo(x + 0.17, y + 0.42);
  ctx.lineTo(x + 0.42, y + 0.17);
  ctx.moveTo(x + 0.17, y + 0.58);
  ctx.lineTo(x + 0.26, y + 0.49);
  ctx.lineWidth = 0.045;
  ctx.strokeStyle = `rgba(255,255,255,${0.6 + 0.3 * Math.sin(time * 1.3 + x * 5 + y * 3)})`;
  ctx.stroke();
}

export const FREEZER_LOOK: AugmentLook<FreezerCue> = {
  rig: drawFlask,
  world(ctx, g, _, time) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const cell of iceIn(g)) {
      const y = Math.floor(cell / WORLD.width);
      if (Math.abs(y - g.rig.y) < ROWS_AROUND) drawIce(ctx, cell % WORLD.width, y, time);
    }
    ctx.restore();
  },
  // Cold air falls off the flask.
  frame(fx, { rig: { x, y, facing }, flip: { pull } }, _, dt) {
    if (Math.random() > dt * 4) return;
    fx.burst(x - facing * 0.36, y + pull * 0.12, 1, [MIST], 0.2, { gravity: 1.2, drag: 1.5, size: 0.04, grow: 0.06, life: 0.6 });
  },
  cue(fx, _, { tiles }) {
    for (const [x, y] of tiles) {
      fx.burst(x + 0.5, y + 0.5, 1, ['rgba(230,250,255,0.85)'], 0, { gravity: 0, size: 0.72, grow: -1.3, life: 0.5 });
      fx.burst(x + 0.5, y + 0.5, 9, ICE, 3, { gravity: 3, size: 0.07, life: 0.6 });
      fx.burst(x + 0.5, y + 0.5, 2, [MIST], 0.7, { gravity: -0.4, drag: 2, size: 0.16, grow: 0.3, life: 0.9 });
    }
  },
};
