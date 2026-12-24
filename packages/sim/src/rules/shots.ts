/**
 * Shots on their way: how long a missile flies, and what it does where it lands.
 */
import { CLOUD_FLOATER, ICE_CANNON } from '../unit-types.js';
import { TPS, DIRS, type Shot, type Entity, type Building, type Living } from '../state.js';
import type { World } from '../world.js';
import { airborne, targetable, centre2 } from './aiming.js';
import { LIGHTNING, PER_CENT } from './combat.js';
import { damage } from './damage.js';

/** A missile that has no gun behind it any more deals this share of the Ice Cannon's damage rate,
 * whichever gun fired it, and so does a ricochet (Missile.cpp). */
const STRAY_SHARE = 0.6;
/** After half a minute without a hit the next one deals no more than three seconds' worth. */
const LONG_SILENCE = 30;
const AFTER_SILENCE = 3;

/* biome-ignore-start lint/style/noMagicNumbers: speeds of Missile.cpp in netstorm.game 10.82 */
/** Cells a missile flies in a second: 35 for the bolt of the Crossbow and the disc of the Disc
 * Thrower, 20 for the rest. */
const FAST_MISSILES: ReadonlySet<string> = new Set(['windarcher', 'sunarcher']);
const FAST_SPEED = 35;
const MISSILE_SPEED = 20;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** Ticks a gun's missile takes from the middle of the gun to the middle of its target; 0 when the
 * hit is at once. */
export function missileTicks(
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
export function land(world: World, shot: Shot): void {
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
