/**
 * Which frame of its type an entity shows on a tick. Frames are named by "slot": the number of the
 * frame's line in the .type file, as scripts/unshp.py counts them. scripts/anim-frames.py ships the
 * slots listed here. One frame is shown per tick; the original's frame rates are not read (`?`).
 */
import {
  Terrain,
  TPS,
  refuelling,
  REGROW_TICKS,
  REGROW_FRAMES,
  CROSSBOW_PER_FACING,
  CROSSBOW_BEARINGS,
  barriers,
  captiveOf,
  armSlot,
  type WorldView,
  type DeepReadonly,
  type Priest,
  type Building,
  type Transport,
  type Entity,
} from '@netstorm/sim';
import {
  daisSlot,
  ritualOf,
  CHANT,
  chantFrame,
  sacrificeStep,
  SACRIFICE,
  hornsSlot,
  struggleOf,
  type Struggle,
} from './altar-frames.js';
import { TEMPLES, LOOPS, geyserSlots, templeOver } from './clock-frames.js';
import {
  iceCannonSlot,
  sunCannonSlot,
  gunOf,
  CROSSBOW,
  crossbowFrame,
  thunderCannonFrame,
  THUNDER_CANNON_FRAMES,
  THUNDER_CANNON_WHOLE,
  type Gun,
} from './gun-frames.js';
import type { VisualStates, VisualState } from './presentation.js';
import { SHADOW_BASE, MEDALLION, type Slot } from './slots.js';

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

/* biome-ignore-start lint/style/noMagicNumbers: slot counts and frame groups of the .type files */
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

/** The frames of a Sun Barricade's post, and of an Acid Barricade's with the ticks of each. */
const SUN_POST = 9;
const ACID_POST = 3;
const ACID_STEP = 3;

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
