import { describe, expect, it } from 'vitest';
import { enterChamber, fights, FULL, SEEDS, simulate, simulateHiding, simulateRunning, STYLES } from './listenerPilot';

describe('a driver with a cheap way to beat the Listener', () => {
  it.each(['loopOut', 'loopIn', 'loopDown', 'loopUp', 'loopClock', 'loopReads'] as const)('who always does the same thing never wins: %s', (style) => {
    expect(fights(style, 4, 300, 10)).toMatchObject({ won: 0, lost: 10 });
  }, 30_000);

  it.each(['noise', 'follow', 'sides', 'columns', 'closing'] as const)('who reads all but one kind of sign mostly loses, so each of them counts: %s', (sign) => {
    const all = Array.from({ length: 10 }, (_, i) => simulate(enterChamber(i + 1, 4), { ...STYLES.careful, ignores: [sign] }, 300));
    expect(all.filter(({ won }) => won).length).toBeLessThanOrEqual(1);
  }, 30_000);

  it('who sits out each attack in the shaft never wins, also with the best parts', () => {
    for (const tier of [3, 4, 5]) {
      const all = Array.from({ length: 8 }, (_, i) => simulateHiding(enterChamber(i + 1, tier)));
      expect(all.filter(({ won }) => won), `tier ${tier}`).toEqual([]);
    }
  }, 30_000);

  it('who is slow and misses three signs in ten mostly loses, also with the best parts', () => {
    expect(fights('clumsy', 3).won).toBe(0);
    expect(fights('clumsy', 5).won).toBeLessThan(SEEDS * 0.5);
  }, 30_000);

  it('who is quick and brings four breaching charges as bait does not win in a minute', () => {
    expect(fights('bomber', 4).seconds).toBeGreaterThan(80);
  }, 30_000);

  // Each charge makes the next ones weaker. If they all did full damage, each of these tests would fail.
  describe('with ten breaching charges', () => {
    const meanLeft = (all: readonly { readonly left: number }[]): number => all.reduce((sum, { left }) => sum + left, 0) / all.length;

    it.each([3, 10])('and %d cans of weld foam, who drives to and fro in a tunnel without a stop and never looks at a sign, does not win', (foam) => {
      const all = Array.from({ length: 8 }, (_, i) => simulateRunning(enterChamber(i + 1, 4), foam));
      expect(all.filter(({ won }) => won)).toEqual([]);
      expect(meanLeft(all)).toBeGreaterThan(1 / 2);
    }, 30_000);

    it('and all the rest that fits into the bay, who stands still and only sets bait, does not even get half of its health', () => {
      const all = Array.from({ length: 8 }, (_, i) => simulate(enterChamber(i + 1, 4), { ...STYLES.careless, noise: 'bait', items: FULL }));
      expect(all.filter(({ won }) => won)).toEqual([]);
      expect(meanLeft(all)).toBeGreaterThan(1 / 2);
    }, 30_000);

    // With charges that all do full damage, they won 48 of 48 fights and 38 of 48. Now they win 14 and none, with 400 seconds for each fight.
    it.each([['misses one sign in ten', 'ordinary', 0.6], ['is slow and misses three signs in ten', 'clumsy', 0.1]] as const)('and all the rest that fits, who has a charge make each noise and %s, still often loses', (_, style, most) => {
      const all = Array.from({ length: 8 }, (__, i) => simulate(enterChamber(i + 1, 4), { ...STYLES[style], items: FULL }, 300));
      expect(all.filter(({ won }) => won).length).toBeLessThanOrEqual(8 * most);
    }, 30_000);
  });

  it.each([['only the ballast', {}], ['the items of practice', STYLES.hider.items], ['a full bay', FULL]] as const)('who hides under a roof in the bottom row and makes a noise there loses nearly always, with %s', (_, items) => {
    const all = Array.from({ length: SEEDS }, (__, i) => simulate(Object.assign(enterChamber(i + 1, 4), { bossesBeaten: 2 }), { ...STYLES.hider, items }, 200));
    expect(all.filter(({ won }) => won).length).toBeLessThanOrEqual(1);
    // It is no place to wait either.
    expect(all.filter(({ lost }) => lost).length).toBeGreaterThanOrEqual(SEEDS * 0.75);
  }, 60_000);

  it('who stands and drills loses, also with the best parts, and does not win behind the best shields', () => {
    for (const [tier, shield] of [[3, 3], [5, 4], [5, 5], [5, 6]] as const) for (let seed = 1; seed <= 8; seed++) {
      const g = enterChamber(seed, tier);
      g.upgrades.cooling = shield;
      const { won, lost } = simulate(g, STYLES.careless, 300);
      expect(won, `tier ${tier}, shield ${shield}`).toBe(false);
      if (shield < 5) expect(lost, `tier ${tier}, shield ${shield}`).toBe(true);
    }
  }, 30_000);

  it.each(['silent', 'noisy'] as const)('who is always %s hardly ever wins, also with the best parts', (style) => {
    // Over 96 fights, the noisy one won none, and 3 with the best parts.
    expect(fights(style, 4, 300, 24).won).toBeLessThanOrEqual(1);
    expect(fights(style, 5, 300, 24).won).toBeLessThanOrEqual(3);
  }, 60_000);
});
