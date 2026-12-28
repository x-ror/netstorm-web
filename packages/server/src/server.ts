import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  isReport,
  parseAccountRequest,
  parseClientMessage,
  parseReport,
  PROTOCOL_VERSION,
  type AccountAnswer,
  type AccountRequest,
  type ChatLine,
  type ClientMessage,
  type Kit,
  type Person,
  type Refusal,
  type ServerMessage,
} from '@netstorm/net';
import { Accounts } from './accounts.js';
import { Meter, Meters } from './allowance.js';
import { newCode } from './codes.js';
import { hallOf } from './hall.js';
import { Journal, type Who } from './journal.js';
import { Room } from './room.js';

/** The path of the battles, and of the accounts for who posts to it instead of opening a socket; the
 * rest of the address is free for a site beside them. */
export const PATH = '/net';
const CODE_LENGTH = 6;
const MAX_ROOMS = 200;
const MAX_SOCKETS = 500;
/** Connections from one address: a household and its spare tabs, not a flood. */
const MAX_PER_ADDRESS = 16;
const MAX_MESSAGE = 16_384;
/** Unsent bytes at which a player who no longer reads is let go. */
const MAX_UNSENT = 1_048_576;
/** Messages a player may send in a second, and at once after a silence. */
const MESSAGES = { burst: 120, rate: 60 };
/** What may be asked of the accounts from one address, and how many of them made: one in ten
 * minutes, after the first few. */
const QUESTIONS = { burst: 30, rate: 1 };
const SECONDS_PER_ACCOUNT = 600;
const NEW_ACCOUNTS = { burst: 8, rate: 1 / SECONDS_PER_ACCOUNT };
/** What a game may tell of itself from one address (report.ts of @netstorm/net): a few battles at
 * once, and one in ten seconds after. Apart from the questions, which they are not to use up. */
const SECONDS_PER_REPORT = 5;
const REPORTS = { burst: 40, rate: 1 / SECONDS_PER_REPORT };
/** Milliseconds in which a question has to be asked. */
const ASKING_MS = 10_000;
/** How often the battles look at the clock: a small part of a turn. */
const PULSE_MS = 20;
/** How often those who look at the list of the open rooms are told what has changed in it. */
const HALL_MS = 500;
/** A player who does not answer one ping by the next is gone. */
const PING_MS = 10_000;
/** How often those not in a battle are told that their line is whole: a page takes one that is silent
 * for six seconds for lost. In a battle the turns say so. */
const ALIVE_MS = 2000;
/** A room whose battle has not begun by then is closed: 30 min. */
const LOBBY_MS = 1_800_000;
/** Recent chat messages kept for newcomers in the hall and in each room. */
const MAX_HISTORY = 30;
/** Public rooms allowed per address at once, so one visitor cannot fill the list. */
const MAX_SHOWN_PER_ADDRESS = 2;
/** Chat messages allowed at once and per second: prevents flooding without slowing conversation. */
const CHAT_LIMIT = { burst: 6, rate: 0.5 };
/** Free online players shown inside an open room for direct invites. */
const MAX_INVITABLE = 20;
/** Direct invites allowed at once and per second. */
const INVITE_LIMIT = { burst: 4, rate: 0.25 };
/** How long a rematch room link stays associated with the finished room code. */
const REMATCH_MS = 300_000;
const SUMMARY_PATH = `${PATH}?summary=1`;
const CLOSE_REFUSED = 4000;
/** Of what a browser says of itself, as much as is worth keeping. */
const MAX_HEADER = 200;
const SESSION_LENGTH = 12;
const MS_PER_SECOND = 1000;
const HTTP_OK = 200;
const HTTP_NOTED = 204;
const HTTP_BAD = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_BUSY = 429;
const HTTP_BROKEN = 500;

export interface ServerOptions {
  /** Where to listen: a port of a machine, or the path of a socket that a proxy beside it reads. */
  port?: number;
  host?: string;
  path?: string;
  /** What this build of the server goes by, told to whoever asks for `PATH` without a socket. */
  build?: string;
  /** Milliseconds of a turn, for tests that are in a hurry. */
  turnMs?: number;
  pulseMs?: number;
  /** Milliseconds between two words that the line is whole, for the same tests. */
  aliveMs?: number;
  /** The file of the accounts; without one they last as long as the server runs. */
  accounts?: string;
  /** The file of the journal of visits and battles; without one there is none. */
  journal?: string;
  /** The database of countries by address. */
  geoip?: string;
}

