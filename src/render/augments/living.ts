import { RIG } from '../../config';
import { isSmall, type LivingCue } from '../../sim/augments/living';
import { maxHull } from '../../sim/state';
import { formatInt } from '../../util';
import type { AugmentLook } from './look';

/** How large the rig is that has escaped a wreck. */
const SMALL = 0.66;
const DARK = '#1f5c3a';
const SAP = ['#7fd98a', '#a8f08c', '#e4ff9a'] as const;
/** Vines on the shell, each as a start, a bend, and an end. Every level grows one more. */
const VINES = [
  [[-0.35, 0.15], [-0.3, -0.12], [-0.12, -0.2]],
  [[0.33, 0.14], [0.3, -0.02], [0.27, -0.16]],
  [[-0.16, 0.16], [-0.02, 0.02], [-0.04, -0.3]],
] as const;

export const LIVING_LOOK: AugmentLook<LivingCue> = {
  pose(ctx, g) {
    if (!isSmall(g)) return;
    ctx.translate(0, RIG.halfHeight * (1 - SMALL)); // Its wheels stay on the ground.
    ctx.scale(SMALL, SMALL);
  },
  /** The vines glow with each heartbeat, and are brighter the more hull there is. */
  rig(ctx, g, level, time) {
    const { facing, hull } = g.rig;
    const beat = Math.max(0, Math.sin(time * 3.2)) ** 6;
    const sap = SAP[level - 1] ?? SAP[0];
    ctx.save();
    ctx.scale(facing, 1);
    ctx.lineCap = 'round';
    const alpha = ctx.globalAlpha;
    for (const [[x0, y0], [x1, y1], [x2, y2]] of VINES.slice(0, level)) {
      for (const [width, color, share] of [[0.06, DARK, 1], [0.028, sap, 0.35 + 0.4 * (hull / maxHull(g)) + 0.25 * beat]] as const) {
        ctx.globalAlpha = alpha * share;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(x1, y1, x2, y2);
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    }
    ctx.restore();
  },
  cue(fx, g, cue) {
    const { x, y } = g.rig;
    switch (cue.kind) {
      case 'healed':
        fx.burst(x, y, 5 + Math.ceil(cue.hull) * 3, SAP, 1.8, { gravity: -2, life: 0.6 });
        // Below the label of the ore, because a blast brings many at once, and all of them at the rig would hide it. A repair of
        // less than half a hull is not worth reading.
        if (cue.hull >= 0.5) fx.label(cue.x + 0.5, cue.y + 0.5, `+${formatInt(cue.hull)} hull`, '#a8f08c', 1, 1);
        return;
      case 'escaped':
        fx.burst(cue.x, cue.y, 60, ['#4a4356', '#c9b9cf', '#8f7d98', '#1f5c3a'], 7, { gravity: 12, life: 1.1, size: 0.12 });
        fx.burst(cue.x, cue.y, 40, ['#fff0c0', '#ffb04a', '#ff6a2e'], 8, { gravity: 0, drag: 3 });
        fx.label(cue.x, cue.y - 0.9, 'A smaller rig escapes the wreck', '#a8f08c', 2.6);
        fx.addShake(0.45);
        return;
      case 'grown':
        fx.burst(x, y, 30, SAP, 3, { gravity: -1, life: 0.8 });
        fx.label(x, y - 0.7, 'The hull has grown back', '#a8f08c', 1.8);
        return;
      default: {
        const _exhaustive: never = cue;
        return _exhaustive;
      }
    }
  },
};
