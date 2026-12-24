/**
 * The icons of the panels, laid together from the pictures of the atlas.
 */
import type { Atlas } from '../render/assets.js';

// Where an atlas entry keeps a picture's size and where it lies from its hot spot.
const WIDTH = 3;
const HEIGHT = 4;
const LEFT = 5;
const TOP = 6;
/** Small pictures are enlarged at most this many times, so a Golem does not fill a card. */
const MAX_ENLARGE = 3;
/**
 * Units drawn from several slots laid over one another about their hot spot. The Sun Disc
 * Thrower is its base (slot 32) with the thrower on it, facing north at rest (slot 0).
 */
const ICON_LAYERS: Readonly<Record<string, readonly string[]>> = {
  sunarcher: ['slot:sunarcher:32', 'slot:sunarcher:0'],
};

/** One frame of a unit's icon: where it lies in the icon and its piece of the atlas. */
export interface IconLayer {
  left: number;
  top: number;
  width: number;
  height: number;
  background: string;
}

/** The picture of a unit for the panels, fitted into a square of `size` pixels: facing east where
 * it has facings, else the larger of its plain picture and its first slot (the plain one of a
 * Golem is a speck, the first slot of a Temple only its whirl), or its slots laid over one another
 * (ICON_LAYERS). Null for a unit with no picture of its own, a Spell or a Thunder Spire. */
export function iconOf(
  atlas: Atlas,
  type: string,
  size: number,
): { width: number; height: number; layers: IconLayer[]; scale: number } | null {
  const area = (key: string) => {
    const found = atlas.frames[key];
    return found ? found[WIDTH]! * found[HEIGHT]! : 0;
  };
  const keys = ICON_LAYERS[type] ?? [
    atlas.frames[`${type}:1`]
      ? `${type}:1`
      : [type, `slot:${type}:0`].sort((a, b) => area(b) - area(a))[0]!,
  ];
  const frames = keys.map((key) => atlas.frames[key]);

  if (frames.length === 0 || frames.some((frame) => !frame)) {
    return null;
  }

  // A lone frame stands at the corner; layered ones about the hot spot they share.
  const placed = frames.map((frame) => ({
    frame: frame!,
    x: keys.length > 1 ? (frame![LEFT] ?? 0) : 0,
    y: keys.length > 1 ? (frame![TOP] ?? 0) : 0,
  }));
  const left = Math.min(...placed.map((p) => p.x));
  const top = Math.min(...placed.map((p) => p.y));
  const width = Math.max(...placed.map((p) => p.x + p.frame[WIDTH]!)) - left;
  const height = Math.max(...placed.map((p) => p.y + p.frame[HEIGHT]!)) - top;
  const fit = Math.min(size / width, size / height);
  return {
    width,
    height,
    layers: placed.map(({ frame, x, y }) => {
      const [sheet, ax, ay, w, h] = frame as [number, number, number, number, number];
      return {
        left: x - left,
        top: y - top,
        width: w,
        height: h,
        background: `url(${atlas.atlases[sheet]}) -${ax}px -${ay}px`,
      };
    }),
    // Whole steps keep the pixels square when a small picture is enlarged.
    scale: fit >= 1 ? Math.min(Math.floor(fit), MAX_ENLARGE) : fit,
  };
}
