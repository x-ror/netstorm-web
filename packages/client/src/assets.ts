import { Assets, Rectangle, Texture } from 'pixi.js';
import { paint, paintOf, type SideColour } from './owner-colours.js';

/** What the build packs the frames into (atlas.ts): the atlas files, and for each texture key its
 * atlas, its rectangle there and, for a frame drawn about its hot spot, where the picture lies
 * from it. */
export interface Atlas {
  atlases: string[];
  frames: Record<string, number[]>;
}

/** The anchor of each texture that is placed by the hot spot of its frame. */
export const hotSpots = new WeakMap<Texture, { x: number; y: number }>();

export async function loadTextures(atlas: Atlas): Promise<Map<string, Texture>> {
  const sheets = await Promise.all(atlas.atlases.map((url) => Assets.load<Texture>(url)));
  const textures = new Map<string, Texture>();

  for (const sheet of sheets) {
    sheet.source.scaleMode = 'nearest';
  }

  for (const [key, [sheet, x, y, width, height, left, top]] of Object.entries(atlas.frames)) {
    const texture = new Texture({
      source: sheets[sheet!]!.source,
      frame: new Rectangle(x, y, width, height),
    });
    textures.set(key, texture);

    // A slot is drawn about the hot spot of its frame, which lies off its picture by the offset.
    if (left !== undefined && top !== undefined) {
      hotSpots.set(texture, { x: -left / width!, y: -top / height! });
    }
  }

  return textures;
}

/** How wide the sheet of repainted frames is, and the gap between them on it. */
const SHEET = 1024;
const GAP = 1;

/**
 * Rims and bridges in the colours of the sides of a battle, as `key:blue` and so on: for each colour
 * not painted yet a sheet of those frames alone, since the same colours are found in the pictures of
 * units too.
 */
export function paintSides(
  atlas: Atlas,
  textures: Map<string, Texture>,
  colours: Iterable<SideColour>,
): void {
  const keys = Object.keys(atlas.frames).filter((key) => paintOf(key) !== null);
  const { places, height } = shelve(keys.map((key) => textures.get(key)!.frame));

  for (const colour of colours) {
    if (keys.length === 0 || textures.has(`${keys[0]}:${colour}`)) {
      continue;
    }

    const canvas = document.createElement('canvas');
    canvas.width = SHEET;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });

    if (!context) {
      return; // no 2D canvas: every side keeps the saved colours
    }

    for (const [i, key] of keys.entries()) {
      const plain = textures.get(key)!;
      const { x: fromX, y: fromY, width: w, height: h } = plain.frame;
      const [x, y] = places[i]!;
      const picture = plain.source.resource as CanvasImageSource;
      context.drawImage(picture, fromX, fromY, w, h, x, y, w, h);
      const pixels = context.getImageData(x, y, w, h);
      paint(pixels.data, paintOf(key)!, colour);
      context.putImageData(pixels, x, y);
    }

    const { source } = Texture.from(canvas);
    source.scaleMode = 'nearest';

    for (const [i, key] of keys.entries()) {
      const plain = textures.get(key)!;
      const [x, y] = places[i]!;
      const frame = new Rectangle(x, y, plain.frame.width, plain.frame.height);
      const texture = new Texture({ source, frame });
      textures.set(`${key}:${colour}`, texture);
      const spot = hotSpots.get(plain);

      if (spot) {
        hotSpots.set(texture, spot);
      }
    }
  }
}

/** Lay pictures in rows across a sheet: where each goes, and how high the sheet gets. */
function shelve(frames: readonly { width: number; height: number }[]): {
  places: [number, number][];
  height: number;
} {
  const places: [number, number][] = [];
  let x = 0;
  let y = 0;
  let row = 0;

  for (const { width, height } of frames) {
    if (x + width > SHEET) {
      x = 0;
      y += row + GAP;
      row = 0;
    }

    places.push([x, y]);
    x += width + GAP;
    row = Math.max(row, height);
  }

  return { places, height: y + row };
}
