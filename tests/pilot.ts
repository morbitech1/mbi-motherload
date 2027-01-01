import { step } from '../src/sim/game';
import { NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { isDiggable, tileOf } from '../src/sim/tiles';
import { getCell, openWay } from '../src/sim/world';
import type { Rng } from '../src/util';
import { DT } from './helpers';

export type Pilot = (g: Game) => Partial<Controls>;

/** Lets a pilot steer until the condition holds, or until the run ends. */
export function steer(g: Game, pilot: Pilot, until: (seconds: number) => boolean): void {
  for (let t = 0; g.status.kind === 'active' && !until(t); t += DT) step(g, { ...NO_INPUT, ...pilot(g) }, DT);
}

/** Digs a winding way through a real world: to the ore next to the rig, and otherwise down or aside by chance. */
export function digAbout(rng: Rng): Pilot {
  let controls: Partial<Controls> = {};
  let target = { x: -1, y: -1 };
  let tries = 0;
  return (g) => {
    const { rig, world } = g;
    if (rig.action.kind === 'digging') return controls;
    if (!rig.grounded) return {};
    const x = Math.floor(rig.x);
    const y = Math.floor(rig.y);
    tries -= 1;
    if (tries > 0 && (x !== target.x || y !== target.y)) return controls;
    const canGo = (dx: number, dy: number): boolean => {
      const tile = tileOf(getCell(world, x + dx, y + dy));
      return tile.kind === 'empty' || isDiggable(tile, g.upgrades.drill);
    };
    const sides = [-1, 1].filter((side) => canGo(side, 0));
    const ore = sides.find((side) => tileOf(getCell(world, x + side, y)).kind === 'ore');
    const down = canGo(0, 1) && rng() < 0.5;
    const side = ore ?? (down ? undefined : sides[Math.floor(rng() * sides.length)]);
    controls = side === undefined ? { down: true } : side < 0 ? { left: true } : { right: true };
    target = side === undefined ? { x, y: y + 1 } : { x: x + side, y };
    tries = 4 / DT;
    return controls;
  };
}

/** Follows the open way to the surface or to another exit like a careful player: up in the middle of a shaft, and along the floor. */
export function flyHome(g: Game, isExit: (x: number, y: number) => boolean = () => false): void {
  steer(g, () => ({}), () => g.rig.action.kind !== 'digging');
  const wayFromHere = (): ReturnType<typeof openWay> => openWay(g.world, Math.floor(g.rig.x), Math.floor(g.rig.y), isExit);
  let way = wayFromHere();
  let next = 0;
  let slowly = 0;
  steer(g, ({ rig }) => {
    slowly += DT;
    if (slowly > 6) { way = wayFromHere(); next = 0; slowly = 0; }
    const [x, y] = way?.[next] ?? way?.at(-1) ?? [0, 0];
    const dx = x + 0.5 - rig.x;
    const dy = y + 0.6 - rig.y;
    if (way && next < way.length && Math.abs(dx) < 0.3 && Math.abs(dy) < 0.45) { next += 1; slowly = 0; }
    const up = dy < -0.4 ? Math.abs(dx) < 0.12 || !rig.grounded : !rig.grounded && dy < -0.02;
    return { left: dx < -0.08, right: dx > 0.08, up };
  }, (t) => g.rig.y <= 0 || isExit(Math.floor(g.rig.x), Math.floor(g.rig.y)) || t > 400);
}
