/** What a walker can stand on, and which sides the ground of a cell joins on: asked cell by cell by the
 * rules, and by the pathfinder for thousands of cells at a time. */
import { ALTAR } from '../unit-types.js';
import { LINK_ALL, Terrain, W, isGround, oppositeDir, type Building } from '../state.js';
import type { DeepReadonly, WorldView } from '../view.js';

/** Sides a ground cell joins bridge on: every side for island, and for bridge laid without a piece. */
export function linksAt(world: Pick<WorldView, 'terrain' | 'links'>, i: number): number {
  return world.terrain[i] === Terrain.Island ? LINK_ALL : world.links[i] || LINK_ALL;
}

type Ground = Pick<WorldView, 'terrain' | 'links' | 'isles'>;

/**
 * Whether two neighbouring cells of island, side by side or cornerwise, are of one island or of one
 * islet. Two islands of the map stay two where they meet, though one walks from either to the other;
 * an islet beside an island is neither.
 */
export function onePiece(world: Pick<Ground, 'links' | 'isles'>, a: number, b: number): boolean {
  return world.isles[a] === world.isles[b] && open(world, a, b);
}

/**
 * Whether two neighbouring cells of island are open to each other. "Islands connect only to bridges,
 * not to each other" (island.type): so says the original of the islet that a geyser or a unit in
 * open sky stands on. Its outermost cells are closed on the outer side (`addIslet` in world.ts), as
 * by the letters the original gives them (`noisland.type`, FUN_0044c810), and ground that touches
 * it is no way on to it. The ground of the islands of the map is open wherever it meets.
 */
function open(world: Pick<Ground, 'links'>, a: number, b: number): boolean {
  const dx = (b % W) - (a % W);
  const dy = Math.floor(b / W) - Math.floor(a / W);
  const way = sidesToward(dx, dy);
  const back = sidesToward(-dx, -dy);
  return (
    ((world.links[a] || LINK_ALL) & way) === way && ((world.links[b] || LINK_ALL) & back) === back
  );
}

const [NORTH, EAST, SOUTH, WEST] = [1, 1 << 1, 1 << 2, 1 << 3] as const;

/** The sides, bits as in DIRS, that a step leads over: two for a step cornerwise. Asked for every
 * two cells a search goes over, so it makes no array. */
export function sidesToward(dx: number, dy: number): number {
  const across = dx > 0 ? EAST : WEST;
  const along = dy > 0 ? SOUTH : NORTH;
  return (dx === 0 ? 0 : across) | (dy === 0 ? 0 : along);
}

/** Whether ground carries on from the cell `a` into `b`, its neighbour on the side `dir`: across
 * island but for the closed sides of an islet, and between bridge and what it meets by the sides
 * its cells join on. Any side of an island cell takes bridge. */
export function carriesOn(world: Ground, a: number, b: number, dir: number): boolean {
  if (world.terrain[a] === Terrain.Island && world.terrain[b] === Terrain.Island) {
    return open(world, a, b);
  }

  return (
    isGround(world.terrain[a])
    && isGround(world.terrain[b])
    && (linksAt(world, a) & (1 << dir)) !== 0
    && (linksAt(world, b) & (1 << oppositeDir(dir))) !== 0
  );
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
