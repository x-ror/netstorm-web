import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  parseClientMessage,
  PROTOCOL_VERSION,
  type ClientMessage,
  type Refusal,
  type ServerMessage,
} from '@netstorm/net';
import { Room } from './room.js';

/** The path of the battles; the rest of the address is free for a site beside them. */
export const PATH = '/net';
/** Letters and digits of a room's code that are not taken for one another. */
const CODE_SIGNS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const MAX_ROOMS = 200;
const MAX_SOCKETS = 500;
/** Connections from one address: a household and its spare tabs, not a flood. */
const MAX_PER_ADDRESS = 16;
const MAX_MESSAGE = 16_384;
/** Unsent bytes at which a player who no longer reads is let go. */
const MAX_UNSENT = 1_048_576;
/** Messages a player may send in a second, and at once after a silence. */
const RATE = 60;
const BURST = 120;
const MS_PER_SECOND = 1000;
/** How often the battles look at the clock: a small part of a turn. */
const PULSE_MS = 20;
/** A player who does not answer one ping by the next is gone. */
const PING_MS = 10_000;
/** A room whose battle has not begun by then is closed: 30 min. */
const LOBBY_MS = 1_800_000;
const CLOSE_REFUSED = 4000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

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
}

export interface RunningServer {
  /** 0 on a socket. */
  port: number;
  close(): Promise<void>;
}

/** One connection: the room it is in and the number it has there, and how much it has been saying. */
interface Player {
  socket: WebSocket;
  address: string;
  room: Room | null;
  id: number;
  alive: boolean;
  /** Messages it may still send now, and when that was reckoned. */
  allowance: number;
  at: number;
}

/** Serve battles until closed. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const rooms = new Map<
    string,
    { room: Room; rules: number; opened: number; seated: Map<number, Player> }
  >();
  const players = new Set<Player>();

  const http = createServer((request, response) => {
    // For whoever watches over the server, and for the deploy, which compares the versions; there
    // are no pages here.
    const answers: Record<string, string> = {
      '/health': `ok, ${rooms.size} rooms, ${players.size} players\n`,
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
    send(socket, { t: 'refused', why });
    socket.close(CLOSE_REFUSED, why);
  };

  const newCode = (): string => {
    let code: string;

    do {
      code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_SIGNS[randomInt(CODE_SIGNS.length)],
      ).join('');
    } while (rooms.has(code));

    return code;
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

      code = newCode();
      const seated = new Map<number, Player>();
      const room = new Room(code, message.settings, { turnMs: options.turnMs }, (id, said) => {
        const socket = seated.get(id)?.socket;

        if (socket && said.t === 'refused') {
          refuse(socket, said.why);
        } else if (socket) {
          send(socket, said);
        }
      });
      rooms.set(code, { room, rules: message.rules, opened: performance.now(), seated });
    }

    const found = rooms.get(code);

    if (!found) {
      return refuse(player.socket, 'no room');
    }

    // The server plays nothing, so it need not know the rules: only the players have to agree.
    if (found.rules !== message.rules) {
      return refuse(player.socket, 'rules');
    }

    if (found.room.begun || found.room.full) {
      return refuse(player.socket, found.room.begun ? 'begun' : 'full');
    }

    player.room = found.room;
    player.id = found.room.enter(message.kit, (id) => found.seated.set(id, player));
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
  };

  const hear = (player: Player, message: ClientMessage): void => {
    const { room, id } = player;

    if (message.t === 'open' || message.t === 'join') {
      if (room) {
        return refuse(player.socket, 'bad message');
      }

      return seat(player, message);
    }

    if (message.t === 'rejoin') {
      return room ? refuse(player.socket, 'bad message') : bringBack(player, message);
    }

    switch (message.t) {
      case 'leave':
        return leave(player, true);
      case 'kit':
        return room?.change(id, message.kit);
      case 'sit':
        return room?.sit(id, message.seat);
      case 'settings':
        return room?.choose(id, message.settings);
      case 'begin':
        return room?.begin(id, performance.now());
      case 'orders':
        return room?.order(id, message.commands);
      case 'at':
        return room?.report(id, message.tick, message.hash);
    }
  };

  /** Whether a player keeps within the messages he may send. */
  const withinRate = (player: Player): boolean => {
    const now = performance.now();
    const earned = ((now - player.at) / MS_PER_SECOND) * RATE;
    player.allowance = Math.min(BURST, player.allowance + earned) - 1;
    player.at = now;
    return player.allowance >= 0;
  };

  /** He is out of his room: at his own wish for good, otherwise his line is lost. */
  const leave = (player: Player, wished = false): void => {
    const { room } = player;

    if (!room) {
      return;
    }

    player.room = null;
    rooms.get(room.code)?.seated.delete(player.id);

    if (wished) {
      room.leave(player.id);
    } else {
      room.lose(player.id);
    }

    if (room.empty) {
      rooms.delete(room.code);
    }
  };

  sockets.on('connection', (socket, request) => {
    // On a socket there is only the proxy, which tells whom it speaks for; from anyone else the
    // header is a stranger's word.
    const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',');
    const address = request.socket.remoteAddress ?? forwarded.at(-1)!.trim();
    const player: Player = {
      socket,
      address,
      room: null,
      id: 0,
      alive: true,
      allowance: BURST,
      at: performance.now(),
    };

    const neighbours = [...players].filter((other) => other.address === address).length;

    if (players.size >= MAX_SOCKETS || neighbours >= MAX_PER_ADDRESS) {
      return refuse(socket, 'busy');
    }

    players.add(player);
    socket.on('pong', () => {
      player.alive = true;
    });
    socket.on('message', (data: RawData, binary: boolean) => {
      try {
        if (binary || !withinRate(player)) {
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
    socket.on('close', () => {
      players.delete(player);
      leave(player);
    });
  });

  const pulse = setInterval(() => {
    const now = performance.now();

    for (const [code, { room, opened, seated }] of rooms) {
      room.advance(now);

      if (room.empty) {
        rooms.delete(code);
      } else if (!room.begun && now - opened > LOBBY_MS) {
        for (const { socket } of [...seated.values()]) {
          refuse(socket, 'expired');
        }
      }
    }
  }, options.pulseMs ?? PULSE_MS);
  const ping = setInterval(() => {
    for (const player of players) {
      if (!player.alive) {
        player.socket.terminate();
        continue;
      }

      player.alive = false;
      player.socket.ping();
    }
  }, PING_MS);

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

      for (const { socket } of players) {
        socket.terminate();
      }

      sockets.close();
      await new Promise((resolve) => http.close(resolve));
    },
  };
}
