import type { Game } from '../../sim/state';
import type { Sound } from '../audio';

/** Plays what has happened to an augment. `sound` has `tone`, `hiss`, and `ring`. */
export type AugmentSound<Cue> = (sound: Pick<Sound, 'tone' | 'hiss' | 'ring'>, cue: Cue, g: Game) => void;
