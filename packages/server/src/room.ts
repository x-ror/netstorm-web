import { MAX_PLAYERS, TPS, type Command } from '@netstorm/sim';
import { MAX_ORDERS, type Kit, type Seat, type ServerMessage, type Settings } from '@netstorm/net';

const MS_PER_SECOND = 1000;
/** Turns a player may be behind before the others wait for him: 3 s. */
export const MAX_LAG = 30;
/** How long they wait before going on without him. */
export const PATIENCE_MS = 60_000;
/** Turns sent at once after the server itself was held up; time lost beyond them is lost. */
const CATCH_UP = 5;

/** Players it takes to begin. */
const FEWEST = 2;

export interface RoomOptions {
  /** Seats the battle has; eight when left out. */
  size?: number;
  /** Milliseconds of a turn; a test may be in more of a hurry. */
  turnMs?: number;
}

interface Member {
  seat: Seat;
  /** The last tick he has reported. */
  tick: number;
  /** Since when the battle waits for him. */
  late: number | null;
}

/**
 * One battle: who is in it, and its turns. It knows nothing of sockets or timers: it is told what
 * the players said and what time it is, and says what each is to be sent. It gives everyone who
 * enters a number of his own, for he may change his seat; the players know each other by the seats.
 */
export class Room {
  private readonly members = new Map<number, Member>();
  private readonly turnMs: number;
  private readonly size: number;
  /** The number of the host, and the last one given. */
  private host = 0;
  private entered = 0;
  /** Commands that have come since the last turn, in the order they came. */
  private orders: { player: number; command: Command }[] = [];
  /** The first hash reported of a tick, until every player still in the battle has given his. */
  private readonly hashes = new Map<number, { hash: number; from: Set<number> }>();
  /** The last turn sent. */
  tick = 0;
  /** When the next turn is due. */
  private due = 0;
  private state: 'open' | 'fighting' | 'over' = 'open';
  /** Whom the battle waits for, as last told. */
  private awaited = '';

  constructor(
    readonly code: string,
    private settings: Settings,
    options: RoomOptions,
    private readonly say: (player: number, message: ServerMessage) => void,
  ) {
    this.size = Math.min(MAX_PLAYERS, options.size ?? MAX_PLAYERS);
    this.turnMs = options.turnMs ?? MS_PER_SECOND / TPS;
  }

  get empty(): boolean {
    return this.members.size === 0;
  }

  get begun(): boolean {
    return this.state !== 'open';
  }

  get full(): boolean {
    return this.members.size >= this.size;
  }

  /** Take the first free seat. Returns the number the room knows him by, told to `known` before
   * the room is told of him. The one who opened the room is its host. */
  enter(kit: Kit, known?: (player: number) => void): number {
    const player = ++this.entered;
    let id = 1;

    while (this.taken(id)) {
      id++;
    }

    this.members.set(player, { seat: { ...kit, id }, tick: 0, late: null });
    this.host ||= player;
    known?.(player);
    this.tell();
    return player;
  }

  private taken(id: number): boolean {
    return [...this.members.values()].some(({ seat }) => seat.id === id);
  }

  /** Move to another seat, if it is free. */
  sit(player: number, id: number): void {
    const member = this.members.get(player);

    if (member && !this.begun && id <= this.size && !this.taken(id)) {
      member.seat = { ...member.seat, id };
      this.tell();
    }
  }

  change(player: number, kit: Kit): void {
    const member = this.members.get(player);

    if (member && !this.begun) {
      member.seat = { ...kit, id: member.seat.id };
      this.tell();
    }
  }

  choose(player: number, settings: Settings): void {
    if (player === this.host && !this.begun) {
      this.settings = settings;
      this.tell();
    }
  }

  /** The host starts the battle, once there is somebody to fight. */
  begin(player: number, now: number): void {
    if (player !== this.host || this.begun || this.members.size < FEWEST) {
      return;
    }

    this.state = 'fighting';
    this.due = now + this.turnMs;
    const seats = this.seats();

    for (const [member, { seat }] of this.members) {
      this.say(member, { t: 'start', you: seat.id, seats, settings: this.settings });
    }
  }

