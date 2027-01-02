import type { ActiveLevel, AugmentId } from './augments';
import { bossKind, isReturn, winsToday, type BossKind } from './bosses';
import type { JobKind } from './jobs';
import { hasMove, type MoveId } from './moves';
import type { PartId } from './parts';

/** The attacks of the Keeper that Quill has a word about. The whole spines are in the message when it wakes up. */
const KEEPER_SIGN_IDS = ['half', 'leap', 'rubble', 'slam'] as const;
export type KeeperSign = (typeof KEEPER_SIGN_IDS)[number];

export type RadioTrigger =
  | { readonly kind: 'start' }
  /** A run goes on that is older than a move that its driver has. */
  | { readonly kind: 'move'; readonly move: MoveId }
  /** The driver has brought an augment into this run. */
  | { readonly kind: 'brought' }
  /** The rig has this augment for the first time in a run, at one of the levels between these two. */
  | { readonly kind: 'augment'; readonly id: AugmentId; readonly from: ActiveLevel; readonly to: ActiveLevel }
  /** A run goes on from when the cooling did nothing against a boss, and the hits of its boss cost more now. */
  | { readonly kind: 'shield' }
  /**
   * `drill` is the lowest drill tier that gets the message, counted from 0. A cheap rig with a few fuel cans
   * can dive far, so a big bonus waits for a better drill. It does not come after the boss has fallen, in a run
   * from when a win did not end it.
   */
  | { readonly kind: 'depth'; readonly row: number; readonly drill?: number }
  /** The rig is below the depth of its lamp. */
  | { readonly kind: 'dark' }
  | { readonly kind: 'tremor' }
  | { readonly kind: 'echo' }
  /** Every job of a kind, or for a part of the rig, is done and paid. */
  | { readonly kind: 'jobsDone'; readonly job: JobKind }
  | { readonly kind: 'gearDone'; readonly part: PartId }
  | { readonly kind: 'bossWakes' }
  /** The Keeper is about to do this for the first time in a run. */
  | { readonly kind: 'bossSign'; readonly sign: KeeperSign }
  | { readonly kind: 'bossHalf' }
  /** The Listener hit the rig under a low roof for the first time in a run. */
  | { readonly kind: 'bossRoof' }
  /** Only the Vise has this one: one of its jaws is broken. */
  | { readonly kind: 'bossLast' }
  | { readonly kind: 'bossFalls' };

export interface RadioMessage {
  readonly id: string;
  readonly from: 'Bellwether' | 'Quill' | 'Unknown signal';
  readonly trigger: RadioTrigger;
  readonly text: string;
  readonly bonus?: number;
}

/** The first run of a driver, with the Keeper at the bottom. */
const FIRST = [
  { id: 'start', from: 'Bellwether', trigger: { kind: 'start' }, text: 'Morning, driller. Bellwether here, Tallow & Finch dispatch. Dig up ore, sell it at the assay office, and watch your fuel gauge. The job board pays well for work close to the surface. The tow truck does not go underground. Lose the rig, and you wake up in town as if that trip had never happened.' },
  { id: 'd20', from: 'Bellwether', trigger: { kind: 'depth', row: 20 }, bonus: 250, text: '100 meters, and the rig is still in one piece. I have wired you a small bonus. Buy a better tank before you get ideas.' },
  { id: 'd45', from: 'Bellwether', trigger: { kind: 'depth', row: 45 }, text: 'You will start hitting boulders about now. A Carbide helix cuts them. Until you can pay for one, go around, or buy blast caps at Odds & Ends. The rock only gets harder further down.' },
  { id: 'dark', from: 'Bellwether', trigger: { kind: 'dark' }, text: 'Getting dark down there? Every lamp is made for a depth, and you are below yours. From here on it lights less and less. The Works in town sells lamps that reach deeper.' },
  { id: 'd60', from: 'Bellwether', trigger: { kind: 'depth', row: 60 }, text: '300 meters. That is a long way to fly for every load. Odds & Ends sells outpost kits. Set one up where the digging is good, and the landing pad takes you straight to it and back.' },
  { id: 'd80', from: 'Unknown signal', trigger: { kind: 'depth', row: 80 }, text: '...anyone on this band? If you hear it hum, that is normal. If you hear it stop, climb.' },
  { id: 'd100', from: 'Bellwether', trigger: { kind: 'depth', row: 100 }, bonus: 1_500, text: '500 meters. Bonus sent. You picked up a voice down there? The last driller on this claim was called Quill. We lost that rig nine years ago. Old signals bounce around.' },
  { id: 'd195', from: 'Bellwether', trigger: { kind: 'depth', row: 195 }, bonus: 6_000, text: 'Heads up, there is magma below you. It glows, so you can steer around it. If you cannot, you want a good shield and a thick hull. Bonus sent.' },
  { id: 'd255', from: 'Quill', trigger: { kind: 'depth', row: 255 }, text: 'Quill here. Gas pockets start at this depth. They look like plain ground until your drill lights them. Watch for thin bubbles in the rock.' },
  { id: 'd320', from: 'Bellwether', trigger: { kind: 'depth', row: 320, drill: 3 }, bonus: 30_000, text: '1,600 meters, a company record. Head office wants you to keep going. They keep asking whether the rock is warm. Bonus sent.' },
  { id: 'd400', from: 'Quill', trigger: { kind: 'depth', row: 400, drill: 4 }, bonus: 120_000, text: 'You are close enough to feel it now. This moon has a heart, and the hum is its beat. I left my savings in a company account. The code still works. Put it into the shield. Whatever is down there hits hard, and behind a thin one that is a real fight.' },
  { id: 'd470', from: 'Quill', trigger: { kind: 'depth', row: 470 }, text: 'Something is down there, right below you. I went to look at it. I do not remember coming back up. Bring charges, and set them one at a time from close up. The first one hurts it the most. If you beat it, this run is over and only your echoes come with you. It is worth a lot of them, so spend your cash first.' },
  { id: 'echo', from: 'Unknown signal', trigger: { kind: 'echo' }, text: '...you took one out. That is an echo. Town pays nothing for it. If your drill cuts the rock down there, you get more out of each one. Once you win this run, or scuttle the rig, you can trade your echoes for augments and for upgrades that last.' },
  { id: 'tremor', from: 'Bellwether', trigger: { kind: 'tremor' }, text: 'Did you feel that? Tremors shake old tunnels shut. One way up should hold, but do not count on the side tunnels.' },
  { id: 'doneDelivery', from: 'Bellwether', trigger: { kind: 'jobsDone', job: 'delivery' }, text: 'That was the last delivery on my list. The buyers have stopped calling. I miss the noise.' },
  { id: 'doneSurvey', from: 'Bellwether', trigger: { kind: 'jobsDone', job: 'survey' }, text: 'Every marker is read. The map of this moon is finished, apart from the part that moves.' },
  { id: 'doneGallery', from: 'Bellwether', trigger: { kind: 'jobsDone', job: 'gallery' }, text: 'No more galleries. The surveyors say you have a steady hand. They have never seen you land.' },
  { id: 'doneDrill', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'drill' }, text: 'The drill jobs are done. The Works wants your worn bits for the window.' },
  { id: 'doneHull', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'hull' }, text: 'That was the last hull test. Head office asked how you feel. I told them you signed a form.' },
  { id: 'doneEngine', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'engine' }, text: 'The engine tests are done. The numbers are good. The complaints about the noise are better.' },
  { id: 'doneTank', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'tank' }, text: 'The fuel tests are closed. Nobody has gone that far on one tank and come back to sign for it.' },
  { id: 'doneCooling', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'cooling' }, text: 'The shield tests are done. Keep the thermometer. Nobody wants it back.' },
  { id: 'doneBay', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'bay' }, text: 'The cargo jobs are done. The scale at the assay office needs a new spring.' },
  { id: 'doneLamp', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'lamp' }, text: 'The lamp jobs are done. The map office has run out of paper for everything you lit.' },
  { id: 'wake', from: 'Quill', trigger: { kind: 'bossWakes' }, text: 'That is the Keeper. Land on its back and drill, and fly up when the spines glow.' },
  { id: 'half', from: 'Quill', trigger: { kind: 'bossHalf' }, text: 'I know that cabin. I know those rivets. Driller, that is my rig. Keep going. Get me out.' },
  { id: 'fall', from: 'Quill', trigger: { kind: 'bossFalls' }, text: 'The crystal is letting go. I can see your lamp.' },
] as const satisfies readonly RadioMessage[];

