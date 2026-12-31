import { layerAt } from '../../data/maps';
import { GHOST_SECONDS, GHOST_WARN, type GhostCue, type Haunt } from '../../sim/augments/ghost';
import { stateOf } from '../../sim/augments/level';
import type { Game } from '../../sim/state';
import { disc } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const PALE = '#bfe6ff';
const WISPS = [PALE, '#ffffff', '#9cc4ff'] as const;

const hauntOf = (g: Game): Haunt | null => stateOf(g, 'ghost').now;
/** Shortly before the end, the rig and its clock blink. */
const isBright = ({ left }: Haunt, time: number): boolean => left <= GHOST_WARN && Math.sin(time * 24) > 0;

export const GHOST_LOOK: AugmentLook<GhostCue> = {
  pose(ctx, g, _, time) {
    const now = hauntOf(g);
    if (now) ctx.globalAlpha *= isBright(now, time) ? 0.85 : 0.45 + 0.07 * Math.sin(time * 5);
  },
  /** One small lamp for each level, so the driver sees before a hit that this shield is on the rig. */
  rig(ctx, g, level, time) {
    const { facing } = g.rig;
    for (let i = 0; i < level; i++) {
      disc(ctx, (-0.27 + i * 0.09) * facing, 0.13, 0.03);
      ctx.fillStyle = INK;
      ctx.fill();
      disc(ctx, (-0.27 + i * 0.09) * facing, 0.13, 0.017 + 0.005 * Math.sin(time * 3 + i));
      ctx.fillStyle = PALE;
      ctx.fill();
    }
  },
  /** What is left of the time, as a ring around the rig. It is inside of the one for a turn. */
  overDark(ctx, g, level, time) {
    const now = hauntOf(g);
    if (!now) return;
    const share = Math.min(1, now.left / GHOST_SECONDS[level]);
    ctx.save();
    ctx.translate(g.rig.x, g.rig.y);
    ctx.lineCap = 'round';
    for (const [width, style] of [[0.11, INK], [0.055, isBright(now, time) ? '#ff6a5b' : PALE]] as const) {
      ctx.beginPath();
      ctx.arc(0, 0, 0.58, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * share);
      ctx.lineWidth = width;
      ctx.strokeStyle = style;
      ctx.stroke();
    }
    ctx.restore();
  },
  frame(fx, g, _, dt) {
    if (!hauntOf(g) || Math.random() > dt * 40) return;
    const { x, y } = g.rig;
    fx.burst(x + (Math.random() - 0.5) * 0.7, y + (Math.random() - 0.5) * 0.7, 1, WISPS, 0.5, { gravity: -1.5, drag: 1, life: 0.6, size: 0.06 });
  },
  cue(fx, g, cue) {
    const { x, y } = g.rig;
    fx.burst(x, y, cue.kind === 'begins' ? 30 : 14, WISPS, 3, { gravity: 0, drag: 2.5, life: 0.6 });
    if (cue.kind === 'begins') return;
    for (const [tx, ty] of cue.tiles) {
      const { light, pebble, dark } = layerAt(g.boss.kind, ty + 0.5);
      fx.burst(tx + 0.5, ty + 0.5, 6, [light, pebble, dark], 2.5);
    }
    if (cue.hasOpenedWay) fx.label(x, y - 0.7, 'A way back opens', PALE, 1.8);
  },
};
