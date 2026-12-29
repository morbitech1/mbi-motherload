import { TOWN_RESERVE } from '../config';
import type { BossKind } from './bosses';

/** The order is the order on the board. Profiles store these names, so do not change one. */
export const ACHIEVEMENT_IDS = [
  'depth100', 'depth500', 'depth1000', 'depth1600', 'depth2000', 'wake', 'beat', 'quiet', 'hum', 'choir', 'offbeat', 'rumble', 'listener', 'untouched', 'jaws', 'vise', 'unbitten', 'curtain', 'edges',
  'sale', 'tiles', 'ores', 'relics', 'job', 'tenJobs', 'payday', 'outpost', 'allOutposts',
  'echo', 'bigEcho', 'runEnded', 'topPart', 'allParts', 'fumes', 'scraps', 'landing', 'lost',
] as const;
export type AchievementId = (typeof ACHIEVEMENT_IDS)[number];

/** What a driver has to do. The numbers in the texts below have to match these. */
export type Goal =
  | { readonly kind: 'depth'; readonly row: number }
  | { readonly kind: 'bossAwake'; readonly boss: BossKind }
  /** `without` is what must not happen in the fight: a charge that goes off, a shock from the floor that hits the rig, any hit of the Listener, or a bite of the Vise. */
  | { readonly kind: 'bossBeaten'; readonly boss: BossKind; readonly without?: 'charge' | 'shock' | 'hit' | 'bite' }
  /** Any boss, with this tier of the shield or a worse one. Counts from 0. */
  | { readonly kind: 'thinShield'; readonly tier: number }
  /** Both edges of the map in one trip, at this row or deeper. */
  | { readonly kind: 'edges'; readonly row: number }
  | { readonly kind: 'sale' }
  | { readonly kind: 'tiles'; readonly count: number }
  | { readonly kind: 'everyOre' }
  | { readonly kind: 'everyRelic' }
  /** Every kind of job counts here, also the ones for the equipment. */
  | { readonly kind: 'jobs'; readonly count: number }
  /** One of each kind that the driver takes. Jobs for the equipment do not matter. */
  | { readonly kind: 'everyJobReady' }
  | { readonly kind: 'outposts'; readonly all: boolean }
  | { readonly kind: 'echo' }
  | { readonly kind: 'bigEcho'; readonly amount: number }
  /** Ended with at least one echo. */
  | { readonly kind: 'runEnded' }
  | { readonly kind: 'topPart' }
  /** Tiers count from 0 here, and from 1 on the screen. */
  | { readonly kind: 'everyPart'; readonly tier: number }
  /** Back in town from this row or deeper, with this much fuel or less. */
  | { readonly kind: 'lowFuel'; readonly row: number; readonly liters: number }
  /** Back in town from this row or deeper, with less than this share of the hull. */
  | { readonly kind: 'lowHull'; readonly row: number; readonly share: number }
  | { readonly kind: 'softLanding' }
  | { readonly kind: 'rigLost' };

export interface Achievement {
  readonly name: string;
  /** Says how the driver got it. Nothing on the page may show it, or the name, before that. */
  readonly how: string;
  readonly goal: Goal;
}