type MessageId = (typeof FIRST)[number]['id'];
type Line = Pick<RadioMessage, 'from' | 'text'>;

const bellwether = (text: string): Line => ({ from: 'Bellwether', text });
const quill = (text: string): Line => ({ from: 'Quill', text });
const unknown = (text: string): Line => ({ from: 'Unknown signal', text });

/** The run after Quill came home, with the Choir at the bottom. */
const CHOIR: Readonly<Record<MessageId, Line>> = {
  start: bellwether('Morning, driller. New claim, same rules. The tow truck still does not go underground. Lose the rig, and that trip never happened. Quill has the desk next to mine now. The chair squeaks. They say to press down while you fall in a deep shaft. Their ballast does the rest.'),
  d20: bellwether('100 meters. Here is the small bonus. Quill says hello, and to buy a better tank.'),
  d45: bellwether('Boulders start about here. A Carbide helix cuts them, and so do blast caps. Your ballast does it too, after a fall of 12 tiles, but that costs about 8 hull. Everything else goes around.'),
  dark: quill('You are below the depth of your lamp now, so it lights less and less from here. The Works sells lamps that reach deeper. I have had enough of the dark for both of us.'),
  d60: quill('300 meters. Get an outpost kit from Odds & Ends before you fly all of that again. I flew it for months. Nobody told me what the landing pad was for.'),
  d80: unknown('...there are three of us. When we hum, dig. When we stop, get off the floor.'),
  d100: quill('500 meters. Bonus sent, I signed it myself. I heard that voice on the band too. It is not me this time. I checked.'),
  d195: bellwether('There is magma below you. It glows, so steer around it, or bring a good shield and a thick hull. Bonus sent. Head office asks whether the rock hums. I wrote back that rock does not hum.'),
  d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. And Odds & Ends has tuning forks now. Take a few along if you mean to go to the bottom. Crystal answers them.'),
  d320: bellwether('1,600 meters. Bonus sent. Quill has stopped typing and is listening to your microphone. I have never seen them sit this still.'),
  d400: quill('I can count them now. Three notes. The Keeper was alone, and I slept through most of it. Here is an advance from head office. Put it into the shield first. Behind a thin one, a falling bell takes a third of your hull, or more.'),
  d470: quill('They hang too high for your drill. Wait under one and it drops on you. Step aside, land on it, and drill. Tuning forks bring one down too. A white one is about to sing. Fall on its crown with my ballast and it comes down under you. Break all three and this run ends. It pays more echoes, so spend your cash first.'),
  echo: unknown('...that was one of ours. Town pays nothing for it. If your drill cuts the rock down there, you get more out of each one. When this run is over, echoes buy augments and upgrades that last.'),
  tremor: quill('That one knocked over my coffee. Old tunnels fall shut after a shake. One way up should hold, but do not count on the side tunnels.'),
  doneDelivery: bellwether('No more deliveries. One of the buyers wrote to say thank you. We framed it.'),
  doneSurvey: bellwether('Every marker is read. Quill is coloring in the map. They have run out of gray.'),
  doneGallery: bellwether('The galleries are done. Somebody asked whether you do kitchens.'),
  doneDrill: bellwether('The drill jobs are done. The Works has named a bit after you. It is the loud one.'),
  doneHull: bellwether('The hull tests are done. Quill read the report and went for a walk.'),
  doneEngine: bellwether('The engine tests are done. The town has asked for one quiet day. I said maybe.'),
  doneTank: bellwether('The fuel tests are closed. You have burned more than this office costs. I looked it up.'),
  doneCooling: bellwether('The shield tests are done. One side of your thermometer has melted. We hung it on the wall.'),
  doneBay: bellwether('The cargo jobs are done. The assay office fixed its scale and weighed my desk to test it.'),
  doneLamp: bellwether('The lamp jobs are done. The map office bought more paper, and then a cupboard for the paper.'),
  wake: quill('That is the Choir. A bell that turns white sings, and its notes leave one gap. Let a bell drop beside you, then land on it and drill. When the hum stops and the floor glows, be in the air.'),
  half: quill('One down. The others are faster now. And a bell in the floor is no safer than the floor, so get off it when the hum stops.'),
  fall: quill('It is quiet. I have been on this band for ten years, and I have never heard it quiet.'),
};

