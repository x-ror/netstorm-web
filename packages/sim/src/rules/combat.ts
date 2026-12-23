import type { World } from '../world.js';
import type { DeepReadonly, WorldView } from '../view.js';
import { flies, type UnitDef } from '../defs.js';
import { dissolveAlong } from './acid.js';
import { shakeBridges, squareAbout } from './bridges.js';
import { tickUpgrade, workTicks } from './building.js';
import { sacrificing } from './capture.js';
import { earn } from './economy.js';
import { feed, unitValue } from './geysers.js';
import { breakPrayer } from './spells.js';
import {
  ARM_BUILT,
  CROSSBOW_BEARINGS,
  CROSSBOW_PER_FACING,
  CROSSBOW_STEP,
  ICE_CANNON as ICE_BURST,
  compassTo,
  crossbowBearing,
  iceShotTick,
  ringSteps,
  SUN_CANNON_FLAT,
  SUN_CANNON_RAISED,
  SUN_CANNON_STEP,
  THUNDER_CANNON,
  bearingTo,
  discSpin,
  sunCannonTurn,
} from './guns.js';
import { skims } from './movement.js';
import { footOf, hitBox, inArc, inCircle, inLine, isHeld, markOf, nearness } from './reach.js';
import {
  ACID_BARRICADE,
  ARC_SPIRE,
  band,
  barriersOf,
  fieldStop,
  liesBetween,
  overlaps,
} from './fences.js';
import {
  Terrain,
  TPS,
  DIRS,
  FACINGS,
  type Entity,
  type Building,
  type Facing,
  OUTPOST,
  W,
  type Living,
  type Shot,
  type Transport,
} from '../state.js';

const PER_CENT = 100;
const HP_DECIMALS = 4; // hp is rounded to keep the simulation deterministic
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
  thundercannon: THUNDER_CANNON.cycle,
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
/** A missile that has no gun behind it any more deals this share of the Ice Cannon's damage rate,
 * whichever gun fired it, and so does a ricochet (Missile.cpp). */
const STRAY_SHARE = 0.6;
/** After half a minute without a hit the next one deals no more than three seconds' worth. */
const LONG_SILENCE = 30;
const AFTER_SILENCE = 3;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** Ticks between shots: the fire animation plus delayBetweenShots, which the original reads as
 * seconds. */
export function shotInterval(def: UnitDef): number {
  const fire = FIRE_SECONDS[def.id] ?? (def.delay > 0 ? 0 : DEFAULT_SHOT_SECONDS);
  return Math.max(1, Math.round((def.delay + fire) * TPS));
}

/** The Sun Cannon "will rotate itself to target an enemy"; other cannons keep their orientation. */
function selfAiming(def: UnitDef): boolean {
  return def.group === 'cannon' && def.theme === 'sun';
}

