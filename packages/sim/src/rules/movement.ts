import type { Command, CommandError } from '../commands.js';
import type { World } from '../world.js';
import type { DeepReadonly, WorldView } from '../view.js';
import { flies, type UnitDef } from '../defs.js';
import { arriveAtObelisk, cast, loseSpell } from './spells.js';
import { earn } from './economy.js';
import {
  arriveAtAltar,
  arriveAtPriest,
  friendlyAltarAt,
  hail,
  holdsCaptive,
  releasePriest,
} from './capture.js';
import {
  GOLEM,
  TPS,
  CRYSTAL_VALUE,
  HEADINGS,
  Terrain,
  type Transport,
  type Priest,
  type Geyser,
} from '../state.js';

// From carrier.cpp of netstorm.game 10.82.
const BULF = 'bulf';
const CRYSTAL_CRAB = 'rainwalker';
/** "The Bulf ... carries two Storm Crystals at a time": it takes both from the geyser at once. */
const BULF_CRYSTALS = 2;

/** Whoever carries crystals: a transport, or the Priest, who "also serves as a Transport". */
type Carrier = Transport | Priest;

const MOVE_SCALE = 100; // fixed-point progress needed to enter the next cell
// A diagonal step is longer by the square root of two, so speed in cells per second stays the same
// (FUN_004aceb0).
const DIAGONAL_SCALE = 141;
/** Degrees between two headings next to each other. */
const HEADING_DEGREES = 45;

/** What stepCost reads: where a walker stands, the cells ahead of it and the way it last went. */
type Walker = Pick<Transport, 'x' | 'y'> & {
  readonly path: readonly (readonly number[])[];
  readonly heading?: number | null;
};
type Gait = Readonly<Pick<UnitDef, 'speed' | 'turning'>>;

/** The heading of the walker's next step, or null at the end of its path. */
function nextHeading(e: Walker): number | null {
  const next = e.path[0];

  if (!next) {
    return null;
  }

  const [dx, dy] = [Math.sign(next[0]! - e.x), Math.sign(next[1]! - e.y)];
  const heading = HEADINGS.findIndex(([hx, hy]) => hx === dx && hy === dy);
  return heading < 0 ? null : heading;
}

/**
 * Progress needed to step from where the unit stands to the next cell of its path. A step takes its
 * length at the unit's speed and, on top of that, the turn to it at its `turningSpeed`
 * (FUN_004aceb0): half a second to a right angle for a Bulf, a quarter for a Sail Skater, and
 * nothing to speak of for the rest.
 */
function stepCost(e: Walker, def: Gait): number {
  const next = e.path[0];
  const length = next && next[0] !== e.x && next[1] !== e.y ? DIAGONAL_SCALE : MOVE_SCALE;
  const heading = nextHeading(e);

  if (heading === null || (e.heading ?? null) === null || !def.turning) {
    return length;
  }

  const apart = Math.abs(heading - e.heading!);
  const turn = Math.min(apart, HEADINGS.length - apart) * HEADING_DEGREES;
  return length + Math.round((turn * def.speed * MOVE_SCALE) / def.turning);
}

/** How far a walker has come towards the next cell of its path, 0 to 1; for drawing. */
export function stepShare(e: Walker & { readonly move: number }, def: Gait): number {
  return Math.min(1, e.move / stepCost(e, def));
}

export function advance(world: World, e: Transport | Priest, speed: number): boolean {
  if (!e.path.length) {
    return false;
  }

  e.move += Math.round((speed * MOVE_SCALE) / TPS);

  const gait = world.def(e.kind === 'transport' ? e.type : 'priest');

  while (e.path.length && e.move >= stepCost(e, gait)) {
    e.move -= stepCost(e, gait);

    if (e.kind === 'transport') {
      e.heading = nextHeading(e);
    }

    const [x, y] = e.path.shift()!;

    // A priest stops rather than step onto a geyser, an Obelisk or another priest.
    const airborne = e.kind === 'transport' && flies(world.def(e.type));

    if (
      (!airborne && !world.walkable(e.owner, x, y))
      || (e.kind === 'priest' && world.takenBy(x, y))
    ) {
      e.path = [];

      // "Golem are dumb, and they will walk straight off a bridge if it is broken. All other
      // Transports stop before falling to their deaths."
      if (e.kind === 'transport' && e.type === GOLEM && fallsAt(world, x, y)) {
        e.hp = 0;
      }

      return false;
    }

    const previousX = e.x;
    const previousY = e.y;
    e.x = x;
    e.y = y;

    if (e.kind === 'transport') {
      world.moveTransportIndex(e, previousX, previousY);
    }
  }

  return true;
}

