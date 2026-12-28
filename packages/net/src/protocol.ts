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
export const MAX_CHAT = 200;
export const MAX_STANDING = 12;
export const MIN_ROOM_SIZE = 2;
export const MAX_KNOWN = 64;
export const MAX_RANK = 999;
const MAX_WORD = 32;
const MAX_SETTINGS = 32;
/** Longer than any key the server gives. */
const MAX_KEY = 64;

/** The Furies a player may follow: all but the Sun, whom everyone knows. */
export const KIT_THEMES = ['wind', 'rain', 'thunder'] as const satisfies readonly Theme[];

/** A room anybody may enter, as the list of them tells of it. */
export interface OpenRoom {
  room: string;
  /** The version of the rules its players go by: who has another cannot enter. */
  rules: number;
  host: Seat;
  players: number;
  /** Maximum seats the host allows; older servers omit this. */
  seats?: number;
  /** The battle's options as chosen by its host; older servers omit this. */
  settings?: Settings;
  /** Whether one more spectator may enter this room. */
  watchable?: boolean;
}

/** An ongoing public battle that spectators may join. */
export interface LiveBattle {
  room: string;
  rules: number;
  players: { id: number; name: string; theme: (typeof KIT_THEMES)[number] }[];
  spectators: number;
  settings?: Settings;
}

/** Who is online: a name, or nothing for one who has given none. */
export interface Person {
  /** Connection ID within the server, for ignoring chat; older servers omit this. */
  id?: number;
  name: string;
  doing: 'free' | 'room' | 'battle';
  theme?: (typeof KIT_THEMES)[number];
  standing?: string;
}

/** One line of hall, room, or battle chat. */
export interface ChatLine {
  from: number;
  name: string;
  text: string;
  seat?: number;
  allies?: true;
  observer?: true;
}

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
  /** Tell me, while I am in no room, which rooms are open and who is online; and tell the others of
   * me by this name. Said again, it changes the name. */
  | { t: 'watch'; protocol: number; name: string }
  /** Update Fury and standing shown in the online list. */
  | { t: 'profile'; theme: (typeof KIT_THEMES)[number]; standing: string }
  /** Open a room and be its host. */
  | { t: 'open'; protocol: number; rules: number; kit: Kit; settings: Settings }
  | { t: 'join'; protocol: number; rules: number; kit: Kit; room: string }
  /** Another Fury or name, before the battle. */
  | { t: 'kit'; kit: Kit }
  /** To a free seat, before the battle. */
  | { t: 'sit'; seat: number }
  /** The host's: other options, room size, visibility, kicking, transferring host, and starting. */
  | { t: 'settings'; settings: Settings }
  /** The host's too: whether the room is in the list of the open ones. It is not until he says so. */
  | { t: 'show'; shown: boolean }
  | { t: 'size'; size: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'kick'; seat: number }
  /** The host's: out with one who watches, by the number the room tells of him. */
  | { t: 'dismiss'; spectator: number }
  | { t: 'host'; seat: number }
  | { t: 'chat'; text: string }
  | { t: 'countdown'; start: boolean }
  | { t: 'say'; text: string; targets?: number[] }
  | { t: 'invite'; to: number }
  | {
      t: 'spectate';
      protocol: number;
      rules: number;
      room: string;
      name: string;
    }
  | { t: 'watchable'; watchable: boolean }
  | { t: 'role'; spectator: boolean; kit?: Kit }
  | {
      t: 'rematch';
      protocol: number;
      rules: number;
      kit: Kit;
      from: string;
      settings: Settings;
    }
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
  | 'kicked'
  /** The host lets nobody watch. */
  | 'unwatchable'
  /** He kept the others waiting too long, and they fight on without him. */
  | 'late'
  /** He has come back to the battle in another window. */
  | 'moved'
  | 'bad message';