/** The driver reads it before the Listener can hear anything. A longer text covers the fight on a small screen. */
const LISTENER_WAKES = 'Make noise, and the Listener comes from any side. Get out of the red: sideways, up, or down with the drill. In a hollow, drill its throat. Be quiet when the rumble stops, but not for long.';

/** The run after the lid came off, with the Listener at the bottom. */
const LISTENER: Readonly<Record<MessageId, Line>> = {
  start: bellwether('Morning, driller. New claim, same rules, same tow truck. There is a splinter of the last bell on your dashboard now. It turns to things worth digging for, but not away from magma or gas. The ballast still works too. Press down while you fall in a deep shaft.'),
  d20: bellwether('100 meters. Bonus sent. The dust on my shelf moved just now. Buy a better tank.'),
  d45: bellwether('Boulders from here. A Carbide helix cuts them, and blast caps break them. So does your ballast after a fall of 12 tiles, but that costs about 8 hull. Or go around.'),
  dark: quill('You are below the depth of your lamp. The Works sells lamps that reach deeper. The splinter does not need one. It works in the dark.'),
  d60: bellwether('300 meters. An outpost kit from Odds & Ends saves you this flight. Quill wants a window seat in the next one.'),
  d80: unknown('...the bells kept it asleep. You broke the bells. Walk softly.'),
  d100: quill('500 meters. Bonus sent. That voice whispers now. I asked it to speak up, and it hung up on me.'),
  d195: bellwether('Magma from here on. Steer around it, or bring a good shield and a thick hull. The splinter will not warn you. Bonus sent.'),
  d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. And keep a few charges for the bottom. Whatever is down there likes loud things.'),
  d320: bellwether('1,600 meters. Bonus sent. The hum is gone from your microphone. Now it is more of a chewing.'),
  d400: quill('It moves when you dig, and it stops when you stop. So it hears you. Here is an advance from head office. Put it into the drill and the shield.'),
  d470: quill('It is blind, and your lamp shows only 3 tiles. It comes for the last loud thing: your drill, your ballast, or a charge. Driving and flying are quiet. So make a noise and move away. In a hollow it gets stuck with its throat open, unless it came for a charge. Drill it then. A charge does a fifth more in there. If you are quiet for too long, it goes for your engine. Beat it and this run ends. It pays more echoes, so spend your cash first.'),
  echo: unknown('...keep it quiet. Town pays nothing for it. If your drill cuts the rock down there, you get more out of each one. When this run is over, echoes buy augments and upgrades that last.'),
  tremor: quill('That was a tremor, or it rolled over. Old tunnels fall shut either way. One way up should hold, but do not count on the side tunnels.'),
  doneDelivery: bellwether('No more deliveries. The buyers sent a cake. It was late.'),
  doneSurvey: bellwether('Every marker is read. The map office has asked for a bigger wall.'),
  doneGallery: bellwether('The galleries are done. Quill wants to rent one.'),
  doneDrill: bellwether('The drill jobs are done. The Works has run out of names for the bits.'),
  doneHull: bellwether('The hull tests are done. The form has a box for "again" now.'),
  doneEngine: bellwether('The engine tests are done. The neighbors have stopped writing. I think they moved.'),
  doneTank: bellwether('The fuel tests are closed. The depot has put up a plaque. It is a small one.'),
  doneCooling: bellwether('The shield tests are done. You can keep the oven gloves.'),
  doneBay: bellwether('The cargo jobs are done. The scale at the assay office has asked for a day off.'),
  doneLamp: bellwether('The lamp jobs are done. Quill reads by the spare one. They say it is for work.'),
  wake: quill(LISTENER_WAKES),
  half: quill('Half of it is gone, and now it lies. It shows itself on one side and comes from another. The red arrow knows. And it comes after you more often now.'),
  fall: quill('It let go. I can hear my chair squeak again. I never thought I would miss that.'),
};

/** The driver reads it before the first teeth fly. */
const VISE_WAKES = 'That is the Vise. Its jaws close on you. In the white light, you are safe. Orange arrows run to the orange tooth. Fly that way, break it with Short cut when it is close, and drill the hinge.';

/** The first jaw is hurt. From now on the teeth slide. */
const VISE_HURT = 'That hurt it. When arrows show in the white light, the teeth slide one step that way.';

