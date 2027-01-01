/**
 * Where the computer's units can walk: the ground joined to its home, the ways to a place on it and
 * the geysers within reach.
 */
import { ALTAR } from '../../unit-types.js';
import { flies, type UnitDef } from '../../defs.js';
import { DIRS, W, centreOf, H, type Geyser, type Building, type Transport } from '../../state.js';
import type { WorldView } from '../../view.js';
import { airThreat, airWays, type AirWays } from '../airways.js';
import { distance, type Move, type View, type Bounds, type Mark } from './move.js';
import { homeOf, centre } from './sides.js';

/** Damage a second on what flies, found once a move. */
export function airGrid(world: WorldView, move: Move): Int32Array {
  move.air ??= airThreat(world, move.me, move.seen);
  return move.air;
}

/** Every geyser with stock, nearest to the Temple first: what an Aerial Transport can work. */
export function geysersFor(world: WorldView, me: number): View<Geyser>[] {
  const home = homeOf(world, me);

  if (!home) {
    return [];
  }

  const { x, y } = centre(home);
  return [...world.entities.values()]
    .filter((e): e is View<Geyser> => e.kind === 'geyser' && e.stock > 0)
    .sort((a, b) => distance(a.x, a.y, x, y) - distance(b.x, b.y, x, y) || a.id - b.id);
}

/** Whether one of the four cells beside a thing one cell across is among those reached. */
export function besideReached(
  world: WorldView,
  { x, y }: { x: number; y: number },
  reached: Uint8Array,
): boolean {
  return DIRS.some(
    ([dx, dy]) => world.inside(x + dx, y + dy) && reached[world.at(x + dx, y + dy)] === 1,
  );
}

/** Geysers with stock and a walkable cell beside them, nearest the Temple first: an enemy's too,
 * for a transport mines "even if it is in enemy territory" (tell, tip17), but not an ally's
 * (invented). `reached` is `walkableFrom(world, me, home)`, found once for the move. */
export function reachableGeysers(
  world: WorldView,
  me: number,
  home: View<Building>,
  reached: Uint8Array,
): View<Geyser>[] {
  const { x, y } = centre(home);
  return [...world.entities.values()]
    .filter((e): e is View<Geyser> => {
      if (e.kind !== 'geyser' || e.stock <= 0 || !besideReached(world, e, reached)) {
        return false;
      }

      // On an island that is nobody's the geyser is nobody's too.
      const owner = world.owner[world.at(e.x, e.y)]!;
      return owner === me || owner === 0 || world.hostile(owner, me);
    })
    .sort((a, b) => distance(a.x, a.y, x, y) - distance(b.x, b.y, x, y) || a.id - b.id);
}

/** The ways on foot to a point: the steps from every cell to within a step of it, -1 where no way
 * leads there, and the damage a second of the enemy's guns summed over the cells of the way. */
export type Ways = {
  steps: Int32Array;
  fire: Int32Array;
  /** The ways through the air to the point, and from it to where a captive is taken. */
  air: AirWays;
  airHome: AirWays | null;
};

/** The steps between each cell and the nearest of some, and the fire on the way. The grids are
 * scratch, valid until the next call. */
export function walksFrom(
  world: WorldView,
  { me, threat }: Move,
  cells: readonly { x: number; y: number }[],
): { steps: Int32Array; fire: Int32Array } {
  const { fire } = scratch;
  const steps = scratch.steps.fill(-1);
  const queue = scratch.queue;
  let tail = 0;

  for (const { x, y } of cells) {
    if (world.walkable(me, x, y)) {
      const i = world.at(x, y);
      steps[i] = 0;
      fire[i] = threat[i]!;
      queue[tail++] = i;
    }
  }

  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    const x = i % W;
    const y = (i / W) | 0;

    for (const [dir, [dx, dy]] of DIRS.entries()) {
      if (
        world.walkable(me, x + dx, y + dy)
        && world.joined(x, y, dir)
        && steps[world.at(x + dx, y + dy)] === -1
      ) {
        const j = world.at(x + dx, y + dy);
        steps[j] = steps[i]! + 1;
        fire[j] = fire[i]! + threat[j]!;
        queue[tail++] = j;
      }
    }
  }

  return { steps, fire };
}

/** The ways to the point. The grids are scratch, valid until the next call. */
export function waysTo(world: WorldView, move: Move, to: { x: number; y: number }): Ways {
  const { me } = move;
  const around = [[0, 0] as const, ...DIRS].map(([dx, dy]) => ({ x: to.x + dx, y: to.y + dy }));
  const { steps, fire } = walksFrom(world, move, around);
  const grid = airGrid(world, move);
  const goal = world.buildingsOf(me).find((b) => b.type === ALTAR) ?? homeOf(world, me);
  const [x, y] = goal ? centreOf(goal) : [0, 0];
  return { steps, fire, air: airWays(grid, to), airHome: goal ? airWays(grid, { x, y }) : null };
}

