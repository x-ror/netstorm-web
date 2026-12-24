/**
 * The frames that run by the clock and not by what a unit does: the plumes of geysers, what whirls
 * over a Temple, the flyers.
 */
import { TPS, type DeepReadonly, type Entity, type WorldView } from '@netstorm/sim';
import type { Slot } from './slots.js';

/* biome-ignore-start lint/style/noMagicNumbers: slot counts and frame groups of the .type files */
/** Types whose first slots are one cycle played over and over, with its length. */
export const LOOPS: Readonly<Record<string, number>> = {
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
 * A geyser is its rock with the pool (slot 49, the "baseframe" of geyser.type) and its steam. The
 * first 17 slots are whole pictures, rock and a tall plume; the next two runs of 16 are the plume
 * alone, lower each time, and go over the rock. `over` is the part of its stock it has more than,
 * and `frame` the seconds of a frame: the lower the plume the slower (FUN_004aa8a0 of netstorm.game
 * 10.82).
 */
const GEYSER_ROCK = 49;
const PLUMES: readonly { over: number; first: number; frames: number; frame: number }[] = [
  { over: 0.75, first: 0, frames: 17, frame: 0.03 },
  { over: 0.5, first: 17, frames: 16, frame: 0.06 },
  { over: 0, first: 33, frames: 16, frame: 0.09 },
];

/** Temples that are a still picture with a moving one laid over it: the slot of the building and
 * the first slot and length of what moves, 0.08 s a frame (FUN_005212e0, FUN_00521500). */
export const TEMPLES: Readonly<Record<string, { base: number; first: number; cycle: number }>> = {
  windvortex: { base: 13, first: 0, cycle: 13 },
  rainvortex: { base: 0, first: 1, cycle: 14 },
};
const TEMPLE_FRAME = 0.08;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The picture of a geyser and the plume laid over it, `ticks` into the battle, fractions of a tick
 * included. While it is nearly full the two are one picture; run dry it is the rock of
 * emptygeyser.type, with no water in it. */
export function geyserSlots(stock: number, whole: number, ticks: number): [Slot, Slot | null] {
  const plume = PLUMES.find(({ over }) => stock / whole > over);

  if (!plume) {
    return [['emptygeyser', 0], null];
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
export function templeOver(type: string, ticks: number): Slot | null {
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
