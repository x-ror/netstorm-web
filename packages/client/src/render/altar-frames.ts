/**
 * The frames of an Altar and of those on it: its ring, the signs of the runes, the captive who
 * struggles between the horns and the Priest who chants, through to the Sacrifice.
 */
import {
  RUNES,
  TPS,
  ALTAR_UPGRADE_SECONDS,
  captiveOf,
  RUNE_STAIRS,
  signStarts,
  RUNE_SIGN,
  atAltar,
  type DeepReadonly,
  type Building,
  type Priest,
  type WorldView,
} from '@netstorm/sim';
import type { Slot } from './slots.js';

/* biome-ignore-start lint/style/noMagicNumbers: slot counts and frame groups of the .type files */
/** The frames of a Sacrifice in the Altar type, after the horns and the struggling captive, 0.12 s
 * each; the first is over at once (dais.cpp, FUN_00455fd0). */
export const SACRIFICE = { first: 15, frames: 74, frame: 0.12 } as const;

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
export const CHANT = { first: 77, frames: 18, again: 4, beam: 14, frame: 0.08 } as const;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The step of 0.12 s a Sacrifice is at since the last rune, or null when none is under way. An
 * Upgrade has pictures of its own. */
export function sacrificeStep(
  b: DeepReadonly<Building>,
  captive: DeepReadonly<Priest> | undefined,
): number | null {
  return captive && captive.runes >= RUNES && b.upgrading === 0
    ? Math.floor(captive.runeTimer / (SACRIFICE.frame * TPS))
    : null;
}

/** The ring of an Altar: being built, at rest, with the stairs of the last rune falling, or alight in
 * the Sacrifice. */
export function daisSlot(b: DeepReadonly<Building>, world: WorldView): Slot {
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

/** The frame of a chant by the clock of its rune. */
export function chantFrame(runeTimer: number): number {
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
export function hornsSlot(struggle: Struggle | undefined, tick: number): number {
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
export function ritualOf(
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
