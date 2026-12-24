/**
 * The sky a bridge would cross: how many cells of it lie between the computer's ground and a target,
 * and the ends of its ground nearest that target.
 */
import { joins } from '../../rules/bridges.js';
import { W, DIRS, Terrain, H } from '../../state.js';
import type { WorldView } from '../../view.js';
import { skyCosts } from '../threat.js';
import { scratch, farRect } from './ground.js';
import {
  SEARCH_RADIUS,
  type Move,
  type Bounds,
  type Target,
  type Head,
  type Mark,
} from './move.js';
import { GEYSER_REACH } from './targets.js';

const ENEMY_REACH = 6;
const MAX_REACH = 32;

/**
 * The cost of bridging out from own ground to every sky cell: seeded with the sky beside own
 * walkable ground on a side it joins on, then the same walk as skyField. The grid is scratch,
 * valid until the next call.
 */
export function reachField(
  world: WorldView,
  move: Move,
  reached: Uint8Array,
  bounds: Bounds,
): Int32Array {
  const field = scratch.reach.fill(-1);
  const queue = scratch.queue;
  let tail = 0;

  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      if (world.owner[y * W + x] !== move.me || reached[y * W + x] !== 1) {
        continue;
      }

      for (const [dir, [dx, dy]] of DIRS.entries()) {
        const nx = x + dx;
        const ny = y + dy;

        if (
          world.inside(nx, ny)
          && world.terrain[world.at(nx, ny)] === Terrain.Sky
          && field[world.at(nx, ny)] === -1
          && joins(world, world.at(x, y), dir)
        ) {
          field[world.at(nx, ny)] = 0;
          queue[tail++] = world.at(nx, ny);
        }
      }
    }
  }

  skyCosts(world, field, queue, tail, move.threat, move.weight);
  return field;
}

/**
 * The cells of the largest stretch of sky, which is the sky a bridge can cross: 1 where a cell is
 * in it. Found once per state of the terrain and kept.
 */
export function openSky(world: WorldView): Uint8Array {
  if (scratch.openRevision === world.terrainRevision) {
    return scratch.open;
  }

  const seen = scratch.open.fill(0);
  const queue = scratch.queue;
  let largest = 0;
  let largestStart = -1;
  /** Flood the stretch of sky from `start`, marking its cells `mark` where they are `was`. */
  const flood = (start: number, was: number, mark: number): number => {
    let tail = 0;
    queue[tail++] = start;
    seen[start] = mark;

    for (let head = 0; head < tail; head++) {
      const i = queue[head]!;
      const x = i % W;
      const y = (i / W) | 0;

      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        const j = ny * W + nx;

        if (
          nx >= 0
          && ny >= 0
          && nx < W
          && ny < H
          && world.terrain[j] === Terrain.Sky
          && seen[j] === was
        ) {
          seen[j] = mark;
          queue[tail++] = j;
        }
      }
    }

    return tail;
  };

  for (let start = 0; start < W * H; start++) {
    if (world.terrain[start] === Terrain.Sky && seen[start] === 0) {
      const size = flood(start, 0, 2);

      if (size > largest) {
        largest = size;
        largestStart = start;
      }
    }
  }

  if (largestStart >= 0) {
    flood(largestStart, 2, 1);
  }

  for (let i = 0; i < W * H; i++) {
    if (seen[i] === 2) {
      seen[i] = 0;
    }
  }

  scratch.openRevision = world.terrainRevision;
  return seen;
}

/**
 * The cost of bridging through open sky from each cell to the target's surroundings: the cells
 * within `radius` of the target (Chebyshev). Bridge can only be laid in the sky, so this is the
 * bridge still needed from there, going around islands rather than straight at the target, and
 * around the enemy's fire when the level weighs it (ai/threat.ts). -1 where the target cannot be
 * reached through the sky, and on every cell that is not sky. The grid is scratch, valid until
 * the next call.
 */
export function skyField(world: WorldView, move: Move, target: Target): Int32Array {
  const field = scratch.field.fill(-1);
  const queue = scratch.queue;
  let tail = 0;

  // A target deep inside an island (a Temple's centre) has no sky that close: widen the ring until
  // there is some, so the bridge still heads for the island's nearest shore.
  // Only the open sky counts: an island may hold a pond of sky within it, nearer the target than
  // its shore, and a bridge from that pond leads nowhere.
  const open = openSky(world);
  const reach = target.enemy ? ENEMY_REACH : GEYSER_REACH;

  // Any sky counts for one cut off, also a stretch the bridges round it have shut in: he is
  // reached through the very sky that lies between him and them.
  if (target.cutOff) {
    tail = seedAbout(world, move.me, target, field, queue);
  }

  for (let radius = target.exact ? 0 : reach; tail === 0 && radius <= MAX_REACH; radius++) {
    for (let y = target.y - radius; y <= target.y + radius; y++) {
      for (let x = target.x - radius; x <= target.x + radius; x++) {
        if (world.inside(x, y) && field[world.at(x, y)] === -1 && open[world.at(x, y)] === 1) {
          field[world.at(x, y)] = 0;
          queue[tail++] = world.at(x, y);
        }
      }
    }
  }

  skyCosts(world, field, queue, tail, move.threat, move.weight);
  return field;
}

