import { TOWN_RESERVE } from '../config';
import type { BossKind } from './bosses';

/** The order is the order on the board. Profiles store these names, so do not change one. */
export const ACHIEVEMENT_IDS = [
  'depth100', 'depth500', 'depth1000', 'depth1600', 'depth2000', 'wake', 'beat', 'quiet', 'thinKeeper', 'hum', 'choir', 'offbeat', 'thinChoir',
  'rumble', 'listener', 'untouched', 'thinListener', 'jaws', 'vise', 'unbitten', 'thinVise', 'double', 'understudy', 'unstruck', 'tricked', 'thinUnderstudy', 'curtain', 'edges',
  'sale', 'tiles', 'ores', 'relics', 'job', 'tenJobs', 'payday', 'outpost', 'allOutposts',
  'echo', 'bigEcho', 'runEnded', 'topPart', 'allParts', 'fumes', 'scraps', 'landing', 'lost',
] as const;
export type AchievementId = (typeof ACHIEVEMENT_IDS)[number];

/** What a driver has to do. The numbers in the texts below have to match these. */
export type Goal =
  | { readonly kind: 'depth'; readonly row: number }
  | { readonly kind: 'bossAwake'; readonly boss: BossKind }
  /** `without` is what must not happen in the fight: a charge that goes off, a shock from the floor that hits the rig, any hit of the Listener, a bite of the Vise, or any harm from the Understudy. `tricks` says how often the boss must have landed on its own charges. Once happens by accident. */
  | { readonly kind: 'bossBeaten'; readonly boss: BossKind; readonly without?: 'charge' | 'shock' | 'hit' | 'bite' | 'harm'; readonly tricks?: number }
  /** This boss, or any if there is none here, with this tier of the shield or a worse one. Counts from 0. */
  | { readonly kind: 'thinShield'; readonly tier: number; readonly boss?: BossKind }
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
  /**
   * What to do for it. The board shows it before and after, so it says all that the rule asks for, reads well both
   * times, and gives nothing of the story away.
   */
  readonly how: string;
  readonly goal: Goal;
}

