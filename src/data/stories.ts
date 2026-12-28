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
    'Then something far below the chamber answers. It is one note, lower than your gauges go. The dust on the dashboard moves in rings.',
    'Tallow & Finch files the claim as empty. Bellwether has the next one ready before the rig is parked. "It hums," Bellwether says. "I have stopped asking head office about it."',
  ], [
    'The third bell breaks, and the chamber is quiet. You count to ten before you touch the controls.',
    'Quill has started to write the notes down. "It is the same song every time," they say. "It only gets faster." Your next claim is already on the board.',
  ]],
};

/** Stands over every page but the last. */
export const STORY_TITLES: Readonly<Record<BossKind, string>> = { keeper: 'Under the crystal', choir: 'After the last note' };

export const bossStory = (number: number): readonly string[] => pick(STORIES[bossKind(number)], Number(isReturn(number)));
