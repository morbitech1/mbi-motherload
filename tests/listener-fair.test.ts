import { describe, expect, it } from 'vitest';
import { isInGround } from '../src/sim/rig';
import { listenerBody } from '../src/sim/listener';
import { listenerOf } from './helpers';
import { enterChamber, fights, hasWayOut, SEEDS, simulate, STYLES, type Style } from './listenerPilot';

// These fights take most of the time of all tests about the Listener, so they have two files that can run next to each other.
describe('a driver who fights the Listener', () => {
  it('who reads the signs and needs 0.3 seconds to react wins about half of the fights with good parts, in about two minutes', () => {
    // Over 96 fights, they won 57, and from 10 to 18 in each 24 of those.
    const { won, seconds } = fights('steady', 4, 300, 24);
    expect(won).toBeGreaterThanOrEqual(6);
    expect(won).toBeLessThanOrEqual(20);
    expect(seconds).toBeGreaterThan(60);
    expect(seconds).toBeLessThan(170);
  }, 30_000);

  it('who is quick and reads the signs has a chance with middling parts, and nearly always wins with the best', () => {
    const { won } = fights('careful', 3);
    expect(won).toBeGreaterThan(0);
    expect(won).toBeLessThan(SEEDS * 0.75);
    expect(fights('careful', 5).won).toBeGreaterThanOrEqual(SEEDS * 0.9);
  }, 30_000);

  it('who trusts the red arrow is hit much less, and sometimes not at all, as one of the achievements asks', () => {
    expect(fights('sharp', 4).won).toBeGreaterThanOrEqual(SEEDS * 0.65);
    const [arrow, signs] = [fights('sharp', 5), fights('careful', 5)];
    expect(arrow.won).toBeGreaterThanOrEqual(SEEDS * 0.9);
    expect(arrow.hits).toBeLessThan(signs.hits * 0.6);
    expect(arrow.clean).toBeGreaterThan(0);
  }, 30_000);

  it('who takes longer to react and misses one sign in ten mostly loses, but has a real chance with some foam and a few charges for its throat', () => {
    const [items, none] = [fights('ordinaryItems', 4), fights('ordinary', 4)];
    // Over 96 fights, they won 62 with those and 4 without. The foam alone is worth less than half of that.
    expect(items.won).toBeGreaterThanOrEqual(SEEDS / 3);
    expect(none.won).toBeLessThanOrEqual(SEEDS * 0.25);
  }, 60_000);

  it.each([
    ['believes the false signs', {}], ['follows the red arrow', { arrow: true }], ['waits for the real sign', { ignores: ['lies'] }],
  ] as const satisfies readonly (readonly [string, Partial<Style>])[])('who %s always has a way out of the real sign after a false one, and nearly always out of the others', (_, how) => {
    const all: Record<'after a lie' | 'other', boolean[]> = { 'after a lie': [], other: [] };
    for (let seed = 1; seed <= 5; seed++) {
      const g = enterChamber(seed, 4);
      const l = listenerOf(g);
      // From here on, it lies.
      l.hp *= 0.49;
      let last = l.act;
      simulate(g, { ...STYLES.careful, ...how }, 60, (held) => {
        if (l.act !== last && l.act.kind === 'rise') all[last.kind === 'feint' ? 'after a lie' : 'other'].push(hasWayOut(g, held));
        last = l.act;
      });
    }
    expect(all['after a lie'].length).toBeGreaterThan(12);
    expect(all['after a lie']).not.toContain(false);
    expect(all.other.filter((isOut) => !isOut).length).toBeLessThanOrEqual(all.other.length * 0.04);
  }, 60_000);

  it('who reads the signs and has the items of practice wins more often, but the charges do not make the fight much shorter', () => {
    const [items, none] = [fights('baiter', 4, 300, 24), fights('steady', 4, 300, 24)];
    expect(items.won).toBeGreaterThanOrEqual(none.won);
    expect(items.seconds).toBeGreaterThan(none.seconds * 0.75);
  }, 60_000);

  describe('who meets it again with Short cut', () => {
    it('wins no more often by pressing that key at every sign', () => {
      expect(fights('steady', 4, 300, 24, 'signs').won).toBeLessThanOrEqual(fights('steady', 4, 300, 24).won);
    }, 60_000);

    it('is hit less by using it only where it helps, but can still lose', () => {
      const [cuts, none] = [fights('steady', 4, 300, 24, 'helps'), fights('steady', 4, 300, 24)];
      expect(cuts.hits).toBeLessThan(none.hits);
      expect(cuts.won).toBeGreaterThanOrEqual(none.won);
      expect(cuts.won).toBeLessThanOrEqual(21);
    }, 60_000);

    it.each(['loopOut', 'loopClock', 'careless', 'hider'] as const)('does not win with that key alone: %s', (style) => {
      expect(fights(style, 4, 300, 8, 'signs')).toMatchObject({ won: 0, lost: 8 });
    }, 30_000);

    it.each(['signs', 'helps'] as const)('never ends up inside the ground or the neck: %s', (cuts) => {
      let shots = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const g = enterChamber(seed, 4);
        const { rig } = g;
        const isInNeck = (): boolean => listenerBody(listenerOf(g)).some(({ left, right, top, bottom }) =>
          rig.x > left && rig.x < right && rig.y > top && rig.y < bottom);
        let wasShooting = false;
        simulate(g, { ...STYLES.careful, cuts }, 120, () => {
          const isShooting = rig.action.kind === 'charging';
          if (wasShooting && !isShooting) {
            shots++;
            expect([isInGround(g, rig.x, rig.y), listenerOf(g).act.kind === 'gape' && isInNeck()], `seed ${seed}`).toEqual([false, false]);
          }
          wasShooting = isShooting;
        });
      }
      expect(shots).toBeGreaterThan(20);
    }, 30_000);
  });
});
