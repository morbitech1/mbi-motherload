# Augments

An augment changes how a part of the rig works. Each part has two, and a driver puts one of them on. Every new run has augments, and all 14 are built.

A run from before has the four moves that bosses brought, and `Game.augments` is `null` in it. It keeps these moves until it ends.

This page has the design, the rules for adding or changing one, and what to look out for.

## The design

An augment gets stronger at tiers 3, 5, and 6 of its part. Tiers 2 and 4 only raise the number of the part.

| Part | Augment | Id | Tier 3 | Tier 5 | Tier 6 |
| --- | --- | --- | --- | --- | --- |
| Drill | Saw | `saw` | Cuts 2 tiles wide | 3 wide | 5 wide |
| Drill | Short cut | `cut` | 4 tiles sideways, every 8 seconds | 6 tiles, also straight down | Goes on until it hits a cave or the driver presses again, and ore makes it ready at once |
| Hull | Living hull | `living` | Each ore repairs 1 hull | Repairs 3 | Once in each trip, a smaller rig escapes the wreck |
| Hull | Dead weight | `slam` | A row for every 4 tiles fallen, up to 3, and the ore is lost | A row for every 2 tiles, up to 8, and you keep the ore | A row for each tile, through any rock |
| Engine | Rocket | `rocket` | Up twice launches you 150 m up an open shaft, and twice again on the way adds 150 m | All the way to town, around bends | Through solid ground |
| Engine | Wrong way up | `flip` | 5 seconds, then a wait of 20 | 10 seconds, then a wait of 10 | As long as there is fuel, then a wait of 2 |
| Tank | Pipeline | `pipeline` | Refills within 10 tiles of an outpost or of town, for free | Within 25 tiles | Anywhere above the deepest outpost, and within 25 tiles of it or of town |
| Tank | Freezer | `freezer` | Magma next to you becomes crystal that you can sell | Gas too | Everything hot that the lamp lights |
| Shield | Burst | `burst` | Each hit, also a hard landing, blasts 3 by 3 tiles around you, and the ore is lost | 5 by 5, and the ore is lost | 7 by 7, and you get the ore |
| Shield | Ghost | `ghost` | After a hit by magma, gas, or the Listener, you pass through soil for 2 seconds | 3 seconds, rock too | 5 seconds, and you collect ore on the way |
| Bay | Magnet | `magnet` | Pulls ore from 2 tiles away | 4 tiles | 8 tiles |
| Bay | Bottomless | `bottomless` | Never full, and extra load slows you | A hard landing with 20 units or more breaks 2 rows, not the hull | A row for every 10 units |
| Lamp | Burning lens | `lens` | Melts the soil in front of you | 3 tiles ahead | Also all soil within 2 tiles |
| Lamp | Perfect pitch | `pitch` | A pointer every 20 seconds | Always on, and it marks gas within 5 tiles | Ore, relics, echoes, and caves glow through the ground |

**At the Works.** It sells each part one tier at a time. The row of a part says what the next tier does for the augment on it, if that makes it stronger. The details below the row have both augments with all of their levels, and the choice between them.

**In a run.** From the second run on, a driver brings one opened augment, which is as strong as at tier 3 from the first minute. At tier 3 of any part, the driver chooses one of its open augments for free, also if the brought one is on that part. After that, a switch in town costs a share of what the tier has cost, see `SWITCH_SHARE`. Hull, tank, shield, and lamp have none open at first.

**Across runs.** Saw, Rocket, and Magnet are open from the start. The first win over each boss opens one, see the table below. Echoes open the other six, from Living hull for 100 to Bottomless for 1,950, see `OPENED_BY` in `src/data/augments.ts`. What opens during a run counts from the next run on.

The six cost 5,000 echoes together, which is what one win over each boss at the first strength pays. So a driver who spends echoes on nothing else has all 14 after the fifth map. If you change a price, or what a boss pays, keep the two sums the same. `tests/augment-open.test.ts` checks it.

| Map | Lends for the run | A win opens |
| --- | --- | --- |
| The Old Claim | Nothing | Dead weight |
| Bell Frost | Dead weight | Perfect pitch |
| Hush Moor | Perfect pitch | Short cut |
| The Narrows | Short cut | Wrong way up |
| Mirror Flats | Wrong way up and Dead weight | Ghost |

A lent augment is as strong as at tier 3, and takes no room on its part. The loans are necessary: only Short cut gets the rig into the hinge of the Vise, and the fight with the Understudy is about turning over and slamming.

**Rules that hold for all.**

