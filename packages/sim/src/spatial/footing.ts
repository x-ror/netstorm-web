/** What a walker can stand on, and which sides the ground of a cell joins on: asked cell by cell by the
 * rules, and by the pathfinder for thousands of cells at a time. */
import { ALTAR } from '../unit-types.js';
import { LINK_ALL, Terrain, isGround, type Building } from '../state.js';
import type { DeepReadonly, WorldView } from '../view.js';

/** Sides a ground cell joins on: every side for island, and for bridge laid without a piece. */
export function linksAt(world: Pick<WorldView, 'terrain' | 'links'>, i: number): number {
  return world.terrain[i] === Terrain.Island ? LINK_ALL : world.links[i] || LINK_ALL;
}

/** Whether the cell `i` of the map, at (x, y), is ground that no building keeps walkers off. */
export function standable(
  world: Pick<WorldView, 'terrain' | 'occupant' | 'entities'>,
  i: number,
  x: number,
  y: number,
): boolean {
  if (!isGround(world.terrain[i])) {
    return false;
  }

  const id = world.occupant[i];
  const on = id ? world.entities.get(id) : undefined;
  return on?.kind !== 'building' || !solid(on, x, y);
}

/** Whether a building stops walkers on (x, y): inside the rim of its footprint, not on its outermost
 * cells. An Altar is open from the middle of its far side to its centre, where a captive is brought
 * (FUN_004de500). */
function solid(b: DeepReadonly<Building>, x: number, y: number): boolean {
  const inside = x > b.x && y > b.y && x < b.x + b.fx - 1 && y < b.y + b.fy - 1;
  return inside && !(b.type === ALTAR && x === b.x + (b.fx >> 1) && y <= b.y + (b.fy >> 1));
}