/** The first jaw is broken. The other one has rules of its own, and this is the first moment when they count. */
const LAST_JAW: RadioMessage = {
  id: 'last', trigger: { kind: 'bossLast' },
  ...quill('One jaw left, and it comes all the way across. Get in the white light early and stay, or the orange one stays off.'),
};

/** The run after the Listener let go, with the Vise at the bottom. */
const VISE: Readonly<Record<MessageId, Line>> = {
  start: bellwether('Morning, driller. New claim, same rules, same tow truck. A tooth of the Listener is on the front of your rig now, and it wants to go sideways. The ballast and the splinter still work. Press down while you fall in a deep shaft.'),
  d20: bellwether('100 meters. Bonus sent. The surveyors measured the chamber a third time. They will not tell me what they got. Buy a better tank.'),
  d45: bellwether('Boulders from here. A Carbide helix cuts them, and blast caps break them. So does your ballast after a fall of 12 tiles, but that costs about 8 hull. Or go around.'),
  dark: quill('You are below the depth of your lamp. The Works sells lamps that reach deeper. I used to count tiles in the dark. I never got the same number twice.'),
  d60: bellwether('300 meters. An outpost kit from Odds & Ends saves you this flight. Quill got the window seat. There is no window.'),
  d80: unknown('...those are not walls. Do not stand still between them.'),
  d100: quill('500 meters. Bonus sent. That voice has been right so far. I moved my desk away from the wall.'),
  d195: bellwether('Magma from here on. Steer around it, or bring a good shield and a thick hull. The tooth goes into it as gladly as into anything else. Bonus sent.'),
  d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. And take weld foam to the bottom. I have seen the marks on those walls.'),
  d320: bellwether('1,600 meters. Bonus sent. The surveyors have quit. They left us the tape.'),
  d400: quill('I hear stone on stone, and then a long pause. Here is an advance from head office. Put it into the shield first, and then the engine. Behind a thin one, a bite takes nearly half of your hull, or more.'),
  d470: quill('The left and the right wall down there are jaws, and they close on you. One tooth is missing. White light falls through there, and it is the only safe place. In most bites, one tooth is cracked and shines orange, and arrows in its light run to it. Use Short cut to break it when that jaw is close, and hold toward the hinge behind it to drill. Break both jaws and this run ends. It pays more echoes, so spend your cash first.'),
  echo: unknown('...it bit that one off. Town pays nothing for it. If your drill cuts the rock down there, you get more out of each one. When this run is over, echoes buy augments and upgrades that last.'),
  tremor: quill('That was a tremor, or it is chewing. Old tunnels fall shut either way. One way up should hold, but do not count on the side tunnels.'),
  doneDelivery: bellwether('No more deliveries. The buyers have moved closer, to save us the trouble.'),
  doneSurvey: bellwether('Every marker is read. The map office got its bigger wall. It is full.'),
  doneGallery: bellwether('The galleries are done. Somebody has hung up a picture.'),
  doneDrill: bellwether('The drill jobs are done. The Works has started to number the bits.'),
  doneHull: bellwether('The hull tests are done. The form is one page now. It says "yes".'),
  doneEngine: bellwether('The engine tests are done. The town sleeps in shifts.'),
  doneTank: bellwether('The fuel tests are closed. The depot has named a pump after you.'),
  doneCooling: bellwether('The shield tests are done. We ran out of thermometers.'),
  doneBay: bellwether('The cargo jobs are done. The scale at the assay office goes up to two of you now.'),
  doneLamp: bellwether('The lamp jobs are done. The map office works at night, by your light.'),
  wake: quill(VISE_WAKES),
  half: quill(VISE_HURT),
  fall: quill('It stopped. I can see both walls, and they stay where they are.'),
};

/** The driver reads it before the first attack. One rule for every side of it: hit the claws, and get away from the plate. */
const UNDERSTUDY_WAKES = 'That is the Understudy. Turn over, and it comes to meet you. When it shows claws, press Down, or push toward it once by touch. Then steer into them. When its plate glows, get out of its way.';

const UNDERSTUDY_HALF = 'Now it turns over by itself. When its hinge spins, move. After its run, claws show on its roof. Fly over it, and slam onto them.';

