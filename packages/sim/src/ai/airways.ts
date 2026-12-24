/**
 * Ways through the air for the computer's carriers: around the guns that shoot at what flies, as
 * far as the way round is worth it. A flyer goes in a straight line to where it is sent, so it is
 * sent from bend to bend of such a way. Invented, as our opponent is.
 */
import { CROSSBOW } from '../unit-types.js';
import { boxOf, inArc, inCircle, CLIMB_CELLS } from '../rules/reach.js';
import { H, W, type Building } from '../state.js';
import { airLine } from '../spatial/pathfinding.js';
import type { DeepReadonly, WorldView } from '../view.js';

type Cell = { x: number; y: number };

/** Cells a side of the widest carrier, the Air Ship; it lies up and to the left of its own cell. */
const SPAN = 4;
/** What a step costs, straight and aslant, in halves of a cell. */
const STRAIGHT = 2;
const ASLANT = 3;
/** The same steps in tenths of a cell, for the damage taken on them. */
const TENTHS = 10;
const TENTHS_ASLANT = 14;
/** Damage a second on a cell that lengthens the way by half a cell. */
const FIRE_UNIT = 6;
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
const AROUND_X = AROUND.map(([dx]) => dx);
const AROUND_Y = AROUND.map(([, dy]) => dy);

/** The best ways from everywhere to one cell. */
export interface AirWays {
  /** Damage a second the guns bring onto each cell. */
  grid: Int32Array;
  /** The next cell of the way from each; the target's own is itself. */
  next: Int32Array;
  /** The length of the way, in tenths of a cell. */
  length: Int32Array;
  /** Damage a second summed over the way, for each tenth of a cell. */
  fire: Int32Array;
}

/** Damage a second that hostile guns bring onto what flies over each cell. */
export function airThreat(
  world: WorldView,
  me: number,
  counted: (b: DeepReadonly<Building>) => boolean = () => true,
): Int32Array {
  const grid = new Int32Array(W * H);

  for (const b of world.entities.values()) {
    if (b.kind !== 'building' || !world.hostile(b.owner, me) || b.invisible > 0 || b.hp <= 0) {
      continue;
    }

    const def = world.def(b.type);
    const harm = def.airDamage || def.dps;

    if ((def.group !== 'archer' && def.group !== 'anti-air') || harm <= 0 || !counted(b)) {
      continue;
    }

    const range = def.airRange || def.range;
    const cx = b.x + (b.fx >> 1);
    const cy = b.y + (b.fy >> 1);

    // In the air a transport is found so many cells north of the one it is over.
    const south = Math.min(H - 1, cy + range + SPAN + CLIMB_CELLS);

    for (let y = Math.max(0, cy - range); y <= south; y++) {
      for (let x = Math.max(0, cx - range); x <= Math.min(W - 1, cx + range + SPAN); x++) {
        const mark = { x: x + 1 - SPAN, y: y + 1 - SPAN - CLIMB_CELLS, fx: SPAN, fy: SPAN };

        if (
          inCircle(def, b.x, b.y, range, boxOf(mark, 0))
          && (b.type !== CROSSBOW || inArc(def, b.x, b.y, b.facing, mark))
        ) {
          grid[y * W + x]! += harm;
        }
      }
    }
  }

  return grid;
}

/** The best ways to a cell, by Dijkstra's algorithm with a bucket for each cost. */
export function airWays(grid: Int32Array, to: Cell): AirWays {
  const cost = new Int32Array(W * H).fill(-1);
  const next = new Int32Array(W * H).fill(-1);
  const length = new Int32Array(W * H);
  const fire = new Int32Array(W * H);
  const start = to.y * W + to.x;
  const buckets: number[][] = [[start]];
  cost[start] = 0;
  next[start] = start;

  // Plain loops, as in `skyCosts`: this visits every cell of the map.
  for (let spent = 0; spent < buckets.length; spent++) {
    const bucket: number[] | undefined = buckets[spent];

    if (!bucket) {
      continue;
    }

    for (let k = 0; k < bucket.length; k++) {
      const i: number = bucket[k]!;

      if (cost[i] !== spent) {
        continue; // reached cheaper since
      }

      const x = i % W;
      const y = (i / W) | 0;

      for (let d = 0; d < AROUND.length; d++) {
        const dx = AROUND_X[d]!;
        const dy = AROUND_Y[d]!;
        const nx = x + dx;
        const ny = y + dy;
        const j = ny * W + nx;

        if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
          continue;
        }

        const aslant = dx !== 0 && dy !== 0;
        const fired = grid[j] === 0 ? 0 : Math.ceil(grid[j]! / FIRE_UNIT);
        const total: number = spent + (aslant ? ASLANT : STRAIGHT) + fired;

        if (cost[j] === -1 || total < cost[j]!) {
          const tenths = aslant ? TENTHS_ASLANT : TENTHS;
          cost[j] = total;
          next[j] = i;
          length[j] = length[i]! + tenths;
          fire[j] = fire[i]! + grid[j]! * tenths;
          (buckets[total] ??= []).push(j);
        }
      }
    }

    buckets[spent] = []; // let the cells go
  }

  return { grid, next, length, fire };
}

/** Seconds a flyer of this speed takes along the way from a cell, and the damage it takes on it. */
export function airTrip(ways: AirWays, from: Cell, speed: number): { time: number; harm: number } {
  const i = from.y * W + from.x;
  return { time: ways.length[i]! / TENTHS / speed, harm: ways.fire[i]! / TENTHS / speed };
}

/** The farthest cell of the way from a cell that a straight flight to is no worse than the way. */
export function airLeg({ grid, next, fire }: AirWays, from: Cell): Cell {
  const start = from.y * W + from.x;
  let best = next[start]!;

  for (let i = best, last = start; i !== last; last = i, i = next[i]!) {
    const x = i % W;
    const y = (i / W) | 0;
    let harm = 0;
    let px = from.x;
    let py = from.y;

    for (const [cx, cy] of airLine(from.x, from.y, x, y)) {
      harm += grid[cy * W + cx]! * (cx !== px && cy !== py ? TENTHS_ASLANT : TENTHS);
      px = cx;
      py = cy;
    }

    // The way counts the cell it leaves from, the flight the one it comes to.
    if (harm - grid[i]! * TENTHS_ASLANT <= fire[start]! - fire[i]!) {
      best = i;
    }
  }

  return { x: best % W, y: (best / W) | 0 };
}