/** Cells an Aerial Transport rises before it flies and sinks before it lands: an altitude of 44 at
 * 11 a cell (BalloonProcess, FUN_004acce0). Every trip ends landed. */
const CLIMB_CELLS = 4;
/** A cannon still hits an Aerial Transport that is no more than ten up (FUN_004811e0): one that
 * stands, or is in the first or the last of the eleven steps it rises by. */
const CANNON_CEILING = 10;
const CLIMB_STEP = 11;

function climbTicks(speed: number): number {
  return Math.max(1, Math.round((CLIMB_CELLS / speed) * TPS));
}

/** Whether an Aerial Transport is so low that a cannon can hit it. */
export function skims(world: WorldView, t: DeepReadonly<Transport>): boolean {
  const total = climbTicks(world.def(t.type).speed);
  const risen = t.aloft ? total - t.climbing : t.climbing;
  return risen * CLIMB_CELLS * CLIMB_STEP <= CANNON_CEILING * total;
}

/** An Aerial Transport's take-off and landing, `CLIMB_CELLS / speed` seconds each; true while it
 * keeps it from flying on or from what it came for. */
function climb(t: Transport, speed: number): boolean {
  if (t.climbing > 0) {
    t.climbing--;
    return true;
  }

  if (t.aloft === t.path.length > 0) {
    return false;
  }

  t.aloft = !t.aloft;
  t.climbing = climbTicks(speed);
  t.climbing--;
  return true;
}

const CLOUD_FLOATER = 'rainballoon';
/** A Cloud Floater with a crystal gets a sixtieth of its hit points back every second. */
const MEND_PARTS = 60;

/** "They slowly regenerate while transporting Storm Crystals." */
function mend(world: World, t: Transport): void {
  const cargo = t.carrying === null ? undefined : world.entities.get(t.carrying);

  if (t.type === CLOUD_FLOATER && cargo?.kind === 'crystal' && world.tick % TPS === 0) {
    t.hp = Math.min(t.hpMax, t.hp + Math.floor(t.hpMax / MEND_PARTS));
  }
}

function fallsAt(world: World, x: number, y: number): boolean {
  return world.inside(x, y) && world.terrain[world.at(x, y)] === Terrain.Sky;
}

/**
 * "If it encounters another Transport other than a fellow Crab, it will stun it, and steal what
 * it's carrying, whether Priest or Storm Crystal." A Crab with no cargo (a Spell it may hold) robs
 * an enemy carrier on foot that stands on its cell (FUN_0042cdb0). The victim stops where it is
 * and loses its errand: no stun lasts, its way is only taken from it. From a Bulf with two
 * crystals the Crab takes one. With a crystal the Crab heads for its Temple; with a captive Priest
 * it stays, for its player to send on. It never takes a Spell, nor its owner's own Priest.
 */
function steal(world: World, crab: Transport): void {
  const onFoot = world.priestAt(crab.x, crab.y);
  const victims: Carrier[] = [...world.transportsAt(crab.x, crab.y)];

  if (onFoot?.kind === 'priest') {
    victims.push(onFoot);
  }

  for (const victim of victims) {
    const cargo = victim.carrying === null ? undefined : world.entities.get(victim.carrying);
    // It robs those on foot: a fellow Crab is spared and an Aerial Transport is out of reach.
    const fellow =
      victim.kind === 'transport'
      && (victim.type === CRYSTAL_CRAB || flies(world.def(victim.type)));

    if (!world.hostile(victim.owner, crab.owner) || fellow || victim.hp <= 0 || !cargo) {
      continue;
    }

    if (cargo.kind === 'priest') {
      if (cargo.owner === crab.owner) {
        continue;
      }

      victim.carrying = null;
      cargo.carriedBy = crab.id;
      crab.carrying = cargo.id;
      crab.path = [];
      stop(crab);
    } else if (cargo.kind === 'crystal') {
      if (cargo.value > CRYSTAL_VALUE) {
        cargo.value -= CRYSTAL_VALUE;
        crab.carrying = world.spawnCrystal(crab, CRYSTAL_VALUE).id;
      } else {
        victim.carrying = null;
        cargo.carriedBy = crab.id;
        crab.carrying = cargo.id;
      }

      crab.target = null;
      goHome(world, crab);
    }

    victim.path = [];
    stop(victim);
    world.emit({ what: 'stolen', who: crab.owner, data: { crab: crab.id } });
    return;
  }
}