/** The run after the Vise broke, with the Understudy at the bottom. It is the last boss, so the voices from before come together. */
const UNDERSTUDY: Readonly<Record<MessageId, Line>> = {
  start: bellwether('Morning, driller. New claim, same rules, same tow truck. There is a second town in the sky here. Do not land on it. The hinge of the Vise is in your engine now, so you can fall up. The ballast, the splinter, and the tooth still work too. Press down while you fall in a deep shaft.'),
  d20: bellwether('100 meters. Bonus sent. The town in the sky has a pad too, and somebody just took off from it. Buy a better tank.'),
  d45: bellwether('Boulders from here. A Carbide helix cuts them, and blast caps break them. So does your ballast after a fall of 12 tiles, but that costs about 8 hull. Or go around.'),
  dark: quill('You are below the depth of your lamp. The Works sells lamps that reach deeper. If you see a second lamp down there, it is not mine.'),
  d60: bellwether('300 meters. An outpost kit from Odds & Ends saves you this flight. Quill waved at the other town. Somebody waved back, a little late.'),
  d80: unknown('...same rivets. Same dents. It has your walk already.'),
  d100: quill('500 meters. Bonus sent. I know that voice now. It is mine, from before you came.'),
  d195: bellwether('Magma from here on. Steer around it, or bring a good shield and a thick hull. The one in the mirror steers around it too. Bonus sent.'),
  d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. Keep a few charges for the bottom. And no new dents, please. Something down there takes notes.'),
  d320: bellwether('1,600 meters. Bonus sent. The stone that the surveyors dropped has come back up. It is the same stone. It has their names on it.'),
  d400: quill('The stone built my rig because I stayed too long. This time it did not wait. It is building yours. Here is an advance from head office. Put it into the shield first, or every hit costs you a lot more.'),
  d470: quill('It hangs from the ceiling, right above you. Nothing hurts it until it lies on its back. Turn over with Q or the second round button, and slam into its claws in the air. Or let it land on a charge that you left. Then drill until it rattles. Beat it and this run ends. It pays more echoes, so spend your cash first.'),
  echo: unknown('...that one is ours. And yours. Town pays nothing for it. If your drill cuts the rock down there, you get more out of each one. When this run is over, echoes buy augments and upgrades that last.'),
  tremor: quill('That was a tremor, or it is trying out your drill. Old tunnels fall shut either way. One way up should hold, but do not count on the side tunnels.'),
  doneDelivery: bellwether('No more deliveries. The buyers in the other town pay in salt.'),
  doneSurvey: bellwether('Every marker is read. The map office has drawn it twice, once the wrong way up. Both are right.'),
  doneGallery: bellwether('The galleries are done. We hold the opening twice.'),
  doneDrill: bellwether('The drill jobs are done. The Works hung your worn bits in the window. Now it looks like there are twice as many.'),
  doneHull: bellwether('The hull tests are done. I signed the form for you. It was already signed.'),
  doneEngine: bellwether('The engine tests are done. The noise comes back from above now. Nobody can sleep twice.'),
  doneTank: bellwether('The fuel tests are closed. The pump attendant has started to look up when you leave.'),
  doneCooling: bellwether('The shield tests are done. The thermometer reads the same from both ends.'),
  doneBay: bellwether('The cargo jobs are done. The scale at the assay office has gone up, and stays there.'),
  doneLamp: bellwether('The lamp jobs are done. The other town has its lights on too. We asked them to pay half.'),
  wake: quill(UNDERSTUDY_WAKES),
  half: quill(UNDERSTUDY_HALF),
  fall: quill('It stopped. There is nobody in it. I looked twice. Come home, driller.'),
};

/** A run with a boss that had fallen before is short on words. */
const LATER: Readonly<Record<Exclude<MessageId, keyof (typeof RETURNS)['keeper']>, Line>> = {
  start: bellwether('New claim, driller. Same ore, same fuel gauge, same tow truck. You know where the shops are. Your ballast, splinter, tooth, and hinge still work. Press down while you fall in a deep shaft, E to shoot sideways, or Q to fall up.'),
  d20: bellwether('100 meters. Bonus sent.'),
  d45: bellwether('Boulders from here. Use a Carbide helix, blast caps, or your ballast after a fall of 12 tiles, which costs about 8 hull. Or go around.'),
  dark: bellwether('You are below the depth of your lamp. The Works sells lamps that reach deeper.'),
  d60: bellwether('300 meters. An outpost kit saves you the flight.'),
  d100: quill('500 meters. Bonus sent. The form comes with your name printed on it now.'),
  d195: bellwether('Magma below. Steer around it, or bring a good shield and a thick hull. Bonus sent.'),
  d320: bellwether('1,600 meters. Bonus sent. The record was yours already.'),
  d400: quill('That hum again. My coffee makes rings before I even hear it. Here is the advance from head office. Put it into the shield, unless you want a real fight.'),
  echo: unknown('...another one. Keep it. After this run, echoes buy augments and upgrades that last.'),
  tremor: bellwether('That was a tremor. Old tunnels fall shut. Look before you fly home.'),
  doneDelivery: bellwether('That was the last delivery. The phone is quiet again.'),
  doneSurvey: bellwether('Every marker is read. The map goes in the drawer with the others.'),
  doneGallery: bellwether('The galleries are done. Nobody has complained.'),
  doneDrill: bellwether('The drill jobs are done. The window at the Works is full.'),
  doneHull: bellwether('The hull tests are done. You signed the form again.'),
  doneEngine: bellwether('The engine tests are done. The town has bought earplugs.'),
  doneTank: bellwether('The fuel tests are closed. The pump attendant sends a card.'),
  doneCooling: bellwether('The shield tests are done. Keep the thermometer. You have a set by now.'),
  doneBay: bellwether('The cargo jobs are done. The scale has a new spring, and a spare.'),
  doneLamp: bellwether('The lamp jobs are done. The map office waves when I walk past.'),
};

