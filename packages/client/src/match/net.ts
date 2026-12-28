/**
 * The line to the server of battles between people, and where that server is. A build is told its
 * server by VITE_NET_SERVER; without one the menu has no such battles.
 */
import { RULES_VERSION } from '@netstorm/sim';
import {
  isServerMessage,
  MAX_NAME,
  PROTOCOL_VERSION,
  type ClientMessage,
  type Seat,
  type ServerMessage,
  type Settings,
} from '@netstorm/net';

/** What comes over the line: the server's messages, that the line is broken and is being taken up
 * again, and that it is gone. */
export type Heard = ServerMessage | { t: 'broken' } | { t: 'lost' };

/** What lets a player back into his battle: the room and the key of his seat. */
export interface Ticket {
  room: string;
  key: string;
}

/** A battle the server has started: who is in it, and the line its turns come over. */
export interface NetBattle {
  you: number;
  seats: Seat[];
  settings: Settings;
  link: Link;
  /** The room code of this battle, used for rematch grouping. */
  room?: string;
  /** Whether the server supports in-battle chat (`say`). */
  chat?: boolean;
  /** This player's connection ID for chat ignore/self checks. */
  me?: number;
  /** True when watching a battle without controlling a side. */
  spectator?: boolean;
}

/** What to return to after a finished network battle. */
export interface Rematch {
  from: string;
  settings: Settings;
}

/** Live player and open-room counts fetched over HTTP without opening a WebSocket. */
export interface ServerSummary {
  online: number;
  rooms: number;
}

const SUMMARY_TIMEOUT_MS = 3000;

/** Ask the server how many players are online and how many public battles match this version. */
export async function fetchSummary(server: string): Promise<ServerSummary | null> {
  try {
    const url = new URL(server.replace(/^ws/, 'http'));
    url.searchParams.set('summary', '1');
    const response = await fetch(url, { signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS) });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as { online?: unknown; open?: unknown };

    if (typeof data?.online !== 'number' || !Array.isArray(data.open)) {
      return null;
    }

    return {
      online: data.online,
      rooms: data.open.filter((rules) => rules === RULES_VERSION).length,
    };
  } catch {
    return null;
  }
}

const NAME_KEY = 'netstorm.name';
const TICKET_KEY = 'netstorm.battle';
/** Milliseconds without a word from the server at which the line is taken for dead: in battle it says
 * something every two seconds at least. */
const SILENCE_MS = 6000;
const WATCH_MS = 1000;
/** Milliseconds before the first try to take a line up again, twice as many before each next one up to
 * the longest wait, and until the last of them. */
const FIRST_TRY_MS = 250;
const LONGEST_WAIT_MS = 4000;
const GIVE_UP_MS = 90_000;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The server's address. `?server=` names another only on a developer's own machine: a link to the
 * site is not to send anybody to a stranger's server.
 */
export function serverOf(
  page: { hostname: string; search: string },
  built: string | undefined,
): string | undefined {
  const asked = new URLSearchParams(page.search).get('server');
  const address = (LOCAL_HOSTS.has(page.hostname) && asked) || built;
  return address && /^wss?:\/\//.test(address) ? address : undefined;
}

/** The room a link invites to, if the page was opened by one. */
export function invitedTo(search: string): string {
  return new URLSearchParams(search).get('room') ?? '';
}

/** Cyrillic letters that look like the Latin ones and the digit of a room's code. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  З: '3',
  К: 'K',
  М: 'M',
  Н: 'H',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X',
};

/** The code of a room or an account as the server knows it, however it was typed: in small letters,
 * with spaces or dashes, or as it reads to a Ukrainian eye. */
export function codeOf(typed: string): string {
  return typed
    .replace(/[\s\p{Pd}]/gu, '')
    .toUpperCase()
    .replace(/[А-Я]/g, (letter) => LOOKALIKES[letter] ?? letter);
}

/** Whether the player is the host of his room. One who only watches has no seat, and a room its last
 * player has left has no host: both are 0, and that makes nobody a host. */
export function isHost({ you, host }: { you: number; host: number }): boolean {
  return you !== 0 && you === host;
}

/** The link that brings a friend to a room. */
export function inviteTo(room: string, href: string): string {
  const url = new URL(href);
  url.searchParams.set('room', room);
  url.hash = '';
  return url.href;
}

/** The name the player goes by, remembered per browser. */
export function loadName(): string {
  try {
    return (localStorage.getItem(NAME_KEY) ?? '').slice(0, MAX_NAME);
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // Not remembering is harmless.
  }
}

/** The battle this tab is in, to come back to after the page is loaded anew. */
export function loadTicket(): Ticket | null {
  try {
    const ticket = JSON.parse(sessionStorage.getItem(TICKET_KEY) ?? 'null') as Ticket | null;
    return typeof ticket?.room === 'string' && typeof ticket.key === 'string' ? ticket : null;
  } catch {
    return null;
  }
}

