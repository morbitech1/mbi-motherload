import type { GhostCue } from '../../sim/augments/ghost';
import type { AugmentSound } from './voice';

/** Two thin voices that glide up as the rig fades, and down as it comes back. */
export const GHOST_SOUND: AugmentSound<GhostCue> = (sound, cue) => {
  const rises = cue.kind === 'begins';
  for (const pitch of [330, 495]) sound.tone(rises ? pitch : pitch * 2, rises ? pitch * 2 : pitch, rises ? 0.7 : 0.4, 0.1, 'sine', pitch === 495 ? 0.08 : 0);
  // Ground that gives way.
  if (cue.kind === 'ends' && cue.tiles.length > 0) sound.hiss(700, 0.2 + Math.min(0.5, cue.tiles.length * 0.03), 0.3);
};
