import type { UnitDef } from './defs.js';
import {
  parseDef,
  parseEntity,
  parseShot,
  parseResidence,
  parsePlayer,
  unique,
  parseObelisks,
  parseGeysers,
  parseInjections,
  grid,
  parseVeil,
  type Runs,
  type SnapshotPlayer,
} from './snapshot-parts.js';
import {
  MAX_ID,
  MAX_UINT32,
  DRAW,
  MAX_PLAYERS,
  BRIDGE_SETS,
  BRIDGE_SLOTS,
  UNIT_RATES,
  KILL_REWARDS,
  GEYSER_STOCKS,
  GENERATOR_RANGES,
  SPELL_OPTIONS,
  Terrain,
  LINK_ALL,
  WEAR_FULL,
  type SpellOption,
  type GeyserState,
  type Injections,
  type Entity,
  type Shot,
} from './state.js';
import { record, keys, list, integer, choice, boolean } from './validation.js';

export const SNAPSHOT_VERSION = 60;
export const RULES_VERSION = 126;
/** An island's number is a byte. */
const MAX_ISLES = 0xff;

/** JSON-safe authoritative state. Array order preserves Map insertion order. */
export interface WorldSnapshot {
  formatVersion: number;
  rulesVersion: number;
  tick: number;
  rngState: number;
  nextId: number;
  winner: number | null;
  bridgeSet: number;
  bridgeSlots: number;
  unitRate: number;
  killReward: number;
  geyserStock: number;
  energyRange: number;
  anyCapture: boolean;
  multiplayer: boolean;
  spells: SpellOption;
  obelisks: { left: number; next: number };
  geysers: GeyserState;
  injections: Injections;
  sending: boolean;
  alliances: boolean;
  breakable: boolean;
  terrain: Runs;
  owner: Runs;
  links: Runs;
  isles: Runs;
  wear: Runs;
  /** Bridge cells under Invisibility and the ticks they come back into sight. */
  veils: [number, number][];
  occupant: Runs;
  defs: UnitDef[];
  entities: Entity[];
  shots: Shot[];
  /** Top-left cells of the Residences, which nothing can harm or move. */
  residences: [number, number][];
  players: SnapshotPlayer[];
}

export function packGrid(cells: ArrayLike<number>): Runs {
  const runs: Runs = [];

  for (let start = 0, at = 1; at <= cells.length; at++) {
    if (at === cells.length || cells[at] !== cells[start]) {
      runs.push(cells[start]!, at - start);
      start = at;
    }
  }

  return runs;
}

/** Write a grid of a parsed snapshot out into the world's own. */
export function unpackGrid(runs: Runs, cells: { fill(v: number, from: number, to: number): void }) {
  for (let run = 0, at = 0; run < runs.length; run += 2) {
    const next = at + runs[run + 1]!;
    cells.fill(runs[run]!, at, next);
    at = next;
  }
}

/** Validate and detach all data. Cross-reference invariants are checked by World.fromSnapshot. */
export function parseSnapshot(raw: unknown): WorldSnapshot {
  const value = record(raw, 'snapshot');
  keys(
    value,
    [
      'formatVersion',
      'rulesVersion',
      'tick',
      'rngState',
      'nextId',
      'winner',
      'bridgeSet',
      'bridgeSlots',
      'unitRate',
      'killReward',
      'geyserStock',
      'energyRange',
      'anyCapture',
      'multiplayer',
      'spells',
      'obelisks',
      'geysers',
      'injections',
      'sending',
      'alliances',
      'breakable',
      'terrain',
      'owner',
      'links',
      'isles',
      'wear',
      'veils',
      'occupant',
      'defs',
      'entities',
      'shots',
      'residences',
      'players',
    ],
    'snapshot',
  );

  if (value.formatVersion !== SNAPSHOT_VERSION || value.rulesVersion !== RULES_VERSION) {
    throw new TypeError('Unsupported snapshot or rules version');
  }

  const defs = list(value.defs, 'snapshot.defs').map(parseDef);
  const entities = list(value.entities, 'snapshot.entities').map(parseEntity);
  const shots = list(value.shots, 'snapshot.shots').map(parseShot);
  const residences = list(value.residences, 'snapshot.residences').map(parseResidence);
  const players = list(value.players, 'snapshot.players').map(parsePlayer);
  unique(defs, (def) => def.id, 'definition');
  unique(entities, (entity) => entity.id, 'entity');
  unique(players, (player) => player.id, 'player');
  const nextId = integer(value.nextId, 'snapshot.nextId', 1, MAX_ID);

  if (entities.some((entity) => entity.id >= nextId)) {
    throw new TypeError('Invalid next entity id');
  }

  return {
    formatVersion: SNAPSHOT_VERSION,
    rulesVersion: RULES_VERSION,
    tick: integer(value.tick, 'snapshot.tick'),
    rngState: integer(value.rngState, 'snapshot.rngState', 0, MAX_UINT32),
    nextId,
    winner:
      value.winner === null ? null : integer(value.winner, 'snapshot.winner', DRAW, MAX_PLAYERS),
    bridgeSet: integer(value.bridgeSet, 'snapshot.bridgeSet', 0, BRIDGE_SETS.length - 1),
    bridgeSlots: choice(value.bridgeSlots, BRIDGE_SLOTS, 'snapshot.bridgeSlots'),
    unitRate: choice(value.unitRate, UNIT_RATES, 'snapshot.unitRate'),
    killReward: choice(value.killReward, KILL_REWARDS, 'snapshot.killReward'),
    geyserStock: choice(value.geyserStock, GEYSER_STOCKS, 'snapshot.geyserStock'),
    energyRange: choice(value.energyRange, GENERATOR_RANGES, 'snapshot.energyRange'),
    anyCapture: boolean(value.anyCapture, 'snapshot.anyCapture'),
    multiplayer: boolean(value.multiplayer, 'snapshot.multiplayer'),
    spells: choice(value.spells, SPELL_OPTIONS, 'snapshot.spells'),
    obelisks: parseObelisks(value.obelisks),
    geysers: parseGeysers(value.geysers),
    injections: parseInjections(value.injections),
    sending: boolean(value.sending, 'snapshot.sending'),
    alliances: boolean(value.alliances, 'snapshot.alliances'),
    breakable: boolean(value.breakable, 'snapshot.breakable'),
    terrain: grid(value.terrain, 'terrain', Terrain.EdgeFarm),
    owner: grid(value.owner, 'owner', MAX_PLAYERS),
    links: grid(value.links, 'links', LINK_ALL),
    isles: grid(value.isles, 'isles', MAX_ISLES),
    wear: grid(value.wear, 'wear', WEAR_FULL),
    veils: list(value.veils, 'snapshot.veils').map(parseVeil),
    occupant: grid(value.occupant, 'occupant', MAX_ID),
    defs,
    entities,
    shots,
    residences,
    players,
  };
}
