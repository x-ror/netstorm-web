import type { World } from '../world.js';
import { flies, type UnitDef } from '../defs.js';
import type { Crystal, Priest, Transport } from '../state.js';

// From construction.cpp of netstorm.game 10.82.

type Walker = Transport | Priest | Crystal;
/** Whoever has to step aside, and the cell he goes to. */
export type Shunt = readonly [Walker, readonly [number, number]];

/** How many cells past the closed part of a building's footprint one steps aside: onto the ground
 * beside it first, else onto its own rim. */
const ASIDE = [2, 1];

/** Everyone on foot and every crystal on the ground in the cells from (x0, y0) to (x1, y1). */
function standing(world: World, x0: number, y0: number, x1: number, y1: number): Walker[] {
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
 * "They move to the side when you build something on top of them rather than block the building
 * construction" (DevLog, of crystals and of the Priest): the cells everyone under a new building
 * goes to, or null if one has nowhere to go. He keeps his column and goes south, else his row and
 * goes east, then west, else north (FUN_0044e5b0, FUN_0044e180). On the outermost cells of a
 * building one can stand, so nobody has to leave them.
 */
export function shuntsFor(world: World, def: UnitDef, x: number, y: number): Shunt[] | null {
  const [x0, y0, x1, y1] = [x + 1, y + 1, x + def.footX - 2, y + def.footY - 2];
  const shunts: Shunt[] = [];

  for (const e of standing(world, x0, y0, x1, y1)) {
    const cells = [
      ...ASIDE.map((far) => [e.x, y1 + far] as const),
      ...ASIDE.map((far) => [x1 + far, e.y] as const),
      ...ASIDE.map((far) => [x0 - far, e.y] as const),
      ...ASIDE.map((far) => [e.x, y0 - far] as const),
    ];
    const free = cells.find(
      ([cx, cy]) => world.walkable(0, cx, cy) && !(e.kind === 'priest' && world.takenBy(cx, cy)),
    );

    if (!free) {
      return null;
    }

    shunts.push([e, free]);
  }

  return shunts;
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
