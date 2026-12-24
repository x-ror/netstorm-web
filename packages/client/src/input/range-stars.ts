import { Container, Sprite, type Texture } from 'pixi.js';
import {
  barriers,
  DIRS,
  FACINGS,
  SUN_CANNON_RAISED,
  type Facing,
  type UnitDef,
  type WorldView,
} from '@netstorm/sim';
import { hotSpots } from '../render/assets.js';
import { MUZZLES } from '../render/muzzles.js';
import { project, TH, TW } from '../render/projection.js';

/**
 * How far a unit reaches, shown by stars as the `range` type of netstorm.game 10.82 shows it
 * (FUN_004914b0); the numbers are measured on recordings of the original. Around an archer or an
 * air base they go in a circle, for the Crossbow along the outline of its arc, and before a cannon
 * or a barricade they fly off along its lines. Yellow is the reach over the ground, blue over the
 * air, red that of a Spell and of a barricade's line on which it has its pair.
 */
const SPREAD = 15; // cells per second
const TURN = Math.PI; // radians per second, counterclockwise
const MS_PER_SECOND = 1000;
/** Stars in a circle: one for every two cells of its radius, within these bounds. */
const FEWEST = 8;
const MOST = 20;
const CELLS_PER_STAR = 2;
/** Cells between the stars of a line, a little more where the line does not divide evenly. */
const LINE_STEP = 4.5;
/** A star in flight spins: two of its frames in a cell. */
const FRAMES_PER_CELL = 2;
const FRAMES = 13;
/* biome-ignore-start lint/style/noMagicNumbers: twelfths of a turn and of a circle */
/** The shares of a turn the stars of the Crossbow spend on each edge of its arc and over it. */
const EDGE = 5 / 12;
const ARC = 1 / 6;
const ARC_HALF = Math.PI / 6;
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const HALF = 0.5;
const GONE = 1e-6;

/** The first frame of each colour in `range.type`. */
export const STAR: { readonly [colour in 'yellow' | 'red' | 'blue']: number } = {
  yellow: 0,
  red: FRAMES,
  blue: 2 * FRAMES,
};

interface Ring {
  /** In cells. */
  radius: number;
  colour: number;
}

interface Line {
  /** In pixels of the map. */
  from: readonly [number, number];
  to: readonly [number, number];
  /** Its length in cells. */
  length: number;
  colour: number;
}

/** What a unit shows of its reach. `key` tells one unit from another between the frames. */
export interface Reach {
  key: string;
  /** The middle of its footprint, in pixels of the map. */
  x: number;
  y: number;
  rings: readonly Ring[];
  /** The way the Crossbow faces: its ring is then the outline of an arc. */
  arc: Facing | null;
  lines: readonly Line[];
}

interface Laid {
  key: string;
  def: Readonly<UnitDef>;
  /** The first cell of its footprint. */
  x: number;
  y: number;
  facing: Facing;
  /** The ways in which a barricade has its pair. */
  linked: ReadonlySet<Facing>;
  hotFeet: ReadonlyMap<string, readonly [number, number]>;
}

/** What a building shows of its reach, standing or in hand; null for one that reaches nowhere. */
export function reachOf(laid: Laid): Reach | null {
  const { key, def, x, y, facing } = laid;
  const { sx, sy } = project(x + def.footX * HALF, y + def.footY * HALF);
  const reach = { key, x: sx, y: sy, arc: null };
  const { range } = def;

  switch (def.group) {
    case 'aviary':
      return { ...reach, rings: [{ radius: range, colour: STAR.yellow }], lines: [] };
    case 'anti-air':
      return { ...reach, rings: [{ radius: range, colour: STAR.blue }], lines: [] };
    case 'archer': {
      const rings = [{ radius: range, colour: STAR.yellow }];

      if (def.airRange > range) {
        rings.push({ radius: def.airRange, colour: STAR.blue });
      }

      return { ...reach, rings, arc: def.id === 'windarcher' ? facing : null, lines: [] };
    }
    case 'cannon': {
      const ways = def.theme === 'sun' ? FACINGS : [facing];
      return { ...reach, rings: [], lines: ways.map((way) => lineOf(laid, way)) };
    }
    case 'fence':
      return { ...reach, rings: [], lines: FACINGS.map((way) => lineOf(laid, way)) };
    default:
      return null;
  }
}

/** The ways in which a barricade is joined to another. */
export function linkedWays(world: WorldView, id: number): Set<Facing> {
  const ways = new Set<Facing>();

  // A barrier runs east or south from the first of its posts.
  for (const { from, to } of barriers(world)) {
    const east = from.y === to.y;

    if (from.id === id) {
      ways.add(east ? 1 : 2);
    } else if (to.id === id) {
      // biome-ignore lint/style/noMagicNumbers: W, N
      ways.add(east ? 3 : 0);
    }
  }

  return ways;
}

/** The line of a cannon from its muzzle, or of a barricade from its middle, to its range. */
function lineOf(laid: Laid, way: Facing): Line {
  const { def, x, y, linked, hotFeet } = laid;
  const [dx, dy] = DIRS[way]!;
  const middle = project(x + def.footX * HALF, y + def.footY * HALF);
  let from: [number, number] = [middle.sx, middle.sy];
  const frames = MUZZLES[def.id];

  if (def.group === 'cannon' && frames) {
    const slot =
      def.theme === 'sun' ? SUN_CANNON_RAISED[way] : (way * frames.length) / FACINGS.length;
    const [inX, inY] = hotFeet.get(def.id) ?? [0, 0];
    const spot = project(x + def.footX - inX, y + def.footY - inY);
    const [left, down] = frames[slot]!;
    from = [spot.sx + left, spot.sy + down];
  }

  // The end lies `range` cells from the middle, on the row or the column the line runs along.
  const to: [number, number] = dx
    ? [middle.sx + dx * def.range * TW, from[1]]
    : [from[0], middle.sy + dy * def.range * TH];
  const length = dx ? Math.abs(to[0] - from[0]) / TW : Math.abs(to[1] - from[1]) / TH;
  return { from, to, length, colour: linked.has(way) ? STAR.red : STAR.yellow };
}

