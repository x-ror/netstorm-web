/**
 * What the players of a battle and the server between them say to each other: JSON over a
 * WebSocket. The server plays nothing itself. It hands every player the same commands for the same
 * ticks, and each works the battle out for himself.
 */
import {
  choice,
  integer,
  keys,
  list,
  MAX_ALTAR_UPGRADES,
  MAX_PLAYERS,
  MAX_UINT32,
  parseCommand,
  record,
  text,
  type Command,
  type Theme,
} from '@netstorm/sim';

/** Raised whenever a message changes its shape or meaning, so that those of before are refused. What is
 * only added is not worth it: a page opened before knows nothing of it and does without. */
export const PROTOCOL_VERSION = 4;
/** Ticks between the hashes of the battle that the players' reports carry: 5 s. */
export const HASH_EVERY = 50;
/** Ticks between two reports of how far a player is. */
export const REPORT_EVERY = 5;
/** Commands one player may give for one tick; a hand on the mouse never comes near. */
export const MAX_ORDERS = 32;
export const MAX_NAME = 24;
export const MAX_KNOWN = 64;
export const MAX_RANK = 999;
const MAX_WORD = 32;
const MAX_SETTINGS = 32;
/** Longer than any key the server gives. */
const MAX_KEY = 64;

/** The Furies a player may follow: all but the Sun, whom everyone knows. */
export const KIT_THEMES = ['wind', 'rain', 'thunder'] as const satisfies readonly Theme[];

/** What a player brings to a battle: as in the original, the Knowledge he has won is his own. */
export interface Kit {
  name: string;
  theme: (typeof KIT_THEMES)[number];
  /** Units known beyond those every multiplayer battle starts with. */
  known: string[];
  altarLevel: number;
  /** How often he has given up his Knowledge for a higher Rank: only shown to the others. */
  rank: number;
}

export interface Seat extends Kit {
  /** The side he plays, 1 to 8: his colour, his home on the map and his team go by it. */
  id: number;
}

/** The battle's options as the host chose them. The server only passes them on; each game makes them
 * whole and valid in the same way. */
export type Settings = Record<string, string | number>;

export type ClientMessage =
  /** Open a room and be its host. */
  | { t: 'open'; protocol: number; rules: number; kit: Kit; settings: Settings }
  | { t: 'join'; protocol: number; rules: number; kit: Kit; room: string }
  /** Another Fury or name, before the battle. */
  | { t: 'kit'; kit: Kit }
  /** To a free seat, before the battle. */
  | { t: 'sit'; seat: number }
  /** The host's: other options, and the start of the battle. */
  | { t: 'settings'; settings: Settings }
  | { t: 'begin' }
  /** Back into a battle after his line was lost, by the key he got at its start. What he has missed
   * after `tick` comes next. */
  | { t: 'rejoin'; protocol: number; rules: number; room: string; key: string; tick: number }
  /** Out of it for good: nobody is to wait for him. */
  | { t: 'leave' }
  | { t: 'orders'; commands: Command[] }
  /** The tick the sender's battle is on, now and then with its hash. */
  | { t: 'at'; tick: number; hash: number | null };

/** Why the server will not do as asked; it closes the connection after. */
export type Refusal =
  | 'version'
  /** Those in the room play by the rules of another version of the game. */
  | 'rules'
  | 'no room'
  | 'full'
  | 'begun'
  | 'busy'
  | 'expired'
  /** He kept the others waiting too long, and they fight on without him. */
  | 'late'
  /** He has come back to the battle in another window. */
  | 'moved'
  | 'bad message';

export type ServerMessage =
  /** The room before the battle, told anew at every change in it. */
  | { t: 'room'; room: string; you: number; host: number; seats: Seat[]; settings: Settings }
  | { t: 'start'; you: number; seats: Seat[]; settings: Settings; key: string }
  /** The answer to `rejoin`: the battle as it started. */
  | { t: 'resumed'; you: number; seats: Seat[]; settings: Settings }
  /** The turns after `from` up to `to` at once: the ticks that had commands, the rest being empty. */
  | { t: 'turns'; from: number; to: number; commands: [number, Command[]][] }
  /** The commands of the step to `tick`. One comes for every tick, most of them empty. */
  | { t: 'turn'; tick: number; commands: Command[] }
  /** The battle stands still until these players catch up; nobody: it goes on. */
  | { t: 'waiting'; players: number[] }
  /** A player has left; his side stands where he left it. */
  /** He is out of the battle; `away`: his line is lost, and he may yet be back. */
  | { t: 'left'; player: number; away?: true }
  /** One who had left is in the battle again. */
  | { t: 'back'; player: number }
  /** The players' battles are no longer the same at this tick, so it cannot go on. */
  | { t: 'split'; tick: number }
  | { t: 'refused'; why: Refusal };

