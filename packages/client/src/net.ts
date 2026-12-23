/**
 * The line to the server of battles between people, and where that server is. A build is told its
 * server by VITE_NET_SERVER; without one the menu has no such battles.
 */
import {
  isServerMessage,
  MAX_NAME,
  type ClientMessage,
  type Seat,
  type ServerMessage,
  type Settings,
} from '@netstorm/net';

/** What comes over the line: the server's messages, and that the line is gone. */
export type Heard = ServerMessage | { t: 'lost' };

/** A battle the server has started: who is in it, and the line its turns come over. */
export interface NetBattle {
  you: number;
  seats: Seat[];
  settings: Settings;
  link: Link;
}

const NAME_KEY = 'netstorm.name';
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

/** A room's code as the server knows it, however it was typed: in small letters, with spaces, or as
 * it reads to a Ukrainian eye. */
export function codeOf(typed: string): string {
  return typed
    .replace(/\s/g, '')
    .toUpperCase()
    .replace(/[А-Я]/g, (letter) => LOOKALIKES[letter] ?? letter);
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

/** A line to the server. What comes while nobody listens is kept for the next who does: the menu
 * hands the line over to the battle, and no turn may be lost between them. */
export class Link {
  private readonly socket: WebSocket;
  private readonly unsaid: ClientMessage[] = [];
  private readonly unheard: Heard[] = [];
  private listener: ((heard: Heard) => void) | null = null;
  private closed = false;

  constructor(address: string) {
    this.socket = new WebSocket(address);
    this.socket.addEventListener('open', () => {
      for (const message of this.unsaid.splice(0)) {
        this.say(message);
      }
    });
    this.socket.addEventListener('message', ({ data }: MessageEvent) => {
      const message: unknown = JSON.parse(String(data));

      if (isServerMessage(message)) {
        this.hear(message);
      }
    });
    this.socket.addEventListener('close', () => this.hear({ t: 'lost' }));
  }

  say(message: ClientMessage): void {
    if (this.socket.readyState === WebSocket.CONNECTING) {
      this.unsaid.push(message);
    } else if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  listen(listener: ((heard: Heard) => void) | null): void {
    this.listener = listener;

    // One of them may hand the line on, and the rest are the next listener's.
    while (this.listener === listener && listener && this.unheard.length) {
      listener(this.unheard.shift()!);
    }
  }

  /** Hang up: nothing is heard any more, not even that the line is gone. */
  close(): void {
    this.closed = true;
    this.listener = null;
    this.socket.close();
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
