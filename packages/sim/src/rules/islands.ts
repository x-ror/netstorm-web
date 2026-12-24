/**
 * Islands as wholes: which cells make one, and how one becomes a side's.
 */
import { W, Terrain } from '../state.js';
import { onePiece } from '../spatial/footing.js';
import type { WorldView } from '../view.js';
import type { World } from '../world.js';

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** The cells of a player's home island, "the only island that will persist from battle to battle". */
export function homeIsland(world: WorldView, player: number): Set<number> {
  const first = world.players.get(player)?.home ?? null;
  return first === null ? new Set() : islandAt(world, first);
}

/** What tells where an island ends. */
type Ground = Pick<WorldView, 'at' | 'inside' | 'terrain' | 'links' | 'isles'>;

/** Whether a cell of island is of an islet, the ground a geyser or a unit in open sky stands on, and
 * not of an island of the map: its cells know the sides they join each other on. */
export function isIslet(world: Pick<Ground, 'terrain' | 'links'>, i: number): boolean {
  return world.terrain[i] === Terrain.Island && world.links[i] !== 0;
}

/** The cells of the island that a cell of it is on; not those of another island or an islet that
 * touches it. */
export function islandAt(world: Ground, first: number): Set<number> {
  const island = new Set([first]);
  const queue = [first];

  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const [x, y] = [next % W, Math.floor(next / W)];

    for (const [dx, dy] of STEPS) {
      const cell = world.at(x + dx, y + dy);

      if (
        world.inside(x + dx, y + dy)
        && !island.has(cell)
        && world.terrain[cell] === Terrain.Island
        && onePiece(world, next, cell)
      ) {
        island.add(cell);
        queue.push(cell);
      }
    }
  }

  return island;
}

/**
 * "Once you've attached to a Geyser you own its island, and can build bridge off of it." The
 * unowned islet at (x, y) is taken, and no other: islets that touch are each attached by a bridge
 * of their own.
 *
 * An island proper is not taken by a bridge. In the original the bridge hands over only a piece of
 * the type `island`, the 3x3 islet that comes with a geyser (FUN_00421e00), and an island is owned
 * by whoever has most Temples and Outposts on it (FUN_00462e40).
 */
export function claimIslet(world: World, player: number, x: number, y: number): void {
  const first = world.inside(x, y) ? world.at(x, y) : -1;

  if (first < 0 || !isIslet(world, first) || world.owner[first] !== 0) {
    return;
  }

  for (const cell of islandAt(world, first)) {
    world.owner[cell] = player;
  }
}
