/** An empty world to shoot in, and how its guns are aimed and waited for. */
import { World, TPS, type Flyer } from '../src/index.js';
import { SUN_CANNON_RAISED } from '../src/rules/guns.js';
import { shotInterval } from '../src/rules/combat.js';
import { defs } from './data.js';

/** A Sun Cannon with its barrel already raised to its facing, as the tests before its turning
 * expect: it fires at once. */
export function aimed<T extends { type: string; facing: number; barrel: number }>(b: T): T {
  b.barrel = SUN_CANNON_RAISED[b.facing]!;
  return b;
}

export const mk = () => new World(defs, 42);

export const seconds = (id: string) => shotInterval(defs.get(id)!) / TPS;

/** Step until the missiles already in the air have landed. */
export const land = (world: World) => {
  const last = Math.max(world.tick, ...world.shots.map((shot) => shot.land));

  while (world.tick < last) {
    world.step();
  }
};

export const flyerOf = (world: World, base: { id: number }) =>
  [...world.entities.values()].find((e): e is Flyer => e.kind === 'flyer' && e.home === base.id);

export const run = (world: World, secondsToRun: number) => {
  for (let i = 0; i < secondsToRun * TPS; i++) {
    world.step();
  }
};