export const ACHIEVEMENTS: Readonly<Record<AchievementId, Achievement>> = {
  depth100: { name: 'Still in one piece', how: 'Reach 100 m.', goal: { kind: 'depth', row: 20 } },
  depth500: { name: 'Old signals', how: 'Reach 500 m.', goal: { kind: 'depth', row: 100 } },
  depth1000: { name: 'Warm underfoot', how: 'Reach 1,000 m, where the magma starts.', goal: { kind: 'depth', row: 200 } },
  depth1600: { name: 'Company record', how: 'Reach 1,600 m.', goal: { kind: 'depth', row: 320 } },
  depth2000: { name: 'Close enough to feel it', how: 'Reach 2,000 m.', goal: { kind: 'depth', row: 400 } },
  wake: { name: 'Sorry to wake you', how: 'Break into the chamber at 2,600 m and wake the Keeper.', goal: { kind: 'bossAwake', boss: 'keeper' } },
  beat: { name: 'Nine years late', how: 'Beat the Keeper.', goal: { kind: 'bossBeaten', boss: 'keeper' } },
  quiet: { name: 'No loud noises', how: 'Beat the Keeper, and let no blast cap or breaching charge go off in the whole fight.', goal: { kind: 'bossBeaten', boss: 'keeper', without: 'charge' } },
  thinKeeper: { name: 'Not up to code', how: 'Beat the Keeper with a shield of tier 3 or lower.', goal: { kind: 'thinShield', tier: 2, boss: 'keeper' } },
  hum: { name: 'Three part harmony', how: 'Break into the chamber at 2,600 m and wake the Choir.', goal: { kind: 'bossAwake', boss: 'choir' } },
  choir: { name: 'A moment of silence', how: 'Beat the Choir by breaking all three bells.', goal: { kind: 'bossBeaten', boss: 'choir' } },
  offbeat: { name: 'Never on the beat', how: 'Beat the Choir, and never let the shock from the floor hit you in the whole fight.', goal: { kind: 'bossBeaten', boss: 'choir', without: 'shock' } },
  thinChoir: { name: 'Singing in the shower', how: 'Beat the Choir with a shield of tier 3 or lower.', goal: { kind: 'thinShield', tier: 2, boss: 'choir' } },
  rumble: { name: 'Something turned over', how: 'Break into the packed chamber at 2,600 m and wake the Listener.', goal: { kind: 'bossAwake', boss: 'listener' } },
  listener: { name: 'Louder than you', how: 'Beat the Listener.', goal: { kind: 'bossBeaten', boss: 'listener' } },
  untouched: { name: 'It never found you', how: 'Beat the Listener, and never let it hit the rig in the whole fight.', goal: { kind: 'bossBeaten', boss: 'listener', without: 'hit' } },
  thinListener: { name: 'Thin walls', how: 'Beat the Listener with a shield of tier 3 or lower.', goal: { kind: 'thinShield', tier: 2, boss: 'listener' } },
  jaws: { name: 'Measured twice', how: 'Break into the chamber at 2,600 m and wake the Vise.', goal: { kind: 'bossAwake', boss: 'vise' } },
  vise: { name: 'Wide open', how: 'Beat the Vise by breaking both of its jaws.', goal: { kind: 'bossBeaten', boss: 'vise' } },
  unbitten: { name: 'Hard to chew', how: 'Beat the Vise, and never get bitten in the whole fight. Short cut into a wrong tooth counts.', goal: { kind: 'bossBeaten', boss: 'vise', without: 'bite' } },
  thinVise: { name: 'Thin crust', how: 'Beat the Vise with a shield of tier 3 or lower.', goal: { kind: 'thinShield', tier: 2, boss: 'vise' } },
  double: { name: 'Spitting image', how: 'Break into the chamber at 2,600 m and wake the Understudy.', goal: { kind: 'bossAwake', boss: 'understudy' } },
  understudy: { name: 'The one and only', how: 'Beat the Understudy.', goal: { kind: 'bossBeaten', boss: 'understudy' } },
  unstruck: { name: 'Nothing to copy', how: 'Beat the Understudy, and never let it hurt the rig in the whole fight.', goal: { kind: 'bossBeaten', boss: 'understudy', without: 'harm' } },
  tricked: { name: 'Taste of its own', how: 'Beat the Understudy after it has landed on its own charges twice in the fight.', goal: { kind: 'bossBeaten', boss: 'understudy', tricks: 2 } },
  thinUnderstudy: { name: 'Thin disguise', how: 'Beat the Understudy with a shield of tier 3 or lower.', goal: { kind: 'thinShield', tier: 2, boss: 'understudy' } },
  curtain: { name: 'Curtain call', how: 'Beat any boss with the first shield, the one that blocks nothing.', goal: { kind: 'thinShield', tier: 0 } },
  edges: { name: 'Wall to wall', how: 'Touch the left and the right edge of the map in one trip, both at 100 m or deeper.', goal: { kind: 'edges', row: 20 } },
  sale: { name: 'Open for business', how: 'Sell ore at the assay office.', goal: { kind: 'sale' } },
  tiles: { name: 'Moving the moon', how: 'Dig 1,000 tiles with the drill in one run.', goal: { kind: 'tiles', count: 1_000 } },
  ores: { name: 'One of everything', how: 'Sell each of the ten ores at the assay office at least once. Several runs add up.', goal: { kind: 'everyOre' } },
  relics: { name: 'Lost and found', how: 'Dig up all four kinds of relic. Several runs add up.', goal: { kind: 'everyRelic' } },
  job: { name: 'Odd job', how: 'Finish a job from the board and collect the pay.', goal: { kind: 'jobs', count: 1 } },
  // It asked for ten before the equipment had jobs. Whoever got it then keeps it.
  tenJobs: { name: 'Model employee', how: 'Collect the pay for twenty jobs in one run.', goal: { kind: 'jobs', count: 20 } },
  payday: { name: 'Payday', how: 'Have the pay for the delivery, the survey, and the gallery waiting at the same time.', goal: { kind: 'everyJobReady' } },
  outpost: { name: 'Home away from home', how: 'Set up an outpost.', goal: { kind: 'outposts', all: false } },
  allOutposts: { name: 'Express line', how: 'Set up every outpost that you can have in one run. Odds & Ends sells four kits.', goal: { kind: 'outposts', all: true } },
  echo: { name: 'What was that?', how: 'Drill out an echo, a violet crystal with two rings around it, from 500 m or deeper.', goal: { kind: 'echo' } },
  bigEcho: { name: 'Loud and clear', how: 'Get 60 echoes out of a single crystal. That takes the last drill, at 1,950 m or deeper.', goal: { kind: 'bigEcho', amount: 60 } },
  runEnded: { name: 'Same moon, new rig', how: 'End a run with at least one echo. Beat its boss, or scuttle the rig.', goal: { kind: 'runEnded' } },
  topPart: { name: 'Top shelf', how: 'Fit the last tier of any part.', goal: { kind: 'topPart' } },
  allParts: { name: 'No weak spots', how: 'Have every part of the rig at tier 3 or better.', goal: { kind: 'everyPart', tier: 2 } },
  fumes: { name: 'Running on fumes', how: 'Come back to town from 100 m or deeper with half a liter of fuel or less.', goal: { kind: 'lowFuel', row: 20, liters: TOWN_RESERVE.liters } },
  scraps: { name: 'Held together by paint', how: 'Come back to town from 100 m or deeper with less than a tenth of your hull.', goal: { kind: 'lowHull', row: 20, share: 0.1 } },
  landing: { name: 'Light as a feather', how: 'Use a slingshot, and take no damage until you have landed.', goal: { kind: 'softLanding' } },
  lost: { name: 'Company property', how: 'Lose a rig. The tow truck does not go underground.', goal: { kind: 'rigLost' } },
};
