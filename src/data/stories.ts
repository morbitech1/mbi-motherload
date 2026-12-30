import { pick } from '../util';
import { bossKind, isReturn, type BossKind } from './bosses';

/** What the player reads after a win: the first time that a boss falls, and every time after that. */
const STORIES: Readonly<Record<BossKind, readonly [first: readonly string[], later: readonly string[]]>> = {
  keeper: [[
    'The heartstone cracks, and the thing that called itself the Keeper settles onto the chamber floor. Under nine years of crystal is a mining rig with the same model plate as yours.',
    'The hatch opens. Quill climbs out, thin and blinking, and asks what year it is.',
    'Behind you the heart of the moon keeps beating. You could cut it out and sell it. Quill shakes their head, and you find you agree. You file the claim as empty.',
    'Tallow & Finch pays out nine years of back wages and wants the rig back. Quill unbolts the old ballast first, and bolts it under yours. "It is dead weight," they say. "But it goes down well."',
    'Then Quill buys a chair, a desk, and a radio. "I will be on the band," they say. "Your next claim hums too."',
  ], [
    'The Keeper comes apart along the same rivets as before. The cabin is empty, and nobody has ever sat in the seat. The stone only remembered what the rig looked like.',
    '"It got the dents right," Quill says on the radio. "I am almost flattered." Tallow & Finch files the claim as empty, and Bellwether sends you the next one.',
  ]],
  choir: [[
    'The last bell cracks from rim to crown. The hum that you have heard since your first shift stops, and this time nothing comes through the floor.',
    'Quill says nothing for a while. "I always thought the Keeper was guarding the heart," they say. "Now I think it was the lid."',
    'You bring up a splinter of the bell, stuck in the grille. Quill glues it to your dashboard, and it turns by itself. "It points at the good things," they say. "It will not warn you of the bad ones."',
    'Then something far below the chamber answers. It is one note, lower than your gauges go. The dust on the dashboard moves in rings.',
    'Tallow & Finch files the claim as empty. Bellwether has the next one ready before the rig is parked. "It hums," Bellwether says. "I have stopped asking head office about it."',
  ], [
    'The third bell breaks, and the chamber is quiet. You count to ten before you touch the controls.',
    'Quill has started to write the notes down. "It is the same song every time," they say. "I caught myself humming it at lunch." Your next claim is already on the board.',
  ]],
  listener: [[
    'The throat goes slack, and the loose ground settles around it. The dust sinks. For the first time, your lamp reaches the far wall of the chamber. One of its teeth is now on the front of your rig.',
    'It kept what it caught. You count a church bell, two alarm clocks, a brass horn, and a dispatch radio with a cracked dial. The radio still works.',
    'You hold the microphone to it. It plays old calls, one after the other, all of them from Quill and none of them answered. Quill is quiet for a long time. "So somebody did listen," they say.',
    'Tallow & Finch files the claim as empty and asks for the church bell. Bellwether has the next one ready. "The surveyors measured the chamber twice," Bellwether says. "The second time, it was narrower."',
  ], [
    'It sinks back into the loose ground, and the rumble stops for good. You switch off the drill and hear nothing at all.',
    '"It learned nothing," Quill says. "It still comes when you knock." Bellwether has your next claim ready, and it is already humming.',
  ]],
  understudy: [[
    'The stone rig lies on its back and does not get up again. It has every dent of yours, also the one from this morning. You open the hatch. There is a seat, and nobody has ever sat in it.',
    '"Now I get it," Quill says. "The rig, the bells, the throat, the jaws. That was all the same stone. It copied whatever came down. I was the first one who stayed, so it began with me."',
    'Bellwether has read the whole file by now. "Nobody ever went down there twice before you," they say. "I think it was glad about the company."',
    'You file the claim as empty. Then Quill rubs the gray dust of the stone rig into your hull. It takes the finish and keeps it. "Now it cannot tell you apart either," they say.',
    'A chair squeaks on the band. "That was the last claim on the list," Bellwether says. "I looked under the list too." For a while, nobody says anything, and it is a good silence.',
    'Then the needle on your desk moves, and all five claims hum. The stone has built all of them again. It builds them stronger too, if you ask for that. "So which one is next?" Quill says. "Your next claim is your choice now. I will be on the band."',
  ], [
    'The stone rig lies on its back, and its hinge still turns a little. This time it had even copied the coffee stain on the seat.',
    '"One day it will ask for wages," Bellwether says, and files the claim as empty. All five claims hum. Any of them can be your next one.',
  ]],
  vise: [[
    'The last hinge snaps, and both jaws hang still. The dust sinks. The surveyors were right both times. The chamber is forty tiles wide, whenever it is open.',
    'Behind the broken teeth lies what it bit off over the years. There are drill bits, lamp posts, and the back half of a tow truck. The door has the name of your company on it.',
    '"So it did go underground once," Quill says. Bellwether says nothing for a while. "It never came back," they say. "After that, we made the rule."',
    'Tallow & Finch files the claim as empty and sends you a bill for half a tow truck. Quill pays it out of the coffee money, and keeps one hinge of the Vise.',
    'They wire it into your engine that night. "Down is only a habit," they say. "Below ground, this turns it over. Hold on to something."',
    'Bellwether has the next claim ready. "The surveyors dropped a stone into this one," they say. "They are still waiting for the sound."',
  ], [
    'The last hinge snaps, and the walls are only walls again. You measure the chamber yourself. It is forty tiles wide.',
    '"Write it down quickly," Quill says. Bellwether has your next claim ready, and it is already humming.',
  ]],
};

/** Stands over every page but the last. */
export const STORY_TITLES: Readonly<Record<BossKind, string>> = { keeper: 'Under the crystal', choir: 'After the last note', listener: 'What it kept', vise: 'What it bit off', understudy: 'The other rig' };

export const bossStory = (number: number, kinds?: number, beatenBefore?: number): readonly string[] =>
  pick(STORIES[bossKind(number, kinds)], Number(isReturn(number, kinds, beatenBefore)));
