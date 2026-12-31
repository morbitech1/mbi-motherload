import type { CutCue } from '../../sim/augments/cut';
import type { AugmentLook } from './look';

const EXHAUST = ['#fffaf0', '#ffe9a8', '#c9b9cf'] as const;
const GLOW = ['#6fe0d2', '#c8fff6'] as const;

export const CUT_LOOK: AugmentLook<CutCue> = {
  /** At the highest level, sparks fly off to both sides of the tooth for as long as the charge goes on. */
  frame(fx, { rig: { action, x, y }, flip: { pull } }, level, dt) {
    if (level < 3 || action.kind !== 'charging' || Math.random() > dt * 60) return;
    const { dir } = action;
    for (const side of [-1, 1]) {
      const away = side * (2 + Math.random() * 2);
      const look = { gravity: 2, life: 0.3, size: 0.05 };
      if (dir === 0) fx.burst(x + side * 0.25, y + pull * 0.35, 1, GLOW, 1, { ...look, vx: away, vy: -pull * 3 });
      else fx.burst(x + dir * 0.35, y + side * 0.25, 1, GLOW, 1, { ...look, vx: -dir * 3, vy: away });
    }
  },
  cue(fx, _, cue) {
    if (cue.kind === 'ready') {
      fx.burst(cue.x, cue.y, 16, GLOW, 4, { gravity: 0, life: 0.45 });
      fx.label(cue.x, cue.y - 0.5, 'Short cut is ready', '#6fe0d2');
      return;
    }
    // Exhaust, on the side that the rig comes from.
    for (let i = 0; i < 16; i++) fx.burst(cue.x, cue.y - cue.pull * 0.4, 1, EXHAUST, 1.5, { gravity: 0, drag: 3, life: 0.45, vy: -cue.pull * (2 + Math.random() * 6) });
  },
};