export type ServerMessage =
  /** The answer to `watch`, told anew at every change. The longest lists are cut; `online` counts all. */
  | {
      t: 'hall';
      me?: number;
      rooms: OpenRoom[];
      live?: LiveBattle[];
      people: Person[];
      online: number;
    }
  /** The room before the battle, told anew at every change in it. */
  | {
      t: 'room';
      room: string;
      you: number;
      host: number;
      seats: Seat[];
      settings: Settings;
      /** It is in the list of the open rooms. A server of before says nothing of it. */
      shown?: boolean;
      /** Maximum seats the host allows; signals newer room features when present. */
      size?: number;
      /** Sorted seat IDs of guests who have marked themselves ready. */
      ready?: number[];
      /** Seconds remaining before the battle starts automatically. */
      countdown?: number;
      /** Latest measured round-trip time (ms) by seat ID. */
      pings?: Record<number, number>;
      /** Whether spectators may enter or watch this battle. */
      watchable?: boolean;
      /** Spectators currently waiting in the open room. */
      spectators?: { id?: number; name: string }[];
    }
  | {
      t: 'chat';
      scope: 'hall' | 'room' | 'battle';
      from: number;
      name: string;
      text: string;
      seat?: number;
      allies?: true;
      observer?: true;
    }
  | { t: 'history'; scope: 'hall' | 'room' | 'battle'; lines: ChatLine[] }
  /** Free online players a host or member may invite into the open room. */
  | { t: 'free'; people: Person[] }
  /** The answer to `show`: the list has enough rooms from this address, and the room is not in it. */
  | { t: 'unlisted' }
  /** A direct invitation from a player in an open room. */
  | {
      t: 'invited';
      room: string;
      from: string;
      rules: number;
      players: number;
      seats: number;
      settings: Settings;
    }
  /** Sent to a spectator when a battle starts or when joining one already in progress. */
  | {
      t: 'watching';
      room: string;
      seats: Seat[];
      settings: Settings;
      chat?: true;
      me?: number;
    }
  | {
      t: 'start';
      you: number;
      seats: Seat[];
      settings: Settings;
      key: string;
      chat?: true;
      me?: number;
    }
  /** The answer to `rejoin`: the battle as it started. */
  | {
      t: 'resumed';
      you: number;
      seats: Seat[];
      settings: Settings;
      chat?: true;
      me?: number;
    }
  /** The turns after `from` up to `to` at once: the ticks that had commands, the rest being empty. */
  | { t: 'turns'; from: number; to: number; commands: [number, Command[]][] }
  /** The commands of the step to `tick`. One comes for every tick, most of them empty. */
  | { t: 'turn'; tick: number; commands: Command[] }
  /** Told every two seconds to everyone who is not in a battle: the line is whole, though nothing
   * changes. A server of before says nothing of the kind, and its silence means nothing. */
  | { t: 'alive' }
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

/** Line breaks and other control characters have no place in a name or chat message. */
function cleanText(value: unknown, label: string, max: number): string {
  return word(value, label, max).replace(/\p{C}/gu, '').trim();
}

function nameOf(value: unknown, label: string): string {
  return cleanText(value, label, MAX_NAME);
}

