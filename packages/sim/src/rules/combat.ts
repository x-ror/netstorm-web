import {
  DISC_THROWER,
  SUN_CANNON,
  CROSSBOW,
  ICE_CANNON,
  ICE_TOWER,
  ACID_BARRICADE,
  THUNDER_CANNON,
  ARC_SPIRE,
} from '../unit-types.js';
import type { UnitDef } from '../defs.js';
import { TPS, type Building, type Shot, type Entity } from '../state.js';
import type { World } from '../world.js';
import { dissolveAlong } from './acid.js';
import { lockedTarget, acquire, centre2, aim2, airborne, targetable } from './aiming.js';
import { shakeBridges } from './bridge-decay.js';
import { regrow, REGROW_TICKS, construct } from './construction.js';
import { removeBuilding, explode, damage } from './damage.js';
import { fieldStop, barriersOf, band, overlaps } from './fences.js';
import {
  ICE_CANNON_FIRE,
  SUN_CANNON_FLAT,
  SUN_CANNON_RAISED,
  sunCannonTurn,
  SUN_CANNON_STEP,
  crossbowBearing,
  compassTo,
  CROSSBOW_PER_FACING,
  ringSteps,
  CROSSBOW_BEARINGS,
  CROSSBOW_STEP,
  iceShotTick,
  discSpin,
  ARM_BUILT,
  bearingTo,
  THUNDER_CANNON_FIRE,
} from './guns.js';
import { markOf } from './reach.js';
import { missileTicks, land } from './shots.js';
import { tickUpgrade } from './workshops.js';

export const PER_CENT = 100;

// Invented, for anything that shoots without a delay in its data and without an entry below.
const DEFAULT_SHOT_SECONDS = 1;
/* biome-ignore-start lint/style/noMagicNumbers: timings read from the original */
/**
 * Seconds the fire animation of a shooter takes in the original (GunAnim.cpp in netstorm.game
 * 10.82): the frames of one facing in the unit's .type file times the frame delay of its class.
 * A gun fires once per animation and then waits delayBetweenShots, so the two add up. The Sun
 * Cannon and the Vander Tower fire on the first frame, which leaves their delay alone.
 */
const FIRE_SECONDS: Readonly<Record<string, number>> = {
  // Eight frames at 0.5 s and the shot on the last, 3.5 s in ("3.5 charge" in its data); it is
  // back at rest 0.125 s later and starts again.
  thundercannon: THUNDER_CANNON_FIRE.cycle,
  windarcher: 0.8, // 5 frames at 0.2 s
  // 3 frames at 0.08 s. The original fires like this for 4 s and then rests 6 s; the rest is not
  // modelled, and the average is the same because a hit carries the time since the previous one.
  raincannon: 0.24,
  // On average: the spring of its arm takes 5.2 to 8.2 s a spin by the bearing of the target, which
  // its shots follow (guns.ts `discSpin`). This is for what needs one figure for the gun.
  sunarcher: 6.5,
};
/** With nobody to shoot at, a gun looks again in 0.4 s and up to 0.2 s more (GunProcess.cpp,
 * FUN_00481d00, state 1): in ticks, the least wait and how many lengths it can have. */
const SEARCH_LEAST = Math.round(0.4 * TPS);
const SEARCH_SPREAD = Math.round(0.2 * TPS) + 1;

/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** Ticks between shots: the fire animation plus delayBetweenShots, which the original reads as
 * seconds. */
export function shotInterval(def: UnitDef): number {
  const fire = FIRE_SECONDS[def.id] ?? (def.delay > 0 ? 0 : DEFAULT_SHOT_SECONDS);
  return Math.max(1, Math.round((def.delay + fire) * TPS));
}

export function tickBuilding(world: World, b: Building): void {
  if (b.regrow > 0) {
    regrow(world, b);
    return;
  }

  if (b.hp <= 0) {
    if (!world.blasted.has(b.id)) {
      fall(world, b);
    }

    return;
  }

  if (b.rising > 0) {
    construct(world, b);
    return;
  }

  tickUpgrade(world, b);
  const def = world.def(b.type);

  if (def.group === 'fence') {
    tickFence(world, b, def);
  } else if (def.dps) {
    tickGun(world, b, def);
  }
}

