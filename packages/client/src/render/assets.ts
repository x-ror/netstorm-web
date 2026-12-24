import { Assets, Rectangle, Texture, type TextureSource } from 'pixi.js';
import { isWorn, paint, paintOf, type Paint, type SideColour } from './owner-colours.js';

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

/** The frames that wear a colour, laid out on a sheet, with their pixels as saved. */
interface Wardrobe {
  frames: { key: string; paint: Paint; x: number; y: number; pixels: ImageData }[];
  height: number;
}

const wardrobes = new WeakMap<Atlas, Wardrobe>();

/**
 * Rims, bridges and what units wear in the colours of the sides of a battle, as `key:blue` and so on:
 * for each colour not painted yet a sheet of those frames alone, since the same colours are found in
 * the pictures of other units too.
 */
export function paintSides(
  atlas: Atlas,
  textures: Map<string, Texture>,
  colours: Iterable<SideColour>,
): void {
  const { frames, height } = wardrobes.get(atlas) ?? gather(atlas, textures);
  wardrobes.set(atlas, { frames, height });

  for (const colour of colours) {
    if (frames.length === 0 || textures.has(`${frames[0]!.key}:${colour}`)) {
      continue;
    }

    const canvas = document.createElement('canvas');
    canvas.width = SHEET;
    canvas.height = height;
    const context = canvas.getContext('2d');

    if (!context) {
      return; // no 2D canvas: every side keeps the saved colours
    }

    for (const { paint: kind, x, y, pixels } of frames) {
      const own = new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
      paint(own.data, kind, colour);
      context.putImageData(own, x, y);
    }

    const { source } = Texture.from(canvas);
    source.scaleMode = 'nearest';

    for (const { key, x, y, pixels } of frames) {
      const frame = new Rectangle(x, y, pixels.width, pixels.height);
      const texture = new Texture({ source, frame });
      textures.set(`${key}:${colour}`, texture);
      const spot = hotSpots.get(textures.get(key)!);

      if (spot) {
        hotSpots.set(texture, spot);
      }
    }
  }
}

/** Read the frames that wear a colour from the atlases, and find each a place on a sheet. */
function gather(atlas: Atlas, textures: Map<string, Texture>): Wardrobe {
  const contexts = new Map<TextureSource, CanvasRenderingContext2D | null>();
  const worn: Omit<Wardrobe['frames'][number], 'x' | 'y'>[] = [];

  for (const key of Object.keys(atlas.frames)) {
    const kind = paintOf(key);

    if (!kind) {
      continue;
    }

    const { source, frame } = textures.get(key)!;

    if (!contexts.has(source)) {
      contexts.set(source, readable(source));
    }

    const pixels = contexts.get(source)?.getImageData(frame.x, frame.y, frame.width, frame.height);

    if (pixels && isWorn(pixels.data, kind)) {
      worn.push({ key, paint: kind, pixels });
    }
  }

  const { places, height } = shelve(worn.map(({ pixels }) => pixels));
  return {
    frames: worn.map((frame, i) => ({ ...frame, x: places[i]![0], y: places[i]![1] })),
    height,
  };
}

/** An atlas on a canvas, where its pixels can be read. */
function readable(source: TextureSource): CanvasRenderingContext2D | null {
  const canvas = document.createElement('canvas');
  canvas.width = source.pixelWidth;
  canvas.height = source.pixelHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context?.drawImage(source.resource as CanvasImageSource, 0, 0);
  return context;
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