export function saveTicket(ticket: Ticket | null): void {
  try {
    if (ticket) {
      sessionStorage.setItem(TICKET_KEY, JSON.stringify(ticket));
    } else {
      sessionStorage.removeItem(TICKET_KEY);
    }
  } catch {
    // Then there is no way back after a reload, and that is all.
  }
}

/** A line to the server. What comes while nobody listens is kept for the next who does: the menu
 * hands the line over to the battle, and no turn may be lost between them. */
export class Link {
  private socket: WebSocket | null = null;
  private readonly unsaid: ClientMessage[] = [];
  private readonly unheard: Heard[] = [];
  private listener: ((heard: Heard) => void) | null = null;
  private closed = false;
  private refused = false;
  /** With it, a broken line is taken up again. */
  private ticket: Ticket | null = null;
  /** The last turn that has come: the server sends those after it. */
  private turn = 0;
  private heardAt = 0;
  private brokenAt: number | null = null;
  private wait = FIRST_TRY_MS;
  private redial: ReturnType<typeof setTimeout> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;

  /** With a ticket, the line leads straight back to its battle. */
  constructor(
    private readonly address: string,
    ticket: Ticket | null = null,
  ) {
    this.dial();

    if (ticket) {
      this.hold(ticket);
    }
  }

  /** From now on the line is one of a battle, and is taken up again whenever it breaks. */
  hold(ticket: Ticket): void {
    this.ticket = ticket;
    this.attend();
  }

  /** From now on the server is never silent for long, and a line on which it is counts as broken. */
  attend(): void {
    this.watch ??= setInterval(() => {
      if (this.socket && performance.now() - this.heardAt > SILENCE_MS) {
        this.drop();
      }
    }, WATCH_MS);
  }

  say(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    } else if (this.socket?.readyState === WebSocket.CONNECTING || message.t === 'orders') {
      // Orders given while the line is broken are carried out once it is whole.
      this.unsaid.push(message);
    }
  }

  listen(listener: ((heard: Heard) => void) | null): void {
    this.listener = listener;

    // One of them may hand the line on, and the rest are the next listener's.
    while (this.listener === listener && listener && this.unheard.length) {
      listener(this.unheard.shift()!);
    }
  }

  /** Hang up for good: nothing is heard any more, and nobody waits for the player. */
  close(): void {
    // One who was refused may still have his seat, to come back to.
    if (!this.refused) {
      this.say({ t: 'leave' });
    }

    this.leaveBe();
  }

  /** Hang up, the seat in the battle being kept. */
  leaveBe(): void {
    this.closed = true;
    this.listener = null;
    this.release();
    this.socket?.close();
  }

  private dial(): void {
    const socket = new WebSocket(this.address);
    this.socket = socket;
    this.heardAt = performance.now();
    // What a line given up may still say is not heard.
    const current = (heed: () => void) => () => {
      if (this.socket === socket) {
        heed();
      }
    };
    socket.addEventListener(
      'open',
      current(() => {
        if (this.ticket) {
          const { room, key } = this.ticket;
          const versions = { protocol: PROTOCOL_VERSION, rules: RULES_VERSION };
          this.say({ t: 'rejoin', ...versions, room, key, tick: this.turn });
        }

        for (const message of this.unsaid.splice(0)) {
          this.say(message);
        }
      }),
    );
    socket.addEventListener('message', ({ data }: MessageEvent) => {
      const message: unknown = JSON.parse(String(data));

      if (this.socket === socket && isServerMessage(message)) {
        this.heardAt = performance.now();
        this.heed(message);
      }
    });
    socket.addEventListener(
      'close',
      current(() => this.drop()),
    );
  }

  /** What the line itself has to know of what the server says. */
  private heed(message: ServerMessage): void {
    if (message.t === 'turn') {
      this.turn = message.tick;
    } else if (message.t === 'turns') {
      this.turn = message.to;
    } else if (message.t === 'alive') {
      // The server says so all the time, so that its silence tells of a dead line before a battle too.
      this.attend();
      return;
    } else if (message.t === 'resumed') {
      this.brokenAt = null;
      this.wait = FIRST_TRY_MS;
    } else if (message.t === 'refused') {
      this.refused = true;
      this.release();
    }

    this.hear(message);
  }

  /** The line is broken: take it up again, unless there is no battle on it or it has been too long. */
  private drop(): void {
    this.socket?.close();
    this.socket = null;

    if (this.closed) {
      return;
    }

    if (this.ticket && this.brokenAt === null) {
      this.brokenAt = performance.now();
      this.hear({ t: 'broken' });
    }

    if (!this.ticket || performance.now() - this.brokenAt! > GIVE_UP_MS) {
      this.release();
      this.hear({ t: 'lost' });
      return;
    }

    this.redial = setTimeout(() => this.dial(), this.wait);
    this.wait = Math.min(2 * this.wait, LONGEST_WAIT_MS);
  }

  private release(): void {
    this.ticket = null;
    clearInterval(this.watch);
    clearTimeout(this.redial);
  }

  private hear(heard: Heard): void {
    if (this.closed) {
      return;
    }

    if (this.listener) {
      this.listener(heard);
    } else {
      this.unheard.push(heard);
    }
  }
}
