/**
 * Which frame of its type an entity shows on a tick. Frames are named by "slot": the number of the
 * frame's line in the .type file, as scripts/unshp.py counts them. scripts/anim-frames.py ships the
 * slots listed here. One frame is shown per tick; the original's frame rates are not read (`?`).
 */
import { THUNDER_CANNON_FIRE } from '@netstorm/sim';
import {
  ALTAR_UPGRADE_SECONDS,
  ARM_BUILT,
  SUN_CANNON_FIRE,
  SUN_CANNON_FLAT,
  SUN_CANNON_RAISED,
  SUN_CANNON_STEP,
  armSlot,
  atAltar,
  barriers,
  bearingTo,
  captiveOf,
  CROSSBOW_BEARINGS,
  CROSSBOW_PER_FACING,
  REGROW_FRAMES,
  REGROW_TICKS,
  discSpin,
  refuelling,
  signStarts,
  sunCannonTurn,
  RUNE_SIGN,
  RUNE_STAIRS,
  RUNES,
  TPS,
  Terrain,
  type Building,
  type DeepReadonly,
  type Entity,
  type Priest,
  type Transport,
  type WorldView,
} from '@netstorm/sim';

type Slot = readonly [type: string, slot: number];

import { MEDALLION, SHADOW_BASE } from './slots.js';
import type { VisualState, VisualStates } from './presentation.js';

export { MEDALLION, SHADOW_BASE, SLOT_COUNTS, SPELL_TYPES } from './slots.js';

/** What the choice of a frame may look at besides the entity itself. */
export interface Scene {
  world: WorldView;
  /** Which way each walker last went, so that it stands as it stopped. */
  headings: Map<number, number>;
  /** Where on its ring of turning frames each unit that turns has come to. */
  aims: Map<number, number>;
  /** When each entity entered its visual state, for a walk that starts on the step. */
  states: VisualStates;
  /** What each gun did last: see `gunOf`. */
  guns: Map<number, Gun>;
  /** When each Whirlibase was last seen busy with a launch: its dome stays open after it. */
  launches: Map<number, number>;
  /** When the captive of each Altar struggles: see `struggleOf`. */
  struggles: Map<number, Struggle>;
}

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
/** Types whose first slots are one cycle played over and over, with its length. */
const LOOPS: Readonly<Record<string, number>> = {
  sunflyer: 8,
  windflyer: 13,
  rainflyer: 16,
  rainballoon: 20,
  // Buildings: the Thunder Temple's frames are whole. So are the Sun Generator's eight, but nothing
  // in the original turns it: it stands on the first, as a recording of the game shows.
  sunbattery: 1,
  windbattery: 1,
  rainbattery: 1,
  thunderbattery: 1,
  thundervortex: 8,
  sunblocker: 1,
  thunderblocker: 1,
  thunderfence: 1,
  outpost: 1,
  // The Air Ship and the Balloon are a single picture too.
  sunballoon: 1,
  windballoon: 1,
};
/**
 * A geyser is its rock (slot 49, the "baseframe" of geyser.type) and its steam. The first 17 slots
 * are whole pictures, rock and a tall plume; the next two runs of 16 are the plume alone, lower
 * each time, and go over the rock. `over` is the part of its stock it has more than, and `frame`
 * the seconds of a frame: the lower the plume the slower (FUN_004aa8a0 of netstorm.game 10.82).
 */
const GEYSER_ROCK = 49;
const PLUMES: readonly { over: number; first: number; frames: number; frame: number }[] = [
  { over: 0.75, first: 0, frames: 17, frame: 0.03 },
  { over: 0.5, first: 17, frames: 16, frame: 0.06 },
  { over: 0, first: 33, frames: 16, frame: 0.09 },
];
const NUGGET_CYCLE = 9;
/** A carried crystal or captive shows over its carrier in flashes and then no more. Measured in the
 * original on a Golem and on a Priest: four flashes of 0.2 s, 0.4 s apart, in ticks. */
const CARGO_FLASH = { count: 4, on: 2, every: 4 } as const;

/**
 * Units with frames of walking for each heading. `groups` gives, for each of the eight headings
 * (north, then clockwise), which group of `frames` slots shows it; `idle` is the default frame of
 * the .type file, shown until the unit has walked.
 *  - Golem and Priest: groups A to H, the eight headings in order.
 *  - Bulf: north, east, south, west. Sail Skater: north, west, south, east. A diagonal step takes
 *    the east or the west group (ours: the files have none for it).
 */
const WALKERS: Readonly<
  Record<string, { groups: readonly number[]; frames: number; idle: number; turn?: Turn }>
