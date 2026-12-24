/**
 * The colours of the sides. The original paints the rim of an island, the rails of a bridge and what
 * a dozen types of units wear in the colour of their owner; land of nobody keeps the colours its
 * pictures are saved with (orange rims, grey rails). The colour goes by the number of the side,
 * whoever it is allied with: the player is the first, so blue, and even an ally who is the second is
 * red. The missions name other colours (`ai2Color = purple`), but the game does not heed them (seen
 * in To The Rescue!). The tables are the game's own (side-palettes.ts).
 */
import { m } from '../paraglide/messages.js';
import { PALETTES } from './side-palettes.js';

/** The names the original gives the colours, in the order of the sides. */
export const SIDE_COLOURS = [
  'blue',
  'red',
  'white',
  'green',
  'purple',
  'yellow',
  'lightblue',
  'orange',
] as const;
export type SideColour = (typeof SIDE_COLOURS)[number];

/** The colour of a side by its number, from 1 on. */
export function colourOf(side: number): SideColour {
  return SIDE_COLOURS[(side - 1) % SIDE_COLOURS.length]!;
}

export const COLOUR_NAMES: Record<SideColour, () => string> = {
  blue: m.colour_blue,
  red: m.colour_red,
  white: m.colour_white,
  green: m.colour_green,
  purple: m.colour_purple,
  yellow: m.colour_yellow,
  lightblue: m.colour_lightblue,
  orange: m.colour_orange,
};

/** What a side goes by. The computers of a battle shared with others have no name in the world,
 * which is the same for every player, so each reads the colour in his own language. */
export function sideName({ id, name }: { id: number; name: string }): string {
  return name || COLOUR_NAMES[colourOf(id)]();
}

/** The same of a side of a world; nothing for one that is not in it. */
export function playerName(
  { players }: { players: ReadonlyMap<number, { readonly id: number; readonly name: string }> },
  player: number,
): string {
  const side = players.get(player);
  return side ? sideName(side) : '';
}

export type Paint = keyof typeof PALETTES;

/** The types whose pictures wear the colour of their side, and the table for each. Every other
 * building or gun looks the same whoever owns it. */
const WORN: Readonly<Record<string, Paint>> = {
  bridge: 'rail',
  bridgeconnector: 'cloth',
  altar: 'cloth',
  bulf: 'cloth',
  fenceshield: 'cloth',
  outpost: 'cloth',
  priest: 'cloth',
  rainballoon: 'cloth',
  rainflyer: 'cloth',
  rainwalker: 'cloth',
  sunballoon: 'balloon',
  sunflyer: 'cloth',
  sunwalker: 'cloth',
  windballoon: 'airship',
  windwalker: 'sail',
};

/** The table that repaints a type of unit for its side, or null. */
export function wears(type: string): Paint | null {
  return WORN[type] ?? null;
}

/** The textures that carry an owner's colour, and which table repaints each. */
export function paintOf(key: string): Paint | null {
  const [kind, type] = key.split(':');

  if (kind === 'shore') {
    return 'rim';
  }

  return kind === 'slot' ? wears(type!) : null;
}

/* biome-ignore-start lint/style/noMagicNumbers: colours of the original */
/** What a side is on the minimap: the colour of the palette nearest to the one the original names
 * for it (FUN_004a2ca0, FUN_004d0c60: a pure magenta for the fifth side comes out this violet). */
export const MAP_COLOURS: Readonly<Record<SideColour, number>> = {
  blue: 0x9bd2ce,
  red: 0xff0000,
  white: 0xffffff,
  green: 0x76ad69,
  purple: 0x998ec5,
  yellow: 0xefbc2d,
  lightblue: 0x479087,
  orange: 0xd3641b,
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

const HEX = 16;
const HEX_DIGITS = 6;

/** The colour of a side on the minimap, for a style sheet. */
export function cssColour(side: number): string {
  return `#${MAP_COLOURS[colourOf(side)].toString(HEX).padStart(HEX_DIGITS, '0')}`;
}

const TABLES = Object.fromEntries(
  Object.entries(PALETTES).map(([paint, rows]) => [paint, tables(rows)]),
) as Record<Paint, Record<SideColour, Map<number, number>>>;

function tables(rows: readonly (readonly number[])[]): Record<SideColour, Map<number, number>> {
  return Object.fromEntries(
    SIDE_COLOURS.map((colour, i) => [colour, new Map(rows.map((row) => [row[0]!, row[i + 1]!]))]),
  ) as Record<SideColour, Map<number, number>>;
}

const CHANNEL = 8;
const BYTE = 0xff;
const PIXEL = 4;

/** Whether a picture has anything to repaint: a shadow has nothing. */
export function isWorn(pixels: Uint8ClampedArray, kind: Paint): boolean {
  const swap = TABLES[kind][SIDE_COLOURS[0]];

  for (let i = 0; i < pixels.length; i += PIXEL) {
    if (swap.has((pixels[i]! << (2 * CHANNEL)) | (pixels[i + 1]! << CHANNEL) | pixels[i + 2]!)) {
      return true;
    }
  }

  return false;
}

/** Repaint RGBA pixels in place with a side's colour. */
export function paint(pixels: Uint8ClampedArray, kind: Paint, colour: SideColour): void {
  const swap = TABLES[kind][colour];

  for (let i = 0; i < pixels.length; i += PIXEL) {
    const to = swap.get(
      (pixels[i]! << (2 * CHANNEL)) | (pixels[i + 1]! << CHANNEL) | pixels[i + 2]!,
    );

    if (to !== undefined) {
      pixels[i] = to >> (2 * CHANNEL);
      pixels[i + 1] = (to >> CHANNEL) & BYTE;
      pixels[i + 2] = to & BYTE;
    }
  }
}
