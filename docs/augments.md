# Augments

An augment changes how a part of the rig works. Each part has two, and a driver puts one of them on. They will replace the four moves that bosses bring. Until all of them are there, only runs that begin at `?test` have them, and `Game.augments` is `null` in every other run.

This page has the design, the rules for adding one, and who changes which file while several people or sessions work at the same time.

## The design

An augment gets stronger at tiers 3, 5, and 6 of its part. Tiers 2 and 4 only raise the number of the part.

| Part | Augment | Id | Tier 3 | Tier 5 | Tier 6 |
| --- | --- | --- | --- | --- | --- |
| Drill | Saw | `saw` | Cuts 2 tiles wide | 3 wide | 5 wide |
| Drill | Short cut | `cut` | 4 tiles sideways, every 8 seconds | 6 tiles, also straight down | Goes on until it hits a cave, and ore makes it ready at once |
| Hull | Living hull | `living` | Each ore repairs 1 hull | Repairs 3 | Once in each trip, a smaller rig escapes the wreck |
| Hull | Dead weight | `slam` | Breaks up to 3 rows | Up to 8 rows, and you keep the ore | A row for each tile fallen, through any rock |
| Engine | Rocket | `rocket` | Up twice launches you 150 m up an open shaft | All the way to town | Through solid ground |
| Engine | Wrong way up | `flip` | 5 seconds, then a wait of 20 | 10 seconds, then a wait of 10 | As long as there is fuel |
| Tank | Pipeline | `pipeline` | Refills within 10 tiles of an outpost | Within 25 tiles | Anywhere above the deepest outpost |
| Tank | Freezer | `freezer` | Magma next to you becomes crystal that you can sell | Gas too | Everything hot that the lamp lights |
| Shield | Burst | `burst` | Each hit, also a fall, blasts 3 by 3 tiles around you | 5 by 5 | 7 by 7, and you get the ore |
| Shield | Ghost | `ghost` | After a hit, you pass through soil for 2 seconds | 3 seconds, rock too | 5 seconds, and you collect ore on the way |
| Bay | Magnet | `magnet` | Pulls ore from 2 tiles away | 4 tiles | 8 tiles |
| Bay | Bottomless | `bottomless` | Never full, and extra load slows you | A hard landing with a big load breaks 2 rows | A row for every 10 units |
| Lamp | Burning lens | `lens` | Melts the soil in front of you | 3 tiles ahead | All soil within 2 tiles |
| Lamp | Perfect pitch | `pitch` | A pointer every 20 seconds | Always on, and it warns of gas | Ore, relics, and caves glow through the ground |

**In a run.** From the second run on, a driver brings one opened augment, which is as strong as at tier 3 from the first minute. At tier 3 of any part, the driver chooses one of its two for free. To switch in town costs a share of what the tier has cost, see `SWITCH_SHARE`.

**Across runs.** Saw, Rocket, Living hull, Pipeline, Burst, Magnet, and Burning lens are open from the start. Echoes open Freezer and Bottomless. Bosses open the others:

| Map | Lends for the run | A win opens |
| --- | --- | --- |
| The Old Claim | Nothing | Dead weight |
| Bell Frost | Dead weight | Perfect pitch |
| Hush Moor | Perfect pitch | Short cut |
| The Narrows | Short cut | Wrong way up |
| Mirror Flats | Wrong way up and Dead weight | Ghost |

A lent augment is as strong as at tier 3, and takes no room on its part. The loans are necessary: only Short cut gets the rig into the hinge of the Vise, and the fight with the Understudy is about turning over and slamming.

**Rules that hold for all.**

- In the chamber of a boss, every augment is as strong as at tier 3. `levelOf` does that, so never read the tier of the part instead.
- A new augment does no damage to a boss. The shield still decides how hard a boss is.
- Only Short cut and Wrong way up have a button. The others work on their own or with the keys for driving.

## Add one

Each augment has a file with its name in three folders, and tests. The Saw is an example of all of them.

| File | What goes there |
| --- | --- |
| `src/sim/augments/<id>.ts` | Its rules, its texts for the Works, how many of its levels are `built`, what it remembers, and what it can say with a cue |
| `src/render/augments/<id>.ts` | What it draws, see `AugmentLook` |
| `src/audio/augments/<id>.ts` | What it plays for a cue |
| `tests/augment-<id>.test.ts` | Its tests. `withAugment(game, id, tier)` puts it on a rig. |