> = {
  sunwalker: { groups: [0, 1, 2, 3, 4, 5, 6, 7], frames: 8, idle: 5 },
  priest: { groups: [0, 1, 2, 3, 4, 5, 6, 7], frames: 8, idle: 18 },
  // The Bulf turns through 24 frames from north, six to a quarter turn; the way back,
  // anticlockwise, has pictures of its own (FUN_004b0f50).
  bulf: {
    groups: [0, 1, 1, 1, 2, 3, 3, 3],
    frames: 8,
    idle: 10,
    turn: { first: 32, back: 56, size: 24, step: 6 },
  },
  // The Sail Skater's 20 frames of turning go from north to west, south and east, the order of
  // its groups: five to a quarter turn.
  windwalker: {
    groups: [0, 3, 3, 3, 2, 1, 1, 1],
    frames: 4,
    idle: 5,
    turn: { first: 16, size: 20, step: 5 },
  },
};

/** A ring of frames a unit turns through: its first slot, its length, and how far apart on it
 * the unit's groups of frames lie. One step is taken per tick, the shorter way round (ours). */
interface Turn {
  first: number;
  /** The same ring as shown turning anticlockwise, for a type that has one. */
  back?: number;
  size: number;
  step: number;
}

/** The Crossbow's five frames to each of its twenty bearings (guns.ts `CROSSBOW_BEARINGS`), and
 * the frame of a bearing by ticks since a shot. */
const CROSSBOW = { shot: 5, reload: [4, 3, 2, 2, 1, 1] } as const;
export const CROSSBOW_SLOTS = CROSSBOW.shot;
/** The frames of a Sacrifice in the Altar type, after the horns and the struggling captive, 0.12 s
 * each; the first is over at once (dais.cpp, FUN_00455fd0). */
export const SACRIFICE = { first: 15, frames: 74, frame: 0.12 } as const;

/** The Ice Cannon has three frames to a facing, the Thunder Cannon nine: at rest, then eight it
 * charges through, 0.5 s each, the last the one it fires on (GunAnim.cpp). */
const ICE_CANNON_FRAMES = 3;
const ICE_CANNON_FRAME = 0.08;
const THUNDER_CANNON_FRAMES = 9;
/** Of the Thunder Cannon's nine frames, the first to the sixth of its charge are no more than the
 * light that climbs its neck, and go over the gun at rest; from the seventh on each is the whole gun. */
const THUNDER_CANNON_WHOLE = 7;
/** The frames of a Sun Barricade's post, and of an Acid Barricade's with the ticks of each. */
const SUN_POST = 9;
const ACID_POST = 3;
const ACID_STEP = 3;
/** Temples that are a still picture with a moving one laid over it: the slot of the building and
 * the first slot and length of what moves, 0.08 s a frame (FUN_005212e0, FUN_00521500). */
const TEMPLES: Readonly<Record<string, { base: number; first: number; cycle: number }>> = {
  windvortex: { base: 13, first: 0, cycle: 13 },
  rainvortex: { base: 0, first: 1, cycle: 14 },
};
const TEMPLE_FRAME = 0.08;
/**
 * The Disc Thrower is a base (slot 32) with an arm laid over it, which a spring spins round about
 * four times before each throw (guns.ts `armSlot`).
 */
const DISC_THROWER = { base: 32 } as const;
/**
 * The Man o' War Pool plays its frames once over the time it takes to send a flyer up
 * (rules/flyers.ts), counted by its cooldown. The Devil Maker turns its six frames round.
 */
const AIR_BASES: Readonly<Record<string, { ticks: number; frames: number }>> = {
  rainaviary: { ticks: 24, frames: 13 },
};
const DEVIL_MAKER_FRAMES = 6;
/**
 * The Whirlibase (FUN_0046e060), a step every 0.2 s: its windows (slots 27 to 30) flicker up and
 * down for 6 s, then the Whirligig rises (12 to 26) as the dome opens under it, two frames ahead.
 * After the launch the dome stands open for 3 s and closes in 2. A Whirligig home to refuel sets
 * the windows flickering alone. Lengths in ticks.
 */
const WHIRLIBASE = {
  step: 2,
  windows: { first: 27, last: 30, ticks: 60 },
  rise: { first: 12, last: 26, dome: 9 },
  open: { slot: 10, ticks: 30 },
} as const;
/**
 * The Crystal Crab steps every 0.08 s and only as it goes: ten frames side on, east or west, then
 * ten going north or south (FUN_004afd00). It is laid on the default frame of its .type file.
 */
const CRAB = { type: 'rainwalker', frames: 10, perTick: 1.25, idle: 2 } as const;
/** The headings on which the Crab shows its side: north-east clockwise to south-east and back up
 * the west. The original only steps along rows and columns; the diagonals are ours. */
const CRAB_SIDEWAYS: ReadonlySet<number> = new Set([1, 2, 3, 5, 6, 7]);
/**
 * The Devil Maker's cycle (FUN_0046ed00): its frames turn faster and faster for 2 s, a step every
 * 0.05·(t − 2)² s (here never more than one a tick); from 4 s a Dust Devil forms beside it, its
 * slots 13 to 21 at 4.5 a second, and it is let go at 6 s.
 */
