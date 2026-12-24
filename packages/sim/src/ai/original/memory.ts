/**
 * What the original's computer remembers from one move to the next.
 */
import type { Facing } from '../../state.js';

export type Cell = { x: number; y: number };

/** What the bridge is being laid for (+4e4). */
export type Aim = 'geyser' | 'enemy' | 'wander' | 'dry';

/** A place where a unit could be laid but for the Energy it needs. */
interface DrySpot extends Cell {
  type: string;
}

/** What it carries from one move to the next. */
export interface OriginalMemory {
  aim: Aim | null;
  /** The geyser or the Temple the bridge is headed for. */
  goal: number | null;
  /** The end of the bridge it goes on from. */
  head: Cell | null;
  /** Pieces it may still lay with nothing to reach: three to begin with, three more for each
   * Temple, Workshop and Generator it raises (+5e4). */
  wander: number;
  /** The own Temples, Workshops and Generators counted so far. */
  raised: Set<number>;
  /** Geysers its bridge found no way to, and the tick it tries them again. */
  gaveUp: number[];
  retry: number;
  /** Geysers that cost it a transport: it goes there no more. */
  bad: Set<number>;
  /** Its transports and the geyser each was sent to. */
  sent: Map<number, number>;
  /** Its carriers of the enemy's Priest, and the tick from which it sends another. */
  carriers: Set<number>;
  carriersFrom: number;
  /** Whether a transport of its has carried the enemy's Priest yet. */
  carried: boolean;
  dry: DrySpot[];
  /** The place the bridge brings a Generator to. */
  dryAim: Cell | null;
  /** The type it looks for a place for after this one, by its place in the list, and the way that is
   * turned. */
  type: number;
  facing: Facing;
  /** What it looks for a place for now. */
  plan: { type: string; facing: Facing } | null;
  /** The unit laid last, by its type, the way it was turned and what it was to shoot at. */
  last: { type: string; facing: Facing; target: number } | null;
  lastTarget: number | null;
  /** Enemies that have shot at what it holds dear, and those at its buildings: worth more. */
  hated: Set<number>;
  hatedMore: Set<number>;
  /** Whether a building was shot at since the last blocker was laid. */
  wantsBlocker: boolean;
  /** Workshops that were full before they had all they could make. */
  toUpgrade: Set<number>;
  /** What its Priest began last, and the tick from which he takes on something else. */
  begun: number | null;
  priestFrom: number;
}

export function createOriginalMemory(): OriginalMemory {
  return {
    aim: null,
    goal: null,
    head: null,
    wander: WANDER_STEPS,
    raised: new Set(),
    gaveUp: [],
    retry: 0,
    bad: new Set(),
    sent: new Map(),
    carriers: new Set(),
    carriersFrom: 0,
    carried: false,
    dry: [],
    dryAim: null,
    type: 0,
    facing: 0,
    plan: null,
    last: null,
    lastTarget: null,
    hated: new Set(),
    hatedMore: new Set(),
    wantsBlocker: false,
    toUpgrade: new Set(),
    begun: null,
    priestFrom: 0,
  };
}

export const WANDER_STEPS = 3;
