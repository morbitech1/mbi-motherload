import type { JobKind } from './jobs';
import type { PartId } from './parts';

export type RadioTrigger =
  | { readonly kind: 'start' }
  /**
   * `drill` is the lowest drill tier that gets the message, counted from 0. A cheap rig with a few fuel cans
   * can dive far, so a big bonus waits for a better drill. After the ending it does not come anymore.
   */
  | { readonly kind: 'depth'; readonly row: number; readonly drill?: number }
  /** The rig is below the depth of its lamp. */
  | { readonly kind: 'dark' }
  | { readonly kind: 'tremor' }
  | { readonly kind: 'echo' }
  /** Every job of a kind, or for a part of the rig, is done and paid. */
  | { readonly kind: 'jobsDone'; readonly job: JobKind }
  | { readonly kind: 'gearDone'; readonly part: PartId }
  | { readonly kind: 'keeperWakes' }
  | { readonly kind: 'keeperHalf' }
  | { readonly kind: 'keeperFalls' };

export interface RadioMessage {
  readonly id: string;
  readonly from: 'Bellwether' | 'Quill' | 'Unknown signal';
  readonly trigger: RadioTrigger;
  readonly text: string;
  readonly bonus?: number;
}

export const RADIO: readonly RadioMessage[] = [
  { id: 'start', from: 'Bellwether', trigger: { kind: 'start' }, text: 'Morning, driller. Bellwether here, Tallow & Finch dispatch. Dig up ore, sell it at the assay office, and watch your fuel gauge. The job board pays well for work close to the surface. The tow truck does not go underground. A lost rig ends the run for good.' },
  { id: 'd20', from: 'Bellwether', trigger: { kind: 'depth', row: 20 }, bonus: 250, text: '100 meters, and the rig is still in one piece. I have wired you a small bonus. Buy a better tank before you get ideas.' },
  { id: 'd45', from: 'Bellwether', trigger: { kind: 'depth', row: 45 }, text: 'You will start hitting boulders about now. A Carbide helix cuts them. Until you can pay for one, go around, or buy blast caps at Odds & Ends. The rock only gets harder further down.' },
  { id: 'dark', from: 'Bellwether', trigger: { kind: 'dark' }, text: 'Getting dark down there? Every lamp is made for a depth, and you are below yours. From here on it lights less and less. The Works in town sells lamps that reach deeper.' },
  { id: 'd60', from: 'Bellwether', trigger: { kind: 'depth', row: 60 }, text: '300 meters. That is a long way to fly for every load. Odds & Ends sells outpost kits. Set one up where the digging is good, and the landing pad takes you straight to it and back.' },
  { id: 'd80', from: 'Unknown signal', trigger: { kind: 'depth', row: 80 }, text: '...anyone on this band? If you hear it hum, that is normal. If you hear it stop, climb.' },
  { id: 'd100', from: 'Bellwether', trigger: { kind: 'depth', row: 100 }, bonus: 1_500, text: '500 meters. Bonus sent. You picked up a voice down there? The last driller on this claim was called Quill. We lost that rig nine years ago. Old signals bounce around.' },
  { id: 'd195', from: 'Bellwether', trigger: { kind: 'depth', row: 195 }, bonus: 6_000, text: 'Heads up, there is magma below you. It glows, so you can steer around it. If you cannot, you want good cooling and a thick hull. Bonus sent.' },
  { id: 'd255', from: 'Quill', trigger: { kind: 'depth', row: 255 }, text: 'Quill here. Gas pockets start at this depth. They look like plain ground until your drill lights them. Watch for thin bubbles in the rock.' },
  { id: 'd320', from: 'Bellwether', trigger: { kind: 'depth', row: 320, drill: 3 }, bonus: 30_000, text: '1,600 meters, a company record. Head office wants you to keep going. They keep asking whether the rock is warm. Bonus sent.' },
  { id: 'd400', from: 'Quill', trigger: { kind: 'depth', row: 400, drill: 4 }, bonus: 120_000, text: 'You are close enough to feel it now. This moon has a heart, and the hum is its beat. I left my savings in a company account. The code still works. Take it and armor up.' },
  { id: 'd470', from: 'Quill', trigger: { kind: 'depth', row: 470 }, text: 'Something is down there, right below you. I went to look at it. I do not remember coming back up. Bring charges.' },
  { id: 'echo', from: 'Unknown signal', trigger: { kind: 'echo' }, text: '...you took one out. That is an echo. Town pays nothing for it. If your drill cuts the rock down there, you get more out of each one. Once your rig is lost, or you scuttle it, you can trade your echoes for upgrades that last.' },
  { id: 'tremor', from: 'Bellwether', trigger: { kind: 'tremor' }, text: 'Did you feel that? Tremors shake old tunnels shut. One way up should hold, but do not count on the side tunnels.' },
  { id: 'doneDelivery', from: 'Bellwether', trigger: { kind: 'jobsDone', job: 'delivery' }, text: 'That was the last delivery on my list. The buyers have stopped calling. I miss the noise.' },
  { id: 'doneSurvey', from: 'Bellwether', trigger: { kind: 'jobsDone', job: 'survey' }, text: 'Every marker is read. The map of this moon is finished, apart from the part that moves.' },
  { id: 'doneGallery', from: 'Bellwether', trigger: { kind: 'jobsDone', job: 'gallery' }, text: 'No more galleries. The surveyors say you have a steady hand. They have never seen you land.' },
  { id: 'doneDrill', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'drill' }, text: 'The drill jobs are done. The Works wants your worn bits for the window.' },
  { id: 'doneHull', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'hull' }, text: 'That was the last hull test. Head office asked how you feel. I told them you signed a form.' },
  { id: 'doneEngine', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'engine' }, text: 'The engine tests are done. The numbers are good. The complaints about the noise are better.' },
  { id: 'doneTank', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'tank' }, text: 'The fuel tests are closed. Nobody has gone that far on one tank and come back to sign for it.' },
  { id: 'doneCooling', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'cooling' }, text: 'The heat tests are done. Keep the thermometer. Nobody wants it back.' },
  { id: 'doneBay', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'bay' }, text: 'The cargo jobs are done. The scale at the assay office needs a new spring.' },
  { id: 'doneLamp', from: 'Bellwether', trigger: { kind: 'gearDone', part: 'lamp' }, text: 'The lamp jobs are done. The map office has run out of paper for everything you lit.' },
  { id: 'wake', from: 'Quill', trigger: { kind: 'keeperWakes' }, text: 'That is the Keeper. It braces after a blast, so set charges one at a time. Land on its back and drill, and get off when the spines glow. Jump the shock when it slams.' },
  { id: 'half', from: 'Quill', trigger: { kind: 'keeperHalf' }, text: 'I know that cabin. I know those rivets. Driller, that is my rig. Keep going. Get me out.' },
  { id: 'fall', from: 'Quill', trigger: { kind: 'keeperFalls' }, text: 'The crystal is letting go. I can see your lamp.' },
];

export const WAGES_FOR_QUILL = 1_000_000;

export const ENDING: readonly string[] = [
  'The heartstone cracks, and the thing that called itself the Keeper settles onto the chamber floor. Under nine years of crystal is a mining rig with the same model plate as yours.',
  'The hatch opens. Quill climbs out, thin and blinking, and asks what year it is.',
  'Behind you the heart of the moon keeps beating. You could cut it out and sell it. Quill shakes their head, and you find you agree. You file the claim as empty.',
  'Tallow & Finch pays out nine years of back wages. Quill splits the money with you.',
];