/** What depends on the boss that comes back. */
const RETURNS = {
  keeper: {
    d80: unknown('...it is building itself again. It does not know how to stop.'),
    d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock.'),
    d470: quill('The Keeper is below you again. The stone remembers my rig and rebuilds it. Nobody is in it. I looked, and I am here. Set charges one by one, from close up. The first hurts most. My ballast hurts its back like a blast cap. A win ends the run and pays a lot of echoes, so spend your cash first.'),
    wake: quill('That is the Keeper again. Land on its back and drill, and fly up when the spines glow.'),
    half: quill('Half of it is gone. It gets faster from here.'),
    fall: quill('There it goes. It is strange to watch that from a chair.'),
  },
  choir: {
    d80: unknown('...three of us again. When we stop, get off the floor.'),
    d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. Take a few tuning forks along if you mean to go to the bottom.'),
    d470: quill('The Choir is below you again. Let a bell drop beside you, bring one down with a tuning fork, or fall on a white one. A win ends the run and pays a lot of echoes, so spend your cash first.'),
    wake: quill('That is the Choir, all three of them. A white bell sings, so look for the gap in its notes. Let a bell drop beside you and drill it. When the hum stops and the floor glows, be in the air.'),
    half: quill('One bell is gone. The others get faster from here.'),
    fall: quill('Quiet again. I give it a week.'),
  },
  listener: {
    d80: unknown('...it sleeps badly now. Walk softly.'),
    d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. Keep a few charges for the bottom.'),
    d470: quill('The Listener is below you again. Make a noise in a hollow, move away, and drill its throat. The more you hurt it, the more often it comes after you. It hears your tooth cut ground. As bait, a charge keeps its throat shut. In the open throat, it does a fifth more. A win ends the run and pays a lot of echoes, so spend your cash first.'),
    wake: quill(LISTENER_WAKES),
    half: quill('Half of it is gone. Now it lies, so trust the red arrow.'),
    fall: quill('It let go. You can use the drill again without looking down.'),
  },
  vise: {
    d80: unknown('...the walls grow back. Do not stand still between them.'),
    d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. Take weld foam along if you mean to go to the bottom.'),
    d470: quill('The Vise is below you again. You are safe in the white light. Orange arrows run to the cracked tooth. Use Short cut to break it when that jaw is close, and hold toward the hinge to drill. A win ends the run and pays a lot of echoes, so spend your cash first.'),
    wake: quill(VISE_WAKES),
    half: quill(VISE_HURT),
    fall: quill('Both walls are walls again. I would not lean on them.'),
  },
  understudy: {
    d80: unknown('...it has practiced. It walks like you do on a good day.'),
    d255: quill('Gas pockets from here on. Watch for thin bubbles in the rock. Keep a few charges for the bottom.'),
    d470: quill('The Understudy is below you again. Slam into its claws, or let it land on a charge. Then drill until it rattles. A win ends the run and pays a lot of echoes, so spend your cash first.'),
    wake: quill(UNDERSTUDY_WAKES),
    half: quill(UNDERSTUDY_HALF),
    fall: quill('It stopped again. Nobody in it, as far as I can tell. I always look.'),
  },
} as const satisfies Readonly<Record<BossKind, Partial<Record<MessageId, Line>>>>;

const BALLAST: RadioMessage = {
  id: 'ballast', trigger: { kind: 'move', move: 'slam' },
  ...quill('My old ballast is bolted under your rig. A desk has no use for it. Press down while you fall. After 3 tiles, you break the ground that you land on. After 12, you smash rock one kind too hard for your drill, but that costs about 8 hull. Ore, relics, and echoes in the way are lost.'),
};

const SPLINTER: RadioMessage = {
  id: 'splinter', trigger: { kind: 'move', move: 'pitch' },
  ...quill('There is a splinter of the last bell on your dashboard. Below ground, it turns to a relic within 15 tiles, or to an echo or a lot of ore while you see nothing good nearby. It shows for 3 seconds, at most every 20. It says nothing about gas or magma. In a fight it turns red, and points to where the next hit comes from.'),
};

const TOOTH: RadioMessage = {
  id: 'tooth', trigger: { kind: 'move', move: 'cut' },
  ...quill('There is a tooth on the front of your rig. You know whose. I would not pull at it. Below ground, press E, or the round button above the joypad. You shoot 4 tiles in the direction you face, through ground or air. It fills the cargo bay like the drill, for half the fuel. Rock too hard for your drill stops you. After that, the tooth needs 8 seconds.'),
};

const HINGE: RadioMessage = {
  id: 'hinge', trigger: { kind: 'move', move: 'flip' },
  ...quill('I have wired a hinge of the Vise into your engine. Below ground, press Q, or the second round button above the joypad, and hold on to something. For 5 seconds you fall up, and so does everything loose. You drive on the ceiling, and your drill goes into it. The ballast works up there too. Press Down once. On a touchscreen, push up, let go, and push up again soon. It burns twice the fuel of flying. Press again to stop early. After that, the hinge needs 20 seconds.'),
};

const MOVE_MESSAGES: readonly RadioMessage[] = [BALLAST, SPLINTER, TOOTH, HINGE];

/** What to do about each attack of the Keeper, right when it comes for the first time. Nobody can read all of that at once and fight. */
const KEEPER_SIGNS = {
  half: 'Long spines on one side. Cross to the other.',
  leap: 'It will jump. Hold on, or get aside.',
  rubble: 'Dust means rocks. Stand where none falls.',
  slam: 'Jump the shock when it slams.',
} as const satisfies Readonly<Record<KeeperSign, string>>;
/** The id of the message about a sign, by which the Keeper knows whether the driver has seen it in this run. */
export const signId = (sign: KeeperSign): string => `sign.${sign}`;
const SIGN_MESSAGES: readonly RadioMessage[] = KEEPER_SIGN_IDS.map((sign) => ({ id: signId(sign), trigger: { kind: 'bossSign', sign }, ...quill(KEEPER_SIGNS[sign]) }));

const LOW_ROOF: RadioMessage = { id: 'roof', trigger: { kind: 'bossRoof' }, ...quill('Drive out from under the roof first, then fly up.') };

export const SHIELD_NEWS: RadioMessage = {
  id: 'shield', trigger: { kind: 'shield' },
  ...bellwether('Memo from the Works. Your cooling is a shield now, and it blocks the hits of the boss at the bottom too. But that boss hits harder now. With a shield below tier 5, each hit costs you more than before. They sell better ones. I only read these out.'),
};

/** The last words before every boss, because the message with the money for a shield only comes to a good drill. */
const THIN_SHIELD = 'A thin shield makes every hit much harder.';

const retell = (lines: Partial<Readonly<Record<MessageId, Line>>>): readonly RadioMessage[] => [
  ...FIRST.map((message) => {
    const told = { ...message, ...lines[message.id] };
    return message.id === 'd470' ? { ...told, text: `${told.text} ${THIN_SHIELD}` } : told;
  }),
  ...MOVE_MESSAGES, ...SIGN_MESSAGES, LOW_ROOF, SHIELD_NEWS,
];

