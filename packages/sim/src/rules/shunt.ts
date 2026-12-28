import type { World } from '../world.js';
import { flies, type UnitDef } from '../defs.js';
import type { Building, Crystal, Priest, Transport } from '../state.js';

// From construction.cpp and pathprocess.cpp of netstorm.game 10.82.

type Walker = Transport | Priest | Crystal;
/** Whoever has to step aside, and the cell he goes to. */
export type Shunt = readonly [Walker, readonly [number, number]];

/** How many cells past the closed part of a building's footprint one steps aside: onto the ground
 * beside it first, else onto its own rim. */
const ASIDE = [2, 1];

/** The cells a building closes, corner to corner: x0, y0, x1, y1. */
type Inside = readonly [number, number, number, number];

function insideOf(x: number, y: number, footX: number, footY: number): Inside {
  return [x + 1, y + 1, x + footX - 2, y + footY - 2];
}

/** Everyone on foot and every crystal on the ground inside a building. */
function standing(world: World, [x0, y0, x1, y1]: Inside): Walker[] {
  return [...world.entities.values()].filter((e): e is Walker => {
    const walks =
      e.kind === 'transport'
        ? !flies(world.def(e.type))
        : (e.kind === 'priest' && (e.state === 'normal' || e.state === 'down'))
          || (e.kind === 'crystal' && e.carriedBy === null);
    return walks && 'x' in e && e.x >= x0 && e.x <= x1 && e.y >= y0 && e.y <= y1;
  });
}

/**
 * Where one inside a building steps aside to. He keeps his column and goes south, else his row and
 * goes east, then west, else north (FUN_0044e180). On the outermost cells of a building one can
 * stand, so nobody has to leave them.
 */
function asideOf(
  world: World,
  [x0, y0, x1, y1]: Inside,
  e: Walker,
): readonly [number, number] | undefined {
  const cells = [
    ...ASIDE.map((far) => [e.x, y1 + far] as const),
    ...ASIDE.map((far) => [x1 + far, e.y] as const),
    ...ASIDE.map((far) => [x0 - far, e.y] as const),
    ...ASIDE.map((far) => [e.x, y0 - far] as const),
  ];
  return cells.find(
    ([cx, cy]) => world.walkable(0, cx, cy) && !(e.kind === 'priest' && world.takenBy(cx, cy)),
  );
}

/**
 * "They move to the side when you build something on top of them rather than block the building
 * construction" (DevLog, of crystals and of the Priest): the cells everyone under a new building
 * goes to, or null if one has nowhere to go (FUN_0044e5b0).
 */
export function shuntsFor(world: World, def: UnitDef, x: number, y: number): Shunt[] | null {
  const inside = insideOf(x, y, def.footX, def.footY);
  const shunts: Shunt[] = [];

  for (const e of standing(world, inside)) {
    const free = asideOf(world, inside, e);

    if (!free) {
      return null;
    }

    shunts.push([e, free]);
  }

  return shunts;
}

/** A building just finished puts aside whoever has walked in while it was going up, and he goes on
 * from there (FUN_0044eb50). An enemy's Priest is left to walk out by himself. */
export function clearOut(world: World, b: Building): void {
  const inside = insideOf(b.x, b.y, b.fx, b.fy);
  const shunts: Shunt[] = [];

  for (const e of standing(world, inside)) {
    const free = e.kind === 'priest' && e.owner !== b.owner ? undefined : asideOf(world, inside, e);

    if (free) {
      shunts.push([e, free]);
    }
  }

  shunt(world, shunts);
  walkOn(world, shunts);
}

/**
 * A way once laid leads through a building set on it later (`advance` in movement.ts), but nobody
 * stays in there: whoever halts inside, and a crystal dropped there, is put beside the building
 * (FUN_004b0000, FUN_0044e7b0). One with a new way from there takes it from where he is put.
 */
export function stepOut(world: World, e: Walker): void {
  const b = world.building(world.occupant[world.at(e.x, e.y)] ?? 0);

  if (!b || world.walkable(0, e.x, e.y)) {
    return;
  }

  const free = asideOf(world, insideOf(b.x, b.y, b.fx, b.fy), e);

  if (free) {
    const shunts: Shunt[] = [[e, free]];
    shunt(world, shunts);
    walkOn(world, shunts);
  }
}

/** Put everyone where he steps aside to. */
export function shunt(world: World, shunts: readonly Shunt[]): void {
  for (const [e, [x, y]] of shunts) {
    const from = [e.x, e.y] as const;
    e.x = x;
    e.y = y;

    if (e.kind !== 'crystal') {
      e.move = 0;
    }

    if (e.kind === 'transport') {
      world.moveTransportIndex(e, ...from);
    }
  }
}

/** Let everyone who was on his way go on to the end of it from where he stands now. */
export function walkOn(world: World, shunts: readonly Shunt[]): void {
  for (const [e] of shunts) {
    const end = e.kind === 'crystal' ? undefined : e.path.at(-1);

    if (e.kind !== 'crystal' && end) {
      e.path = world.wayOf(e, ([x, y]) => x === end[0] && y === end[1]) ?? [];
    }
  }
}