/** A building without hit points goes down. */
function fall(world: World, b: Building): void {
  if (b.type === ICE_TOWER) {
    // It "regenerates by itself if destroyed": the tower stays where it is, out of the fight,
    // and its islet with it. Bridge around it is shaken as by any destroyed unit.
    b.regrow = REGROW_TICKS;
    b.target = null;
    shakeBridges(world, { ...b, islet: false });
    world.emit({ what: 'shattered', who: b.owner, data: { id: b.id } });
    return;
  }

  removeBuilding(world, b);
  shakeBridges(world, b);
  explode(world, b);
  world.emit({ what: 'destroyed', who: b.owner, data: { id: b.id, type: b.type } });
}

/** A gun keeps to its target or looks for one, makes ready and fires. */
function tickGun(world: World, b: Building, def: UnitDef): void {
  if (b.cooldown > 0) {
    b.cooldown--;
  }

  // Four seconds of an Ice Cannon's burst run out, and it rests six.
  if (b.burst > 0 && --b.burst === 0) {
    b.burst = -1;
    b.cooldown = Math.max(b.cooldown, ICE_CANNON_FIRE.rest * TPS);
  }

  // "Once locked, they will keep at it until destroyed" — or until it can no longer be hit.
  let target = lockedTarget(world, b, def);

  if (!target) {
    // A new target is a new fire animation, and a burst starts over.
    b.target = null;

    if (b.burst < 0) {
      b.cooldown = 0;
    }

    b.burst = 0;
  }

  if (b.cooldown > 0) {
    return;
  }

  if (!target) {
    target = acquire(world, b, def);

    if (!target) {
      b.cooldown = SEARCH_LEAST + world.rng.int(SEARCH_SPREAD);
      return;
    }

    b.target = target.id;
    b.lastHit = world.tick;
  }

  if (!makesReady(world, b, target)) {
    fire(world, b, def, target);
  }
}

/** Whether a gun has to turn to its target first, or begin its burst; its cooldown is how long. */
function makesReady(world: World, b: Building, target: Entity): boolean {
  // The Sun Cannon turns before it fires: its barrel goes down, round and up again, 0.2 s a frame.
  if (b.type === SUN_CANNON) {
    const from = b.barrel < 0 ? SUN_CANNON_FLAT : b.barrel;

    if (from !== SUN_CANNON_RAISED[b.facing]) {
      b.barrel = SUN_CANNON_RAISED[b.facing]!;
      b.cooldown = Math.round((sunCannonTurn(from, b.facing).length - 1) * SUN_CANNON_STEP * TPS);
      return true;
    }
  }

  // The Crossbow turns to the bearing nearest its target first, 0.1 s a bearing.
  if (b.type === CROSSBOW) {
    const [gx, gy] = centre2(b);
    const [tx, ty] = aim2(world, target);
    const goal = crossbowBearing(compassTo(gx, gy, tx, ty));
    const from = b.barrel < 0 ? b.facing * CROSSBOW_PER_FACING : b.barrel;
    const steps = ringSteps(from, goal, CROSSBOW_BEARINGS.length);

    if (steps > 0) {
      b.barrel = goal;
      b.cooldown = Math.round(steps * CROSSBOW_STEP * TPS);
      return true;
    }
  }

  // An Ice Cannon's burst begins: its first shot comes 0.08 s in. The burst lasts a tick past its
  // four seconds, so that the shot that falls on its last tick is fired before the rest.
  if (b.type === ICE_CANNON && b.burst <= 0) {
    b.burst = ICE_CANNON_FIRE.burst * TPS + 1;
    b.cooldown = iceShotTick(0);
    return true;
  }

  return false;
}

