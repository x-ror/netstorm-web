/**
 * One turn of the original's computer: what it knows and may spend, and the questions every part of it
 * asks about its island, its units and the map.
 */
import type { Command } from '../../commands.js';
import type { UnitDef } from '../../defs.js';
import { takesSlot } from '../../rules/workshops.js';
import { islandAt } from '../../rules/islands.js';
import {
  MAX_FACING,
  OUTPOST,
  GOLEM,
  W,
  Terrain,
  type Facing,
  type Building,
  type Priest,
  type Transport,
  type Geyser,
} from '../../state.js';
import type { DeepReadonly, WorldView } from '../../view.js';
import { random, type AiMemory } from '../memory.js';
import type { OriginalOptions } from '../params.js';
import type { OriginalMemory, Cell } from './memory.js';

export type View<T> = DeepReadonly<T>;

export type Known = Readonly<UnitDef>;

/** aiCollectors, aiGeyserAttachments and aiTimeBetweenMoves of a header that leaves them out. */
export const TRANSPORTS = 3;

/** Storm Power it keeps over the price of the dearest thing it knows before it lays a unit or has
 * its bridge wander. */
export const SPARE = 800;

export const CARRIERS = 2;
/** Units it knows of a Fury for each Workshop it wants of it. */
const UNITS_PER_WORKSHOP = 5;

/** Cells from the edge of the field where the spiral stops. */
export const FIELD_EDGE = 10;

/** A goal so many cells off along one axis is met by that axis or not at all. */
export const TWO = 2;
/** Free cells in a line beyond the end of a bridge for a unit to be laid there. */
export const ROOM = 3;

/** A Generator is laid within so many cells, along the axes, of a place without Energy, and a
 * place for one is made up no nearer than this share of it to the last Generator. */
export const GENERATOR_REACH = 22;

export const ALTAR = 'altar';
export const ICE_TOWER = 'rainblocker';
export const FACINGS: readonly Facing[] = [0, 1, 2, MAX_FACING as Facing];

/** One move of a side: what it knows and has, worked out once. */
export interface Turn {
  world: WorldView;
  me: number;
  options: OriginalOptions;
  memory: AiMemory;
  mind: OriginalMemory;
  storm: number;
  temple: View<Building> | undefined;
  /** Ground that hangs together with the own Temple; null without one. */
  joined: Uint8Array | null;
  enemy: number;
  hisTemple: View<Building> | undefined;
  hisPriest: View<Priest> | undefined;
  /** Types it knows, in the order of the header. */
  known: Known[];
  dearest: number;
  transports: View<Transport>[];
  /** Geysers on ground joined to the own Temple's, and the others it may go for. */
  attached: View<Geyser>[];
  others: View<Geyser>[];
  enoughTransports: boolean;
  attack: boolean;
  /** Every Workshop it wants stands: it no longer saves for them. */
  rich: boolean;
  commands: Command[];
  say: (line: string) => void;
}

/** A Temple, a Workshop or an Altar. */
export function isDear(def: Known): boolean {
  return (
    def.cls === 'Energy' || (def.cls === 'Production' && def.id !== OUTPOST) || def.id === ALTAR
  );
}

/** The geysers it may go for: none that an ally's Temple is nearer to (FUN_0040cd90). */
export function geysersOf(world: WorldView, me: number, bad: ReadonlySet<number>): View<Geyser>[] {
  const own = seat(world, me);
  const allies = [...world.players.keys()]
    .filter((id) => id !== me && !world.hostile(id, me))
    .map((id) => world.templeOf(id))
    .filter((b): b is View<Building> => b !== undefined)
    .map(middle);
  return [...world.entities.values()].filter((e): e is View<Geyser> => {
    if (e.kind !== 'geyser' || e.stock <= 0 || bad.has(e.id)) {
      return false;
    }

    // biome-ignore lint/style/noMagicNumbers: its own way counts for a fifth less
    const mine = own ? square(e, own) * 0.8 : 0;
    return allies.every((at) => square(e, at) >= mine);
  });
}

/** Where a side sits: the middle of its Temple, else its Priest. */
export function seat(world: WorldView, me: number): Cell | undefined {
  const temple = world.templeOf(me);
  return temple ? middle(temple) : world.priestOf(me);
}

export function middle(b: { x: number; y: number; fx: number; fy: number }): Cell {
  return { x: b.x + b.fx / 2, y: b.y + b.fy / 2 };
}

export function square(a: Cell, b: Cell): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

/** A whole number from 0 up to `n`. */
export function draw(turn: Turn, n: number): number {
  return Math.floor(random(turn.memory) * n);
}

export function owns(world: WorldView, me: number, type: string): boolean {
  return world.buildingsOf(me).some((b) => b.slots.includes(type));
}

/** Whether the type is in its Production Window: a Golem is the Temple's, the rest a Workshop's. */
export function inWindow(turn: Turn, def: Known): boolean {
  return def.id === GOLEM ? turn.temple !== undefined : owns(turn.world, turn.me, def.id);
}

/** Whether it could lay one of the type now, if it had the place. */
export function ready(turn: Turn, def: Known): boolean {
  const { refresh } = turn.world.players.get(turn.me)!;
  return inWindow(turn, def) && refresh.every((r) => r.type !== def.id);
}

/**
 * The Workshops it wants and has not (FUN_0040bc20): one of a Fury for every five units it knows of
 * it. A Fury it knows only the Generator of needs none where a Sun Workshop makes that.
 */
export function missingWorkshops(world: WorldView, me: number, known: readonly Known[]): Known[] {
  const wanted = new Map<string, number>();
  const units = known.filter((def) => takesSlot(def));

  for (const fury of new Set(units.map((def) => def.theme ?? 'sun'))) {
    const its = units.filter((def) => (def.theme ?? 'sun') === fury);

    if (its.some((def) => def.group !== 'battery')) {
      wanted.set(`${fury}factory`, Math.ceil(its.length / UNITS_PER_WORKSHOP));
    }
  }

  for (const b of world.buildingsOf(me)) {
    if (wanted.has(b.type)) {
      wanted.set(b.type, wanted.get(b.type)! - 1);
    }
  }

  return [...wanted]
    .filter(([, n]) => n > 0)
    .map(([id]) => world.defs.get(id))
    .filter((def): def is Known => def !== undefined)
    .sort((a, b) => a.cost - b.cost);
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The rectangle about the island the own Temple stands on. */
export function homeOf(turn: Turn): Rect | null {
  return turn.temple ? islandAbout(turn.world, turn.temple) : null;
}

export function islandAbout(world: WorldView, from: Cell): Rect {
  const rect = { x0: from.x, y0: from.y, x1: from.x, y1: from.y };

  for (const i of islandAt(world, world.at(from.x, from.y))) {
    const x = i % W;
    const y = Math.floor(i / W);
    rect.x0 = Math.min(rect.x0, x);
    rect.y0 = Math.min(rect.y0, y);
    rect.x1 = Math.max(rect.x1, x);
    rect.y1 = Math.max(rect.y1, y);
  }

  return rect;
}

/** Open sky with nothing in it. */
export function isEmpty(world: WorldView, x: number, y: number): boolean {
  return (
    world.inside(x, y)
    && world.terrain[world.at(x, y)] === Terrain.Sky
    && !world.occupant[world.at(x, y)]
  );
}