const withLastJaw = (messages: readonly RadioMessage[]): readonly RadioMessage[] => messages.flatMap((message) => (message.id === 'half' ? [message, LAST_JAW] : [message]));

type Lines = Partial<Readonly<Record<MessageId, Line>>>;
type Sets = Readonly<Record<BossKind, readonly RadioMessage[]>>;

const setsOf = (linesFor: (kind: BossKind) => Lines): Sets => {
  const tell = (kind: BossKind): readonly RadioMessage[] => retell(linesFor(kind));
  return { keeper: tell('keeper'), choir: tell('choir'), listener: tell('listener'), vise: withLastJaw(tell('vise')), understudy: tell('understudy') };
};

const FIRST_LINES: Readonly<Record<BossKind, Lines>> = { keeper: {}, choir: CHOIR, listener: LISTENER, vise: VISE, understudy: UNDERSTUDY };

/** For the first meeting with each boss, and for every one after that. */
const FIRST_SETS = setsOf((kind) => FIRST_LINES[kind]);
const LATER_SETS = setsOf((kind) => ({ ...LATER, ...RETURNS[kind] }));

/** Again on an earlier map, before the boss has fallen that brings the hinge. */
const NO_HINGE: Line = bellwether('New claim, driller. Same ore, same fuel gauge, same tow truck. You know where the shops are. Your ballast, splinter, and tooth still work. Press down while you fall in a deep shaft, or E to shoot sideways.');
/** The same without the tooth. */
const NO_TOOTH: Line = bellwether('New claim, driller. Same ore, same fuel gauge, same tow truck. You know where the shops are. Your ballast and your splinter still work. Press down while you fall in a deep shaft.');
/** The same without the tooth and the splinter. */
const ONLY_BALLAST: Line = bellwether('New claim, driller. Same ore, same fuel gauge, same tow truck. You know where the shops are. Your ballast still works. Press down while you fall in a deep shaft.');

/** The messages of a run. All runs have the same ones, with the same bonuses, and only the Vise has one more, but the words change with what the driver had done before. */
export function radioFor(bossNumber: number, bossKinds?: number, beatenBefore = winsToday(bossNumber, bossKinds)): readonly RadioMessage[] {
  const kind = bossKind(bossNumber, bossKinds);
  if (!isReturn(bossNumber, bossKinds, beatenBefore)) return FIRST_SETS[kind];
  if (hasMove(beatenBefore, 'flip')) return LATER_SETS[kind];
  const start = hasMove(beatenBefore, 'cut') ? NO_HINGE : hasMove(beatenBefore, 'pitch') ? NO_TOOTH : ONLY_BALLAST;
  return LATER_SETS[kind].map((message) => (message.id === 'start' ? { ...message, ...start } : message));
}

// ---- Runs with augments -------------------------------------------------------

/** For a map that does not lend the ballast. */
const NO_BALLAST = { d45: bellwether('Boulders from here. A Carbide helix cuts them, and blast caps break them. Or go around.') } as const;

/**
 * What is different at the first meeting. The reward of a boss goes to the Works, and a map lends some of them, so these only
 * say that the rig has what `LENT_ON` in `augments.ts` gives it.
 */
const FIRST_WITH_AUGMENTS: Readonly<Record<BossKind, Lines>> = {
  keeper: {},
  choir: {},
  listener: {
    ...NO_BALLAST,
    start: bellwether('Morning, driller. New claim, same rules, same tow truck. There is a splinter of the last bell on your dashboard for this claim. It turns to things worth digging for, but not away from magma or gas. The ballast is at the Works now, unless you brought it.'),
    d470: quill('It is blind, and your lamp shows only 3 tiles. It comes for the last loud thing: your drill, a charge, a slam, a Short cut, or a burst of your shield. Driving and flying are quiet. So make a noise and move away. In a hollow it gets stuck with its throat open, unless it came for a charge. Drill it then. A charge does a fifth more in there. If you are quiet for too long, it goes for your engine. Beat it and this run ends. It pays more echoes, so spend your cash first.'),
  },
  vise: {
    ...NO_BALLAST,
    start: bellwether('Morning, driller. New claim, same rules, same tow truck. A tooth of the Listener is on the front of your rig for this claim. That is your Short cut. Below ground, press E, or its round button, and you shoot sideways. The ballast and the splinter are at the Works, unless you brought one.'),
  },
  understudy: {
    start: bellwether('Morning, driller. New claim, same rules, same tow truck. There is a second town in the sky here. Do not land on it. The hinge of the Vise is in your engine for this claim. Below ground, press Q, or its round button, and you fall up. You have the ballast too. Press down while you fall in a deep shaft.'),
    d470: quill('It hangs from the ceiling, right above you. Nothing hurts it until it lies on its back. Turn over with Q or its round button, and slam into its claws in the air. Or let it land on a charge that you left. Then drill until it rattles. Beat it and this run ends. It pays more echoes, so spend your cash first.'),
  },
};

const again = (lent = ''): Line => bellwether(`New claim, driller. Same ore, same fuel gauge, same tow truck. You know where the shops are. ${lent}The Works puts an augment on a part from tier 3 on. Echoes and bosses open more.`);