export function parseKit(raw: unknown): Kit {
  const value = record(raw, 'kit');
  keys(value, ['name', 'theme', 'known', 'altarLevel', 'rank'], 'kit');
  return {
    name: nameOf(value.name, 'kit.name'),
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
    [
      'watch',
      'profile',
      'open',
      'join',
      'kit',
      'sit',
      'settings',
      'show',
      'size',
      'ready',
      'kick',
      'dismiss',
      'host',
      'chat',
      'countdown',
      'say',
      'invite',
      'spectate',
      'watchable',
      'role',
      'rematch',
      'begin',
      'rejoin',
      'leave',
      'orders',
      'at',
    ],
    'message type',
  );

  switch (t) {
    case 'watch':
      keys(value, ['t', 'protocol', 'name'], 'message');
      return {
        t,
        protocol: integer(value.protocol, 'protocol'),
        name: nameOf(value.name, 'name'),
      };
    case 'profile':
      keys(value, ['t', 'theme', 'standing'], 'message');
      return {
        t,
        theme: choice(value.theme, KIT_THEMES, 'theme'),
        standing: cleanText(value.standing, 'standing', MAX_STANDING),
      };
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
    case 'show':
      keys(value, ['t', 'shown'], 'message');

      if (typeof value.shown !== 'boolean') {
        throw new TypeError('shown must be true or false');
      }

      return { t, shown: value.shown };
    case 'size':
      keys(value, ['t', 'size'], 'message');
      return { t, size: integer(value.size, 'size', MIN_ROOM_SIZE, MAX_PLAYERS) };
    case 'ready':
      keys(value, ['t', 'ready'], 'message');

      if (typeof value.ready !== 'boolean') {
        throw new TypeError('ready must be true or false');
      }

      return { t, ready: value.ready };
    case 'kick':
    case 'host':
      keys(value, ['t', 'seat'], 'message');
      return { t, seat: integer(value.seat, 'seat', 1, MAX_PLAYERS) };
    case 'dismiss':
      keys(value, ['t', 'spectator'], 'message');
      return { t, spectator: integer(value.spectator, 'spectator', 1) };
    case 'chat':
      keys(value, ['t', 'text'], 'message');
      return { t, text: cleanText(value.text, 'text', MAX_CHAT) };
    case 'countdown':
      keys(value, ['t', 'start'], 'message');

      if (typeof value.start !== 'boolean') {
        throw new TypeError('start must be true or false');
      }

      return { t, start: value.start };
    case 'say':
      keys(value, ['t', 'text', 'targets'], 'message');
      return {
        t,
        text: cleanText(value.text, 'text', MAX_CHAT),
        ...(value.targets !== undefined && {
          targets: short(value.targets, 'targets', MAX_PLAYERS).map((seat) =>
            integer(seat, 'targets', 1, MAX_PLAYERS),
          ),
        }),
      };
    case 'invite':
      keys(value, ['t', 'to'], 'message');
      return { t, to: integer(value.to, 'to', 1) };
    case 'spectate':
      keys(value, ['t', 'protocol', 'rules', 'room', 'name'], 'message');
      return {
        t,
        protocol: integer(value.protocol, 'protocol'),
        rules: integer(value.rules, 'rules'),
        room: word(value.room, 'room'),
        name: nameOf(value.name, 'name'),
      };
    case 'watchable':
      keys(value, ['t', 'watchable'], 'message');

      if (typeof value.watchable !== 'boolean') {
        throw new TypeError('watchable must be true or false');
      }

      return { t, watchable: value.watchable };
    case 'role':
      keys(value, ['t', 'spectator', 'kit'], 'message');

      if (typeof value.spectator !== 'boolean') {
        throw new TypeError('spectator must be true or false');
      }

      return {
        t,
        spectator: value.spectator,
        ...(value.kit !== undefined && { kit: parseKit(value.kit) }),
      };
    case 'rematch':
      keys(value, ['t', 'protocol', 'rules', 'kit', 'from', 'settings'], 'message');
      return {
        t,
        protocol: integer(value.protocol, 'protocol'),
        rules: integer(value.rules, 'rules'),
        kit: parseKit(value.kit),
        from: word(value.from, 'from'),
        settings: parseSettings(value.settings),
      };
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
    'hall',
    'room',
    'chat',
    'history',
    'free',
    'unlisted',
    'invited',
    'watching',
    'start',
    'resumed',
    'turn',
    'turns',
    'waiting',
    'alive',
    'left',
    'back',
    'split',
    'refused',
  ];
  const t = (raw as { t?: unknown } | null)?.t;
  return types.some((type) => type === t);
}

export { MAX_PLAYERS };