const DEVIL_SPIN = { until: 2, step: 0.05 } as const;
const DEVIL_FORMS = { from: 4, first: 13, last: 21, perSecond: 4.5 } as const;
/**
 * A Workshop's frame groups A to D are its Levels I to IV, the building growing with each
 * (Factory.cpp of netstorm.game 10.82). Only the first picture of a group is the whole building; the
 * others are no more than what changes on it, the light in the windows of the Sun Workshop and the
 * water of the Rain one, and go over it. The Rain Workshop goes round the three of its group, half
 * a second each; the Sun Workshop shows one of its four for eight seconds, then one at random again
 * (FUN_004615b0, FUN_00462b20).
 */
const WORKSHOP_GROUP: Readonly<Record<string, number>> = {
  sunfactory: 4,
  windfactory: 1,
  rainfactory: 3,
  thunderfactory: 1,
};
/** Seconds a frame of a Rain Workshop, and of a Sun one. */
const RAIN_WORKSHOP_FRAME = 0.5;
const SUN_WORKSHOP_FRAME = 8;
const HASH = [0x9e3779b1, 0x85ebca77, 0xc2b2ae3d] as const;
const HASH_SHIFT = 15;
/**
 * An Altar is two pictures: the ring (type Dais) and the horns over it (type Altar). The ring
 * shows how many of the five runes are warded: a still for each count (slots 3, 14, 25, ... for
 * Level 1; the ring of Level 2 from slot 64, of Level 3 from 120, the table at 0x005fc85c of
 * dais.cpp) and ten frames of the next one's stairs falling. The horns hold the captive, who struggles
 * through 13 frames. A Priest warding a rune chants the 18 frames of that stage, after his 77 other
 * slots. In the Sacrifice the ring has no horns in its picture, for they burn away: of the seven
 * such frames of each Level the original goes through three and stays on the third, since it works
 * out the others and never sets them (dais.cpp, FUN_00454400).
 */
const DAIS = {
  rings: [3, 64, 120],
  stage: 11,
  frames: 10,
  alight: [176, 183, 190],
  flickers: 3,
} as const;
/**
 * A rune: its sign (type Rune, a slot for each) grows on its plate for 10 s, as a building does
 * (FUN_004540d0), then its stairs fall, 0.1 s a frame (FUN_00456ae0), while the Priest is off to the
 * next. `at` is where each plate is, in pixels from the hot spot of the ring: _shapes.shp has it
 * before the ring's frame for that rune, and the original takes it from Level 1 whatever the Level
 * (FUN_00453750).
 */
const SIGN = {
  stair: 0.1,
  at: [
    [-89, -46],
    [-76, -3],
    [-11, -1],
    [-4, -44],
    [-38, -65],
  ],
} as const;
/** An Altar's Upgrade: 45 frames of 0.12 s from Level 1 to 2 (type DaisExtraFrames, slots 0 to
 * 44), and from 2 to 3 (45 to 89); the horns are hidden meanwhile (dais.cpp, FUN_00454140). */
const ALTAR_UPGRADE = { frames: 45, frame: 0.12 } as const;
const HORNS = { empty: 0, struggle: 1, frames: 13, frame: 0.08 } as const;
/** The captive struggles once 3 s after he is chained and then every 3 to 5 s, two times in five
 * with the frames run backwards (dais.cpp, FUN_004546e0, FUN_00455fd0). */
const STRUGGLE = { every: 3, spread: 2, backwards: 0.4 } as const;
/** A chant runs through the frames of its rune and then again from the fifth on, 0.08 s each, with
 * a beam to be heard at the fifteenth (Priest.cpp, FUN_004bd360). */
const CHANT = { first: 77, frames: 18, again: 4, beam: 14, frame: 0.08 } as const;
/** The golden ring round a floating Priest: a turn of 30 frames in 2.43 s in the recorded game. */
const FORCE_FIELD = { frames: 30, frame: 0.08 } as const;
/** The Priest's twelve frames of floating, after his 65 slots of walking. The original turns to them
 * when he is struck down or has no ground under him, with his force field round him both times
 * (Priest.cpp of netstorm.game 10.82; seen in the game). */