/**
 * Seed a bridge field with the sky beside all the ground that can be walked to from a point, on
 * the sides it joins on: a bridge that meets any of it leads to the point. A point with no ground
 * under it is a cell of sky the bridge is to cover. Returns how many cells it queued.
 */
function seedAbout(
  world: WorldView,
  me: number,
  at: { x: number; y: number },
  field: Int32Array,
  queue: Int32Array,
): number {
  const start = world.at(at.x, at.y);
  let tail = 0;

  if (world.terrain[start] === Terrain.Sky) {
    field[start] = 0;
    queue[tail++] = start;
    return tail;
  }

  for (const i of groundAbout(world, me, at)) {
    const x = i % W;
    const y = (i / W) | 0;

    for (const [dir, [dx, dy]] of DIRS.entries()) {
      const j = world.inside(x + dx, y + dy) ? world.at(x + dx, y + dy) : -1;
      const sky = j >= 0 && world.terrain[j] === Terrain.Sky;

      if (sky && field[j] === -1 && joins(world, i, dir)) {
        field[j] = 0;
        queue[tail++] = j;
      }
    }
  }

  return tail;
}

/** The cells that can be walked to from a point, itself included. */
function groundAbout(world: WorldView, me: number, at: { x: number; y: number }): number[] {
  const start = world.at(at.x, at.y);
  const seen = new Set([start]);
  const cells = [start];

  for (let head = 0; head < cells.length; head++) {
    const x = cells[head]! % W;
    const y = (cells[head]! / W) | 0;

    for (const [dir, [dx, dy]] of DIRS.entries()) {
      const next = world.walkable(me, x + dx, y + dy) && world.joined(x, y, dir);

      if (next && !seen.has(world.at(x + dx, y + dy))) {
        seen.add(world.at(x + dx, y + dy));
        cells.push(world.at(x + dx, y + dy));
      }
    }
  }

  return cells;
}

/** The own ground cells the bridge can grow from, each with the bridge it still needs: ground a
 * transport can walk to that borders the sky on a side it joins on. */
/** How many heads a move tries, the nearest to the target first (invented). */
const HEADS = 8;
/** Bridge still needed at which a bridge counts as arrived: then no other head grows toward the
 * same target, so the sky about it stays free for the guns. Farther off, a boxed-in nearest head
 * lets the bridge go on from another. */
export const ARRIVED = 1;

export function bridgeHeads(
  world: WorldView,
  me: number,
  field: Int32Array,
  bounds: Bounds,
  reached: Uint8Array,
  order: 'nearest' | 'farthest' = 'nearest',
): Head[] {
  const all: Head[] = [];

  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      // Only ground a transport can walk to from the Temple: a bridge carried on from behind a
      // unit's islet, or from a stretch that is not joined to the rest, could not be used.
      if (world.owner[y * W + x] !== me || reached[y * W + x] !== 1) {
        continue;
      }

      // Bridge goes on only from a side the cell joins on: any side of island ground, the open
      // ends of a bridge cell.
      for (const [dir, [dx, dy]] of DIRS.entries()) {
        const step =
          world.inside(x + dx, y + dy) && joins(world, world.at(x, y), dir)
            ? field[world.at(x + dx, y + dy)]!
            : -1;

        if (step >= 0) {
          all.push({ x, y, need: step + 1 });
        }
      }
    }
  }

  // Nearest first (or farthest, for a piece to be rid of), and no two within reach of the same
  // search for a piece.
  const sign = order === 'nearest' ? 1 : -1;
  all.sort((a, b) => sign * (a.need - b.need) || a.y - b.y || a.x - b.x);
  const heads: Head[] = [];

  for (const head of all) {
    if (heads.length === HEADS) {
      break;
    }

    if (
      heads.every(
        (kept) => Math.max(Math.abs(kept.x - head.x), Math.abs(kept.y - head.y)) > SEARCH_RADIUS,
      )
    ) {
      heads.push(head);
    }
  }

  return heads;
}

/**
 * Own ground to lay guns from, nearest the marks first: cells a transport can reach with sky on a
 * side they join on, the nearest to any mark, no two within reach of the same search for a site.
 * Like bridgeHeads, but by distance to the marks rather than by the way to the target.
 */
export function headsNear(
  world: WorldView,
  me: number,
  bounds: Bounds,
  reached: Uint8Array,
  marks: readonly Mark[],
): Head[] {
  const all: Head[] = [];

  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      const i = y * W + x;

      if (world.owner[i] !== me || reached[i] !== 1) {
        continue;
      }

      const shore = DIRS.some(
        ([dx, dy], dir) =>
          world.inside(x + dx, y + dy)
          && world.terrain[world.at(x + dx, y + dy)] === Terrain.Sky
          && joins(world, i, dir),
      );

      if (shore) {
        const need = marks.reduce(
          (least, mark) => Math.min(least, farRect({ x, y }, mark)),
          Infinity,
        );
        all.push({ x, y, need });
      }
    }
  }

  all.sort((a, b) => a.need - b.need || a.y - b.y || a.x - b.x);
  const heads: Head[] = [];

  for (const head of all) {
    if (heads.length === HEADS) {
      break;
    }

    if (
      heads.every(
        (kept) => Math.max(Math.abs(kept.x - head.x), Math.abs(kept.y - head.y)) > SEARCH_RADIUS,
      )
    ) {
      heads.push(head);
    }
  }

  return heads;
}
