import { TPS, type DeepReadonly, type Entity, type Flyer, type Transport } from '@netstorm/sim';

/** A place in cells, east and south of another. */
export type Offset = readonly [east: number, south: number];

interface Flight {
  /** From the point the flyer is over to the hot spot of its picture: when it has just left its
   * base, over the base, and over its target. */
  start: Offset;
  home: Offset;
  strike: Offset;
  /** From that hot spot to its shadow's. */
  shadow: Offset;
}

/* biome-ignore-start lint/style/noMagicNumbers: offsets read from the original */
/** The flyers of netstorm.game: FUN_0046e060 and FUN_0046e4f0 launch them, the methods of their
 * types from 0x4709b0, 0x470d10 and 0x471090 hold the rest. */
const FLIGHTS: Readonly<Record<string, Flight>> = {
  sunflyer: { start: [1.95, -1.5], home: [2, -2.5], strike: [2, -4], shadow: [-0.6, 3.5] },
  rainflyer: { start: [1, -0.5], home: [1, 0], strike: [1, 0], shadow: [0.5, 0.5] },
};
/** Several flyers over one target spread out, in the order they took it: to a cell north of their
 * place, and to a cell west and east of it a cell south (the table at 0x5fcc84). A lone one is the
 * first of them; over a target of a single cell it keeps to its place (FUN_0046b930). */
const SPREAD: readonly Offset[] = [
  [0, -1],
  [-1, 1],
  [1, 1],
];
/** An Aerial Transport flies four cells up; its shadow slides half as far east as it rises
 * (FUN_0042d1b0). */
const CRUISE = 4;
const SHADE_EAST = 0.5;
const SHADE_AT_REST: Offset = [0.1, -0.3];
/** From the hot spot of something in the air up to the middle of its body, where shots at it go:
 * read off the pictures. */
const BODY_UP = 1.5;
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const NONE: Offset = [0, 0];
/** A Dust Devil spins on the ground itself. */
const GROUNDED: Flight = { start: NONE, home: NONE, strike: NONE, shadow: NONE };

/** Cells an Aerial Transport is off the ground: it climbs and sinks evenly (BalloonProcess). */
export function altitude(t: DeepReadonly<Transport>, speed: number): number {
  const left = Math.min(1, t.climbing / Math.max(1, Math.round((CRUISE / speed) * TPS)));
  return CRUISE * (t.aloft ? 1 - left : left);
}

/** How far a flyer keeps from the middle of what it is over, being the `place`-th to take it. */
export function spread(over: DeepReadonly<Entity> | undefined, place: number): Offset {
  return over?.kind === 'building' && over.fx * over.fy > 1 ? (SPREAD[place] ?? NONE) : NONE;
}

/** Where a flyer's picture hangs a tick after it hung at `was`: it heads in a straight line for
 * its place over the target or the base, `left` cells away, at `speed` cells a second. */
export function hang(
  f: DeepReadonly<Flyer>,
  was: Offset | undefined,
  left: number,
  speed: number,
  apart: Offset = NONE,
): Offset {
  const flight = FLIGHTS[f.type] ?? GROUNDED;
  const over = f.target === null ? flight.home : flight.strike;
  const goal: Offset = [over[0] + apart[0], over[1] + apart[1]];

  if (!was) {
    return f.px === f.hx && f.py === f.hy ? flight.start : goal;
  }

  const [east, south] = [goal[0] - was[0], goal[1] - was[1]];
  const way = Math.hypot(left, east, south);
  const share = way > 0 ? Math.min(1, speed / TPS / way) : 1;
  return [was[0] + east * share, was[1] + south * share];
}

/** From the hot spot of a flying unit's picture to its shadow's; `up` is its altitude. */
export function shade(e: DeepReadonly<Entity>, up: number): Offset {
  if (e.kind === 'flyer') {
    return FLIGHTS[e.type]?.shadow ?? NONE;
  }

  return [up * SHADE_EAST + SHADE_AT_REST[0], up + SHADE_AT_REST[1]];
}

/** Cells from the point a unit is over up to the middle of its body, given how far up its hot
 * spot is: 0 for what stands on the ground. */
export function bodyUp(up: number): number {
  return up > 0 ? up + BODY_UP : 0;
}

/** How far up a unit is, for a pick by the cell: a flyer's own place is not known here. */
export function overhead(e: DeepReadonly<Entity>, speed: number): number {
  if (e.kind === 'flyer') {
    const flight = FLIGHTS[e.type];
    return flight
      ? bodyUp(-(e.target === null ? flight.home : flight.strike)[1] - SPREAD[0]![1])
      : 0;
  }

  return e.kind === 'transport' && (e.aloft || e.climbing > 0) ? bodyUp(altitude(e, speed)) : 0;
}
