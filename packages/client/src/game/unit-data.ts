/**
 * What the client takes from the data of the units: their fields, where their pictures hang, and
 * what is told of each.
 */
import { asRecord } from './script-text.js';

/** Fields of a unit that `loadDefs` reads; the rest of the extraction is not shipped. */
const UNIT_FIELDS = [
  'id',
  'description',
  'class',
  'theme',
  'level',
  'cost',
  'maxHitPoints',
  'damageEffect',
  'range',
  'hpPerSec',
  'foot_x',
  'foot_y',
  'height',
  'speed',
  'turningSpeed',
  'group',
  'delayBetweenShots',
  'lifeSpan',
  'airrange',
  'useairdamage',
  'airdamage',
  'casttime',
  'praytime',
  'effecttime',
  'spawns',
] as const;
/** The type flags the simulation reads. */
const UNIT_FLAGS: readonly string[] = ['createsisland', 'maydroponrim'];

/** Keep only what the simulation reads of each unit. */
export function slimUnits(raw: unknown): Record<string, unknown>[] {
  return (Array.isArray(raw) ? raw : []).map((unit) => {
    const from = asRecord(unit);
    const slim: Record<string, unknown> = {};

    for (const field of UNIT_FIELDS) {
      if (from[field] !== undefined) {
        slim[field] = from[field];
      }
    }

    const flags = (Array.isArray(from.flags) ? from.flags : [])
      .map((flag) => String(flag).toLowerCase())
      .filter((flag) => UNIT_FLAGS.includes(flag));

    if (flags.length) {
      slim.flags = flags;
    }

    // For the client: the .type files spell these in more than one way.
    for (const [field, wanted] of HOT_FOOT_FIELDS) {
      const value = Object.entries(from).find(([key]) => key.toLowerCase() === wanted)?.[1];

      if (typeof value === 'number') {
        slim[field] = value;
      }
    }

    return slim;
  });
}

const HOT_FOOT_FIELDS = [
  ['hotFootRatioX', 'hotfootratiox'],
  ['hotFootRatioY', 'hotfootratioy'],
] as const;

/**
 * Where the hot spot of each unit's pictures lies, as `hotFootRatioX` and `hotFootRatioY` of its
 * .type file: the share of a cell it stands in from the far (south-east) corner of the footprint,
 * across and up. Without them it is the corner itself. Read off the pictures: with this every
 * unit stands in the middle of its islet, without it a Generator stands half a cell to the east.
 */
export function hotFeet(raw: unknown): ReadonlyMap<string, readonly [number, number]> {
  const feet = new Map<string, readonly [number, number]>();

  for (const unit of Array.isArray(raw) ? raw : []) {
    const from = asRecord(unit);
    const ratio = HOT_FOOT_FIELDS.map(
      ([, wanted]) => Object.entries(from).find(([key]) => key.toLowerCase() === wanted)?.[1],
    );

    if (typeof from.id === 'string' && ratio.some((value) => typeof value === 'number')) {
      feet.set(from.id.toLowerCase(), [Number(ratio[0] ?? 0), Number(ratio[1] ?? 0)]);
    }
  }

  return feet;
}

/**
 * What the original's encyclopedia says of a unit, or of the game as a whole: a quotation, whose it
 * is, and paragraphs, with headings among them. Only a page about the game has a title.
 */
export interface Article {
  title?: string;
  quote?: string;
  by?: string;
  text: (string | { head: string })[];
}

/** The articles by the type each is about, then the pages by their names (`tactics`). */
export type Encyclopedia = Readonly<Record<string, Article>>;

/**
 * The encyclopedia by type, from the articles scripts/encyclopedia.py takes out of the original,
 * each for one type or several; `translation` has them in another language, by the first type.
 * The pages about the game follow in the order they are to be read.
 */
export function encyclopediaOf(
  articles: readonly (Article & { types: string[] })[],
  translation?: Encyclopedia,
): Encyclopedia {
  return Object.fromEntries(
    articles.flatMap(({ types, ...own }) =>
      types.map((type) => [type, translation?.[types[0]!] ?? own]),
    ),
  );
}