export interface RunningServer {
  /** 0 on a socket. */
  port: number;
  close(): Promise<void>;
}

/** One connection: the room it is in and the number it has there, and how much it has been saying. */
interface Player {
  socket: WebSocket;
  connId: number;
  address: string;
  room: Room | null;
  id: number;
  /** What he goes by among those online; null until he asks who they are. */
  name: string | null;
  theme: Kit['theme'] | null;
  standing: string | null;
  /** The list of the open rooms as he was last told it. */
  told: string;
  /** The list of free online players last sent to him inside an open room. */
  toldFree: string;
  alive: boolean;
  /** When the last WebSocket ping was sent, and the latest measured RTT (ms). */
  pingedAt: number | null;
  pingMs: number | null;
  /** The messages it may still send. */
  meter: Meter;
  chatMeter: Meter;
  inviteMeter: Meter;
}

/** Who is asking. On a socket there is only the proxy, which tells whom it speaks for; from anyone
 * else the header is a stranger's word. */
function addressOf(request: IncomingMessage): string {
  const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',');
  return request.socket.remoteAddress ?? forwarded.at(-1)!.trim();
}

/** What the journal knows a connection by. */
function visitorOf(address: string): Who {
  return { session: randomUUID().replaceAll('-', '').slice(0, SESSION_LENGTH), ip: address };
}

const secondsSince = (start: number): number =>
  Math.round((performance.now() - start) / MS_PER_SECOND);

/** A room, with what the server has to know of it besides. */
interface Open {
  room: Room;
  rules: number;
  /** Last activity timestamp before the battle begins; resets the idle expiry timer. */
  touched: number;
  seated: Map<number, Player>;
  /** What its players go by among those online, for one who comes back on another line. */
  names: Map<number, string | null>;
  /** Addresses kicked by the current host; cleared whenever host changes. */
  banned: Set<string>;
  /** Recent room chat lines for newcomers; never written to the journal. */
  chat: ChatLine[];
  /** Recent in-battle chat lines with optional target seat allowlist; never written to the journal. */
  battleChat: { line: ChatLine; targets: number[] | null; observer?: true }[];
  /** When its battle began. */
  started?: number;
  /** Its players' battles have come apart. */
  split?: true;
}

/** What a request brings, if it is not too long. */
async function bodyOf(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let length = 0;

  // Who has said too much is still told so: the line is not to be cut under the answer.
  for await (const part of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += part.length;

    if (length > MAX_MESSAGE) {
      throw new TypeError('Too long');
    }

    parts.push(part);
  }

  return Buffer.concat(parts).toString();
}