/** The same for every meeting after that. */
const LATER_WITH_AUGMENTS: Readonly<Record<BossKind, Lines>> = {
  keeper: {
    ...NO_BALLAST,
    start: again(),
    d470: quill('The Keeper is below you again. The stone remembers my rig and rebuilds it. Nobody is in it. I looked, and I am here. Set charges one by one, from close up. The first hurts most. If you have my ballast on, slam it onto its back. A win ends the run and pays a lot of echoes, so spend your cash first.'),
  },
  choir: { start: again('You have the ballast on loan. Press down while you fall in a deep shaft. ') },
  listener: {
    ...NO_BALLAST,
    start: again('You have the splinter on loan, so keep an eye on the dashboard. '),
    d470: quill('The Listener is below you again. Make a noise in a hollow, move away, and drill its throat. The more you hurt it, the more often it comes after you. It hears a slam, a Short cut, and a burst of your shield too. As bait, a charge keeps its throat shut. In the open throat, it does a fifth more. A win ends the run and pays a lot of echoes, so spend your cash first.'),
  },
  vise: { ...NO_BALLAST, start: again('You have the tooth on loan. Press E, or its round button, to shoot sideways. ') },
  understudy: { start: again('You have the hinge and the ballast on loan. Press Q, or its round button, to fall up. Press down while you fall in a deep shaft. ') },
};

const BROUGHT: RadioMessage = {
  id: 'brought', trigger: { kind: 'brought' },
  ...quill('I bolted your augment on before you were up. Do not tell head office. If you want another one on that part, the first change is free, once the part has tier 3.'),
};

const news = (id: AugmentId, from: ActiveLevel, to: ActiveLevel, line: Line): RadioMessage => ({ id: `${id}.${from}`, trigger: { kind: 'augment', id, from, to }, ...line });

/**
 * What the Works does not say about an augment, or what a driver forgets on the way down. No two of them are for the same level
 * of an augment. The others need no word: the first message of a run explains what its map lends.
 */
const AUGMENT_NEWS: readonly RadioMessage[] = [
  news('saw', 1, 3, bellwether('The Saw cuts ore faster than you can carry it. What does not fit in the bay is gone, so come home before it is full.')),
  news('cut', 2, 2, bellwether('Your Short cut goes down now too. Hold Down when you press E, or its round button.')),
  news('cut', 3, 3, bellwether('Your Short cut goes on now until it finds a cave. Press E again, or its round button, when you have seen enough.')),
  news('living', 3, 3, bellwether('Head office found a small rig inside your hull and wants to know who ordered it. If yours breaks, that one gets out with your ore. It does so once in each trip, so come home after that.')),
  news('slam', 2, 2, bellwether('Your Dead weight keeps the ore that it breaks now. Look into your cargo bay after a slam.')),
  news('slam', 3, 3, quill('My ballast goes through any rock now, one row for each tile you fall. It never did that for me. Press Up when you want it to stop.')),
  news('rocket', 1, 2, quill('Your engine has a second gear now. Stand still, tap Up twice, and keep your hands in the cab. It needs an open way up, so leave one.')),
  news('rocket', 3, 3, quill('The Rocket does not need a shaft anymore. It makes one, and takes the ore along. Press Down if you want to get off.')),
  news('pipeline', 1, 2, quill('There is a fuel line in town now, and each of your outposts gets one too. Stay near one, and your tank fills through the ground. No charge, I checked twice.')),
  news('pipeline', 3, 3, bellwether('The fuel line reaches everything above your deepest outpost now. Put the next one as deep as you dare.')),
  news('freezer', 1, 1, bellwether('Drive up to the magma, driller. It turns to crystal, and the assay office pays for that. Gas still burns you, until your tank has tier 5.')),
  news('freezer', 2, 3, bellwether('Gas turns to crystal for you now, like magma. Drive up to it, dig it out, and sell it. I told head office that it is a hobby.')),
  news('burst', 1, 2, quill('Your shield bursts now when something hits you, and a hard landing counts. The ore around you goes with the rock, so do not land hard next to the good stuff.')),
  news('burst', 3, 3, quill('Your shield brings you the ore that it blasts loose now. I am not telling you to land hard. I am only saying.')),
  news('ghost', 1, 3, quill('New kit for your shield, driller. When magma or gas hits you, the ground lets you through for a moment. Hold Down to sink.')),
  news('magnet', 1, 3, bellwether('That magnet is stronger than it looks. Stand near ore and wait. When the bay is full, it swaps your cheapest ore for something better.')),
  news('bottomless', 1, 1, quill('I took the lid off your bay. It holds all that you put in, and you will feel it on the way up.')),
  news('bottomless', 2, 3, quill('With 20 units in the bay, you can stop braking. Land hard, and the floor breaks in place of your hull.')),
  news('lens', 1, 3, bellwether('The lens melts soil where you steer, and nothing but soil. It leaves the ground under you alone until you hold Down.')),
];

/** Nothing here is about a move. Those are augments in such a run. */
const withNews = (messages: readonly RadioMessage[]): readonly RadioMessage[] => [...messages.filter(({ trigger }) => trigger.kind !== 'move'), BROUGHT, ...AUGMENT_NEWS];
const withAllNews = (sets: Sets): Sets => ({ keeper: withNews(sets.keeper), choir: withNews(sets.choir), listener: withNews(sets.listener), vise: withNews(sets.vise), understudy: withNews(sets.understudy) });

const FIRST_AUGMENT_SETS = withAllNews(setsOf((kind) => ({ ...FIRST_LINES[kind], ...FIRST_WITH_AUGMENTS[kind] })));
const LATER_AUGMENT_SETS = withAllNews(setsOf((kind) => ({ ...LATER, ...RETURNS[kind], ...LATER_WITH_AUGMENTS[kind] })));

/** The messages of this run. The game asks many times a second, so with augments, they are ready. */
export function radioOf(run: { readonly bossNumber: number; readonly bossKinds: number; readonly beatenBefore: number; readonly augments: object | null }): readonly RadioMessage[] {
  const { bossNumber, bossKinds, beatenBefore, augments } = run;
  if (!augments) return radioFor(bossNumber, bossKinds, beatenBefore);
  return (isReturn(bossNumber, bossKinds, beatenBefore) ? LATER_AUGMENT_SETS : FIRST_AUGMENT_SETS)[bossKind(bossNumber, bossKinds)];
}
