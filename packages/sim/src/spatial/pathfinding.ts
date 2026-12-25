import type { WayTo, WorldView } from '../view.js';
import { W, H, DIRS, Terrain, LINK_ALL, isGround, oppositeDir } from '../state.js';
import { standable } from './footing.js';

const AROUND: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
];

/** The way of an air unit: a straight line over any cell to the nearest cell that meets `goal`,
 * whether bridge joins it or not. */
export function airPath(
  sx: number,
  sy: number,
  goal: (c: [number, number]) => boolean,
): [number, number][] | null {
  // ponytail: a fresh breadth-first search over the open map for each order only to find the
  // nearest goal cell; skip it for a known goal cell if air transports get many.
  const prev = new Int32Array(W * H).fill(-1);
  const start = sy * W + sx;
  const queue = [start];
  prev[start] = start;

  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    const x = i % W;
    const y = (i / W) | 0;

    if (goal([x, y])) {
      return airLine(sx, sy, x, y);
    }

    for (const [dx, dy] of AROUND) {
      const nx = x + dx;
      const ny = y + dy;
      const j = ny * W + nx;

      if (nx >= 0 && ny >= 0 && nx < W && ny < H && prev[j] === -1) {
        prev[j] = i;
        queue.push(j);
      }
    }
  }

  return null;
}

/** Cells of the straight line from one cell to another, without the first: Bresenham's line, so
 * each step goes to one of the eight cells around. */
export function airLine(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = Math.sign(x1 - x0);
  const sy = Math.sign(y1 - y0);
  let error = dx + dy;
  let x = x0;
  let y = y0;

  while (x !== x1 || y !== y1) {
    const twice = 2 * error;

    if (twice >= dy) {
      error += dy;
      x += sx;
    }

    if (twice <= dx) {
      error += dx;
      y += sy;
    }

    out.push([x, y]);
  }

  return out;
}

/** `goal` of a search that is to go everywhere. */
const NOWHERE = -1;
/** DIRS taken apart, for the innermost loop of the game. */
const SIDES = DIRS.length;
const EAST = DIRS.map(([dx]) => dx);
const SOUTH = DIRS.map(([, dy]) => dy);
const OPPOSITE = DIRS.map((_, dir) => oppositeDir(dir));

export class Pathfinder {
  private readonly pathPrevious = new Int32Array(W * H);
  private readonly pathVisited = new Uint32Array(W * H);
  /** The cells in the order they were come to, and the place of each in it. */
  private readonly pathQueue = new Int32Array(W * H);
  private readonly pathRank = new Int32Array(W * H);
  private pathSearch = 0;

  find(
    world: WorldView,
    p: number,
    sx: number,
    sy: number,
    goal: (c: [number, number]) => boolean,
    avoidOccupied = false,
  ): [number, number][] | null {
    if (!world.inside(sx, sy)) {
      return null;
    }

    const end = this.search(world, world.at(sx, sy), goal, avoidOccupied);
    return end === NOWHERE ? null : this.wayTo(end);
  }

  /** Search all that can be walked to from a cell: the answer gives the way to the nearest of some
   * cells, the one `find` would give, and throws once another search has taken the scratch over. */
  flood(world: WorldView, p: number, sx: number, sy: number): WayTo {
    if (!world.inside(sx, sy)) {
      return () => null;
    }

    this.search(world, world.at(sx, sy), null, false);
    const epoch = this.pathSearch;

    return (cells) => {
      if (this.pathSearch !== epoch) {
        throw new Error('The flood is gone: another way has been searched for since');
      }

      let end = NOWHERE;

      for (const [x, y] of cells) {
        const i = world.at(x, y);

        if (
          world.inside(x, y)
          && this.pathVisited[i] === epoch
          && (end === NOWHERE || this.pathRank[i]! < this.pathRank[end]!)
        ) {
          end = i;
        }
      }

      return end === NOWHERE ? null : this.wayTo(end);
    };
  }

  /** The steps from the start of the last search to a cell it has come to. */
  private wayTo(end: number): [number, number][] {
    const out: [number, number][] = [];

    for (let cell = end; this.pathPrevious[cell] !== cell; cell = this.pathPrevious[cell]!) {
      out.push([cell % W, (cell / W) | 0]);
    }

    return out.reverse();
  }

