// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { CUT } from '../src/config';
import { AUGMENT_IDS, LEVEL_TIERS, type AugmentId } from '../src/data/augments';
import { MOVE_IDS } from '../src/data/moves';
import { rulesOf } from '../src/sim/augments';
import { cutTiles } from '../src/sim/augments/cut';
import { flipRest, flipSeconds } from '../src/sim/augments/flip';
import { createGame, type Game } from '../src/sim/state';
import { UNDERSTUDY } from '../src/sim/understudy';
import { controlsView } from '../src/ui/controls';
import { bossAt, withAugment } from './helpers';

/** The tiers that make an augment better, as the player counts them. */
const TIERS = LEVEL_TIERS.map((tier) => tier + 1);
const OTHERS = AUGMENT_IDS.filter((id) => !MOVE_IDS.some((move) => move === id));

/** What the page says for each key. */
function read(g: Game | null): ReadonlyMap<string, string> {
  const page = document.createElement('div');
  page.append(...controlsView(g, () => {}).body.filter((node) => node !== null));
  return new Map([...page.querySelectorAll('.keys dt')].map((key) => [key.textContent ?? '', key.nextElementSibling?.textContent ?? '']));
}
/** What it says for this key, with an augment on a part of each of these tiers. */
const atTiers = (id: AugmentId, key: string): readonly (string | undefined)[] => TIERS.map((tier) => read(withAugment(createGame(1), id, tier)).get(key));

afterEach(() => { document.body.classList.remove('touch', 'joypad-away'); });

describe('the Controls page', () => {
  it('says how deep Dead weight breaks the ground at each level, and what becomes of the ore', () => {
    const [first, second, third] = atTiers('slam', 'In the air');
    expect(first).toMatch(/^Press down for Dead weight\. After a fall of 3 tiles, you break the ground\. After 12, you smash rock .* about 8 hull\. Anything inside is lost$/);
    expect(second).toMatch(/one row for every 2 tiles and at most 8, and you keep the ore\. After 12, you smash rock .* about 8 hull\. Fly up to stop$/);
    expect(third).toMatch(/one row for each tile, through any rock, and you keep the ore\. Fly up to stop$/);
    expect(third).not.toMatch(/hull|lost/);
  });

  it('says how far Short cut goes at each level, and which way', () => {
    const [first, second, third] = atTiers('cut', 'E elsewhere');
    const tiles = TIERS.map((tier) => cutTiles(withAugment(createGame(1), 'cut', tier)));
    expect(first).toMatch(new RegExp(`^Short cut\\. Below ground, you shoot ${tiles[0]} tiles in the direction you hold or face, through.*it needs ${CUT.wait} seconds\\.`));
    expect(second).toMatch(new RegExp(`you shoot ${tiles[1]} tiles in the direction you hold or face, or straight down while you hold Down, through.*it needs ${CUT.wait} seconds\\.`));
    expect(third).toMatch(new RegExp(`straight down while you hold Down, until you come into a cave\\. Press again to stop early\\..*it needs ${CUT.wait} seconds, or none if you went through ore\\.`));
  });

  it('says how long Wrong way up lasts at each level, and how long the driver waits after it', () => {
    const [first, second, third] = atTiers('flip', 'Q');
    const numbers = TIERS.map((tier) => withAugment(createGame(1), 'flip', tier)).map((g) => [flipSeconds(g), flipRest(g)]);
    expect(first).toMatch(new RegExp(`you fall up for ${numbers[0]?.[0]} seconds,.*Press again to stop early\\. After that, it needs ${numbers[0]?.[1]} seconds$`));
    expect(second).toMatch(new RegExp(`you fall up for ${numbers[1]?.[0]} seconds,.*Press again to stop early\\. After that, it needs ${numbers[1]?.[1]} seconds$`));
    expect(third).toMatch(new RegExp(`you fall up for as long as you have fuel,.*Press again to turn back\\. After that, it needs ${numbers[2]?.[1]} seconds$`));
  });

  it('says that the wait after Wrong way up is shorter in the fight with the Understudy', () => {
    const waits = (isFighting: boolean): readonly (string | undefined)[] => TIERS.map((tier) => {
      const g = withAugment(createGame(1, undefined, bossAt('understudy')), 'flip', tier);
      if (isFighting) g.boss.mode = 'fighting';
      return read(g).get('Q')?.match(/After that, it needs (\d+) seconds$/)?.[1];
    });
    expect(waits(false)).toEqual(['20', '10', '2']);
    expect(waits(true)).toEqual([String(UNDERSTUDY.flipWait), String(UNDERSTUDY.flipWait), '2']);
  });

  it('says what Perfect pitch shows at each level', () => {
    const [first, second, third] = atTiers('pitch', 'No key');
    expect(first).toMatch(/a pointer shows for 3 seconds, at most every 20\./);
    expect(first).not.toMatch(/gas|glows/);
    expect(second).toMatch(/a pointer always shows\..*marks gas within 5 tiles\./);
    expect(second).not.toContain('glows');
    expect(third).toMatch(/a pointer always shows\..*marks gas within 5 tiles, and what is hidden glows through the ground\./);
  });

  it.each(OTHERS)('says for %s what it does and how strong it is now, once its part is good enough', (id) => {
    const { name, blurb, levels } = rulesOf(id);
    expect(read(withAugment(createGame(1), id, TIERS[0]! - 1)).has(name)).toBe(false);
    expect(atTiers(id, name)).toEqual(levels.map((level) => `${blurb} Now: ${level}`));
  });

  it('says to a finger how else it stops the Rocket', () => {
    const g = withAugment(createGame(1), 'rocket', 3);
    const more = 'You can also hold below the rig to stop it.';
    expect(read(g).get('Rocket')).not.toContain(more);
    document.body.classList.add('touch');
    expect(read(g).get('Rocket')).toContain(more);
  });

  it.each([['the joypad', []], ['a finger', ['joypad-away']]] as const)('calls the button of Wrong way up the second one only next to the one of Short cut, for %s', (_, classes) => {
    document.body.classList.add('touch', ...classes);
    const g = withAugment(createGame(1), 'flip', 3);
    const buttons = (): readonly string[] => [...read(g).keys()].filter((key) => /round button/i.test(key));
    expect([buttons(), read(g).get('Round button')?.startsWith('Wrong way up.')]).toEqual([['Round button'], true]);
    withAugment(g, 'cut', 3);
    expect([buttons(), read(g).get('Round button')?.startsWith('Short cut.')]).toEqual([['Round button', 'Second round button'], true]);
  });

  it('names no augment before there is a run', () => {
    const words = [...read(null).entries()].flat().join();
    for (const id of AUGMENT_IDS) expect(words).not.toContain(rulesOf(id).name);
  });
});