export function word(value: unknown, label: string, max = MAX_WORD): string {
  const said = text(value, label);

  if (said.length > max) {
    throw new TypeError(`${label} is too long`);
  }

  return said;
}

export function short(value: unknown, label: string, max: number): unknown[] {
  const items = list(value, label);

  if (items.length > max) {
    throw new TypeError(`${label} has too many entries`);
  }

  return items;
}

export function parseKit(raw: unknown): Kit {
  const value = record(raw, 'kit');
  keys(value, ['name', 'theme', 'known', 'altarLevel', 'rank'], 'kit');
  return {
    // Line breaks and other control characters have no place in a name.
    name: word(value.name, 'kit.name', MAX_NAME).replace(/\p{C}/gu, '').trim(),
    theme: choice(value.theme, KIT_THEMES, 'kit.theme'),
    known: short(value.known, 'kit.known', MAX_KNOWN).map((id) => word(id, 'kit.known')),
    altarLevel: integer(value.altarLevel, 'kit.altarLevel', 1, MAX_ALTAR_UPGRADES + 1),
    // A page opened before there were Ranks tells of none.
    rank: value.rank === undefined ? 0 : integer(value.rank, 'kit.rank', 0, MAX_RANK),
  };
}

export function parseSettings(raw: unknown): Settings {
  const entries = Object.entries(record(raw, 'settings'));

  if (entries.length > MAX_SETTINGS) {
    throw new TypeError('settings has too many entries');
  }

  return Object.fromEntries(
    entries.map(([key, value]) => {
      const name = word(key, 'settings key');

      if (typeof value === 'number' && Number.isFinite(value)) {
        return [name, value];
      }

      return [name, word(value, `settings.${name}`)];
    }),
  );
}

/** Decode what a player sent; throws a TypeError at anything that is not a message. */
export function parseClientMessage(raw: unknown): ClientMessage {
  const value = record(raw, 'message');
  const t = choice(
    value.t,
    ['open', 'join', 'kit', 'sit', 'settings', 'begin', 'rejoin', 'leave', 'orders', 'at'],
    'message type',
  );

  switch (t) {
    case 'open':
      keys(value, ['t', 'protocol', 'rules', 'kit', 'settings'], 'message');
      return {
        t,
        protocol: integer(value.protocol, 'protocol'),
        rules: integer(value.rules, 'rules'),
        kit: parseKit(value.kit),
        settings: parseSettings(value.settings),
      };
    case 'join':
      keys(value, ['t', 'protocol', 'rules', 'kit', 'room'], 'message');
      return {
        t,
        protocol: integer(value.protocol, 'protocol'),
        rules: integer(value.rules, 'rules'),
        kit: parseKit(value.kit),
        room: word(value.room, 'room'),
      };
    case 'kit':
      keys(value, ['t', 'kit'], 'message');
      return { t, kit: parseKit(value.kit) };
    case 'sit':
      keys(value, ['t', 'seat'], 'message');
      return { t, seat: integer(value.seat, 'seat', 1, MAX_PLAYERS) };
    case 'settings':
      keys(value, ['t', 'settings'], 'message');
      return { t, settings: parseSettings(value.settings) };
    case 'begin':
    case 'leave':
      keys(value, ['t'], 'message');
      return { t };
    case 'rejoin':
      keys(value, ['t', 'protocol', 'rules', 'room', 'key', 'tick'], 'message');
      return {
        t,
        protocol: integer(value.protocol, 'protocol'),
        rules: integer(value.rules, 'rules'),
        room: word(value.room, 'room'),
        key: word(value.key, 'key', MAX_KEY),
        tick: integer(value.tick, 'tick', 0),
      };
    case 'orders':
      keys(value, ['t', 'commands'], 'message');
      return { t, commands: short(value.commands, 'commands', MAX_ORDERS).map(parseCommand) };
    case 'at':
      keys(value, ['t', 'tick', 'hash'], 'message');
      return {
        t,
        tick: integer(value.tick, 'tick'),
        hash: value.hash === null ? null : integer(value.hash, 'hash', 0, MAX_UINT32),
      };
  }
}

/** Whether a message is one of the server's, by its type; what is in it is taken on trust, but for
 * the commands, which the battle reads as strangers' anyway. */
export function isServerMessage(raw: unknown): raw is ServerMessage {
  const types: readonly ServerMessage['t'][] = [
    'room',
    'start',
    'resumed',
    'turn',
    'turns',
    'waiting',
    'left',
    'back',
    'split',
    'refused',
  ];
  const t = (raw as { t?: unknown } | null)?.t;
  return types.some((type) => type === t);
}

export { MAX_PLAYERS };