export function tickTransport(world: World, t: Transport): void {
  if (t.hp <= 0) {
    removeTransport(world, t);
    world.emit({ what: 'destroyed', who: t.owner, data: { id: t.id, type: t.type } });
    return;
  }

  // Under construction it stands where it was laid, and sets off on its orders once it is made.
  if (t.rising > 0) {
    t.rising--;
    return;
  }

  // "Once you cast the Spell, your Transport will halt in place until the Spell is cast."
  if (t.casting > 0) {
    cast(world, t);
    return;
  }

  const speed = world.def(t.type).speed;

  if (flies(world.def(t.type)) && climb(t, speed)) {
    return;
  }

  advance(world, t, speed);
  mend(world, t);

  if (t.type === CRYSTAL_CRAB && t.carrying === null) {
    steal(world, t);
  }

  if (t.path.length) {
    return;
  }

  if (arrive(world, t)) {
    return;
  }

  if (t.goal === 'obelisk') {
    arriveAtObelisk(world, t);
  } else if (t.goal === 'capture') {
    arriveAtPriest(world, t);
  } else if (t.goal === 'altar') {
    arriveAtAltar(world, t);
  }
}

/** What a carrier of crystals does at the end of its way; false if it was on another errand. */
export function arrive(world: World, t: Carrier): boolean {
  if (t.goal === 'collect') {
    arriveAtGeyser(world, t);
  } else if (t.goal === 'pickup') {
    arriveAtCrystal(world, t);
  } else if (t.goal === 'home') {
    deliver(world, t);
  } else {
    return false;
  }

  return true;
}

/** Take a transport off the map; whatever it carried is left behind. */
export function removeTransport(world: World, t: Transport): void {
  dropCargo(world, t);
  world.entities.delete(t.id);
  loseSpell(world, t.spell);
}

function nextTo(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

function stop(t: Carrier): void {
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

function arriveAtGeyser(world: World, t: Carrier): void {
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

  for (const e of world.entities.values()) {
    if (
      (e.kind === 'transport' || e.kind === 'priest')
      && e.target === g.id
      && e.goal === 'collect'
    ) {
      seekGeyser(world, e);
    }
  }
}

function arriveAtCrystal(world: World, t: Carrier): void {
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
function goHome(world: World, t: Carrier): void {
  const path = wayHome(world, t);

  if (!path) {
    stop(t);
    return;
  }

  t.path = path;
  t.goal = 'home';
}

function deliver(world: World, t: Carrier): void {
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

/**
 * Send a carrier to the non-depleted geyser with the shortest way from where it hands its crystals
 * in, even in enemy territory: "it will then find the next, closest un-depleted Geyser" (help;
 * FUN_0042b630, FUN_0042a220).
 */
function seekGeyser(world: World, t: Carrier): void {
  const [x, y] = wayHome(world, t)?.at(-1) ?? [t.x, t.y];
  const next = [...world.entities.values()].filter(
    (e): e is Geyser => e.kind === 'geyser' && e.stock > 0,
  );
  const nearest = (cell: [number, number]) =>
    next.find((g) => nextTo(g, { x: cell[0], y: cell[1] }));
  const way = world.wayOf({ ...t, x, y }, (cell) => nearest(cell) !== undefined);
  const g = way && nearest(way.at(-1) ?? [x, y]);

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

/**
 * "Left-click someplace legal, and the Transport will move there." The order ends its errand;
 * whatever it holds it takes along, and a crystal is banked if the way ends at a depot.
 */
export function moveTransport(
  world: World,
  c: Extract<Command, { t: 'moveTransport' }>,
): CommandError | null {
  const t = world.entities.get(c.transport);

  if (t?.kind !== 'transport' || t.owner !== c.player) {
    return 'bad target';
  }

  const path = world.wayOf(t, ([x, y]) => x === c.x && y === c.y);

  if (!path) {
    return 'no path';
  }

  const cargo = t.carrying === null ? undefined : world.entities.get(t.carrying);
  t.path = path;
  t.goal = cargo?.kind === 'crystal' ? 'home' : 'idle';
  t.target = null;

  // Sent with a captive into the middle of an Altar, an ally's as well, it chains him there.
  const altar = holdsCaptive(world, t) ? friendlyAltarAt(world, t.owner, c.x, c.y) : undefined;

  if (altar) {
    t.goal = 'altar';
    t.target = altar.id;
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

  const path = world.wayOf(
    t,
    (cell) => Math.abs(cell[0] - crystal.x) + Math.abs(cell[1] - crystal.y) <= 1,
  );

  if (!path) {
    return 'no path';
  }

  t.path = path;
  t.goal = 'pickup';
  t.target = crystal.id;
  return null;
}
