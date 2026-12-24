/**
 * What Golems, other transports and the Priest carry: crystals from the geysers and off the ground to a
 * Temple or an Outpost, and the orders for it.
 */
import { BULF } from '../unit-types.js';
import type { Command, CommandError } from '../commands.js';
import { flies } from '../defs.js';
import {
  CRYSTAL_VALUE,
  DIRS,
  Terrain,
  type Transport,
  type Priest,
  type Geyser,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { releasePriest, hail } from './capture.js';
import { earn } from './economy.js';

/** "The Bulf ... carries two Storm Crystals at a time": it takes both from the geyser at once. */
const BULF_CRYSTALS = 2;

/** Whoever carries crystals: a transport, or the Priest, who "also serves as a Transport". */
export type Carrier = Transport | Priest;

function nextTo(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

export function stop(t: Carrier): void {
  t.goal = 'idle';
  t.target = null;
}

/**
 * Whether a carrier waits for an order at each end of its way between a geyser and the Temple. Only
 * a player's own go back and forth by themselves; those of the computer stop with the crystal in
 * hand, and again once it is handed in (FUN_00404e10 in FUN_0042ba90; seen in Master of
 * Whirligigs). In a skirmish our own computer plays, whose carriers go on as a player's do.
 */
function awaitsOrders(world: World, t: Carrier): boolean {
  return !world.multiplayer && world.players.get(t.owner)?.ai === true;
}

export function arriveAtGeyser(world: World, t: Carrier): void {
  const g = t.target === null ? undefined : world.entities.get(t.target);

  // Stopped short of the geyser: the path was cut on the way.
  if (!g || g.kind !== 'geyser' || !nextTo(g, t)) {
    stop(t);
    return;
  }

  if (g.stock <= 0) {
    seekGeyser(world, t);
    return;
  }

  // Taking the crystal is instant here; the help does not say how long it takes in the original.
  // A Bulf takes two when the geyser holds two crystals' worth, else one, and tops one up to two
  // (FUN_0042ba90).
  const held = t.carrying === null ? undefined : world.entities.get(t.carrying);

  if (held?.kind === 'crystal') {
    const more = Math.min(CRYSTAL_VALUE, g.stock);
    g.stock -= more;
    held.value += more;
  } else {
    const crystals = isBulf(t) && g.stock >= BULF_CRYSTALS * CRYSTAL_VALUE ? BULF_CRYSTALS : 1;
    const value = Math.min(crystals * CRYSTAL_VALUE, g.stock);
    g.stock -= value;
    t.carrying = world.spawnCrystal(t, value).id;
  }

  if (awaitsOrders(world, t)) {
    stop(t);
  } else {
    goHome(world, t);
  }

  if (g.stock <= 0 && onIsland(world, g)) {
    vanish(world, g);
  }
}

/** Whether a geyser stands on an island, not on the islet of its own that a geyser in open sky
 * has: there is ground past the three cells of that islet. */
function onIsland(world: World, g: Geyser): boolean {
  const RING = 2;

  for (let dy = -RING; dy <= RING; dy++) {
    for (let dx = -RING; dx <= RING; dx++) {
      const rim = Math.max(Math.abs(dx), Math.abs(dy)) === RING;

      if (
        rim
        && world.inside(g.x + dx, g.y + dy)
        && world.terrain[world.at(g.x + dx, g.y + dy)] === Terrain.Island
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * A geyser on an island is gone once it is spent, and its ground is free. One in open sky stays
 * as an "Empty Storm Geyser" (emptygeyser.type), which keeps its islet. From the mining code of
 * netstorm.game 10.82: the spent geyser is destroyed, and an empty one is set in its place unless
 * the ground under it is that of an island. Carriers on their way to it look
 * for another; the one that took the last crystal does so after handing it in.
 */
function vanish(world: World, g: Geyser): void {
  world.occupant[world.at(g.x, g.y)] = 0;
  world.entities.delete(g.id);
  const nearest = prospect(world);

  for (const e of world.entities.values()) {
    if (
      (e.kind === 'transport' || e.kind === 'priest')
      && e.target === g.id
      && e.goal === 'collect'
    ) {
      seekGeyser(world, e, nearest);
    }
  }
}

export function arriveAtCrystal(world: World, t: Carrier): void {
  const c = t.target === null ? undefined : world.entities.get(t.target);
  t.target = null;

  if (
    !c
    || c.kind !== 'crystal'
    || c.carriedBy !== null
    || Math.abs(c.x - t.x) + Math.abs(c.y - t.y) > 1
  ) {
    stop(t);
    return;
  }

  const held = t.carrying === null ? undefined : world.entities.get(t.carrying);

  // A Bulf holding one crystal takes a second off the ground; the two are one load (FUN_00428640).
  if (held?.kind === 'crystal') {
    held.value = BULF_CRYSTALS * CRYSTAL_VALUE;
    world.entities.delete(c.id);
  } else {
    c.carriedBy = t.id;
    t.carrying = c.id;
  }

  goHome(world, t);
}

/** A Bulf that holds a single crystal, which can take one more. */
function bulfWithOne(world: Pick<WorldView, 'entities'>, t: DeepReadonly<Carrier>): boolean {
  const held = t.carrying === null ? undefined : world.entities.get(t.carrying);
  return isBulf(t) && held?.kind === 'crystal' && held.value <= CRYSTAL_VALUE;
}

function isBulf(t: DeepReadonly<Carrier>): boolean {
  return t.kind === 'transport' && t.type === BULF;
}

/** Whether it can take one more crystal. */
export function hasRoom(
  world: Pick<WorldView, 'entities'>,
  carrier: DeepReadonly<Carrier>,
): boolean {
  return carrier.carrying === null || bulfWithOne(world, carrier);
}

/** The way to where a carrier hands its crystals in: "Transports may return Storm Crystals to the
 * Outpost", and it goes to whichever is nearest. */
function wayHome(world: World, t: Carrier): [number, number][] | null {
  const depots = world.depotsOf(t.owner);
  return depots.length
    ? world.wayOf(t, (cell) => depots.some((home) => world.adjacentTo(cell[0], cell[1], home)))
    : null;
}

/** Head for the Temple with the cargo. `target` is kept so the transport returns to the same geyser. */
export function goHome(world: World, t: Carrier): void {
  const path = wayHome(world, t);

  if (!path) {
    stop(t);
    return;
  }

  t.path = path;
  t.goal = 'home';
}

export function deliver(world: World, t: Carrier): void {
  const home = world.depotsOf(t.owner).some((depot) => world.adjacentTo(t.x, t.y, depot));

  if (t.carrying === null || !home) {
    stop(t);
    return;
  }

  const crystal = world.entities.get(t.carrying);

  if (!crystal || crystal.kind !== 'crystal') {
    throw new Error(`Missing cargo for transport ${t.id}`);
  }

  earn(world.players.get(t.owner)!, crystal.value);
  world.entities.delete(crystal.id);
  t.carrying = null;
  world.emit({ what: 'delivered', who: t.owner, data: { transport: t.id } });

  if (t.target === null || awaitsOrders(world, t)) {
    stop(t);
    return;
  }

  // Loop back to the same geyser until it is depleted, then move on.
  const g = world.entities.get(t.target);

  if (g?.kind === 'geyser' && g.stock > 0 && sendToGeyser(world, t, g)) {
    return;
  }

  seekGeyser(world, t);
}

function sendToGeyser(world: World, t: Carrier, g: Geyser): boolean {
  const path = world.wayOf(t, (cell) => nextTo(g, { x: cell[0], y: cell[1] }));

  if (!path) {
    return false;
  }

  t.path = path;
  t.goal = 'collect';
  t.target = g.id;
  return true;
}

/** Which geyser with stock is the nearest by the way there from a place, for a carrier like `t`. */
type Prospect = (t: Carrier, x: number, y: number) => Geyser | undefined;

/** Look for geysers in the world as it stands. Many carriers are sent off at once when one runs dry,
 * most of them from the same few cells by the Temple: each place is searched from once. */
function prospect(world: World): Prospect {
  /** The geyser each cell is next to; the first of two. */
  const wells = new Map<number, Geyser>();
  const found = new Map<string, Geyser | undefined>();

  for (const g of world.entities.values()) {
    if (g.kind !== 'geyser' || g.stock <= 0) {
      continue;
    }

    for (const [dx, dy] of DIRS) {
      const cell = world.at(g.x + dx, g.y + dy);

      if (world.inside(g.x + dx, g.y + dy) && !wells.has(cell)) {
        wells.set(cell, g);
      }
    }
  }

  return (t, x, y) => {
    const key = [t.kind === 'transport' && flies(world.def(t.type)), t.kind, x, y].join();

    if (!found.has(key)) {
      const way = world.wayOf({ ...t, x, y }, (cell) => wells.has(world.at(...cell)));
      const end = way && (way.at(-1) ?? [x, y]);
      found.set(key, end ? wells.get(world.at(...end)) : undefined);
    }

    return found.get(key);
  };
}

/**
 * Send a carrier to the non-depleted geyser with the shortest way from where it hands its crystals
 * in, even in enemy territory: "it will then find the next, closest un-depleted Geyser" (help;
 * FUN_0042b630, FUN_0042a220).
 */
function seekGeyser(world: World, t: Carrier, nearest = prospect(world)): void {
  const [x, y] = wayHome(world, t)?.at(-1) ?? [t.x, t.y];
  const g = nearest(t, x, y);

  if (!g || !world.depotsOf(t.owner).length || !sendToGeyser(world, t, g)) {
    stop(t);
  }
}

export function dropCargo(world: World, t: Carrier): void {
  if (t.carrying === null) {
    return;
  }

  // The help does not say what happens to the cargo of a destroyed transport. Here the crystal
  // falls on the spot and any transport can fetch it with `pickupCrystal`.
  const c = world.entities.get(t.carrying);
  t.carrying = null;

  if (c?.kind === 'crystal') {
    c.carriedBy = null;
    c.x = t.x;
    c.y = t.y;
  } else if (c?.kind === 'priest') {
    // Losing the carrier counts as being released by it (likely, not stated in the help).
    releasePriest(world, c, t.x, t.y);
  }
}

/** The player's transport, or his Priest on his feet, with nothing in its hands, or a Bulf with
 * room for a second crystal. */
function ownCarrier(world: World, player: number, id: number): Carrier | null {
  const t = world.entities.get(id);

  if (!t || (t.kind !== 'transport' && t.kind !== 'priest') || t.owner !== player) {
    return null;
  }

  return hasRoom(world, t) && (t.kind === 'transport' || t.state === 'normal') ? t : null;
}

/**
 * "Right-click a cargo-carrying Transport, and choose 'Drop ...'": the crystal is left where the
 * carrier stands, a Priest is set down beside it, and the carrier's errand is over. A friendly
 * Priest set down on the carrier's own island is saved.
 */
export function unload(world: World, c: Extract<Command, { t: 'dropCargo' }>): CommandError | null {
  const t = world.entities.get(c.transport);

  if (!t || (t.kind !== 'transport' && t.kind !== 'priest') || t.owner !== c.player) {
    return 'bad target';
  }

  const cargo = t.carrying === null ? undefined : world.entities.get(t.carrying);

  if (!cargo) {
    return 'bad target';
  }

  // "Not while flying" (FUN_0042aa80).
  if (t.kind === 'transport' && (t.aloft || t.climbing > 0)) {
    return 'not ready';
  }

  // A Bulf with two crystals drops one of them (FUN_0044f8a0).
  if (cargo.kind === 'crystal' && cargo.value > CRYSTAL_VALUE) {
    cargo.value -= CRYSTAL_VALUE;
    const dropped = world.spawnCrystal(t, CRYSTAL_VALUE);
    dropped.carriedBy = null;
    return null;
  }

  dropCargo(world, t);
  t.path = [];
  stop(t);

  if (cargo.kind === 'priest') {
    hail(world, t.owner, cargo, t.x, t.y);
  }

  return null;
}

export function collect(world: World, c: Extract<Command, { t: 'collect' }>): CommandError | null {
  const t = ownCarrier(world, c.player, c.transport);
  const g = world.entities.get(c.geyser);

  if (!t || !g || g.kind !== 'geyser') {
    return 'bad target';
  }

  // "Without a Temple you can't collect or process Storm Power", but an Outpost processes it too
  // (FUN_004296f0).
  if (!world.depotsOf(c.player).length) {
    return 'no temple';
  }

  return sendToGeyser(world, t, g) ? null : 'no path';
}

export function pickupCrystal(
  world: World,
  c: Extract<Command, { t: 'pickupCrystal' }>,
): CommandError | null {
  const t = ownCarrier(world, c.player, c.transport);
  const crystal = world.entities.get(c.crystal);

  if (!t || !crystal || crystal.kind !== 'crystal' || crystal.carriedBy !== null) {
    return 'bad target';
  }

  if (!world.depotsOf(c.player).length) {
    return 'no temple';
  }

  const path = world.wayOnto(t, crystal);

  if (!path) {
    return 'no path';
  }

  t.path = path;
  t.goal = 'pickup';
  t.target = crystal.id;
  return null;
}