  /** Commands for the next turn. Whoever they say they are from, they are the sender's. */
  order(player: number, commands: readonly Command[]): void {
    const side = this.members.get(player)?.seat.id;

    if (this.state !== 'fighting' || side === undefined) {
      return;
    }

    let given = this.orders.filter((order) => order.player === player).length;

    for (const command of commands) {
      if (given++ < MAX_ORDERS) {
        this.orders.push({ player, command: { ...command, player: side } });
      }
    }
  }

  /** How far a player's battle is, and its hash when he gives one. */
  report(player: number, tick: number, hash: number | null): void {
    const member = this.members.get(player);

    // Nobody has played a turn that was never sent.
    if (this.state !== 'fighting' || !member || tick > this.tick) {
      return;
    }

    member.tick = Math.max(member.tick, tick);

    if (hash === null) {
      return;
    }

    const first = this.hashes.get(tick);

    if (first && first.hash !== hash) {
      this.state = 'over';
      this.tellAll({ t: 'split', tick });
      return;
    }

    const from = first?.from ?? new Set();
    from.add(player);
    this.hashes.set(tick, { hash, from });
    this.forget();
  }

  leave(player: number): void {
    const member = this.members.get(player);

    if (!member) {
      return;
    }

    this.members.delete(player);

    if (player === this.host) {
      // Whoever of the others came first.
      this.host = [...this.members.keys()][0] ?? 0;
    }

    if (this.begun) {
      this.tellAll({ t: 'left', player: member.seat.id });
      this.forget();
    } else {
      this.tell();
    }
  }

  /** Send the turns due by `now`, unless someone is too far behind for the battle to go on. */
  advance(now: number): void {
    if (this.state !== 'fighting') {
      return;
    }

    this.due = Math.max(this.due, now - CATCH_UP * this.turnMs);

    while (this.due <= now) {
      if (this.wait(now)) {
        // The time spent waiting is not made up for afterwards.
        this.due = now + this.turnMs;
        return;
      }

      this.tick++;
      this.due += this.turnMs;
      const commands = this.orders.map(({ command }) => command);
      this.orders = [];
      this.tellAll({ t: 'turn', tick: this.tick, commands });
    }
  }

  /** Whether the battle has to wait for somebody. One who keeps the others waiting too long is out
   * of it. */
  private wait(now: number): boolean {
    const late: number[] = [];

    for (const [id, member] of [...this.members]) {
      if (this.tick - member.tick < MAX_LAG) {
        member.late = null;
        continue;
      }

      member.late ??= now;

      if (now - member.late >= PATIENCE_MS) {
        this.say(id, { t: 'refused', why: 'late' });
        this.leave(id);
      } else {
        late.push(member.seat.id);
      }
    }

    if (late.join() !== this.awaited) {
      this.awaited = late.join();
      this.tellAll({ t: 'waiting', players: late });
    }

    return late.length > 0;
  }

  /** Hashes every player has agreed on are of no more use. */
  private forget(): void {
    for (const [tick, { from }] of this.hashes) {
      if ([...this.members.keys()].every((id) => from.has(id))) {
        this.hashes.delete(tick);
      }
    }
  }

  private seats(): Seat[] {
    return [...this.members.values()].map(({ seat }) => seat).sort((a, b) => a.id - b.id);
  }

  private tell(): void {
    const host = this.members.get(this.host)?.seat.id ?? 0;

    for (const [player, { seat }] of this.members) {
      this.say(player, {
        t: 'room',
        room: this.code,
        you: seat.id,
        host,
        seats: this.seats(),
        settings: this.settings,
      });
    }
  }

  private tellAll(message: ServerMessage): void {
    for (const player of this.members.keys()) {
      this.say(player, message);
    }
  }
}
