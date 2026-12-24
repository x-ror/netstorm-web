/**
 * Where the enemy's guns reach, for the computer opponent: a grid of the damage per second that
 * hostile shooters can bring onto each cell, for a transport or a Priest who stands there, as
 * rules/reach.ts measures it. Archers cover a circle around their middle; the Crossbow only its
 * 30° arc; cannons a line of cells, and the Sun Cannon, which turns, all four. Guns that hit only
 * the air (the Vander Tower) and barriers add nothing to the ground. Invisible guns are not seen.
 *
 * On top of it, the path a bridge should take through the sky: a shortest path where each cell
 * costs one plus a share of the threat on it, so a bridge goes around the fire when the detour is
 * worth it.
 */
import { SUN_CANNON, CROSSBOW, VANDER_TOWER } from '../unit-types.js';
import type { UnitDef } from '../defs.js';
import { boxOf, fireLine, inArc, inCircle, inLine } from '../rules/reach.js';
import { DIRS, FACINGS, H, Terrain, W, type Building, type Facing } from '../state.js';
import type { DeepReadonly, WorldView } from '../view.js';

/** Rows over its cell in which a transport on foot or a Priest is hit: `height` of theirs. */
const WALKER_HEIGHT = 1;
/** Damage per second that costs a bridge one more cell of length to cross (invented). */
export const THREAT_UNIT = 10;
const DX = DIRS.map(([dx]) => dx);
const DY = DIRS.map(([, dy]) => dy);

export type ThreatMap = Int32Array;

/** The grid a move fills; valid until the next call. */
const threatGrid = new Int32Array(W * H);

/**
 * The threat on every cell from the hostile shooters `counted` admits (all of them by default);
 * the caller leaves out those it has not yet noticed.
 */
export function threatMap(
  world: WorldView,
  me: number,
  counted: (b: DeepReadonly<Building>) => boolean = () => true,
): ThreatMap {
  const grid = threatGrid.fill(0);

  for (const e of world.entities.values()) {
    if (
      e.kind !== 'building'
      || !world.hostile(e.owner, me)
      || e.invisible > 0
      || e.hp <= 0
      || !counted(e)
    ) {
      continue;
    }

    const def = world.def(e.type);

    if (def.dps <= 0 || def.range <= 0 || def.group === 'fence' || e.type === VANDER_TOWER) {
      continue;
    }

    if (def.group === 'cannon') {
      const facings: readonly Facing[] = e.type === SUN_CANNON ? FACINGS : [e.facing];

      for (const facing of facings) {
        line(grid, e, def, facing);
      }
    } else {
      circle(grid, e, def, e.type === CROSSBOW ? e.facing : null);
    }
  }

  return grid;
}

/** The cells a cannon hits a walker on: its line of fire, and the row under it. */
function line(
  grid: Int32Array,
  b: DeepReadonly<Building>,
  def: Readonly<UnitDef>,
  facing: Facing,
): void {
  const { x0, y0, x1, y1 } = fireLine(def, b.x, b.y, facing);

  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1 + WALKER_HEIGHT); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
      const mark = { x, y };

      if (inLine(def, b.x, b.y, facing, mark, boxOf(mark, WALKER_HEIGHT))) {
        grid[y * W + x]! += def.dps;
      }
    }
  }
}

/** The cells an archer hits a walker on, or the Crossbow within its arc. */
function circle(
  grid: Int32Array,
  b: DeepReadonly<Building>,
  def: Readonly<UnitDef>,
  arc: Facing | null,
): void {
  const { range } = def;
  const cx = b.x + (b.fx >> 1);
  const cy = b.y + (b.fy >> 1);

  for (let y = Math.max(0, cy - range); y <= Math.min(H - 1, cy + range + WALKER_HEIGHT); y++) {
    for (let x = Math.max(0, cx - range); x <= Math.min(W - 1, cx + range); x++) {
      const mark = { x, y };

      if (
        inCircle(def, b.x, b.y, range, boxOf(mark, WALKER_HEIGHT))
        && (arc === null || inArc(def, b.x, b.y, arc, mark))
      ) {
        grid[y * W + x]! += def.dps;
      }
    }
  }
}

/** What crossing a cell adds to a bridge's length, beyond the cell itself. */
export function crossingCost(threat: ThreatMap, weight: number, i: number): number {
  return weight * Math.ceil(threat[i]! / THREAT_UNIT);
}

/**
 * Cheapest way through the sky from every cell to the seeded cells (cost 0 in `field`, queued in
 * `queue[0..tail)`), going around islands: Dijkstra over sky cells, each costing one plus its
 * crossing cost. With weight 0 this is the breadth-first field of before. Fills `field` in place;
 * -1 stays where the sky does not lead to a seed and on every cell that is not sky.
 */
export function skyCosts(
  world: WorldView,
  field: Int32Array,
  queue: Int32Array,
  tail: number,
  threat: ThreatMap,
  weight: number,
): void {
  // Every step costs one or more whole cells, so the cells come out in order of cost from buckets,
  // one per cost: no heap. With no weight it is a breadth-first search in one bucket after another.
  // The neighbours are tried in the order of DIRS: with equal costs that is the order the cells
  // come out in, so it must not change. The loop is plain on purpose: it visits every sky cell of
  // the map, and a closure or a destructuring in it costs a move several milliseconds.
  const { terrain } = world;
  const buckets: number[][] = [[]];

  for (let k = 0; k < tail; k++) {
    buckets[0]!.push(queue[k]!);
  }

  for (let cost = 0; cost < buckets.length; cost++) {
    const bucket: number[] | undefined = buckets[cost];

    if (!bucket) {
      continue;
    }

    for (let k = 0; k < bucket.length; k++) {
      const i: number = bucket[k]!;

      if (field[i] !== cost) {
        continue; // a stale entry: the cell was reached cheaper
      }

      const x: number = i % W;
      const y: number = (i / W) | 0;

      for (let d = 0; d < DIRS.length; d++) {
        const nx: number = x + DX[d]!;
        const ny: number = y + DY[d]!;

        if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
          continue;
        }

        const j: number = ny * W + nx;

        if (terrain[j] !== Terrain.Sky) {
          continue;
        }

        const fire: number = weight === 0 || threat[j] === 0 ? 0 : crossingCost(threat, weight, j);
        const next: number = cost + 1 + fire;

        if (field[j] === -1 || next < field[j]!) {
          field[j] = next;
          buckets[next] ??= [];
          buckets[next].push(j);
        }
      }
    }

    buckets[cost] = []; // let the cells go
  }
}
