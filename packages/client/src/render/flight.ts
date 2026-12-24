import { altitude, strikeHeight, type DeepReadonly, type Entity } from '@netstorm/sim';

/** A place in cells, east and south of another. */
export type Offset = readonly [east: number, south: number];

/* biome-ignore-start lint/style/noMagicNumbers: offsets read from the original */
/** From the hot spot of a flyer's picture, its own place on the board, to its shadow's (the methods
 * of its type from 0x4709b0, 0x470d10 and 0x471090). A Dust Devil spins on the ground itself. */
const SHADOWS: Readonly<Record<string, Offset>> = {
  sunflyer: [-0.6, 3.5],
  rainflyer: [0.5, 0.5],
};
/** An Aerial Transport's shadow slides half as far east as it rises (FUN_0042d1b0). */
const SHADE_EAST = 0.5;
const SHADE_AT_REST: Offset = [0.1, -0.3];
/** From the hot spot of something in the air up to the middle of its body, where shots at it go:
 * read off the pictures. */
const BODY_UP = 1.5;
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const NONE: Offset = [0, 0];

/** From the hot spot of a flyer's picture to the ground it is over when it strikes. */
export function groundUnder(type: string): Offset {
  const [east, south] = strikeHeight(type);
  return [-east, -south];
}

/** From the hot spot of a flyer's picture to the middle of its body: over the ground it is over. */
export function flyerBody(type: string): Offset {
  return type in SHADOWS ? [groundUnder(type)[0], -BODY_UP] : NONE;
}

/** From the hot spot of a flying unit's picture to its shadow's; `up` is its altitude. */
export function shade(e: DeepReadonly<Entity>, up: number): Offset {
  if (e.kind === 'flyer') {
    return SHADOWS[e.type] ?? NONE;
  }

  return [up * SHADE_EAST + SHADE_AT_REST[0], up + SHADE_AT_REST[1]];
}

/** Cells from the point a unit is over up to the middle of its body, given how far up its hot
 * spot is: 0 for what stands on the ground. */
export function bodyUp(up: number): number {
  return up > 0 ? up + BODY_UP : 0;
}

/** From the cell of a unit to the one its body is seen in, for a pick by the cell; null for what
 * stands on the ground. */
export function overhead(e: DeepReadonly<Entity>, speed: number): Offset | null {
  if (e.kind === 'flyer') {
    const [east, south] = flyerBody(e.type);
    return [Math.round(east), Math.round(south)];
  }

  return e.kind === 'transport' && (e.aloft || e.climbing > 0)
    ? [0, -Math.round(bodyUp(altitude(e, speed)))]
    : null;
}