- An augment has its full strength everywhere, also in the chamber of a boss. Late ones may be absurdly strong, and a boss may be easy after a long grind. Balance bosses around the lower tiers.
- In a fight, a slam or a charge on the way up ends before the boss would heal. `tooHigh` in `src/sim/arena.ts` says where.
- Ask `levelOf` how strong an augment is, and never read the tier of the part instead. A loan and a brought one count too.
- Only Dead weight hurts a boss. Short cut breaks the cracked tooth of the Vise, but takes no health from any boss.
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
5. If the driver needs to know something that the Works does not say, add a line to `AUGMENT_NEWS` in `src/data/radio.ts`. It comes once in a run, the first time that the rig has the augment at one of the levels you give.

To take a tile out of the ground with all that comes of it, call `finishDig(g, x, y, true)`. It puts ore in the bay, counts jobs, and lets magma and gas out. `true` leaves the dust and the sound to you. To make a noise that the Listener hears, call `makeNoise`.

### The four moves

They have their rules in `src/sim/cut.ts`, `slam.ts`, `flip.ts`, and `pitch.ts`. These ask `canMove`, which also works in a run from before augments. Such a run must stay as it is: ask `levelOf` for what the higher levels add, because it is 0 there.

The files in `src/sim/augments` say how far, how long, and how many rows. The saves, the buttons, the clock around the rig, and the arrows ask them, so to change a level, change what these return:

| File | Functions |
| --- | --- |
| `cut.ts` | `cutTiles`, `cutWait`, `canCutDown`, and `FAR`, the 6 tiles from the second level on |
| `flip.ts` | `flipSeconds`, which is null for a turn without an end, and `flipRest` |
| `slam.ts` | `slamRows`, `canSmash`, `firstRows` for the first level, and `isCrusher`, which is true once any rock breaks like soil |

A charge of Short cut with `dir: 0` goes straight to where the feet are. For a new kind of find, add it to `FIND_KINDS` in `src/sim/pitch.ts`. Gas is not one of them, because Perfect pitch marks it in its own way.

### What to look out for

- **Burst.** Magma or gas that a blast opens hits the rig, and that calls `hurt` again before the first blast has ended.
- **Ghost.** The time can run out while the rig is in solid ground. It has to get out first, also after a reload. A hard landing is a hit too, but Ghost does not count the cause `fall`, or the rig would fall through one floor after the other.
- **Ghost and `passes`.** This hook does not get the keys, so remember them in `step`. While a save loads, the game asks `passes` before it knows which way gravity pulls and whether a boss fights. During a dig, it asks about the place where the dig began.
- **Rocket.** It has to brake below a ceiling. A hit on the head costs hull, and `landed` does not hear of it. No key but Down does anything in a flight, so the flight ends once something has held or pushed the rig half a tile off its way in all.
- **Fuel for the way home.** `src/sim/home.ts` goes along the way home cell by cell, by hand or with a launch. It knows where the Pipeline fills the tank, how a Rocket of tier 6 flies, how long the rig takes to get up to speed after each bend, and how much the Magnet pulls in meanwhile. For the moment of a warning, it takes it that the Magnet finds ore everywhere. Only the choice between "Fly up now" and a launch from the ground below goes by the ore that is really there. A Rocket launches only from the ground, so for a rig in the air a launch counts from the ground below. Only a line that goes on up to town, at tier 6, ends the way home. A rig can pass the line of an outpost too fast to fill up. An augment that changes the way home or what it burns has to be counted there.
- **Magnet.** `finishDig` counts each tile as dug and leaves a hole. The Magnet does not use it, and leaves soil.
- **Bottomless.** However heavy `load` makes the bay, the game stops at `RIG.mostLoad`, so the rig can always climb. With the Pipeline, nothing sends the driver home: the bay is never full, and the tank fills below ground.
- **Living hull and Ghost.** `pose` in `AugmentLook` makes the rig smaller or lets the ground show through.
- **Freezer.** The crystal is one of the ores in `src/data/ores.ts`. A new ore would change the ground of every map.
- **Burning lens.** The ground under the rig melts only while the driver holds Down, also at tier 6. Otherwise the rig would fall and take damage without a key pressed.
- **Bringing one.** `fitAugment` clears `brought` when the driver chooses the other one for that part. From then on, each switch there costs 5%, also the way back.

To play one, start a server of your own on a free port, and make a test save for it. Port 5178 can hold a save that somebody plays, and each host name has its own:

```
npx vite --port 5400 --strictPort
npm run test-save -- --tier 5 --row 60 --augments saw,magnet --url http://augments.localhost:5400/
```

`--augments` opens all 14 and puts these on. Without it, the run is like a real new one: the Works has what the driver has opened, and none is on. `--moves` makes a run from before augments.

In the browser console, `dev.game.augments.fitted.drill = 'saw'` puts one on, in a run that has augments.

## Still open

- The prices do not take into account what tier 6 earns. In one minute at 2,200 m, a simulated driver who stood still made $210,000 with the Magnet, and $380,000 with the Magnet and the Freezer.