function fire(world: World, b: Building, def: UnitDef, target: Entity): void {
  const { interval, release } = cycleOf(world, b, def, target);
  b.cooldown = interval;
  // A shot into a hostile force field flies to the field and is spent there.
  // Lightning is no missile and does not ask for one (FUN_0047c130 does, when it throws).
  const mark = markOf(world, target);
  const field = LIGHTNING.has(b.type) ? null : fieldStop(world, b, mark);
  const [x, y] = field ?? [target.x, target.y];
  const leave = world.tick + release;
  const shot: Shot = {
    gun: { ...b },
    target: target.id,
    x,
    y,
    leave,
    land: leave + missileTicks(b, field ? { x, y } : mark),
    blocked: field !== null,
    ricochet: false,
  };

  if (shot.land === world.tick) {
    land(world, shot);
    return;
  }

  world.shots.push(shot);
}

/** Ticks a gun takes over one shot, and how far into them its missile leaves. The Thunder Cannon
 * charges first; the Disc Thrower's arm spins round about four times before it throws. */
function cycleOf(
  world: World,
  b: Building,
  def: UnitDef,
  target: Entity,
): { interval: number; release: number } {
  if (b.type === DISC_THROWER) {
    const [gx, gy] = centre2(b);
    const [tx, ty] = aim2(world, target);
    // A spin starts from the slot the last one left the arm on, as the original's does.
    const spin = discSpin(b.barrel < 0 ? ARM_BUILT : b.barrel, bearingTo(gx, gy, tx, ty));
    b.barrel = spin.rest;
    return {
      interval: Math.max(1, Math.round(spin.end * TPS)),
      release: Math.round(spin.throw * TPS),
    };
  }

  // Seventeen shots in four seconds: 2 or 3 ticks apart, 0.24 s on average.
  if (b.type === ICE_CANNON) {
    const elapsed = ICE_CANNON_FIRE.burst * TPS + 1 - b.burst;
    const k = Math.round((elapsed - ICE_CANNON_FIRE.first * TPS) / (ICE_CANNON_FIRE.every * TPS));
    return { interval: iceShotTick(k + 1) - iceShotTick(k), release: 0 };
  }

  const release = b.type === THUNDER_CANNON ? Math.round(THUNDER_CANNON_FIRE.release * TPS) : 0;
  return { interval: shotInterval(def), release };
}

/** The Vander Tower strikes with lightning, which does its harm at once (FUN_0047c130). */
export const LIGHTNING: ReadonlySet<string> = new Set(['thunderarcher']);

/* biome-ignore-start lint/style/noMagicNumbers: timings and amounts read from the original */
/** Seconds between the pulses of an Arc Spire and between the checks of an Acid Barricade. */
const FENCE_SECONDS: Readonly<Record<string, number>> = { [ARC_SPIRE]: 1, [ACID_BARRICADE]: 0.2 };
/* biome-ignore-end lint/style/noMagicNumbers: see above */
/** "Arc Spires deal twice as much damage to large structures": Temples, Workshops, Outposts and
 * Altars (FUN_004b3700). */
const LARGE: ReadonlySet<string> = new Set(['Energy', 'Production', 'Altar']);

/**
 * A fence post does nothing alone. Joined to another, an Arc Spire sends a pulse once a second
 * that deals its damage rate to every enemy unit in the band between the two, and an Acid
 * Barricade dissolves enemy units on the line between them, see `acid.ts`. The Sun Barricade's
 * force field only stops shots, see `fieldStop`.
 */
function tickFence(world: World, b: Building, def: UnitDef): void {
  const seconds = FENCE_SECONDS[b.type];

  if (!seconds) {
    return;
  }

  if (b.cooldown > 0) {
    b.cooldown--;
    return;
  }

  b.cooldown = Math.round(seconds * TPS) - 1;

  for (const barrier of barriersOf(world, b)) {
    if (b.type === ACID_BARRICADE) {
      dissolveAlong(world, b, barrier);
      continue;
    }

    const reach = band(barrier);

    for (const entity of world.entities.values()) {
      // The pulse passes under air units.
      if (!airborne(world, entity) && targetable(world, b, entity) && overlaps(entity, reach)) {
        const large = entity.kind === 'building' && LARGE.has(world.def(entity.type).cls);
        damage(world, b.owner, entity, def.dps * seconds * (large ? 2 : 1), b);
      }
    }
  }
}