/** Serve battles until closed. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const rooms = new Map<string, Open>();
  const players = new Set<Player>();
  const rematches = new Map<string, { code: string; expires: number }>();
  const hallChat: ChatLine[] = [];
  let nextConnId = 0;
  const accounts = new Accounts(options.accounts);
  const questions = new Meters(QUESTIONS);
  const openings = new Meters(NEW_ACCOUNTS);
  const reports = new Meters(REPORTS);
  const journal = new Journal({ file: options.journal, geoip: options.geoip });
  const visitors = new WeakMap<WebSocket, Who>();

  const note = (socket: WebSocket, kind: string, details = {}, room: string | null = null): void =>
    journal.write(kind, visitors.get(socket) ?? {}, details, room);

  /** Take one whom his room no longer knows off it, and tell him why. */
  const putOut = (found: Open, id: number, why: Refusal): Player | undefined => {
    const player = found.seated.get(id);
    found.seated.delete(id);

    if (player) {
      player.room = null;
      player.told = '';
      refuse(player.socket, why);
    }

    return player;
  };

  /** A room is closed; what came of its battle, if there was one. */
  const closeRoom = (code: string, cut = false): void => {
    const found = rooms.get(code);

    if (found) {
      for (const specId of found.room.spectatorIds()) {
        putOut(found, specId, 'expired');
      }

      if (found.started !== undefined) {
        const { started, room, split } = found;
        const data = {
          seconds: secondsSince(started),
          ticks: room.tick,
          split,
          cut: cut || undefined,
        };
        journal.write('end', {}, data, code);
      }
    }

    rooms.delete(code);
  };

  const answerTo = (asked: AccountRequest, address: string): AccountAnswer => {
    switch (asked.t) {
      case 'new': {
        const code = openings.take(address) ? accounts.open(asked.progress) : null;
        return code ? { t: 'made', code, progress: asked.progress } : { t: 'refused', why: 'busy' };
      }

      case 'sync': {
        const progress = accounts.sync(asked.code, asked.progress);
        return progress ? { t: 'synced', progress } : { t: 'refused', why: 'unknown' };
      }

      case 'forget':
        return accounts.forget(asked.code) ? { t: 'forgotten' } : { t: 'refused', why: 'unknown' };
    }
  };

  /** Answer a question about an account. */
  const attend = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const tell = (status: number, answer: AccountAnswer): void => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        // Any page may ask: it takes the code, and no browser adds that by itself.
        'Access-Control-Allow-Origin': '*',
        // What is left unread of a question is not to be taken for the next one.
        ...(status === HTTP_OK ? {} : { Connection: 'close' }),
      });
      response.end(JSON.stringify(answer));
    };
    const address = addressOf(request);
    /** Whether what he sent has been taken from what he may send. */
    let counted = false;

    try {
      const raw: unknown = JSON.parse(await bodyOf(request));
      counted = true;

      if (isReport(raw)) {
        // Nobody waits for an answer to it; and of its sender only the country is kept.
        if (reports.take(address)) {
          const { t: _, kind, ...told } = parseReport(raw);
          journal.writeUnnamed(kind, address, told);
        }

        response.writeHead(HTTP_NOTED, { 'Access-Control-Allow-Origin': '*' });
        response.end();
        return;
      }

      if (!questions.take(address)) {
        return tell(HTTP_BUSY, { t: 'refused', why: 'busy' });
      }

      const asked = parseAccountRequest(raw);
      const answer = answerTo(asked, address);
      // An account is tied to no address, and its code is written nowhere.
      const why = answer.t === 'refused' ? answer.why : undefined;
      journal.writeUnnamed('account', address, { action: asked.t, answer: answer.t, why });
      tell(HTTP_OK, answer);
    } catch (error) {
      if (error instanceof TypeError || error instanceof SyntaxError) {
        // What cannot even be read is a question, and a poor one.
        const busy = !counted && !questions.take(address);
        return busy
          ? tell(HTTP_BUSY, { t: 'refused', why: 'busy' })
          : tell(HTTP_BAD, { t: 'refused', why: 'bad message' });
      }

      if (request.destroyed) {
        return; // gone before he had asked
      }

      // The accounts may be out of order; the battles go on.
      console.error(error);
      tell(HTTP_BROKEN, { t: 'refused', why: 'busy' });
    }
  };

  const http = createServer({ requestTimeout: ASKING_MS }, (request, response) => {
    if (request.method === 'POST' && request.url === PATH) {
      void attend(request, response);
      return;
    }

    if (request.method === 'GET' && request.url === SUMMARY_PATH) {
      const open = [...rooms.values()]
        .filter(({ room }) => room.offer !== null)
        .map(({ rules }) => rules);
      response.writeHead(HTTP_OK, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      response.end(JSON.stringify({ online: players.size, open }));
      return;
    }

    // For whoever watches over the server, and for the deploy, which compares the versions; there
    // are no pages here.
    const answers: Record<string, string> = {
      '/health': `ok, ${rooms.size} rooms, ${players.size} players, ${accounts.size} accounts\n`,
      [PATH]: `protocol ${PROTOCOL_VERSION}, build ${options.build ?? 'none'}\n`,
    };
    const answer = Object.hasOwn(answers, request.url ?? '') ? answers[request.url!] : undefined;
    response.writeHead(answer ? HTTP_OK : HTTP_NOT_FOUND, { 'Content-Type': 'text/plain' });
    response.end(answer ?? 'not found\n');
  });
  const sockets = new WebSocketServer({ server: http, path: PATH, maxPayload: MAX_MESSAGE });

  const send = (socket: WebSocket, message: ServerMessage): void => {
    if (socket.bufferedAmount > MAX_UNSENT) {
      socket.terminate();
    } else if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  };

  const refuse = (socket: WebSocket, why: Refusal): void => {
    if (socket.readyState !== socket.OPEN) {
      return;
    }

    note(socket, 'refused', { why });
    send(socket, { t: 'refused', why });
    socket.close(CLOSE_REFUSED, why);
  };

  const newRoom = (): string => {
    let code: string;

    do {
      code = newCode(CODE_LENGTH);
    } while (rooms.has(code));

    return code;
  };

  const pushChat = (log: ChatLine[], line: ChatLine): void => {
    log.push(line);

    if (log.length > MAX_HISTORY) {
      log.shift();
    }
  };

  /** How many other rooms hosted from this address are currently shown in the public list. */
  const shownFrom = (address: string, exclude: string): number => {
    let count = 0;

    for (const [code, found] of rooms) {
      if (code === exclude || !found.room.offer) {
        continue;
      }

      const host = found.seated.get(found.room.hostId());

      if (host?.address === address) {
        count++;
      }
    }

    return count;
  };

  const pingPlayer = (player: Player): void => {
    if (player.socket.readyState === player.socket.OPEN) {
      player.pingedAt = performance.now();
      player.socket.ping();
    }
  };

  /** Give a player his seat in a room he has opened or found. */
  const seat = (player: Player, message: Extract<ClientMessage, { t: 'open' | 'join' }>): void => {
    if (message.protocol !== PROTOCOL_VERSION) {
      return refuse(player.socket, 'version');
    }

    let code = message.t === 'join' ? message.room.toUpperCase() : '';

    if (message.t === 'open') {
      if (rooms.size >= MAX_ROOMS) {
        return refuse(player.socket, 'busy');
      }

      code = newRoom();
      const seated = new Map<number, Player>();
      const room = new Room(code, message.settings, { turnMs: options.turnMs }, (id, said) => {
        const member = seated.get(id);
        const socket = member?.socket;
        const found = rooms.get(code);

        // Both are told to everyone in turn, but happen once.
        if (said.t === 'start' && found && found.started === undefined) {
          found.started = performance.now();
          const { seats, settings } = said;
          // As they are at the start, whatever was chosen on entering; and nobody's name.
          const themes = seats.map(({ theme }) => theme);
          const ranks = seats.map(({ rank }) => rank);
          journal.write('start', {}, { players: seats.length, themes, ranks, settings }, code);
        }

        if (said.t === 'split' && found && !found.split) {
          found.split = true;
          journal.write('split', {}, { tick: said.tick }, code);
        }

        if (socket && said.t === 'refused') {
          refuse(socket, said.why);
        } else if (
          socket
          && member
          && (said.t === 'start' || said.t === 'resumed' || said.t === 'watching')
        ) {
          send(socket, { ...said, chat: true, me: member.connId });
        } else if (socket) {
          send(socket, said);
        }
      });
      rooms.set(code, {
        room,
        rules: message.rules,
        touched: performance.now(),
        seated,
        names: new Map(),
        banned: new Set(),
        chat: [],
        battleChat: [],
      });
    }

    const found = rooms.get(code);

    if (!found) {
      return refuse(player.socket, 'no room');
    }

    // The server plays nothing, so it need not know the rules: only the players have to agree.
    if (found.rules !== message.rules) {
      return refuse(player.socket, 'rules');
    }

    if (message.t === 'join' && found.banned.has(player.address)) {
      return refuse(player.socket, 'kicked');
    }

    if (found.room.begun || found.room.full) {
      return refuse(player.socket, found.room.begun ? 'begun' : 'full');
    }

    player.room = found.room;
    player.theme = message.kit.theme;
    player.toldFree = '';
    found.touched = performance.now();
    player.id = found.room.enter(message.kit, (id) => found.seated.set(id, player));
    const { name, theme, rank } = message.kit;

    if (player.name !== null) {
      player.name = name;
    }

    found.names.set(player.id, player.name);

    if (found.chat.length) {
      send(player.socket, { t: 'history', scope: 'room', lines: found.chat });
    }

    if (player.pingMs !== null) {
      found.room.setPing(player.id, player.pingMs);
    }

    tellFree();
    pingPlayer(player);
    note(player.socket, message.t, { name, theme, rank, rules: message.rules }, code);
  };

  /** Bring a player back into the battle his line was lost from. */
  const bringBack = (player: Player, message: Extract<ClientMessage, { t: 'rejoin' }>): void => {
    if (message.protocol !== PROTOCOL_VERSION) {
      return refuse(player.socket, 'version');
    }

    const found = rooms.get(message.room);

    if (found && found.rules !== message.rules) {
      return refuse(player.socket, 'rules');
    }

    const id = found?.room.resume(message.key, message.tick, (known) => {
      const before = found.seated.get(known);

      // The old line may not know yet that it is dead; or the battle goes on in another window now.
      if (before) {
        before.room = null;
        refuse(before.socket, 'moved');
      }

      found.seated.set(known, player);
    });

    if (!found || id === null || id === undefined) {
      return refuse(player.socket, 'no room');
    }

    player.room = found.room;
    player.id = id;
    player.name = found.names.get(id) ?? null;

    if (found.battleChat.length) {
      const mySeat = found.room.seatOf(id)?.id;
      const lines = found.battleChat
        .filter(
          (entry) =>
            !entry.observer
            && (!entry.targets || (mySeat !== undefined && entry.targets.includes(mySeat))),
        )
        .map((entry) => entry.line);

      if (lines.length) {
        send(player.socket, { t: 'history', scope: 'battle', lines });
      }
    }

    note(player.socket, 'rejoin', { tick: message.tick }, message.room);
  };

  /** Tell those who look at the list of the open rooms, and are in none, what they do not know yet. */
  const tellHall = (watchers: Iterable<Player> = players): void => {
    const lookers = [...watchers].filter(({ name, room }) => name !== null && !room);

    if (!lookers.length) {
      return;
    }

    const hall = hallOf(
      rooms.values(),
      [...players].map((one) => ({
        id: one.connId,
        name: one.name,
        theme: one.theme,
        standing: one.standing,
        room: one.room,
      })),
    );
    const text = JSON.stringify(hall);

    for (const player of lookers) {
      if (player.told !== text) {
        player.told = text;
        send(player.socket, { ...hall, me: player.connId });
      }
    }
  };

  /** A player looks at the list, or goes by another name there. */
  const watch = (player: Player, message: Extract<ClientMessage, { t: 'watch' }>): void => {
    if (message.protocol !== PROTOCOL_VERSION) {
      return refuse(player.socket, 'version');
    }

    const first = player.name === null;
    player.name = message.name;

    // The first answer comes at once, the rest in their time: asking often brings no more of them.
    if (first) {
      tellHall([player]);

      if (hallChat.length) {
        send(player.socket, { t: 'history', scope: 'hall', lines: hallChat });
      }
    }
  };

  const sayChat = (player: Player, text: string): void => {
    if (!text || !player.chatMeter.take()) {
      return;
    }

    const { room, id } = player;

    if (room && !room.begun) {
      const found = rooms.get(room.code);

      if (!found) {
        return;
      }

      const seat = room.seatOf(id);
      const specName = seat ? undefined : room.spectatorName(id);

      if (!seat && specName === undefined) {
        return;
      }

      const line: ChatLine = seat
        ? { from: player.connId, name: seat.name, text, seat: seat.id }
        : { from: player.connId, name: specName ?? '', text, observer: true };
      pushChat(found.chat, line);
      found.touched = performance.now();

      for (const other of found.seated.values()) {
        send(other.socket, { t: 'chat', scope: 'room', ...line });
      }
    } else if (!room && player.name !== null) {
      const line: ChatLine = { from: player.connId, name: player.name, text };
      pushChat(hallChat, line);

      for (const other of players) {
        if (other.name !== null && !other.room) {
          send(other.socket, { t: 'chat', scope: 'hall', ...line });
        }
      }
    }
  };

  const sayBattle = (player: Player, text: string, to?: number[]): void => {
    const { room, id } = player;

    if (!room || !room.begun || !text || !player.chatMeter.take()) {
      return;
    }

    const found = rooms.get(room.code);

    if (!found) {
      return;
    }

    if (room.isSpectator(id)) {
      const line: ChatLine = {
        from: player.connId,
        name: room.spectatorName(id) ?? '',
        text,
        observer: true,
      };
      found.battleChat.push({ line, targets: null, observer: true });

      if (found.battleChat.length > MAX_HISTORY) {
        found.battleChat.shift();
      }

      // Observer battle chat reaches only other observers so fighters cannot be ghosted.
      for (const other of found.seated.values()) {
        if (room.isSpectator(other.id)) {
          send(other.socket, { t: 'chat', scope: 'battle', ...line });
        }
      }

      return;
    }

    const seat = room.seatOf(id);

    if (!seat) {
      return;
    }

    const targets = to ? [...new Set([...to, seat.id])] : null;
    const line: ChatLine = {
      from: player.connId,
      name: seat.name,
      text,
      seat: seat.id,
      ...(targets && { allies: true }),
    };
    found.battleChat.push({ line, targets });

    if (found.battleChat.length > MAX_HISTORY) {
      found.battleChat.shift();
    }

    for (const other of found.seated.values()) {
      const otherSeat = room.seatOf(other.id)?.id;

      if (!targets || (otherSeat !== undefined && targets.includes(otherSeat))) {
        send(other.socket, { t: 'chat', scope: 'battle', ...line });
      }
    }
  };

  /** Send the list of free named players to open, non-full rooms for direct invitations. */
  const tellFree = (recipients: Iterable<Player> = players): void => {
    const targets = [...recipients].filter(
      ({ room }) => room !== null && !room.begun && !room.full,
    );

    if (!targets.length) {
      return;
    }

    const people: Person[] = [];

    for (const one of players) {
      if (one.name && !one.room) {
        people.push({
          id: one.connId,
          name: one.name,
          doing: 'free',
          ...(one.theme && { theme: one.theme }),
          ...(one.standing && { standing: one.standing }),
        });

        if (people.length >= MAX_INVITABLE) {
          break;
        }
      }
    }

    const text = JSON.stringify(people);

    for (const recipient of targets) {
      if (recipient.toldFree !== text) {
        recipient.toldFree = text;
        send(recipient.socket, { t: 'free', people });
      }
    }
  };

  /** Join the rematch room created for a finished battle, or open a new one. */
  const rematch = (player: Player, message: Extract<ClientMessage, { t: 'rematch' }>): void => {
    if (message.protocol !== PROTOCOL_VERSION) {
      return refuse(player.socket, 'version');
    }

    const origin = message.from.toUpperCase();
    const existing = rematches.get(origin);
    const target =
      existing && existing.expires > performance.now() ? rooms.get(existing.code) : undefined;

    if (
      existing
      && target
      && !target.room.begun
      && !target.room.full
      && target.rules === message.rules
      && !target.banned.has(player.address)
    ) {
      seat(player, {
        t: 'join',
        protocol: message.protocol,
        rules: message.rules,
        kit: message.kit,
        room: existing.code,
      });
      return;
    }

    seat(player, {
      t: 'open',
      protocol: message.protocol,
      rules: message.rules,
      kit: message.kit,
      settings: message.settings,
    });

    if (player.room) {
      rematches.set(origin, { code: player.room.code, expires: performance.now() + REMATCH_MS });
    }
  };

  /** Enter an open room or ongoing battle as a spectator. */
  const spectate = (player: Player, message: Extract<ClientMessage, { t: 'spectate' }>): void => {
    if (message.protocol !== PROTOCOL_VERSION) {
      return refuse(player.socket, 'version');
    }

    const code = message.room.toUpperCase();
    const found = rooms.get(code);

    if (!found) {
      return refuse(player.socket, 'no room');
    }

    if (found.rules !== message.rules) {
      return refuse(player.socket, 'rules');
    }

    if (found.banned.has(player.address)) {
      return refuse(player.socket, 'kicked');
    }

    const why = found.room.unwatchable;
    const id = found.room.watch(message.name, (assigned) => found.seated.set(assigned, player));

    if (id === null) {
      return refuse(player.socket, why ?? 'no room');
    }

    player.room = found.room;
    player.id = id;
    player.toldFree = '';

    if (player.name !== null) {
      player.name = message.name;
    }

    if (!found.room.begun && found.chat.length) {
      send(player.socket, { t: 'history', scope: 'room', lines: found.chat });
    } else if (found.room.begun && found.battleChat.length) {
      const lines = found.battleChat
        .filter((entry) => !entry.targets || entry.observer === true)
        .map((entry) => entry.line);

      if (lines.length) {
        send(player.socket, { t: 'history', scope: 'battle', lines });
      }
    }

    tellFree();
    note(player.socket, 'spectate', { name: message.name, rules: message.rules }, code);
  };

  const hear = (player: Player, message: ClientMessage): void => {
    const { room, id } = player;

    if (message.t === 'watch') {
      return watch(player, message);
    }

    if (message.t === 'profile') {
      player.theme = message.theme;
      player.standing = message.standing;
      return;
    }

    if (message.t === 'chat') {
      return sayChat(player, message.text);
    }

    if (message.t === 'say') {
      return sayBattle(player, message.text, message.targets);
    }

    if (message.t === 'spectate') {
      return room ? refuse(player.socket, 'bad message') : spectate(player, message);
    }

    if (message.t === 'rematch') {
      return room ? refuse(player.socket, 'bad message') : rematch(player, message);
    }

    if (message.t === 'open' || message.t === 'join') {
      if (room) {
        return refuse(player.socket, 'bad message');
      }

      return seat(player, message);
    }

    if (message.t === 'rejoin') {
      return room ? refuse(player.socket, 'bad message') : bringBack(player, message);
    }

    const found = room ? rooms.get(room.code) : undefined;
    const touch = (): void => {
      if (found) {
        found.touched = performance.now();
      }
    };

    switch (message.t) {
      case 'leave':
        return leave(player, true);
      case 'kit':
        if (room && !room.begun) {
          touch();
          player.theme = message.kit.theme;

          if (player.name !== null) {
            player.name = message.kit.name;
          }

          if (room.isSpectator(id)) {
            room.renameSpectator(id, message.kit.name);
          } else {
            found?.names.set(id, player.name);
            room.change(id, message.kit);
          }
        }

        return;
      case 'watchable':
        if (room && !room.begun && found) {
          const removed = room.setWatchable(id, message.watchable);

          for (const specId of removed) {
            putOut(found, specId, 'unwatchable');
          }

          touch();
        }

        return;
      case 'role':
        if (room && !room.begun) {
          touch();
          const watched = room.isSpectator(id);
          room.setRole(id, message.spectator, message.kit);
          const taken = watched ? room.seatOf(id) : undefined;

          if (taken) {
            player.theme = taken.theme;

            if (player.name !== null) {
              player.name = taken.name;
            }

            found?.names.set(id, player.name);

            if (player.pingMs !== null) {
              room.setPing(id, player.pingMs);
            }
          }
        }

        return;
      case 'sit':
        touch();
        return room?.sit(id, message.seat);
      case 'settings':
        touch();
        return room?.choose(id, message.settings);
      case 'show':
        if (!room || room.begun || room.hostId() !== id) {
          return;
        }

        if (message.shown && shownFrom(player.address, room.code) >= MAX_SHOWN_PER_ADDRESS) {
          return send(player.socket, { t: 'unlisted' });
        }

        touch();
        room.show(id, message.shown);

        return;
      case 'size':
        touch();
        return room?.setSize(id, message.size);
      case 'ready':
        touch();
        return room?.setReady(id, message.ready);
      case 'kick':
      case 'dismiss': {
        if (!room || !found) {
          return;
        }

        const watcher =
          message.t === 'dismiss' && room.dismiss(id, message.spectator) ? message.spectator : null;
        const gone = message.t === 'kick' ? room.kick(id, message.seat) : watcher;

        if (gone === null) {
          return;
        }

        touch();
        const target = putOut(found, gone, 'kicked');

        if (target) {
          found.banned.add(target.address);
        }

        return;
      }

      case 'host':
        if (room?.transferHost(id, message.seat)) {
          found?.banned.clear();
          touch();
        }

        return;
      case 'countdown':
        if (room && !room.begun) {
          touch();

          if (message.start) {
            room.startCountdown(id, performance.now());
          } else {
            room.cancelCountdown(id);
          }
        }

        return;
      case 'invite': {
        if (!room || room.begun || room.full || !found || !player.inviteMeter.take()) {
          return;
        }

        const target = [...players].find(
          (other) => other.connId === message.to && !other.room && other.name !== null,
        );

        if (!target || found.banned.has(target.address)) {
          return;
        }

        const from = room.seatOf(id)?.name || player.name || '';
        send(target.socket, {
          t: 'invited',
          room: room.code,
          from,
          rules: found.rules,
          ...room.summary,
        });
        touch();
        return;
      }

      case 'begin':
        return room?.begin(id, performance.now());
      case 'orders':
        return room?.order(id, message.commands);
      case 'at':
        return room?.report(id, message.tick, message.hash);
    }
  };

  /** He is out of his room: at his own wish for good, otherwise his line is lost. */
  const leave = (player: Player, wished = false): void => {
    const { room } = player;

    if (!room) {
      return;
    }

    const found = rooms.get(room.code);
    const hostBefore = room.hostId();
    player.room = null;
    // What he was told before he went in is not what he sees now.
    player.told = '';
    player.toldFree = '';
    found?.seated.delete(player.id);

    if (wished) {
      room.leave(player.id);
    } else {
      room.lose(player.id);
    }

    if (found) {
      found.touched = performance.now();

      if (room.hostId() !== hostBefore) {
        found.banned.clear();
      }
    }

    if (room.empty) {
      closeRoom(room.code);
    }

    if (wished && player.name !== null) {
      tellHall([player]);

      if (hallChat.length) {
        send(player.socket, { t: 'history', scope: 'hall', lines: hallChat });
      }
    }
  };

  sockets.on('connection', (socket, request) => {
    const address = addressOf(request);
    const player: Player = {
      socket,
      connId: ++nextConnId,
      address,
      room: null,
      id: 0,
      name: null,
      theme: null,
      standing: null,
      told: '',
      toldFree: '',
      alive: true,
      pingedAt: null,
      pingMs: null,
      meter: new Meter(MESSAGES),
      chatMeter: new Meter(CHAT_LIMIT),
      inviteMeter: new Meter(INVITE_LIMIT),
    };
    const connected = performance.now();
    const header = (name: 'user-agent' | 'accept-language') =>
      request.headers[name]?.slice(0, MAX_HEADER);
    visitors.set(socket, visitorOf(address));
    note(socket, 'connect', { agent: header('user-agent'), language: header('accept-language') });

    const neighbours = [...players].filter((other) => other.address === address).length;

    if (players.size >= MAX_SOCKETS || neighbours >= MAX_PER_ADDRESS) {
      return refuse(socket, 'busy');
    }

    players.add(player);
    socket.on('pong', () => {
      player.alive = true;

      if (player.pingedAt !== null) {
        const rtt = Math.round(performance.now() - player.pingedAt);
        player.pingMs = rtt;
        player.pingedAt = null;
        player.room?.setPing(player.id, rtt);
      }
    });
    socket.on('message', (data: RawData, binary: boolean) => {
      try {
        if (binary || !player.meter.take()) {
          throw new TypeError('Not a message, or too many');
        }

        hear(player, parseClientMessage(JSON.parse(String(data))));
      } catch (error) {
        // Whatever goes wrong with one connection closes it and touches nobody else's.
        if (!(error instanceof TypeError || error instanceof SyntaxError)) {
          console.error(error);
        }

        refuse(socket, 'bad message');
      }
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', (code: number) => {
      // With the room he was in: who leaves in the middle of a battle is told from the rest.
      const seconds = secondsSince(connected);
      note(socket, 'disconnect', { seconds, code }, player.room?.code ?? null);
      players.delete(player);
      leave(player);
    });
  });

  const pulse = setInterval(() => {
    const now = performance.now();

    for (const [code, { room, touched, seated }] of rooms) {
      room.advance(now);

      if (room.empty) {
        closeRoom(code);
      } else if (!room.begun && now - touched > LOBBY_MS) {
        for (const { socket } of [...seated.values()]) {
          refuse(socket, 'expired');
        }
      }
    }

    for (const [origin, { expires }] of rematches) {
      if (expires <= now) {
        rematches.delete(origin);
      }
    }
  }, options.pulseMs ?? PULSE_MS);
  const hall = setInterval(() => {
    tellHall();
    tellFree();
  }, HALL_MS);
  const ping = setInterval(() => {
    for (const player of players) {
      if (!player.alive) {
        player.socket.terminate();
        continue;
      }

      player.alive = false;
      pingPlayer(player);
    }
  }, PING_MS);
  const beat = setInterval(() => {
    for (const { socket, room } of players) {
      if (!room?.begun) {
        send(socket, { t: 'alive' });
      }
    }
  }, options.aliveMs ?? ALIVE_MS);

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    const { port, host, path } = options;
    // The proxy may run as another user.
    http.listen(path ? { path, readableAll: true, writableAll: true } : { port, host }, resolve);
  });

  const at = http.address();
  return {
    port: at && typeof at === 'object' ? at.port : 0,
    close: async () => {
      clearInterval(pulse);
      clearInterval(ping);
      clearInterval(beat);
      clearInterval(hall);

      // Whatever is being fought is cut short.
      for (const code of [...rooms.keys()]) {
        closeRoom(code, true);
      }

      for (const { socket } of players) {
        socket.terminate();
      }

      sockets.close();
      await new Promise((resolve) => {
        http.close(resolve);
        http.closeAllConnections();
      });
      await accounts.close();
      journal.close();
    },
  };
}
