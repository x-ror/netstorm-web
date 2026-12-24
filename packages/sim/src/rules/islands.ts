/**
 * Islands as wholes: which cells make one, and how one becomes a side's.
 */
import { W, Terrain, DIRS } from '../state.js';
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
type Ground = Pick<WorldView, 'at' | 'inside' | 'terrain' | 'isles'>;

/** Whether two cells of ground that touch are of one island. Two islands of the map stay two where
 * they meet; an islet grown between them is part of either. */
export function sameIsland(world: Pick<Ground, 'isles'>, a: number, b: number): boolean {
  return !world.isles[a] || !world.isles[b] || world.isles[a] === world.isles[b];
}

/** The cells of the island that a cell of it is on, with the islets that have grown on to it; not
 * those of another island of the map that touches it. */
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
        && sameIsland(world, first, cell)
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
 * unowned islet at (x, y) is taken. Geysers set side by side have islets that touch and so make one
 * stretch of ground; each of them is still attached by a bridge of its own (as the original plays,
 * by the author of this project): only the islet the bridge reaches is taken.
 *
 * An island proper is not taken by a bridge. In the original the bridge hands over only a piece of
 * the type `island`, the 3x3 islet that comes with a geyser (FUN_00421e00), and an island is owned
 * by whoever has most Temples and Outposts on it (FUN_00462e40).
 */
export function claimIsland(world: World, player: number, x: number, y: number): void {
  const region: number[] = [];
  const seen = new Set<number>();
  const queue: [number, number][] = [[x, y]];

  for (let head = 0; head < queue.length; head++) {
    const [cx, cy] = queue[head]!;
    const i = world.inside(cx, cy) ? world.at(cx, cy) : -1;

    if (i < 0 || seen.has(i) || world.terrain[i] !== Terrain.Island || world.owner[i] !== 0) {
      continue;
    }

    seen.add(i);
    region.push(i);

    for (const [dx, dy] of DIRS) {
      queue.push([cx + dx, cy + dy]);
    }
  }

  const reached = geyserIslets(world, region).filter(
    (g) => Math.abs(g.x - x) <= ISLET_REACH && Math.abs(g.y - y) <= ISLET_REACH,
  );

  for (const i of region) {
    const taken = reached.some(
      (g) =>
        Math.abs(g.x - (i % W)) <= ISLET_REACH && Math.abs(g.y - Math.floor(i / W)) <= ISLET_REACH,
    );

    if (taken) {
      world.owner[i] = player;
    }
  }
}

/** Cells from a geyser to the edge of its islet, which is GEYSER_ISLAND_SIZE across. */
const ISLET_REACH = 1;

/** The geysers whose islets make up the whole of the cells; none when some cell lies outside every
 * geyser's islet (the ground is an island of its own, with or without geysers on it). */
function geyserIslets(world: World, cells: number[]): { x: number; y: number }[] {
  const geysers: { x: number; y: number }[] = [];
  const inside = new Set(cells);

  for (const e of world.entities.values()) {
    if (e.kind === 'geyser' && inside.has(world.at(e.x, e.y))) {
      geysers.push({ x: e.x, y: e.y });
    }
  }

  const covered = cells.every((i) =>
    geysers.some(
      (g) =>
        Math.abs(g.x - (i % W)) <= ISLET_REACH && Math.abs(g.y - Math.floor(i / W)) <= ISLET_REACH,
    ),
  );
  return covered ? geysers : [];
}