/** Whether a transport on foot gets to a step from the point: `reached` marks where it can walk. */
export function within(
  world: WorldView,
  reached: Uint8Array,
  at: { x: number; y: number },
): boolean {
  return [[0, 0] as const, ...DIRS].some(
    ([dx, dy]) =>
      world.inside(at.x + dx, at.y + dy) && reached[world.at(at.x + dx, at.y + dy)] === 1,
  );
}

/** Whether a transport on foot has no way to anywhere that takes its crystals. */
export function stuck(
  world: WorldView,
  me: number,
  t: View<Transport>,
  reached: Uint8Array | null,
): boolean {
  // Right beside the way home is not on it: two bridges side by side do not join.
  if (flies(world.def(t.type)) || reached?.[world.at(t.x, t.y)] === 1) {
    return false;
  }

  const depots = world.depotsOf(me);
  return !world.findPath(me, t.x, t.y, ([x, y]) =>
    depots.some((depot) => nearRect({ x, y }, depot) <= 1),
  );
}

/** Cells a transport can walk to from beside a building, marked 1 in a scratch grid. */
export function walkableFrom(
  world: WorldView,
  me: number,
  from: { x: number; y: number; fx: number; fy: number },
): Uint8Array {
  const reached = scratch.reached.fill(0);
  const queue = scratch.queue;
  let tail = 0;

  for (let y = from.y - 1; y <= from.y + from.fy; y++) {
    for (let x = from.x - 1; x <= from.x + from.fx; x++) {
      if (world.walkable(me, x, y) && !reached[world.at(x, y)]) {
        reached[world.at(x, y)] = 1;
        queue[tail++] = world.at(x, y);
      }
    }
  }

  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    const x = i % W;
    const y = (i / W) | 0;

    for (const [dir, [dx, dy]] of DIRS.entries()) {
      if (
        world.walkable(me, x + dx, y + dy)
        && world.joined(x, y, dir)
        && !reached[world.at(x + dx, y + dy)]
      ) {
        reached[world.at(x + dx, y + dy)] = 1;
        queue[tail++] = world.at(x + dx, y + dy);
      }
    }
  }

  return reached;
}

export const scratch = {
  field: new Int32Array(W * H),
  reach: new Int32Array(W * H),
  queue: new Int32Array(W * H),
  order: new Int32Array(W * H),
  reached: new Uint8Array(W * H),
  steps: new Int32Array(W * H),
  fire: new Int32Array(W * H),
  /** The open sky (openSky), and the terrain revision it was found for. */
  open: new Uint8Array(W * H),
  openRevision: -1,
};

/** The rectangle around the AI's own ground, which bounds where its bridge can grow from. */
export function ownBounds(world: WorldView, me: number): Bounds | null {
  let bounds: Bounds | null = null;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (world.owner[y * W + x] !== me) {
        continue;
      }

      bounds = bounds
        ? {
            x0: Math.min(bounds.x0, x),
            y0: Math.min(bounds.y0, y),
            x1: Math.max(bounds.x1, x),
            y1: Math.max(bounds.y1, y),
          }
        : { x0: x, y0: y, x1: x, y1: y };
    }
  }

  return bounds;
}

export function footprintFree(
  def: Readonly<UnitDef>,
  ax: number,
  ay: number,
  free: (x: number, y: number) => boolean,
): boolean {
  for (let fy = ay; fy < ay + def.footY; fy++) {
    for (let fx = ax; fx < ax + def.footX; fx++) {
      if (!free(fx, fy)) {
        return false;
      }
    }
  }

  return true;
}

/** The square of the straight distance from a point to the nearest cell of a mark's footprint:
 * for ordering ground by how near it is, and for what an archer reaches. */
export function farRect(from: { x: number; y: number }, mark: Mark): number {
  const x1 = mark.x + (mark.fx ?? 1) - 1;
  const y1 = mark.y + (mark.fy ?? 1) - 1;
  const dx = Math.max(mark.x - from.x, 0, from.x - x1);
  const dy = Math.max(mark.y - from.y, 0, from.y - y1);
  return dx * dx + dy * dy;
}

/** Cells from a point to the nearest cell of a mark's footprint, along the longer axis. */
export function nearRect(from: { x: number; y: number }, mark: Mark): number {
  const x1 = mark.x + (mark.fx ?? 1) - 1;
  const y1 = mark.y + (mark.fy ?? 1) - 1;
  const dx = Math.max(mark.x - from.x, 0, from.x - x1);
  const dy = Math.max(mark.y - from.y, 0, from.y - y1);
  return Math.max(dx, dy);
}

/** Cells around a centre in rings of growing radius, nearest first. */
export function nearby(head: { x: number; y: number }, radius: number): [number, number][] {
  const cells: [number, number][] = [[head.x, head.y]];

  for (let r = 1; r <= radius; r++) {
    for (let y = head.y - r; y <= head.y + r; y++) {
      for (let x = head.x - r; x <= head.x + r; x++) {
        if (Math.max(Math.abs(x - head.x), Math.abs(y - head.y)) === r) {
          cells.push([x, y]);
        }
      }
    }
  }

  return cells;
}