export const ACHIEVEMENTS: Readonly<Record<AchievementId, Achievement>> = {
  depth100: { name: 'Still in one piece', how: 'You reached 100 m.', goal: { kind: 'depth', row: 20 } },
  depth500: { name: 'Old signals', how: 'You reached 500 m.', goal: { kind: 'depth', row: 100 } },
  depth1000: { name: 'Warm underfoot', how: 'You reached 1,000 m, where the magma starts.', goal: { kind: 'depth', row: 200 } },
  depth1600: { name: 'Company record', how: 'You reached 1,600 m.', goal: { kind: 'depth', row: 320 } },
  depth2000: { name: 'Close enough to feel it', how: 'You reached 2,000 m.', goal: { kind: 'depth', row: 400 } },
  wake: { name: 'Sorry to wake you', how: 'You broke into the chamber at 2,600 m and woke the Keeper.', goal: { kind: 'bossAwake', boss: 'keeper' } },
  beat: { name: 'Nine years late', how: 'You beat the Keeper and got Quill out.', goal: { kind: 'bossBeaten', boss: 'keeper' } },
  quiet: { name: 'No loud noises', how: 'You beat the Keeper with the drill alone. No charge went off in the fight.', goal: { kind: 'bossBeaten', boss: 'keeper', without: 'charge' } },
  hum: { name: 'Three part harmony', how: 'You broke into the chamber at 2,600 m and found the Choir.', goal: { kind: 'bossAwake', boss: 'choir' } },
  choir: { name: 'A moment of silence', how: 'You beat the Choir and broke all three bells.', goal: { kind: 'bossBeaten', boss: 'choir' } },
  offbeat: { name: 'Never on the beat', how: 'You beat the Choir, and the shock from the floor never hit you.', goal: { kind: 'bossBeaten', boss: 'choir', without: 'shock' } },
  rumble: { name: 'Something turned over', how: 'You broke into the packed chamber at 2,600 m and woke the Listener.', goal: { kind: 'bossAwake', boss: 'listener' } },
  listener: { name: 'Louder than you', how: 'You beat the Listener.', goal: { kind: 'bossBeaten', boss: 'listener' } },
  untouched: { name: 'It never found you', how: 'You beat the Listener, and it never hit the rig.', goal: { kind: 'bossBeaten', boss: 'listener', without: 'hit' } },
  jaws: { name: 'Measured twice', how: 'Break into the chamber at 2,600 m and wake the Vise.', goal: { kind: 'bossAwake', boss: 'vise' } },
  vise: { name: 'Wide open', how: 'Beat the Vise by breaking both of its jaws.', goal: { kind: 'bossBeaten', boss: 'vise' } },
  unbitten: { name: 'Hard to chew', how: 'Beat the Vise, and never let it bite the rig in the whole fight. Short cut into a wrong tooth counts as a bite.', goal: { kind: 'bossBeaten', boss: 'vise', without: 'bite' } },
  curtain: { name: 'Curtain call', how: 'You beat a boss with the first shield, the one that blocks nothing.', goal: { kind: 'thinShield', tier: 0 } },
  edges: { name: 'Wall to wall', how: 'You touched the left and the right edge of the map in one trip, both at 100 m or deeper.', goal: { kind: 'edges', row: 20 } },
  sale: { name: 'Open for business', how: 'You sold your first ore at the assay office.', goal: { kind: 'sale' } },
  tiles: { name: 'Moving the moon', how: 'You dug 1,000 tiles in one run.', goal: { kind: 'tiles', count: 1_000 } },
  ores: { name: 'One of everything', how: 'You sold each of the ten ores at the assay office at least once.', goal: { kind: 'everyOre' } },
  relics: { name: 'Lost and found', how: 'You dug up all four kinds of relic.', goal: { kind: 'everyRelic' } },
  job: { name: 'Odd job', how: 'You finished a job from the board and collected the pay.', goal: { kind: 'jobs', count: 1 } },
  // It asked for ten before the equipment had jobs. Whoever got it then keeps it.
  tenJobs: { name: 'Model employee', how: 'You collected the pay for twenty jobs in one run.', goal: { kind: 'jobs', count: 20 } },
  payday: { name: 'Payday', how: 'You had the delivery, the survey, and the gallery done at once, with the pay still waiting.', goal: { kind: 'everyJobReady' } },
  outpost: { name: 'Home away from home', how: 'You set up your first outpost.', goal: { kind: 'outposts', all: false } },
  allOutposts: { name: 'Express line', how: 'You set up every outpost that one run can have.', goal: { kind: 'outposts', all: true } },
  echo: { name: 'What was that?', how: 'You drilled out your first echo.', goal: { kind: 'echo' } },
  bigEcho: { name: 'Loud and clear', how: 'You got 60 echoes out of a single crystal.', goal: { kind: 'bigEcho', amount: 60 } },
  runEnded: { name: 'Same moon, new rig', how: 'You ended a run with echoes, and kept them.', goal: { kind: 'runEnded' } },
  topPart: { name: 'Top shelf', how: 'You fitted the last tier of a part.', goal: { kind: 'topPart' } },
  allParts: { name: 'No weak spots', how: 'You had every part of the rig at tier 3 or better.', goal: { kind: 'everyPart', tier: 2 } },
  fumes: { name: 'Running on fumes', how: 'You came back to town from 100 m or deeper with half a liter of fuel or less.', goal: { kind: 'lowFuel', row: 20, liters: TOWN_RESERVE.liters } },
  scraps: { name: 'Held together by paint', how: 'You came back to town from 100 m or deeper with less than a tenth of your hull.', goal: { kind: 'lowHull', row: 20, share: 0.1 } },
  landing: { name: 'Light as a feather', how: 'You used a slingshot and landed without a scratch.', goal: { kind: 'softLanding' } },
  lost: { name: 'Company property', how: 'You lost your first rig. The tow truck does not go underground.', goal: { kind: 'rigLost' } },
};