1. Write the hooks that it needs. `AugmentHooks` in `src/sim/augments/rules.ts` says when the game calls each one. A hook only runs while the rig has the augment.
2. Set `built` to the number of levels that work. The Works sells the augment from 1 on, and says "not built yet" at the levels above that. `tests/augment-play.test.ts` then plays each of these levels with random keys on every map.
3. If it remembers something in a run, give it a `State` of plain data, with `start` for a new run and `read` for a save. `stateOf(g, id)` returns it, and the save keeps it. `read` gets whatever is in the save, so check it, and throw if it is wrong. Then only this augment starts anew.
4. If the player has to see or hear something, give it a `Cue` and push `{ kind: 'augment', id, cue }` to `g.events`. The run is saved at each of these.

To take a tile out of the ground with all that comes of it, call `finishDig(g, x, y, true)`. It puts ore in the bay, counts jobs, and lets magma and gas out. `true` leaves the dust and the sound to you. To make a noise that the Listener hears, call `makeNoise`.

### The four moves

They have their rules in `src/sim/cut.ts`, `slam.ts`, `flip.ts`, and `pitch.ts`. These ask `canMove`, which also works in a run without augments. Such a run must stay as it is: ask `levelOf` for what the higher levels add, because it is 0 there.

The files in `src/sim/augments` say how far, how long, and how many rows. The saves, the buttons, the clock around the rig, and the arrows already ask them, so a higher level changes only what these return:

| File | Functions |
| --- | --- |
| `cut.ts` | `cutTiles`, `cutWait`, `canCutDown` |
| `flip.ts` | `flipSeconds`, which is null for a turn without an end, and `flipRest` |
| `slam.ts` | `slamRows`, `canSmash` |

A charge with `dir: 0` goes straight to where the feet are. The screen and the saves know it, but `stepCut` does not move the rig yet. For a new kind of find, such as gas, add it to `FIND_KINDS` in `src/sim/pitch.ts`.

### What to look out for

- **Burst.** Magma or gas that a blast opens hits the rig, and that calls `hurt` again before the first blast has ended.
- **Ghost.** The time can run out while the rig is in solid ground. It has to get out first, also after a reload. `passes` can ask where the rig is. A hard landing is a hit too: if `hurt` counts the cause `fall`, the rig falls through one floor after the other.
- **Rocket.** It has to brake below a ceiling. A hit on the head costs hull, and `landed` does not hear of it.
- **Magnet.** `finishDig` counts each tile as dug and leaves a hole.
- **Bottomless.** However heavy `load` makes the bay, the game stops at `RIG.mostLoad`, so the rig can always climb.
- **Living hull and Ghost.** `pose` in `AugmentLook` makes the rig smaller or lets the ground show through.
- **Freezer.** The crystal is one of the ores in `src/data/ores.ts`. A new ore would change the ground of every map.
- **Burning lens.** At tier 6 it also melts the soil below the rig, which then falls and takes damage without a key pressed. Decide what holds the rig, for example that the soil under its feet stays.
- **Bringing one.** It is on its part from the start, so at tier 3 `offerOf` asks 5% for the other one. The design says that the first choice is free.

To play one, start a server of your own on a free port, and make a test save for it. Port 5178 can hold the save of the owner, and each host name has its own:

```
npx vite --port 5400 --strictPort
npm run test-save -- --tier 5 --row 60 --augments saw,magnet --url http://augments.localhost:5400/
```

In the browser console, `dev.game.augments.fitted.drill = 'saw'` puts one on, in a run that has augments.

## Work at the same time

Each pull request changes only the files in its row, its own tests, and the three files of each of its augments.

| Pull request | Files besides those of its augments |
| --- | --- |
| Short cut and Dead weight | `src/sim/cut.ts`, `src/sim/slam.ts` |
| Wrong way up and Perfect pitch | `src/sim/flip.ts`, `src/sim/pitch.ts`, `src/render/pointers.ts`, and `src/ui/turnHint.ts` if the hint has to stay longer |
| Magnet and Bottomless | None |
| Burst, Ghost, and Living hull | None |
| Rocket and Pipeline | None |
| Burning lens and Freezer | None |
| Opening, bringing, and choosing | `src/main.ts`, `src/sim/profile.ts`, `src/sim/augments/fit.ts`, `src/data/augments.ts`, `src/ui/shops.ts`, `src/ui/perks.ts`, `src/ui/maps.ts`, `src/ui/style.css`. Also `tests/augments.test.ts`, `tests/augment-page.test.ts`, and `tests/met.test.ts`, which expect that all augments are open and that a profile has the fields of today |

If an augment needs a new hook or a change in any other file, that goes into a small pull request of its own first. Texts for the README and the radio wait in the description of the pull request. So does the text of the Controls page, which still has the numbers of tier 3.

After these come three checks at the same time: all five bosses with each augment, the money, and all 84 pairs on different parts. The last pull request turns augments on for every new run, takes the moves of the bosses out, and updates the README, the radio, the achievements, the Controls page, the page of permanent upgrades, and what a win says about moves. Runs that are already going keep their moves.
