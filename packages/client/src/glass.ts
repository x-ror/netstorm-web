import { BufferImageSource, Texture } from 'pixi.js';
import { pixelsOf } from './burning.js';

/**
 * An invisible unit, as its owner sees it: what is behind its shape is half as light again
 * (FUN_004c2f30 of netstorm.game 10.82), and nothing else of it is drawn. The frames made here do
 * it under the blend `multiply`, which adds what is behind, times the colour of a pixel, to what is
 * behind, less the alpha of the pixel: so the colour is a half and the alpha none.
 */
const HALF = 128;
const RGBA = 4;
const ALPHA = 3;
const frames = new WeakMap<Texture, Texture>();

/** The pixels of a glass frame for the pixels of a unit's. */
export function glassPixels(rgba: Uint8ClampedArray): Uint8Array {
  const glass = new Uint8Array(rgba.length);

  for (let i = 0; i < rgba.length; i += RGBA) {
    if (rgba[i + ALPHA]! > 0) {
      glass.fill(HALF, i, i + ALPHA);
    }
  }

  return glass;
}

/** The glass frame for a frame of a unit, made the first time it is asked for. */
export function glassOf(texture: Texture): Texture | null {
  const known = frames.get(texture);
  const picture = known || typeof document === 'undefined' ? null : pixelsOf(texture);

  if (known || !picture) {
    return known ?? null;
  }

  const source = new BufferImageSource({
    resource: glassPixels(picture.rgba),
    width: picture.width,
    height: picture.height,
    alphaMode: 'premultiplied-alpha',
    scaleMode: 'nearest',
  });
  const glass = new Texture({ source });
  frames.set(texture, glass);
  return glass;
}
