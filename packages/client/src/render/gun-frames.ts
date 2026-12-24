/**
 * The frames of the guns: how their barrels turn, charge and fire, and what each did last.
 */
import {
  SUN_CANNON_FLAT,
  sunCannonTurn,
  ARM_BUILT,
  bearingTo,
  discSpin,
  TPS,
  SUN_CANNON_RAISED,
  SUN_CANNON_FIRE,
  CROSSBOW_PER_FACING,
  armSlot,
  SUN_CANNON_STEP,
  THUNDER_CANNON_FIRE,
  type DeepReadonly,
  type Building,
  type WorldView,
} from '@netstorm/sim';

/** What a gun was seen to do, so that its turns and shots play over the ticks after them. */
export interface Gun {
  /** The tick it was last looked at, so that it is read once a tick. */
  tick: number;
  cooldown: number;
  barrel: number;
  /** The tick it last fired, or started a cycle that ends in a shot. */
  fired: number;
  /** A Sun Cannon's turn: the slots its barrel passes, from the tick it began. */
  turn: { path: number[]; start: number } | null;
  /** A Disc Thrower's spin: where its arm started, the bearing it throws at, and the length. */
  spin: { from: number; bearing: number; start: number; throw: number; end: number } | null;
}

/* biome-ignore-start lint/style/noMagicNumbers: slot counts and frame groups of the .type files */
/** The Crossbow's five frames to each of its twenty bearings (guns.ts `CROSSBOW_BEARINGS`), and
 * the frame of a bearing by ticks since a shot. */
export const CROSSBOW = { shot: 5, reload: [4, 3, 2, 2, 1, 1] } as const;
export const CROSSBOW_SLOTS = CROSSBOW.shot;

/** The Ice Cannon has three frames to a facing, the Thunder Cannon nine: at rest, then eight it
 * charges through, 0.5 s each, the last the one it fires on (GunAnim.cpp). */
const ICE_CANNON_FRAMES = 3;
const ICE_CANNON_FRAME = 0.08;
export const THUNDER_CANNON_FRAMES = 9;
/** Of the Thunder Cannon's nine frames, the first to the sixth of its charge are no more than the
 * light that climbs its neck, and go over the gun at rest; from the seventh on each is the whole gun. */
export const THUNDER_CANNON_WHOLE = 7;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/**
 * What a gun has done since it was last looked at: a Sun Cannon whose barrel moved has begun to
 * turn; any other gun whose cooldown went up has fired, or begun the cycle that ends in a shot,
 * unless it has no target: then it counts the time to its next look for one.
 */
export function gunOf(
  guns: Map<number, Gun>,
  b: DeepReadonly<Building>,
  tick: number,
  world: WorldView,
): Gun {
  const known = guns.get(b.id);

  if (!known) {
    const gun = {
      tick,
      cooldown: b.cooldown,
      barrel: b.barrel,
      fired: -Infinity,
      turn: null,
      spin: null,
    };
    guns.set(b.id, gun);
    return gun;
  }

  if (known.tick === tick) {
    return known;
  }

  const turned = b.type === 'suncannon' && b.barrel !== known.barrel;

  if (turned) {
    const from = known.barrel < 0 ? SUN_CANNON_FLAT : known.barrel;
    known.turn = { path: sunCannonTurn(from, b.facing), start: tick };
  } else if (b.target !== null && b.cooldown > known.cooldown) {
    known.fired = tick;
    const target = world.entities.get(b.target);

    if (b.type === 'sunarcher' && target) {
      const from = known.barrel < 0 ? ARM_BUILT : known.barrel;
      const bearing = bearingTo(b.x + b.fx / 2, b.y + b.fy / 2, target.x + 1 / 2, target.y + 1 / 2);
      const spin = discSpin(from, bearing);
      known.spin = { from, bearing, start: tick, throw: spin.throw * TPS, end: spin.end * TPS };
    }
  }

  known.tick = tick;
  known.barrel = b.barrel;
  known.cooldown = b.cooldown;
  return known;
}