const FLOAT = { first: 65, frames: 12 } as const;
/** Slots of the Manabolt type by the Fury of what is being built. */
export const MANA_BOLTS: Readonly<Record<string, number>> = {
  wind: 0,
  rain: 1,
  thunder: 2,
  sun: 3,
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** Whether a Priest hangs in his force field: struck down, or with no ground under him. */
export function floating(priest: DeepReadonly<Priest>, world: WorldView): boolean {
  const hanging = world.terrain[world.at(priest.x, priest.y)] === Terrain.Sky;
  return priest.state === 'down' || (priest.state === 'normal' && hanging);
}

/** Move a unit one step round its ring toward where it should point; where it is now. */
function turnTo(aims: Map<number, number>, id: number, want: number, size: number): number {
  const at = aims.get(id) ?? want;
  const ahead = (want - at + size) % size;
  const next = ahead === 0 ? at : (at + (ahead * 2 <= size ? 1 : size - 1)) % size;
  aims.set(id, next);
  return next;
}

/** The picture of a geyser and the plume laid over it, `ticks` into the battle, fractions of a tick
 * included. While it is nearly full the two are one picture; run dry it is a rock. */
function geyserSlots(stock: number, whole: number, ticks: number): [Slot, Slot | null] {
  const plume = PLUMES.find(({ over }) => stock / whole > over);

  if (!plume) {
    return [['geyser', GEYSER_ROCK], null];
  }

  const at = plume.first + (Math.floor(ticks / TPS / plume.frame) % plume.frames);
  return plume.first === 0
    ? [['geyser', at], null]
    : [
        ['geyser', GEYSER_ROCK],
        ['geyser', at],
      ];
}

/** What moves over a Temple, `ticks` into the battle; null over one that is a single picture. */
function templeOver(type: string, ticks: number): Slot | null {
  const temple = TEMPLES[type];
  return temple
    ? [type, temple.first + (Math.floor(ticks / TPS / TEMPLE_FRAME) % temple.cycle)]
    : null;
}

/** What of a unit runs by the clock, not by the step: its picture, and what lies over it; null for
 * one that does not. */
export function clockSlots(
  entity: DeepReadonly<Entity>,
  ticks: number,
  world: WorldView,
): { body: Slot | null; over: Slot | null } | null {
  if (entity.kind === 'geyser') {
    const [body, over] = geyserSlots(entity.stock, world.geyserStock, ticks);
    return { body, over };
  }

  const over =
    entity.kind === 'building' && entity.rising === 0 ? templeOver(entity.type, ticks) : null;
  return over && { body: null, over };
}

/** The frame of a finished Workshop within the group of its Level; 0 is the building by itself. */
function workshopFrame(b: DeepReadonly<Building>, tick: number, frames: number): number {
  switch (b.type) {
    case 'rainfactory':
      return Math.floor(tick / (RAIN_WORKSHOP_FRAME * TPS)) % frames;
    case 'sunfactory':
      return chance(b.id, Math.floor(tick / (SUN_WORKSHOP_FRAME * TPS)), frames);
    default:
      return 0;
  }
}

/** One of so many at random, the same each time for one thing's turn. */
function chance(id: number, turn: number, among: number): number {
  const mixed = Math.imul(Math.imul(id + 1, HASH[0]) ^ Math.imul(turn + 1, HASH[1]), HASH[2]);
  return ((mixed ^ (mixed >>> HASH_SHIFT)) >>> 0) % among;
}

/* biome-ignore-start lint/style/noMagicNumbers: the frame clocks of BaseFlyerProcess */
/** A Whirligig's rotor: its eight frames over 0.145356 s (FUN_0046bd70). */
const WHIRLIGIG_PERIOD = 0.145356;
const WHIRLIGIG_LAST = 7;
/** Seconds a frame of a Dust Devil (FUN_0046c280) and of a Man o' War (FUN_0046c160). */
const FLYER_FRAME: Readonly<Record<string, number>> = { windflyer: 0.08, rainflyer: 0.1 };
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** A Man o' War strikes on this frame (FUN_0046c160). */
const STRIKE_FRAME = 6;

/**
 * The slot a flyer shows `ticks` into the battle, fractions of a tick included: the original
 * turns them by the clock, not by the step. A Whirligig's rotor starts where its id puts it, a
 * Man o' War's frames run on from its last strike, at `struck`.
 */
export function flyerSlot(type: string, id: number, ticks: number, struck?: number): number {
  const seconds = (struck === undefined ? ticks : ticks - struck) / TPS;

  if (type === 'sunflyer') {
    const phase = (id % WHIRLIGIG_PERIOD) / WHIRLIGIG_PERIOD;
    return Math.round((WHIRLIGIG_LAST * ((seconds + phase) % WHIRLIGIG_PERIOD)) / WHIRLIGIG_PERIOD);
  }

  const frame = FLYER_FRAME[type];
  const first = struck === undefined ? 0 : STRIKE_FRAME;
  return frame ? (first + Math.floor(seconds / frame)) % LOOPS[type]! : 0;
}

/** The slot of the shadow that lies under a slot, for the types that have shadows. */
export function shadowOf(slot: Slot | null): Slot | null {
  const base = slot ? SHADOW_BASE[slot[0]] : undefined;
  return slot && base !== undefined ? [slot[0], base + slot[1]] : null;
}

/** Heading of a step, 0 north and clockwise to 7 north-west; undefined for no step. */
export function heading(dx: number, dy: number): number | undefined {
  /* biome-ignore-start lint/style/noMagicNumbers: the headings themselves */
  const HEADINGS = [
    [7, 0, 1],
    [6, undefined, 2],
    [5, 4, 3],
  ] as const;
  /* biome-ignore-end lint/style/noMagicNumbers: see above */
  return HEADINGS[Math.sign(dy) + 1]![Math.sign(dx) + 1];
}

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
function sunCannonSlot(b: DeepReadonly<Building>, gun: Gun, tick: number): number {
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
function thunderCannonFrame(since: number): number {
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
function crossbowFrame(since: number): number {
  return since >= 0 && since < CROSSBOW.reload.length ? CROSSBOW.reload[since]! : 0;
}

/** The step of 0.12 s a Sacrifice is at since the last rune, or null when none is under way. An
 * Upgrade has pictures of its own. */
function sacrificeStep(
  b: DeepReadonly<Building>,
  captive: DeepReadonly<Priest> | undefined,
): number | null {
  return captive && captive.runes >= RUNES && b.upgrading === 0
    ? Math.floor(captive.runeTimer / (SACRIFICE.frame * TPS))
    : null;
}

/** The ring of an Altar: being built, at rest, with the stairs of the last rune falling, or alight in
 * the Sacrifice. */
function daisSlot(b: DeepReadonly<Building>, world: WorldView): Slot {
  // It goes up whole, horns and all: they are in the frame at rest too.
  if (b.rising > 0) {
    return ['dais', DAIS.rings[0]];
  }

  if (b.upgrading > 0) {
    const elapsed = Math.round(ALTAR_UPGRADE_SECONDS * TPS) - b.upgrading;
    const frame = Math.min(
      ALTAR_UPGRADE.frames - 1,
      Math.floor(elapsed / (ALTAR_UPGRADE.frame * TPS)),
    );
    return ['daisextraframes', b.upgrades * ALTAR_UPGRADE.frames + frame];
  }

  const captive = captiveOf(world, b.id);
  const step = sacrificeStep(b, captive);

  if (step !== null) {
    return ['dais', DAIS.alight[b.upgrades]! + Math.min(step, DAIS.flickers - 1)];
  }

  const warded = captive?.runes ?? 0;
  const ring = DAIS.rings[Math.min(b.upgrades, DAIS.rings.length - 1)]!;

  // An Altar being Upgraded aside, five warded runes are a Sacrifice, so these are at most four.
  if (captive && warded > 0 && captive.runeTimer < RUNE_STAIRS) {
    const fallen = Math.floor(captive.runeTimer / (SIGN.stair * TPS));
    return ['dais', ring + (warded - 1) * DAIS.stage + 1 + fallen];
  }

  return ['dais', ring + warded * DAIS.stage];
}

/** The sign growing on the plate of the rune being warded at an Altar: its slot, where it hangs from
 * the hot spot of the ring, and how much of it is there. Null when none is; once the stairs fall it
 * is in the frames of the ring. */
export function signOn(
  b: DeepReadonly<Building>,
  world: WorldView,
): { slot: Slot; at: readonly [number, number]; share: number } | null {
  const captive = b.type === 'altar' && b.upgrading === 0 ? captiveOf(world, b.id) : undefined;
  const at = captive && SIGN.at[captive.runes];

  if (!at || captive.runeTimer < signStarts(captive.runes)) {
    return null;
  }

  return {
    slot: ['rune', captive.runes],
    at,
    share: (captive.runeTimer - signStarts(captive.runes)) / RUNE_SIGN,
  };
}

/** The frame of a Devil Maker `ticks` into its cycle: the steps it has turned. */
function devilMakerFrame(ticks: number): number {
  let steps = 0;
  let wait = 0;

  for (let t = 1; t <= ticks; t++) {
    const seconds = t / TPS;
    const delay =
      seconds < DEVIL_SPIN.until ? DEVIL_SPIN.step * (seconds - DEVIL_SPIN.until) ** 2 : 0;
    wait += 1 / TPS;

    if (wait >= delay) {
      steps++;
      wait = 0;
    }
  }

  return steps % DEVIL_MAKER_FRAMES;
}

/** The windows of a Whirlibase `ticks` after they lit: up and down through their four frames. */
function windowSlot(ticks: number): number {
  const { first, last } = WHIRLIBASE.windows;
  const span = last - first;
  const at = (Math.floor(ticks / WHIRLIBASE.step) + 1) % (span + span);
  return first + (at <= span ? at : span + span - at);
}

/** The sound an air base makes on this tick of its launch: a Whirlibase as it starts and each time
 * its windows go dark again, a Man o' War Pool once as it starts (flyer.cpp). */
export function launchSound(b: DeepReadonly<Building>): string | undefined {
  if (b.type === 'rainaviary') {
    return b.cooldown === 1 ? 'manowarbuild' : undefined;
  }

  const { first, last, ticks } = WHIRLIBASE.windows;
  const round = 2 * (last - first) * WHIRLIBASE.step;
  return b.type === 'sunaviary' && b.cooldown <= ticks + 1 && b.cooldown % round === 1
    ? 'apstart'
    : undefined;
}

/** The slot of a Whirligig rising out of its base, or null before it does. */
function risingSlot(b: DeepReadonly<Building>): number | null {
  const { step, windows, rise } = WHIRLIBASE;
  const ticks = b.cooldown - windows.ticks;
  return ticks < 0 ? null : Math.min(rise.last, rise.first + Math.floor(ticks / step));
}

function whirlibaseSlot(b: DeepReadonly<Building>, tick: number, scene: Scene): number {
  const { step, rise, open } = WHIRLIBASE;

  if (b.cooldown > 0) {
    scene.launches.set(b.id, tick);
    const up = risingSlot(b);
    return up === null ? windowSlot(b.cooldown) : Math.min(open.slot, up - rise.dome);
  }

  for (const e of scene.world.entities.values()) {
    if (e.kind === 'flyer' && e.home === b.id && refuelling(e)) {
      return windowSlot(e.cooldown);
    }
  }

  const launched = scene.launches.get(b.id);

  if (launched === undefined) {
    return 0;
  }

  const closing = tick - launched - open.ticks;
  return closing < 0 ? open.slot : Math.max(0, open.slot - 1 - Math.floor(closing / step));
}

function buildingSlot(b: DeepReadonly<Building>, tick: number, scene: Scene): Slot | null {
  const { world } = scene;
  const working = b.rising === 0 && b.regrow === 0;
  const base = AIR_BASES[b.type];

  if (base) {
    const frame = Math.floor((b.cooldown * base.frames) / base.ticks);
    return [b.type, working ? Math.min(base.frames - 1, frame) : 0];
  }

  const group = WORKSHOP_GROUP[b.type];

  if (group) {
    return [b.type, b.upgrades * group];
  }

  switch (b.type) {
    case 'sunaviary':
      return [b.type, working ? whirlibaseSlot(b, tick, scene) : 0];
    case 'rainblocker':
      return b.regrow > 0
        ? [
            'growingrainblocker',
            1 + Math.floor(((REGROW_TICKS - b.regrow) * REGROW_FRAMES) / REGROW_TICKS),
          ]
        : [b.type, 0];
    case 'raincannon':
      return [b.type, iceCannonSlot(b, tick)];
    case 'suncannon':
      return [b.type, sunCannonSlot(b, gunOf(scene.guns, b, tick, world), tick)];
    case 'windarcher': {
      // It turns, a bearing a tick, to the bearing the simulation turned it to; it stays there.
      const gun = gunOf(scene.guns, b, tick, world);
      const rest = b.facing * CROSSBOW_PER_FACING;

      if (!scene.aims.has(b.id)) {
        scene.aims.set(b.id, rest);
      }

      const at = turnTo(scene.aims, b.id, b.barrel < 0 ? rest : b.barrel, CROSSBOW_BEARINGS.length);
      return [b.type, at * CROSSBOW.shot + crossbowFrame(tick - gun.fired)];
    }
    case 'thundercannon': {
      const frame = thunderCannonFrame(tick - gunOf(scene.guns, b, tick, world).fired);
      return [
        b.type,
        b.facing * THUNDER_CANNON_FRAMES + (frame < THUNDER_CANNON_WHOLE ? 0 : frame),
      ];
    }
    case 'thunderarcher':
      // It fires lightning without a frame of its own (GunAnim.cpp, FUN_0047e150).
      return [b.type, 0];
    case 'sunfence':
      // The post turns its nine frames, 0.1 s each, field or none (FUN_00466b70).
      return [b.type, working ? tick % SUN_POST : 0];
    case 'rainfence': {
      // A joined post plays A02, A01, A00, 0.3 s each, over and over; one alone stands still.
      const joined =
        working && barriers(world).some(({ from, to }) => from.id === b.id || to.id === b.id);
      return [b.type, joined ? ACID_POST - 1 - (Math.floor(tick / ACID_STEP) % ACID_POST) : 0];
    }
    case 'sunarcher':
      gunOf(scene.guns, b, tick, world);
      return [b.type, DISC_THROWER.base];
    case 'windaviary':
      return [b.type, working ? devilMakerFrame(b.cooldown) : 0];
    case 'altar':
      return daisSlot(b, world);
    case 'windblocker':
      return [b.type, b.facing];
    default:
      break;
  }

  const temple = TEMPLES[b.type];

  if (temple) {
    return [b.type, temple.base];
  }

  const loop = LOOPS[b.type];
  return loop ? [b.type, working ? tick % loop : 0] : null;
}

/** The slot of a Crab: it steps while it goes and stands on the frame it stopped at. */
function crabSlot(
  crab: DeepReadonly<Transport | Priest>,
  elapsed: number,
  { aims }: Scene,
): number {
  const next = crab.path[0];
  const going = next && heading(next[0] - crab.x, next[1] - crab.y);

  if (going !== undefined) {
    const group = CRAB_SIDEWAYS.has(going) ? 0 : CRAB.frames;
    aims.set(crab.id, group + (Math.floor(elapsed * CRAB.perTick) % CRAB.frames));
  }

  return aims.get(crab.id) ?? CRAB.idle;
}

function visualStateOf(entity: DeepReadonly<Entity>, ritual: boolean): VisualState {
  if (entity.kind === 'building' && (entity.rising > 0 || entity.regrow > 0)) {
    return 'constructing';
  }

  if (ritual) {
    return 'ritual';
  }

  if ('target' in entity && entity.target !== null) {
    return 'firing';
  }

  return 'path' in entity && entity.path.length > 0 ? 'walking' : 'idle';
}

/**
 * The type and slot an entity shows, or null when it has no animation and keeps its one picture.
 * `headings` remembers which way each walker last went, so that it stands as it stopped.
 */
export function slotOf(entity: DeepReadonly<Entity>, tick: number, scene: Scene): Slot | null {
  const { headings, world } = scene;
  const ritual = entity.kind === 'priest' ? ritualOf(world, entity) : undefined;
  const state = visualStateOf(entity, ritual !== undefined);
  const elapsed = scene.states.enter(entity.id, state, tick);

  if (entity.kind === 'geyser') {
    return geyserSlots(entity.stock, world.geyserStock, tick)[0];
  }

  if (entity.kind === 'crystal') {
    return ['nugget', tick % NUGGET_CYCLE];
  }

  if (entity.kind === 'building') {
    return buildingSlot(entity, tick, scene);
  }

  if (entity.kind === 'obelisk') {
    return ['buried', 0];
  }

  if (entity.kind === 'priest') {
    if (floating(entity, world)) {
      return ['priest', FLOAT.first + (tick % FLOAT.frames)];
    }

    if (entity.state !== 'normal') {
      return null;
    }
  }

  const type = entity.kind === 'priest' ? 'priest' : entity.type;
  const loop = LOOPS[type];

  if (loop) {
    return [type, tick % loop];
  }

  if (type === CRAB.type && 'path' in entity) {
    return [type, crabSlot(entity, elapsed, scene)];
  }

  const walker = entity.kind === 'flyer' ? undefined : WALKERS[type];

  if (!walker || entity.kind === 'flyer') {
    return null;
  }

  const next = entity.path[0];
  const going = next ? heading(next[0] - entity.x, next[1] - entity.y) : undefined;

  if (going !== undefined) {
    headings.set(entity.id, going);
  }

  // A unit with frames of turning comes round to its heading before it shows that heading.
  const facing = headings.get(entity.id);

  if (walker.turn && facing !== undefined) {
    const { first, back, size, step } = walker.turn;
    const want = walker.groups[facing]! * step;
    const from = scene.aims.get(entity.id) ?? want;
    const at = turnTo(scene.aims, entity.id, want, size);

    if (at !== want) {
      scene.states.enter(entity.id, 'turning', tick);
      const clockwise = at === (from + 1) % size;
      return [type, (clockwise ? first : (back ?? first)) + at];
    }
  }

  if (going !== undefined) {
    return [type, walker.groups[going]! * walker.frames + (elapsed % walker.frames)];
  }

  // In his place at the Altar the Priest calls the Fury of the rune and chants while its sign grows.
  if (ritual) {
    return [type, CHANT.first + ritual.runes * CHANT.frames + chantFrame(ritual.runeTimer)];
  }

  const stood = headings.get(entity.id);
  return [type, stood === undefined ? walker.idle : walker.groups[stood]! * walker.frames];
}

/** The frame of a chant by the clock of its rune. */
function chantFrame(runeTimer: number): number {
  const frame = Math.floor((runeTimer - RUNE_STAIRS) / (CHANT.frame * TPS));
  return frame < CHANT.frames
    ? frame
    : CHANT.again + ((frame - CHANT.again) % (CHANT.frames - CHANT.again));
}

/** Whether a Priest at his chant comes on this tick to the frame its beam is heard at. */
export function chantBeams(priest: DeepReadonly<Priest>, world: WorldView): boolean {
  const ritual = priest.path.length ? undefined : ritualOf(world, priest);
  return (
    !!ritual
    && chantFrame(ritual.runeTimer) >= CHANT.beam
    && chantFrame(ritual.runeTimer - 1) < CHANT.beam
  );
}

/** A struggle of an Altar's captive: when it began, which way its frames run, and when the next is
 * due. */
export interface Struggle {
  start: number;
  backwards: boolean;
  next: number;
}

/** The last struggle of the captive between the horns of an Altar; undefined with none there, or
 * with the Furies at him. */
export function struggleOf(
  struggles: Map<number, Struggle>,
  altar: DeepReadonly<Building>,
  tick: number,
  world: WorldView,
  random: () => number = Math.random,
): Struggle | undefined {
  const held = captiveOf(world, altar.id);

  if (!held || altar.upgrading > 0 || sacrificeStep(altar, held) !== null) {
    struggles.delete(altar.id);
    return undefined;
  }

  let struggle = struggles.get(altar.id);

  if (!struggle) {
    struggle = { start: -Infinity, backwards: false, next: tick + STRUGGLE.every * TPS };
    struggles.set(altar.id, struggle);
  } else if (tick >= struggle.next) {
    struggle.start = tick;
    struggle.backwards = random() < STRUGGLE.backwards;
    struggle.next = tick + Math.round((STRUGGLE.every + STRUGGLE.spread * random()) * TPS);
  }

  return struggle;
}

/** The slot of the horns and the captive between them: still on the first frame but as he struggles. */
function hornsSlot(struggle: Struggle | undefined, tick: number): number {
  if (!struggle) {
    return HORNS.empty;
  }

  const frame = Math.floor((tick - struggle.start) / (HORNS.frame * TPS));

  if (frame >= HORNS.frames) {
    return HORNS.struggle;
  }

  return HORNS.struggle + (struggle.backwards ? HORNS.frames - 1 - frame : frame);
}

/** The captive whose rune a Priest is warding right now, from his place at the Altar. */
function ritualOf(
  world: WorldView,
  priest: DeepReadonly<Priest>,
): DeepReadonly<Priest> | undefined {
  for (const e of world.entities.values()) {
    if (
      e.kind !== 'priest'
      || e.chainedAt === null
      || e.runeTimer <= RUNE_STAIRS
      || e.runes >= RUNES
    ) {
      continue;
    }

    const altar = world.entities.get(e.chainedAt);

    if (
      altar?.kind === 'building'
      && altar.owner === priest.owner
      && atAltar(priest.x, priest.y, altar)
    ) {
      return e;
    }
  }

  return undefined;
}

/** The slot laid over an entity's own picture, about the same hot spot: the whirl of a Temple,
 * the charge of a Thunder Cannon. Null when there is nothing over it. */
export function overlayOf(
  entity: DeepReadonly<Entity>,
  tick: number,
  world: WorldView,
  guns: Map<number, Gun> = new Map(),
  struggles: Map<number, Struggle> = new Map(),
): Slot | null {
  // "A thin force field will form around him, keeping him alive": the game sets a ForceField on
  // a Priest the moment he is struck down (Priest.cpp of netstorm.game 10.82).
  if (entity.kind === 'priest') {
    const frame = Math.floor(tick / (FORCE_FIELD.frame * TPS)) % FORCE_FIELD.frames;
    return floating(entity, world) ? ['forcefield', frame] : null;
  }

  if (entity.kind === 'geyser') {
    return geyserSlots(entity.stock, world.geyserStock, tick)[1];
  }

  if (entity.kind !== 'building' || entity.rising > 0) {
    return null;
  }

  // An Upgrade under way: the Workshop of the next Level is built over the old one (Factory.cpp).
  const group = WORKSHOP_GROUP[entity.type];

  if (group) {
    const first = entity.upgrades * group;
    const frame = workshopFrame(entity, tick, group);

    if (entity.upgrading > 0) {
      return [entity.type, first + group];
    }

    return frame > 0 ? [entity.type, first + frame] : null;
  }

  if (entity.type === 'altar') {
    if (entity.upgrading > 0) {
      return null;
    }

    const held = captiveOf(world, entity.id);
    const step = sacrificeStep(entity, held);

    if (step !== null) {
      return ['altar', SACRIFICE.first + Math.min(step + 1, SACRIFICE.frames - 1)];
    }

    return ['altar', hornsSlot(struggleOf(struggles, entity, tick, world), tick)];
  }

  // The arm: through the spin of its spring, then where the spin left it. On its base frame, as
  // built, the original draws no arm (FUN_004827d0).
  if (entity.type === 'sunarcher') {
    const spin = gunOf(guns, entity, tick, world).spin;

    if (spin && tick - spin.start < spin.end) {
      return [entity.type, armSlot(spin.from, spin.bearing, (tick - spin.start) / TPS)];
    }

    return entity.barrel < 0 ? null : [entity.type, entity.barrel];
  }

  if (entity.type === 'thundercannon') {
    const frame = thunderCannonFrame(tick - gunOf(guns, entity, tick, world).fired);
    return frame > 0 && frame < THUNDER_CANNON_WHOLE
      ? [entity.type, entity.facing * THUNDER_CANNON_FRAMES + frame]
      : null;
  }

  // A Dust Devil forming beside its Devil Maker before it is let go.
  if (entity.type === 'windaviary' && entity.rising === 0) {
    const seconds = entity.cooldown / TPS - DEVIL_FORMS.from;
    return seconds < 0
      ? null
      : [
          'windflyer',
          Math.min(
            DEVIL_FORMS.last,
            DEVIL_FORMS.first + Math.floor(DEVIL_FORMS.perSecond * seconds),
          ),
        ];
  }

  if (entity.type === 'sunaviary') {
    const rise = risingSlot(entity);
    return rise === null ? null : [entity.type, rise];
  }

  return templeOver(entity.type, tick);
}

/** The crystal over its carrier, `since` ticks after it was picked up or its carrier selected; or
 * the captive Priest, who stands there in his default frame; or the medallion of a Spell. */
export function cargoSlot(since: number, cargo: string): Slot | null {
  const { count, on, every } = CARGO_FLASH;

  if (since < 0 || since >= count * every || since % every >= on) {
    return null;
  }

  switch (cargo) {
    case 'crystal':
      return ['nugget', 0];
    case 'priest':
      return ['priest', WALKERS.priest!.idle];
    default:
      return [cargo, MEDALLION];
  }
}