  /**
   * Breadth first from a cell to the nearest one that meets `goal`, or everywhere with none. It
   * reads the grids itself rather than through `walkable` and `joined`, which say the same of one
   * cell: a search over a big island asks tens of thousands of times.
   */
  private search(
    world: WorldView,
    start: number,
    goal: ((c: [number, number]) => boolean) | null,
    avoidOccupied: boolean,
  ): number {
    // Epoch markers avoid clearing 65,536 cells for each search. No scratch allocations.
    this.pathSearch = (this.pathSearch + 1) >>> 0;

    if (this.pathSearch === 0) {
      this.pathVisited.fill(0);
      this.pathSearch = 1;
    }

    const epoch = this.pathSearch;
    const prev = this.pathPrevious;
    const visited = this.pathVisited;
    const q = this.pathQueue;
    const rank = this.pathRank;
    const { terrain, links, isles, occupant } = world;
    const grounded = isGround(terrain[start]);
    let tail = 0;

    const visit = (cell: number, from: number) => {
      visited[cell] = epoch;
      prev[cell] = from;
      rank[cell] = tail;
      q[tail++] = cell;
    };
    // What has been come to is known to be open, but for the start: the walker may stand in his own way.
    const open = (cell: number, x: number, y: number) =>
      (visited[cell] === epoch && cell !== start)
      || ((occupant[cell] === 0 ? isGround(terrain[cell]) : standable(world, cell, x, y))
        && !(avoidOccupied && world.takenBy(x, y)));
    // The sides a cell joins on: those it was given, but that an island takes bridge on any.
    const linked = (cell: number, bridged: boolean) =>
      bridged && terrain[cell] === Terrain.Island ? LINK_ALL : links[cell] || LINK_ALL;

    visit(start, start);

    for (let head = 0; head < tail; head++) {
      const i = q[head]!;
      const x = i % W;
      const y = (i / W) | 0;

      if (goal?.([x, y])) {
        return i;
      }

      // Nobody steps off what is no ground.
      if (i === start && !grounded) {
        continue;
      }

      const island = terrain[i] === Terrain.Island;
      let straight = 0; // sides a straight step can be taken on, as bits by direction

      for (let dir = 0; dir < SIDES; dir++) {
        const nx = x + EAST[dir]!;
        const ny = y + SOUTH[dir]!;

        if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
          continue;
        }

        const j = ny * W + nx;
        const bridged = !island || terrain[j] !== Terrain.Island;

        // A step needs ground to stand on and a join between the two cells: the islet of a geyser
        // or a unit is not joined to an island that only touches it, nor are two islands (footing.ts).
        if (
          (!bridged && isles[i] !== isles[j])
          || (linked(i, bridged) & (1 << dir)) === 0
          || (linked(j, bridged) & (1 << OPPOSITE[dir]!)) === 0
          || !open(j, nx, ny)
        ) {
          continue;
        }

        straight |= 1 << dir;

        if (visited[j] !== epoch) {
          visit(j, i);
        }
      }

      // Diagonal steps, as in the original: only across the ground of an island (the frames of bridge
      // and of an islet have no diagonal joins), and only where both straight steps beside the
      // diagonal can be taken.
      if (!island || links[i] !== 0) {
        continue;
      }

      for (let dir = 0; dir < SIDES; dir++) {
        const next = (dir + 1) % SIDES;
        const both = (1 << dir) | (1 << next);

        if ((straight & both) !== both) {
          continue;
        }

        // Both straight steps stay on the map, so the diagonal does.
        const nx = x + EAST[dir]! + EAST[next]!;
        const ny = y + SOUTH[dir]! + SOUTH[next]!;
        const j = ny * W + nx;

        const ground = terrain[j] === Terrain.Island && links[j] === 0 && isles[j] === isles[i];

        if (ground && visited[j] !== epoch && open(j, nx, ny)) {
          visit(j, i);
        }
      }
    }

    return NOWHERE;
  }
}