/**
 * The frame a gun fires on, whose launch point (muzzles.ts) its missile leaves from: a Sun
 * Cannon's raised barrel plus 24, a Thunder Cannon's eighth frame, the last of an Ice Cannon's
 * three, a Crossbow's fifth to its bearing, and the arm of a Disc Thrower as it throws.
 */
export function shotFrame(b: DeepReadonly<Building>, guns: Map<number, Gun>): number | null {
  switch (b.type) {
    case 'suncannon':
      return SUN_CANNON_RAISED[b.facing]! + SUN_CANNON_FIRE;
    case 'thundercannon':
      return b.facing * THUNDER_CANNON_FRAMES + THUNDER_CANNON_FRAMES - 1;
    case 'raincannon':
      return b.facing * ICE_CANNON_FRAMES + ICE_CANNON_FRAMES - 1;
    case 'windarcher':
      return (
        (b.barrel < 0 ? b.facing * CROSSBOW_PER_FACING : b.barrel) * CROSSBOW.shot
        + CROSSBOW.shot
        - 1
      );
    case 'sunarcher': {
      const spin = guns.get(b.id)?.spin;
      return spin ? armSlot(spin.from, spin.bearing, spin.throw / TPS) : null;
    }
    default:
      return null;
  }
}

/** The slot of the Disc Thrower's arm its disc sits on: from the start of a spin to the throw. */
export function discOnArm(
  b: DeepReadonly<Building>,
  guns: Map<number, Gun>,
  tick: number,
): number | null {
  const spin = b.type === 'sunarcher' ? guns.get(b.id)?.spin : undefined;
  return spin && tick - spin.start < spin.throw
    ? armSlot(spin.from, spin.bearing, (tick - spin.start) / TPS)
    : null;
}

/** The slot of a Sun Cannon: flat as built, then each frame of its turn for 0.2 s, raised when it
 * is done, and its fire frame on the tick it fires (0.07 s in the original). */
export function sunCannonSlot(b: DeepReadonly<Building>, gun: Gun, tick: number): number {
  const raised = SUN_CANNON_RAISED[b.facing]!;

  if (gun.fired === tick) {
    return raised + SUN_CANNON_FIRE;
  }

  if (gun.turn) {
    const { path, start } = gun.turn;
    // The first frame of a turn comes at once, as every anim of GunAnim.cpp starts.
    const step = 1 + Math.floor((tick - start) / (SUN_CANNON_STEP * TPS));
    return path[Math.min(step, path.length - 1)]!;
  }

  return b.barrel < 0 ? SUN_CANNON_FLAT : b.barrel;
}

/**
 * The Ice Cannon cycles the three frames of its facing, 0.08 s each, while it has a target, its
 * rest included (GunAnim.cpp). `ticks` may fall between ticks: the renderer turns these frames
 * faster than the simulation steps.
 */
export function iceCannonSlot(b: DeepReadonly<Building>, ticks: number): number {
  const frame =
    b.target === null ? 0 : Math.floor(ticks / (ICE_CANNON_FRAME * TPS)) % ICE_CANNON_FRAMES;
  return b.facing * ICE_CANNON_FRAMES + frame;
}

/** The Thunder Cannon from the start of its cycle: frames 1 to 7, 0.5 s each, then 8, the one it
 * fires on, and back at rest 0.125 s later. */
export function thunderCannonFrame(since: number): number {
  const release = THUNDER_CANNON_FIRE.release * TPS;

  if (since < 0 || since > release) {
    return 0;
  }

  return since === release
    ? THUNDER_CANNON_FRAMES - 1
    : 1 + Math.floor(since / (THUNDER_CANNON_FIRE.frame * TPS));
}

/** Of the Crossbow's five frames to a bearing: +4 as it fires, then +3, +2, +1 and +0, loaded,
 * 0.2 s each, firing again at the end of the 0.8 s (GunAnim.cpp, FUN_0047c820). */
export function crossbowFrame(since: number): number {
  return since >= 0 && since < CROSSBOW.reload.length ? CROSSBOW.reload[since]! : 0;
}
