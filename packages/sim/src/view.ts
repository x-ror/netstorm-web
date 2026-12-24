import type { UnitDef, UnitGroup } from './defs.js';
import type {
  Building,
  Entity,
  GeyserState,
  Injections,
  Player,
  Priest,
  Shot,
  SpellOption,
  Transport,
} from './state.js';
import type { CommandError } from './commands.js';

export type DeepReadonly<T> =
  T extends Map<infer K, infer V>
    ? ReadonlyMap<K, DeepReadonly<V>>
    : T extends Set<infer V>
      ? ReadonlySet<DeepReadonly<V>>
      : T extends object
        ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
        : T;

/** The way to the nearest of some cells, as `findPath` finds it, or null where none can be walked to. */
export type WayTo = (cells: readonly (readonly [number, number])[]) => [number, number][] | null;

/** A compile-time boundary, not a security boundary or a copy of the world. */
export interface WorldView {
  readonly tick: number;
  readonly terrainRevision: number;
  readonly winner: number | null;
  readonly bridgeSet: number;
  readonly bridgeSlots: number;
  readonly unitRate: number;
  readonly killReward: number;
  readonly geyserStock: number;
  readonly energyRange: number;
  readonly anyCapture: boolean;
  readonly multiplayer: boolean;
  readonly spells: SpellOption;
  readonly obelisks: { readonly left: number; readonly next: number };
  readonly geysers: DeepReadonly<GeyserState>;
  readonly injections: Readonly<Injections>;
  readonly sending: boolean;
  readonly alliances: boolean;
  readonly breakable: boolean;
  readonly terrain: ArrayLike<number>;
  readonly owner: ArrayLike<number>;
  readonly links: ArrayLike<number>;
  readonly isles: ArrayLike<number>;
  readonly wear: ArrayLike<number>;
  /** Bridge cells out of sight under Invisibility, each with the tick it comes back into it. */
  readonly veils: ReadonlyMap<number, number>;
  readonly occupant: ArrayLike<number>;
  readonly entities: ReadonlyMap<number, DeepReadonly<Entity>>;
  /** Missiles on their way, in the order they were fired. */
  readonly shots: ReadonlyArray<DeepReadonly<Shot>>;
  readonly players: ReadonlyMap<number, DeepReadonly<Player>>;
  readonly defs: ReadonlyMap<string, Readonly<UnitDef>>;
  readonly inside: (x: number, y: number) => boolean;
  readonly at: (x: number, y: number) => number;
  readonly isOwnGround: (player: number, x: number, y: number) => boolean;
  readonly walkable: (player: number, x: number, y: number) => boolean;
  /** A geyser, an Obelisk or a standing Priest on the cell. */
  readonly takenBy: (x: number, y: number) => boolean;
  readonly residences: ReadonlyArray<readonly [number, number]>;
  /** Whether the cell lies under a Residence, where nothing can be built. */
  readonly residenceAt: (x: number, y: number) => boolean;
  readonly priestAt: (x: number, y: number) => DeepReadonly<Priest> | undefined;
  readonly joined: (x: number, y: number, dir: number) => boolean;
  readonly def: (type: string) => Readonly<UnitDef>;
  readonly findPath: (
    player: number,
    sx: number,
    sy: number,
    goal: (cell: [number, number]) => boolean,
    avoidOccupied?: boolean,
  ) => [number, number][] | null;
  /** `findPath` from one place to many: it searches all that can be walked to once, and then gives
   * the way to the nearest of some cells. Good until the next search for a way. */
  readonly floodFrom: (player: number, sx: number, sy: number) => WayTo;
  /** The way of a transport or a Priest to the nearest cell that meets `goal`, by air if it flies. */
  readonly wayOf: (
    walker: DeepReadonly<Transport> | DeepReadonly<Priest>,
    goal: (cell: [number, number]) => boolean,
  ) => [number, number][] | null;
  readonly hostile: (a: number, b: number) => boolean;
  readonly priestOf: (player: number) => DeepReadonly<Priest> | undefined;
  readonly templeOf: (player: number) => DeepReadonly<Building> | undefined;
  readonly depotsOf: (player: number) => DeepReadonly<Building>[];
  /** Cells joined to the player's Temple, Workshops or Outposts, 1 each; null with none. With a type
   * of unit, only to those that make it. */
  readonly attachedGround: (player: number, type?: string) => Uint8Array | null;
  readonly buildingsOf: (
    player: number,
    group?: UnitGroup,
  ) => ReadonlyArray<DeepReadonly<Building>>;
  /** `own` counts generators of the player's theme (and Sun); `total` counts all generators. */
  readonly energy: (player: number) => { own: number; total: number };
  /** Why a piece from the hand cannot be laid at (x, y) with rotation `rot`, or null. */
  readonly canDropPiece: (command: {
    player: number;
    hand: number;
    x: number;
    y: number;
    rot: number;
  }) => CommandError | null;
  readonly canBuild: (command: {
    player: number;
    type: string;
    x: number;
    y: number;
    facing?: number;
  }) => CommandError | null;
}