/** The circle of a Spell around the unit that carries it. */
export function spellReach(key: string, def: Readonly<UnitDef>, x: number, y: number): Reach {
  return { key, x, y, arc: null, rings: [{ radius: def.range, colour: STAR.red }], lines: [] };
}

/** How many stars show a circle of this radius. */
export function starsAround(radius: number): number {
  return Math.max(FEWEST, Math.min(MOST, Math.floor(radius / CELLS_PER_STAR)));
}

/** Where a star stands a share of the way round, in cells from the middle for a radius of one. */
export function around(share: number, arc: Facing | null): [number, number] {
  if (arc === null) {
    const angle = -share * 2 * Math.PI;
    return [Math.cos(angle), Math.sin(angle)];
  }

  const [ax, ay] = DIRS[arc]!;
  const ahead = Math.atan2(ay, ax);
  // Out along the right edge, over the arc, and back along the left one.
  const over = Math.max(0, Math.min(1, (share - EDGE) / ARC));
  const angle = ahead + ARC_HALF - over * 2 * ARC_HALF;
  const far = Math.min(1, share / EDGE, (1 - share) / EDGE);
  return [Math.cos(angle) * far, Math.sin(angle) * far];
}

/** Where the stars of a line are after this many seconds: how far each has gone, in cells. */
export function starsAlong(length: number, seconds: number): number[] {
  const count = Math.max(1, Math.floor(length / LINE_STEP));
  const step = length / count;
  const gone = seconds * SPREAD;
  return Array.from({ length: count }, (_, i) => gone - i * step)
    .filter((far) => far >= 0)
    .map((far) => far % length);
}

interface Shown {
  reach: Reach;
  layer: Container;
  /** How far the first of its circles has spread, in cells. */
  spread: number;
  /** The share of a turn its stars have made since they came to their places. */
  turned: number;
  seconds: number;
}

export class RangeStars {
  private readonly shown = new Map<string, Shown>();

  constructor(
    private readonly layer: Container,
    private readonly textures: ReadonlyMap<string, Texture>,
  ) {}

  /** `ms` later, with these units showing their reach. */
  advance(reaches: readonly Reach[], ms: number): void {
    const seconds = Math.max(0, ms) / MS_PER_SECOND;

    for (const reach of reaches) {
      const unit = this.shown.get(reach.key) ?? this.start(reach);
      const full = reach.rings[0]?.radius ?? 0;
      unit.reach = reach;
      unit.seconds += seconds;

      // The stars turn only once they stand in their places.
      if (unit.spread >= full) {
        unit.turned = (unit.turned + (TURN / (2 * Math.PI)) * seconds) % 1;
      }

      unit.spread = Math.min(full, unit.spread + SPREAD * seconds);
      this.draw(unit, reach.lines);
    }

    for (const [key, unit] of this.shown) {
      if (reaches.some((reach) => reach.key === key)) {
        continue;
      }

      // Let go, the circles run back into the unit; the lines are gone at once.
      unit.spread -= SPREAD * seconds;
      unit.turned = 0;

      if (unit.spread <= GONE) {
        unit.layer.destroy({ children: true });
        this.shown.delete(key);
      } else {
        this.draw(unit, []);
      }
    }
  }

  private start(reach: Reach): Shown {
    const unit = {
      reach,
      layer: this.layer.addChild(new Container()),
      spread: 0,
      turned: 0,
      seconds: 0,
    };
    this.shown.set(reach.key, unit);
    return unit;
  }

  private draw(unit: Shown, lines: readonly Line[]): void {
    const { reach, layer } = unit;
    const full = reach.rings[0]?.radius ?? 0;
    const grown = full ? unit.spread / full : 0;
    let used = 0;

    const put = (slot: number, x: number, y: number) => {
      const texture = this.textures.get(`slot:range:${slot}`);
      const spot = texture && hotSpots.get(texture);

      if (!texture || !spot) {
        return;
      }

      const star = (layer.children[used] as Sprite) ?? layer.addChild(new Sprite());
      star.texture = texture;
      star.anchor.set(spot.x, spot.y);
      star.position.set(x, y);
      used++;
    };

    for (const { radius, colour } of reach.rings) {
      const count = starsAround(radius);

      for (let i = 0; i < count; i++) {
        const [dx, dy] = around((i / count + unit.turned) % 1, reach.arc);
        const far = radius * grown;
        put(colour, reach.x + dx * far * TW, reach.y + dy * far * TH);
      }
    }

    for (const { from, to, length, colour } of lines) {
      for (const far of starsAlong(length, unit.seconds)) {
        const share = far / length;
        put(
          colour + (Math.floor(far * FRAMES_PER_CELL) % FRAMES),
          from[0] + (to[0] - from[0]) * share,
          from[1] + (to[1] - from[1]) * share,
        );
      }
    }

    for (const spare of layer.children.slice(used)) {
      spare.destroy();
    }
  }
}
