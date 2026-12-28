import { ALTAR, GOLEM, CLOUD_FLOATER, CRYSTAL_CRAB } from '../unit-types.js';
import type { Command, CommandError } from '../commands.js';
import { flies, type UnitDef } from '../defs.js';
import {
  HEADINGS,
  TPS,
  Terrain,
  CRYSTAL_VALUE,
  isGround,
  type Transport,
  type Priest,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { arriveAtPriest, arriveAtAltar, holdsCaptive, friendlyAltarAt } from './capture.js';
import {
  stop,
  goHome,
  arriveAtGeyser,
  arriveAtCrystal,
  deliver,
  dropCargo,
  type Carrier,
} from './carrying.js';
import { CLIMB_CELLS, climbTicks } from './reach.js';
import { stepOut } from './shunt.js';
import { cast, arriveAtObelisk, loseSpell } from './spells.js';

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

    // A step asks only for ground (FUN_004af430): a building laid across a way does not cut it, and
    // the walker goes through. A priest stops rather than step onto a geyser, an Obelisk or
    // another priest.
    const airborne = e.kind === 'transport' && flies(world.def(e.type));

    if (
      (!airborne && !(world.inside(x, y) && isGround(world.terrain[world.at(x, y)])))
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

/** A cannon still hits an Aerial Transport that is no more than ten up (FUN_004811e0): one that
 * stands, or is in the first or the last of the eleven steps it rises by. */
const CANNON_CEILING = 10;
const CLIMB_STEP = 11;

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

  if (!arrive(world, t)) {
    if (t.goal === 'capture') {
      arriveAtPriest(world, t);
    } else if (t.goal === ALTAR) {
      arriveAtAltar(world, t);
    }
  }

  if (!flies(world.def(t.type))) {
    stepOut(world, t);
  }
}

/** What a carrier of crystals and Spells does at the end of its way; false if it was on another
 * errand. */
export function arrive(world: World, t: Carrier): boolean {
  if (t.goal === 'collect') {
    arriveAtGeyser(world, t);
  } else if (t.goal === 'pickup') {
    arriveAtCrystal(world, t);
  } else if (t.goal === 'home') {
    deliver(world, t);
  } else if (t.goal === 'obelisk') {
    arriveAtObelisk(world, t);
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