export function tickBuilding(world: World, b: Building): void {
  if (b.regrow > 0) {
    regrow(world, b);
    return;
  }

  if (b.hp <= 0) {
    if (world.blasted.has(b.id)) {
      return;
    }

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
    return;
  }

  if (!def.dps) {
    return;
  }

  if (b.cooldown > 0) {
    b.cooldown--;
  }

  // Four seconds of an Ice Cannon's burst run out, and it rests six.
  if (b.burst > 0 && --b.burst === 0) {
    b.burst = -1;
    b.cooldown = Math.max(b.cooldown, ICE_BURST.rest * TPS);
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

  // The Sun Cannon turns before it fires: its barrel goes down, round and up again, 0.2 s a frame.
  if (b.type === SUN_CANNON) {
    const from = b.barrel < 0 ? SUN_CANNON_FLAT : b.barrel;

    if (from !== SUN_CANNON_RAISED[b.facing]) {
      b.barrel = SUN_CANNON_RAISED[b.facing]!;
      b.cooldown = Math.round((sunCannonTurn(from, b.facing).length - 1) * SUN_CANNON_STEP * TPS);
      return;
    }
  }

  // The Crossbow turns to the bearing nearest its target first, 0.1 s a bearing.
  if (b.type === CROSSBOW) {
    const [gx, gy] = centre2(b);
    const [tx, ty] = centre2(target);
    const goal = crossbowBearing(compassTo(gx, gy, tx, ty));
    const from = b.barrel < 0 ? b.facing * CROSSBOW_PER_FACING : b.barrel;
    const steps = ringSteps(from, goal, CROSSBOW_BEARINGS.length);

    if (steps > 0) {
      b.barrel = goal;
      b.cooldown = Math.round(steps * CROSSBOW_STEP * TPS);
      return;
    }
  }

  // An Ice Cannon's burst begins: its first shot comes 0.08 s in. The burst lasts a tick past its
  // four seconds, so that the shot that falls on its last tick is fired before the rest.
  if (b.type === ICE_CANNON && b.burst <= 0) {
    b.burst = ICE_BURST.burst * TPS + 1;
    b.cooldown = iceShotTick(0);
    return;
  }

  const { interval, release } = cycleOf(b, def, target);
  b.cooldown = interval;
  // A shot into a hostile force field flies to the field and is spent there.
  // Lightning is no missile and does not ask for one (FUN_0047c130 does, when it throws).
  const field = LIGHTNING.has(b.type) ? null : fieldStop(world, b, target);
  const [x, y] = field ?? [target.x, target.y];
  const leave = world.tick + release;
  const shot: Shot = {
    gun: { ...b },
    target: target.id,
    x,
    y,
    leave,
    land: leave + missileTicks(b, field ? { kind: 'cell', x, y } : target),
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
function cycleOf(b: Building, def: UnitDef, target: Entity): { interval: number; release: number } {
  if (b.type === DISC_THROWER) {
    const [gx, gy] = centre2(b);
    const [tx, ty] = centre2(target);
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
    const elapsed = ICE_BURST.burst * TPS + 1 - b.burst;
    const k = Math.round((elapsed - ICE_BURST.first * TPS) / (ICE_BURST.every * TPS));
    return { interval: iceShotTick(k + 1) - iceShotTick(k), release: 0 };
  }

  const release = b.type === THUNDER_CANNON_TYPE ? Math.round(THUNDER_CANNON.release * TPS) : 0;
  return { interval: shotInterval(def), release };
}

/* biome-ignore-start lint/style/noMagicNumbers: speeds of Missile.cpp in netstorm.game 10.82 */
/** Cells a missile flies in a second: 35 for the bolt of the Crossbow and the disc of the Disc
 * Thrower, 20 for the rest. */
const FAST_MISSILES: ReadonlySet<string> = new Set(['windarcher', 'sunarcher']);
const FAST_SPEED = 35;
const MISSILE_SPEED = 20;
/* biome-ignore-end lint/style/noMagicNumbers: see above */
/** The Vander Tower strikes with lightning, which is there at once (ours, `?`). */
const LIGHTNING: ReadonlySet<string> = new Set(['thunderarcher']);

/** Ticks a gun's missile takes from the middle of the gun to the middle of its target; 0 when the
 * hit is at once. */
function missileTicks(
  gun: { type: string; x: number; y: number; fx: number; fy: number },
  target: { kind: string; x: number; y: number; fx?: number; fy?: number },
): number {
  if (LIGHTNING.has(gun.type)) {
    return 0;
  }

  const width = target.kind === 'building' ? (target.fx ?? 1) : 1;
  const height = target.kind === 'building' ? (target.fy ?? 1) : 1;
  // Doubled centres, as centre2.
  const dx = target.x + target.x + width - (gun.x + gun.x + gun.fx);
  const dy = target.y + target.y + height - (gun.y + gun.y + gun.fy);
  const cells = Math.sqrt(dx * dx + dy * dy) / 2;
  const speed = FAST_MISSILES.has(gun.type) ? FAST_SPEED : MISSILE_SPEED;
  return Math.max(1, Math.round((cells / speed) * TPS));
}

/** Land the missiles due this tick, in the order they were fired. */
export function landShots(world: World): void {
  let kept = 0;

  for (const shot of world.shots) {
    if (shot.land > world.tick) {
      world.shots[kept++] = shot;
      continue;
    }

    land(world, shot);
  }

  world.shots.length = kept;
}

/**
 * "Damage" in the unit data is the average per second: a hit deals that rate times the time since
 * the gun's missile before it landed, whether that one hit or missed, or since the gun took up its
 * target (FUN_00516ea0, FUN_00480e50; seen in the game: a Thunder Cannon's first hit, 5.5 s after
 * the start, 220, and each one after 145 or 150). So the first hit of a gun is mostly a weak one,
 * and the first after an Ice Cannon's rest carries the rest as well. On air units the Disc Thrower
 * has a rate of its own: "crucial for defense against air attack".
 */
function hitOf(world: World, shot: Shot, target: Entity | undefined): number {
  const def = world.def(shot.gun.type);
  const air = target !== undefined && airborne(world, target) && def.airDamage > 0;
  const gun = shot.ricochet ? undefined : world.entities.get(shot.gun.id);

  if (gun?.kind !== 'building') {
    return air ? def.airDamage : world.def(ICE_CANNON).dps * STRAY_SHARE;
  }

  const seconds = (world.tick - gun.lastHit) / TPS;
  gun.lastHit = world.tick;
  return (air ? def.airDamage : def.dps) * (seconds > LONG_SILENCE ? AFTER_SILENCE : seconds);
}

/** A missile reaches its target: it hits it if the target can still be hit. */
function land(world: World, shot: Shot): void {
  const { gun } = shot;
  const target = world.entities.get(shot.target);
  const amount = hitOf(world, shot, target);

  // A shot into a hostile force field is spent on it.
  if (shot.blocked) {
    return;
  }

  // What is gone, fallen or hidden meanwhile is not hit. What has merely moved is: the hit goes to
  // the target wherever it stands now (Missile.cpp), so a unit cannot step out of the way. A
  // ricochet strikes whoever it falls on.
  if (
    !target
    || !('hp' in target)
    || target.hp <= 0
    || amount < 1
    || (!shot.ricochet && !targetable(world, gun, target))
  ) {
    return;
  }

  // "Enemy shots miss as often as they hit": half of them pass through a Cloud Floater.
  if (target.kind === 'transport' && target.type === CLOUD_FLOATER && world.rng.int(2) === 0) {
    return;
  }

  // A ricochet pays only for an enemy, and comes from the side, past the Wind Tower's back.
  const by = shot.ricochet && !world.hostile(gun.owner, target.owner) ? 0 : gun.owner;
  damage(world, by, target, amount, shot.ricochet ? undefined : gun);
  const other = gun.type === ICE_CANNON ? ricochet(world, gun, target) : null;

  // "Its artillery fire splinters into shrapnel": the ricochet is a missile of its own, flying five
  // cells at 20 a second, that deals 0.6 of the Ice Cannon's rate and may throw one more.
  if (other) {
    world.shots.push({
      gun,
      target: other.id,
      x: other.x,
      y: other.y,
      leave: world.tick,
      land: world.tick + RICOCHET_TICKS,
      blocked: false,
      ricochet: true,
    });
    world.emit({ what: 'ricochet', who: gun.owner, data: { hit: target.id, to: other.id } });
  }
}

const ICE_CANNON = 'raincannon';
const SUN_CANNON = 'suncannon';
const THUNDER_CANNON_TYPE = 'thundercannon';
const DISC_THROWER = 'sunarcher';
/* biome-ignore-start lint/style/noMagicNumbers: the odds and angles of Missile.cpp in netstorm.game 10.82 */
/** Out of a hundred hits of an Ice Cannon, those that throw a ricochet. */
const RICOCHET_CHANCE = 80;
/** Five cells (`range` of rainCannonMissile.type) at 20 cells a second. */
const RICOCHET_TICKS = Math.round((5 / 20) * TPS);
/**
 * Where a ricochet lands when the shot flew north and it glances off to the east: five cells
 * (`range` of rainCannonMissile.type) from the hit, 30 to 150 degrees off the line of fire. The
 * original draws the angle as a real number; these are its 15-degree steps in whole cells.
 */
const RICOCHET_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [3, -4],
  [4, -4],
  [4, -3],
  [5, -1],
  [5, 0],
  [5, 1],
  [4, 3],
  [4, 4],
  [3, 4],
];
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/**
 * "Its artillery fire splinters into shrapnel on impact, damaging other nearby targets." Four hits
 * in five throw one ricochet to a spot beside the line of fire; it strikes the unit nearest to
 * that spot, within a cell of it, whoever owns it, but neither an air unit nor the unit just hit.
 */
function ricochet(world: World, b: Building, target: Entity): Living | null {
  if (world.rng.int(PER_CENT) >= RICOCHET_CHANCE) {
    return null;
  }

  const [right, ahead] = RICOCHET_SPOTS[world.rng.int(RICOCHET_SPOTS.length)]!;
  const side = world.rng.int(2) === 0 ? 1 : -1;
  const [fx, fy] = DIRS[b.facing]!;
  const [cx, cy] = centre2(target);
  // Forward is (fx, fy); to its right is (-fy, fx).
  const x = Math.floor(cx / 2) - ahead * fx - side * right * fy;
  const y = Math.floor(cy / 2) - ahead * fy + side * right * fx;
  let best: Living | null = null;
  let nearest = Infinity;

  // ponytail: scans every entity for each hit; index by cell if Ice Cannons get many.
  for (const e of world.entities.values()) {
    if (!('hp' in e) || e.id === target.id || e.hp <= 0 || airborne(world, e)) {
      continue;
    }

    const [w, h] = e.kind === 'building' ? [e.fx, e.fy] : [1, 1];
    const far = Math.max(e.x - x, x - (e.x + w - 1), e.y - y, y - (e.y + h - 1), 0);
    const held = e.kind === 'priest' && (e.state === 'carried' || e.state === 'chained');

    if (!held && far <= 1 && far < nearest) {
      best = e;
      nearest = far;
    }
  }

  return best;
}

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

// From the unit classes of netstorm.game 10.82.
const ICE_TOWER = 'rainblocker';
const CLOUD_FLOATER = 'rainballoon';
const WIND_TOWER = 'windblocker';
const CROSSBOW = 'windarcher';
const VANDER_TOWER = 'thunderarcher';
/** An Ice Tower grows back through thirteen of the fourteen pictures of growingrainblocker.type,
 * each shown for a fifteenth of 40 s: the first is skipped, since the step comes before the picture,
 * and the help picture of the type is only counted (FUN_004b7120). Measured in the game: 34.7 s. */
export const REGROW_FRAMES = 13;
/** The lines of the type that the 40 s are shared among. */
const REGROW_LINES = 15;
const REGROW_SECONDS = 40;
/** Ticks an Ice Tower takes to grow back. */
export const REGROW_TICKS = Math.round((REGROW_FRAMES * REGROW_SECONDS * TPS) / REGROW_LINES);

/**
 * A Temple, a Workshop and an Altar wait for the Priest to come up and take ten seconds; any other
 * unit waits for the Storm Power Stream and is there 0.6 s later. The hit points rise evenly over
 * that time whatever hits the unit meanwhile.
 */
function construct(world: World, b: Building): void {
  if (b.builder !== null) {
    const p = world.entities.get(b.builder);

    const able = p?.kind === 'priest' && p.state === 'normal';

    if (!able || !world.adjacentTo(p.x, p.y, b)) {
      // He was stopped on the way: struck down, sent elsewhere or cut off.
      if (!able || p.goal !== 'build' || p.target !== b.id) {
        abandon(world, b);
      }

      return;
    }

    b.builder = null;
  }

  b.rising--;
  const total = workTicks(world.def(b.type));
  b.hp = Math.max(1, Math.floor((b.hpMax * (total - b.rising)) / total));

  if (b.rising === 0) {
    drawFire(world, b);
  }

  if (b.rising === 0 && holdsIsland(world, b)) {
    const { cls, theme } = world.def(b.type);
    const owner = world.players.get(b.owner)!;
    owner.home ??= world.at(b.x, b.y);

    // "The island will change to reflect the theme of which ever temple you build."
    if (cls === 'Energy' && theme) {
      owner.theme = theme;
    }

    dominate(world, b.x, b.y);
  }
}

/** A Temple and an Outpost give their owner the island they stand on. */
function holdsIsland(world: World, b: Building): boolean {
  return b.type === OUTPOST || world.def(b.type).cls === 'Energy';
}

/** A site the Priest never reached is taken away and its whole price paid back. */
function abandon(world: World, b: Building): void {
  const refund = world.def(b.type).cost;
  removeBuilding(world, b);

  if (b.islet) {
    for (let y = b.y; y < b.y + b.fy; y++) {
      for (let x = b.x; x < b.x + b.fx; x++) {
        world.terrain[world.at(x, y)] = Terrain.Sky;
        world.owner[world.at(x, y)] = 0;
      }
    }

    world.invalidateTerrain();
  }

  earn(world.players.get(b.owner)!, refund);
  world.emit({ what: 'salvaged', who: b.owner, data: { id: b.id, type: b.type, refund } });
}

function regrow(world: World, b: Building): void {
  b.regrow--;

  if (b.regrow === 0) {
    b.hp = b.hpMax;
    b.killer = 0;
    drawFire(world, b);
  }
}

/**
 * "Certain defensive units, like Towers, can be interposed to force the attacker to choose a new
 * target": the moment a Tower or a Bulwark is done, every gun that was firing past it turns to it
 * (FUN_0047ff70, FUN_00481b40). An archer does if the straight way to its target leads over the
 * Tower, a cannon if the Tower stands in its line, and either only if the Tower is the nearer.
 * Nothing else makes a gun leave a target it can still hit. The Vander Tower fires at the air alone.
 */
function drawFire(world: World, tower: Building): void {
  if (world.def(tower.type).group !== 'blocker') {
    return;
  }

  for (const gun of world.entities.values()) {
    if (gun.kind !== 'building' || gun.target === null || !targetable(world, gun, tower)) {
      continue;
    }

    const def = world.def(gun.type);
    const target = world.entities.get(gun.target);

    if (target && passes(world, gun, def, target, tower)) {
      gun.target = tower.id;
      gun.lastHit = world.tick;
      gun.burst = 0;
    }
  }
}

/** Whether a gun fires past a Tower at something farther off. */
function passes(
  world: World,
  gun: Building,
  def: UnitDef,
  target: Entity,
  tower: Building,
): boolean {
  const [gx, gy] = centre2(gun);
  const [tx, ty] = centre2(tower);
  const far = ((tx - gx) * (tx - gx) + (ty - gy) * (ty - gy)) / CENTRE_SCALE;
  const box = hitBox(defOf(world, target), target);

  if (def.group === 'cannon') {
    return (
      far < nearness(def, gun.x, gun.y, box, true)
      && inLine(def, gun.x, gun.y, gun.facing, tower, hitBox(world.def(tower.type), tower))
    );
  }

  return (
    def.group === 'archer'
    && far < nearness(def, gun.x, gun.y, box, target.kind === 'flyer')
    && inRadius(world, gun, def, tower)
    && aimsAt(world, gun, tower)
    && liesBetween(gun, target, tower)
  );
}

/** Whether a gun that faces a side when laid turns to another later: the Sun Cannon alone. */
export function turns(type: string): boolean {
  return type === SUN_CANNON;
}

/** Units that are aimed when they are laid: cannons along their line of fire, the Crossbow into
 * its arc, the Wind Tower with its invulnerable back. */
export function facesWhenLaid(def: UnitDef): boolean {
  return def.group === 'cannon' || def.id === CROSSBOW || def.id === WIND_TOWER;
}

/** Twice the centre of an entity, to keep the halves of even footprints whole numbers. */
function centre2(e: Entity): [number, number] {
  const width = e.kind === 'building' ? e.fx : 1;
  const height = e.kind === 'building' ? e.fy : 1;
  return [e.x + e.x + width - 1, e.y + e.y + height - 1];
}

/** How far `to` lies from `from` along the facing and across it, in half cells. */
function alongAcross(from: Entity, to: Entity, facing: Facing): [number, number] {
  const [fx, fy] = centre2(from);
  const [tx, ty] = centre2(to);
  const [dx, dy] = DIRS[facing]!;
  return [(tx - fx) * dx + (ty - fy) * dy, (tx - fx) * dy - (ty - fy) * dx];
}

/** The squares of doubled lengths are four times the squares. */
const CENTRE_SCALE = 4;

/** Flyers and Aerial Transports: what only archers and anti-air guns can hit. */
function airborne(world: World, e: Entity): boolean {
  return 'type' in e && flies(world.def(e.type));
}

/** Whether this gun aims at such a target at all, wherever it stands. */
function aimsAt(world: World, b: Building, target: Entity): boolean {
  // The Vander Tower shoots at flyers only, and nothing can shoot down a Dust Devil. The Crossbow
  // shoots into its arc at both: "Crossbows can once again target air units" (DevLog 10.81 V1).
  if (b.type === CROSSBOW && !inArc(world.def(b.type), b.x, b.y, b.facing, target)) {
    return false;
  }

  if (airborne(world, target)) {
    return target.kind !== 'flyer' || world.def(target.type).hp > 0;
  }

  return b.type !== VANDER_TOWER;
}

/** "On three sides it takes normal damage, but on its curved back it is utterly invulnerable":
 * the Wind Tower takes nothing from a ground unit that stands on the side it was faced to, the
 * Arc Spire excepted. */
function shielded(target: Entity, from: Building | undefined): boolean {
  if (
    target.kind !== 'building'
    || target.type !== WIND_TOWER
    || !from
    || from.type === ARC_SPIRE
  ) {
    return false;
  }

  const [along, across] = alongAcross(target, from, target.facing);
  return along > 0 && Math.abs(across) <= along;
}

// Damage a destroyed Temple deals to everything around it (netstorm.game 10.82).
// The function below this constant tells what a unit of a given type deals.
const TEMPLE_BLAST = 400;
const BLAST_GROUPS: ReadonlySet<string> = new Set(['archer', 'cannon', 'anti-air']);

/**
 * "When shooting units explode they also damage every other unit nearby! They may explode from
 * that damage in a chain reaction. Temples also explode in this way." In the original a destroyed
 * archer, cannon or anti-air gun deals half of its full hit points plus one, and a Temple 400, to
 * everything with hit points in a square around its middle cell, whoever owns it and whether it
 * stands or flies: the square goes half its foot_x plus one either way on both axes (FUN_004578b0),
 * and whatever has a cell in it is hit. That is one cell around a 3×3 shooter; around a Temple two
 * to the west and north and one to the east and south, for eight cells have no middle one. The
 * damage belongs to the player who destroyed the unit. Salvage does not come through here.
 */
function explode(world: World, b: Building): void {
  const amount = blastDamage(world.def(b.type), b.hpMax);

  if (!amount) {
    return;
  }

  // ponytail: scans every entity for each explosion; use the cell index if blasts get frequent.
  for (const entity of world.entities.values()) {
    if (inBlast(world, b, entity)) {
      damage(world, b.killer, entity, amount);

      if (entity.kind === 'building' && entity.hp <= 0) {
        world.blasted.add(entity.id);
      }
    }
  }
}

/** Whether the explosion of the unit `b` reaches the other one. */
export function inBlast(
  world: WorldView,
  b: DeepReadonly<Building>,
  other: DeepReadonly<Entity>,
): boolean {
  const blast = squareAbout(b, Math.floor(b.fx / 2) + 1);
  return !isHeld(other) && overlaps(markOf(world, other), blast);
}

/** Damage a unit of this type deals around itself when it is destroyed, 0 if it does not explode. */
export function blastDamage(def: UnitDef, hpMax: number): number {
  if (def.cls === 'Energy') {
    return TEMPLE_BLAST;
  }

  return BLAST_GROUPS.has(def.group) ? Math.floor(hpMax / 2) + 1 : 0;
}

/** Take a building off the map. Its island, if it stood on one of its own, stays. */
export function removeBuilding(world: World, b: Building): void {
  for (let y = b.y; y < b.y + b.fy; y++) {
    for (let x = b.x; x < b.x + b.fx; x++) {
      world.occupant[world.at(x, y)] = 0;
    }
  }

  world.entities.delete(b.id);

  if (b.rising === 0 && !b.islet && holdsIsland(world, b)) {
    dominate(world, b.x, b.y);
  }
}

/**
 * "The player with the most Outposts on an island dominates. If two players build simultaneously,
 * the island may still remain unowned until one player creates another Outpost there." Called when
 * a Temple or an Outpost is finished or gone, with a cell of its island. A Temple counts as one
 * Outpost (FUN_00462e40): it makes its owner the lord of an empty island ("the owner of this temple
 * now controls this island", tutorial2), but not of one with as many Outposts of another's. With
 * neither on it the island is nobody's, and changes colour the moment its Temple falls, as the
 * original shows.
 */
function dominate(world: World, x0: number, y0: number): void {
  const cells: number[] = [];
  const seen = new Set<number>([world.at(x0, y0)]);
  const queue = [world.at(x0, y0)];
  const holds = new Map<number, Set<number>>();

  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;

    if (world.terrain[i] !== Terrain.Island) {
      continue;
    }

    cells.push(i);
    const b = world.building(world.occupant[i]!);

    if (b?.rising === 0 && holdsIsland(world, b)) {
      holds.set(b.owner, (holds.get(b.owner) ?? new Set()).add(b.id));
    }

    for (const [dx, dy] of DIRS) {
      const x = (i % W) + dx;
      const y = Math.floor(i / W) + dy;

      if (world.inside(x, y) && !seen.has(world.at(x, y))) {
        seen.add(world.at(x, y));
        queue.push(world.at(x, y));
      }
    }
  }

  const ranked = [...holds].sort((a, b) => b[1].size - a[1].size);
  const tied = ranked.length > 1 && ranked[0]![1].size === ranked[1]![1].size;
  const lord = ranked.length && !tied ? ranked[0]![0] : 0;

  for (const i of cells) {
    world.owner[i] = lord;
  }

  world.invalidateTerrain();
}

/** Units an air attack does nothing to: "invulnerable to air assault". */
const AIR_PROOF: ReadonlySet<string> = new Set(['thunderblocker', 'bulf']);

/**
 * Take hit points off an entity for a player. `from` is the gun that fired, for the Wind Tower's
 * back; `air` marks the strike of a flyer.
 */
export function damage(
  world: World,
  by: number,
  entity: Entity,
  amount: number,
  from?: Building,
  air = false,
): void {
  if (!('hp' in entity) || shielded(entity, from)) {
    return;
  }

  if (air && 'type' in entity && AIR_PROOF.has(entity.type)) {
    return;
  }

  // The Dust Devil has no hit points to lose.
  if (entity.kind === 'flyer' && world.def(entity.type).hp === 0) {
    return;
  }

  // A growing Ice Tower has nothing to hit, and a unit being built takes its hit points from the
  // progress of the work, whatever strikes it meanwhile.
  if (
    (entity.kind === 'building' && entity.regrow > 0)
    || ('rising' in entity && entity.rising > 0)
  ) {
    return;
  }

  // Nor can an Altar be hurt once the last rune is warded (FUN_00454780).
  if (
    entity.kind === 'building'
    && world.def(entity.type).cls === 'Altar'
    && sacrificing(world, entity.id)
  ) {
    return;
  }

  const before = entity.hp;

  // Any damage breaks a Priest's prayer off (FUN_004bd5a0).
  if (entity.kind === 'priest' && amount > 0) {
    breakPrayer(entity);
  }

  // A Priest cannot be destroyed: damage never takes him below one hit point.
  const least = entity.kind === 'priest' ? Math.min(1, before) : 0;
  entity.hp = Math.max(least, +(before - amount).toFixed(HP_DECIMALS));

  if (entity.kind === 'building' && before > 0 && entity.hp <= 0) {
    entity.killer = by;
  }

  // A priest is never destroyed by units, and only the shot that brings the unit down is paid.
  if (entity.kind !== 'priest' && entity.kind !== 'flyer' && before > 0 && entity.hp <= 0) {
    payFor(world, by, entity);
  }
}

/** "When you destroy an enemy unit you get 25% of its Storm Power value": pay a player for one.
 * Nothing is paid for an Ice Tower, even one dissolved for good, and what the killer is not paid
 * goes to new geysers (FUN_00458270). */
export function payFor(world: World, by: number, entity: Building | Transport): void {
  if (entity.type === ICE_TOWER) {
    return;
  }

  const value = unitValue(world, entity);
  const player = world.players.get(by);
  const amountPaid = player ? Math.floor((value * world.killReward) / PER_CENT) : 0;

  if (player && amountPaid > 0) {
    earn(player, amountPaid);
    world.emit({ what: 'reward', who: by, data: { id: entity.id, amount: amountPaid } });
  }

  feed(world, value - amountPaid);
}

function lockedTarget(world: World, b: Building, def: UnitDef): Entity | null {
  const target = b.target === null ? undefined : world.entities.get(b.target);

  if (!target) {
    return null;
  }

  if (def.group === 'cannon') {
    return targetable(world, b, target)
      && inSights(world, b, def, b.facing, target)
      && !hiddenBefore(world, b, def, b.facing, target)
      ? target
      : null;
  }

  return targetable(world, b, target) && inRadius(world, b, def, target) && aimsAt(world, b, target)
    ? target
    : null;
}

/** "All units will always choose the closest available target." */
function acquire(world: World, b: Building, def: UnitDef): Entity | null {
  if (def.group !== 'cannon') {
    return radiusTarget(world, b, def);
  }

  if (!selfAiming(def)) {
    return lineTarget(world, b, def, b.facing)?.entity ?? null;
  }

  let best: { entity: Entity; far: number } | null = null;

  for (const facing of FACINGS) {
    const hit = lineTarget(world, b, def, facing);

    if (hit && (!best || hit.far < best.far)) {
      best = hit;
      b.facing = facing; // turning is instant here; the original has a turning speed
    }
  }

  return best?.entity ?? null;
}

export function targetable(world: World, b: { owner: number }, target: Entity): boolean {
  switch (target.kind) {
    case 'building':
      // A unit being built is no target until it is done.
      return (
        world.hostile(b.owner, target.owner)
        && target.regrow === 0
        && target.rising === 0
        && target.invisible === 0
      );
    case 'priest':
      return (
        world.hostile(b.owner, target.owner)
        && target.invisible === 0
        // "Knocked out": a Priest beaten down to his last point is left alone till he has more.
        && target.hp > 1
        && (target.state === 'normal' || target.state === 'down')
      );
    case 'transport':
      return (
        world.hostile(b.owner, target.owner)
        && target.hp > 0
        && target.rising === 0
        && target.invisible === 0
      );
    case 'flyer':
      return world.hostile(b.owner, target.owner) && target.hp > 0 && target.invisible === 0;
    case 'crystal':
    case 'geyser':
    case 'obelisk':
      return false;
  }
}

function inRadius(world: World, b: Building, def: UnitDef, target: Entity): boolean {
  const range = airborne(world, target) ? def.airRange || def.range : def.range;
  return inCircle(def, b.x, b.y, range, hitBox(defOf(world, target), target));
}

/** The definition of whatever a gun may fire at. */
function defOf(world: World, e: Entity): UnitDef {
  return world.def('type' in e ? e.type : 'priest');
}

/** Whether a cannon that faces this way hits a target where it is. */
function inSights(
  world: World,
  b: Building,
  def: UnitDef,
  facing: Facing,
  target: Entity,
): boolean {
  if (airborne(world, target) && (target.kind !== 'transport' || !skims(world, target))) {
    return false;
  }

  const type = defOf(world, target);
  return inLine(def, b.x, b.y, facing, footOf(type, target), hitBox(type, target));
}

/** Whether an unseen Tower stands nearer than the target: "invisible blockers will still block".
 * Nothing else stops a shot: a cannon fires over whatever it does not aim at (Missile.cpp). */
function hiddenBefore(
  world: World,
  b: Building,
  def: UnitDef,
  facing: Facing,
  target: Entity,
): boolean {
  const far = nearness(def, b.x, b.y, hitBox(defOf(world, target), target), true);

  for (const e of world.entities.values()) {
    if (
      e.kind === 'building'
      && e.invisible > 0
      && e.rising === 0
      && e.regrow === 0
      && world.def(e.type).group === 'blocker'
      && world.hostile(b.owner, e.owner)
      && inSights(world, b, def, facing, e)
      && nearness(def, b.x, b.y, hitBox(world.def(e.type), e), true) < far
    ) {
      return true;
    }
  }

  return false;
}

/** The nearest enemy on a cannon's line, if no unseen Tower blocks the way to it. */
function lineTarget(
  world: World,
  b: Building,
  def: UnitDef,
  facing: Facing,
): { entity: Entity; far: number } | null {
  let best: Entity | null = null;
  let far = Infinity;

  for (const e of world.entities.values()) {
    if (!targetable(world, b, e) || !inSights(world, b, def, facing, e)) {
      continue;
    }

    const near = nearness(def, b.x, b.y, hitBox(defOf(world, e), e), false);

    if (near < far) {
      best = e;
      far = near;
    }
  }

  return best && !hiddenBefore(world, b, def, facing, best) ? { entity: best, far } : null;
}

/** The closest enemy within reach all around, a flyer before anything else. */
function radiusTarget(world: World, b: Building, def: UnitDef): Entity | null {
  let best: Entity | null = null;
  let far = Infinity;

  for (const e of world.entities.values()) {
    if (!targetable(world, b, e) || !inRadius(world, b, def, e) || !aimsAt(world, b, e)) {
      continue;
    }

    const near = nearness(def, b.x, b.y, hitBox(defOf(world, e), e), e.kind === 'flyer');

    if (near < far) {
      best = e;
      far = near;
    }
  }

  return best;
}
