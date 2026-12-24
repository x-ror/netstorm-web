/**
 * What one move of the skirmish computer carries from step to step: the Storm Power and ground it has
 * spoken for, the commands chosen so far and what it has noticed of the enemy.
 */
import type { Command } from '../../commands.js';
import { TPS, type Building } from '../../state.js';
import type { DeepReadonly, WorldView } from '../../view.js';
import type { AiMemory } from '../memory.js';
import type { AiParams } from '../params.js';
import type { ThreatMap } from '../threat.js';

export type View<T> = DeepReadonly<T>;

/** How far around the bridge head the AI looks for a spot to lay a piece, and for a unit. */
export const SEARCH_RADIUS = 5;
export const UNIT_RADIUS = 9;
export const ALTAR = 'altar';
// How far from its Temple the AI looks for room for an Altar, which is seven cells a side.
export const ALTAR_RADIUS = 24;

/** The order of the units' names letter by letter: `localeCompare` would go by the language of the
 * browser, and the players of a shared battle have to see the computer do the same. */
export function byId(a: { id: string }, b: { id: string }): number {
  return Number(a.id > b.id) - Number(a.id < b.id);
}

/** A command as a line of the AI's reasons: its kind and its fields but the player. */
export function describeCommand(command: Command): string {
  const fields = Object.entries(command)
    .filter(([key]) => key !== 't' && key !== 'player')
    .map(([key, value]) => `${key} ${String(value)}`);
  return `${command.t} ${fields.join(', ')}`;
}

export function describeTarget(target: Target): string {
  const what = target.cutOff ? 'the one cut off' : 'a geyser';
  return `${target.enemy ? 'the enemy' : what} at ${target.x},${target.y}`;
}

export interface Move {
  me: number;
  /** Storm Power left after the builds already chosen this move. */
  budget: number;
  /** Cells taken by the piece and units already chosen this move. */
  planned: Set<number>;
  /** Cells by the Temple left free for the Altar and the Workshop it has yet to raise. */
  kept: Set<number>;
  /** Those of them that are for the Altar: another Workshop keeps off them too. */
  altarGround: Set<number>;
  /** Types laid this move: a second of the same would find the type refreshing. */
  laid: Set<string>;
  commands: Command[];
  /** Enemy damage per second on each cell, as far as this move has noticed the enemy's guns. */
  threat: ThreatMap;
  /** Whether this move has noticed an enemy building. */
  seen: (b: View<Building>) => boolean;
  /** Enemy damage per second on what flies over each cell, once it is asked for. */
  air?: Int32Array;
  /** How much a cell under fire lengthens a bridge for the level played. */
  weight: number;
  /** A captive is on the way to the Altar or chained on it: the Priest is for the ritual alone. */
  ritual: boolean;
  params: Readonly<AiParams>;
  /** The enemy's guns this move takes into account. */
  guns: View<Building>[];
  /** Shooters laid this move, against the level's actions. */
  actions: number;
  /** A Generator laid this move: one a move, since its Energy comes only once it stands. */
  energized: boolean;
  /** Pieces of the hand dropped this move, by their index before any left: a later drop names
   * its piece by where it will be once the earlier ones are gone. */
  usedHands: Set<number>;
}

/**
 * Which enemy buildings this move takes into account: with a memory, those seen for at least the
 * level's reaction time; the memory notes the new ones. Without a memory, every one.
 */
export function noticed(
  world: WorldView,
  memory: AiMemory | undefined,
  reactionSeconds: number,
): (b: View<Building>) => boolean {
  if (!memory) {
    return () => true;
  }

  for (const id of memory.firstSeen.keys()) {
    if (!world.entities.has(id)) {
      memory.firstSeen.delete(id);
    }
  }

  for (const e of world.entities.values()) {
    if (e.kind === 'building' && !memory.firstSeen.has(e.id)) {
      memory.firstSeen.set(e.id, world.tick);
    }
  }

  return (b) => world.tick - memory.firstSeen.get(b.id)! >= reactionSeconds * TPS;
}

export type Head = { x: number; y: number; need: number };
export type Bounds = { x0: number; y0: number; x1: number; y1: number };

export const distance = (ax: number, ay: number, bx: number, by: number) =>
  Math.abs(ax - bx) + Math.abs(ay - by);

/** `exact`: the bridge is to end beside this very cell, for a gun to stand there. `cutOff`: the own
 * Priest, or a transport with a captive, to whom the bridge comes by joining any side of the ground
 * he can walk about on, or, when his bridge fell from under him and he hangs over the sky, by lying
 * under him. */
export type Target = {
  x: number;
  y: number;
  enemy: boolean;
  temple?: boolean;
  exact?: boolean;
  cutOff?: boolean;
};

/** What a gun is aimed at: a cell, or a building by its first cell, footprint and height. */
export type Mark = { x: number; y: number; fx?: number; fy?: number; height?: number };
