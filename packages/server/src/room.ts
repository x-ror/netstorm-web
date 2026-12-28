import { randomUUID } from 'node:crypto';
import { MAX_PLAYERS, TPS, type Command } from '@netstorm/sim';
import {
  MAX_ORDERS,
  type Kit,
  type LiveBattle,
  type OpenRoom,
  type Refusal,
  type Seat,
  type ServerMessage,
  type Settings,
} from '@netstorm/net';

const MS_PER_SECOND = 1000;
/** Turns a player may be behind before the others wait for him: 3 s. */
export const MAX_LAG = 30;
/** How long they wait before going on without him. */
export const PATIENCE_MS = 60_000;
/** And for one whose line is lost: he may have gone, or be back in a moment. */
export const AWAY_MS = 20_000;
/** How long a battle is kept that everybody has lost his line to, as when the proxy starts anew. */
export const DESERTED_MS = 60_000;
/** How often those who wait are told so again: a line on which nothing comes at all is a dead one. */
export const REMIND_MS = 2000;
/** Commands kept for those who come back; of more than that the older half is forgotten, and with it
 * the way back for those who would have to begin anew. */
const MAX_LOG = 10_000;
/** Turns sent at once after the server itself was held up; time lost beyond them is lost. */
const CATCH_UP = 5;

/** Players it takes to begin. */
const FEWEST = 2;
/** Maximum spectators allowed in one room or live battle. */
export const MAX_SPECTATORS = 16;
/** Seconds counted down before the battle launches when the host starts it. */
export const COUNTDOWN_SECONDS = 3;
const COUNTDOWN_MS = COUNTDOWN_SECONDS * MS_PER_SECOND;
/** Minimum change in RTT (ms) before re-broadcasting room pings. */
const PING_STEP_MS = 10;

export interface RoomOptions {
  /** Seats the battle has; eight when left out. */
  size?: number;
  /** Milliseconds of a turn; a test may be in more of a hurry. */
  turnMs?: number;
}

interface Member {
  seat: Seat;
  /** Whether the guest has marked himself ready to start. */
  ready: boolean;
  /** Latest measured round-trip latency in ms, if known. */
  ping: number | null;
  /** The last tick he has reported. */
  tick: number;
  /** Since when the battle waits for him. */
  late: number | null;
  /** What he shows to come back. */
  key: string;
  /** His line is lost. */
  away: boolean;
  /** The others have been told that he has left, though he may still come back. */
  out: boolean;
  /** He is still playing what he has missed, and nobody waits for him. */
  behind: boolean;
}

/**
 * One battle: who is in it, and its turns. It knows nothing of sockets or timers: it is told what
 * the players said and what time it is, and says what each is to be sent. It gives everyone who
 * enters a number of his own, for he may change his seat; the players know each other by the seats.
 */
export class Room {
  private readonly members = new Map<number, Member>();
  private readonly spectators = new Map<number, { name: string }>();
  private readonly turnMs: number;
  private size: number;
  /** Whether spectators may enter or watch this battle. */
  private watchable = true;
  /** The number of the host, and the last one given. */
  private host = 0;
  private entered = 0;
  /** Whether it is in the list of the open rooms: only at its host's word. */
  private shown = false;
  /** When a launch countdown finishes, and the last whole second announced. */
  private launchAt: number | null = null;
  private counted: number | null = null;
  /** Commands that have come since the last turn, in the order they came. */
  private orders: { player: number; command: Command }[] = [];
  /** The first hash reported of each tick. */
  private readonly hashes = new Map<number, number>();
  /** The turns that had commands, and the tick after which every one of them is here. */
  private log: [number, Command[]][] = [];
  private logged = 0;
  private since = 0;
  /** The last turn sent. */
  tick = 0;
  /** When the next turn is due. */
  private due = 0;
  private state: 'open' | 'fighting' | 'over' = 'open';
  /** Everybody who was there at the start, whoever has left since. */
  private entrants: Seat[] = [];
  /** Whom the battle waits for, as last told, and when that was. */
  private awaited = '';
  private reminded = 0;
  /** Since when nobody has a line to the battle. */
  private deserted: number | null = null;

  constructor(
    readonly code: string,
    private settings: Settings,
    options: RoomOptions,
    private readonly say: (player: number, message: ServerMessage) => void,
  ) {
    this.size = Math.min(MAX_PLAYERS, Math.max(FEWEST, options.size ?? MAX_PLAYERS));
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

  /** Why nobody more may watch, or null when one may. */
  get unwatchable(): Refusal | null {
    if (!this.watchable) {
      return 'unwatchable';
    }

    // Of a battle whose beginning is forgotten there is nothing to catch up on.
    if (this.begun && (this.state !== 'fighting' || this.since > 0)) {
      return 'begun';
    }

    return this.spectators.size >= MAX_SPECTATORS ? 'full' : null;
  }

  /** What the list of the open rooms tells of it; nothing when it is not there to be entered. */
  get offer(): Omit<OpenRoom, 'rules'> | null {
    const host = this.members.get(this.host)?.seat;
    const open = this.shown && !this.begun && !this.full;
    return open && host
      ? {
          room: this.code,
          host,
          players: this.members.size,
          seats: this.size,
          settings: this.settings,
          watchable: this.unwatchable === null,
        }
      : null;
  }

  /** Public summary of a running battle that spectators can still catch up on from tick 0. */
  get live(): Omit<LiveBattle, 'rules'> | null {
    return this.shown && this.begun && !this.unwatchable
      ? {
          room: this.code,
          players: this.entrants.map(({ id, name, theme }) => ({ id, name, theme })),
          spectators: this.spectators.size,
          settings: this.settings,
        }
      : null;
  }

  isSpectator(player: number): boolean {
    return this.spectators.has(player);
  }

  spectatorName(player: number): string | undefined {
    return this.spectators.get(player)?.name;
  }

  spectatorIds(): number[] {
    return [...this.spectators.keys()];
  }

  /** Current room composition and settings, including for private rooms sending direct invites. */
  get summary(): { players: number; seats: number; settings: Settings } {
    return { players: this.members.size, seats: this.size, settings: this.settings };
  }

  /** The internal ID of the current host, or 0 when empty. */
  hostId(): number {
    return this.host;
  }

  /** The seat of a member by his internal ID. */
  seatOf(player: number): Seat | undefined {
    return this.members.get(player)?.seat;
  }

  /** Take the first free seat. Returns the number the room knows him by, told to `known` before
   * the room is told of him. The one who opened the room is its host. */
  enter(kit: Kit, known?: (player: number) => void): number {
    const player = ++this.entered;
    this.place(player, kit);
    this.host ||= player;
    this.stopCountdown();
    known?.(player);
    this.tell();
    return player;
  }

  private place(player: number, kit: Kit): void {
    let id = 1;

    while (this.taken(id)) {
      id++;
    }

    this.members.set(player, {
      seat: { ...kit, id },
      ready: false,
      ping: null,
      tick: 0,
      late: null,
      key: randomUUID(),
      away: false,
      out: false,
      behind: false,
    });
  }

  private taken(id: number): boolean {
    return [...this.members.values()].some(({ seat }) => seat.id === id);
  }

  /** Move to another seat, if it is free. Any seat 1..MAX_PLAYERS is allowed regardless of `size`
   * so players in a smaller room can still sit apart (e.g. `vsai`). */
  sit(player: number, id: number): void {
    const member = this.members.get(player);

    if (member && !this.begun && id >= 1 && id <= MAX_PLAYERS && !this.taken(id)) {
      member.seat = { ...member.seat, id };
      // The teams go by the seats: the host may have nobody to fight now.
      this.stopCountdown();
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
      this.resetReady();
      this.stopCountdown();
      this.tell();
    }
  }

  /** Put the room in the list of the open ones, or take it out. */
  show(player: number, shown: boolean): void {
    if (player === this.host && !this.begun && shown !== this.shown) {
      this.shown = shown;
      this.tell();
    }
  }

  /** The host changes the maximum number of players allowed in the room. */
  setSize(player: number, size: number): void {
    if (player !== this.host || this.begun) {
      return;
    }

    const next = Math.min(MAX_PLAYERS, Math.max(FEWEST, this.members.size, size));

    if (next !== this.size) {
      this.size = next;
      this.resetReady();
      this.stopCountdown();
      this.tell();
    }
  }

  /** A guest marks himself ready or not ready. */
  setReady(player: number, ready: boolean): void {
    const member = this.members.get(player);

    if (member && !this.begun && player !== this.host && member.ready !== ready) {
      member.ready = ready;

      if (!ready) {
        this.stopCountdown();
      }

      this.tell();
    }
  }

  /** The host starts the launch countdown, once there is somebody to fight. */
  startCountdown(player: number, now: number): void {
    if (
      player !== this.host
      || this.begun
      || this.members.size < FEWEST
      || this.launchAt !== null
    ) {
      return;
    }

    this.launchAt = now + COUNTDOWN_MS;
    this.counted = COUNTDOWN_SECONDS;
    this.tell();
  }

  /** Cancel an active launch countdown. */
  cancelCountdown(player?: number): void {
    if (this.launchAt === null || (player !== undefined && player !== this.host)) {
      return;
    }

    this.stopCountdown();
    this.tell();
  }

  /** Record a player's measured round-trip latency (ms) and inform the room when it shifts. */
  setPing(player: number, ms: number): void {
    const member = this.members.get(player);

    if (!member) {
      return;
    }

    const rounded = Math.max(0, Math.round(ms));

    if (member.ping !== null && Math.abs(member.ping - rounded) < PING_STEP_MS) {
      return;
    }

    member.ping = rounded;

    if (!this.begun) {
      this.tell();
    }
  }

  /** Join an open room or live battle as a spectator. Returns internal ID, or null if disallowed. */
  watch(name: string, known?: (player: number) => void): number | null {
    if (this.unwatchable) {
      return null;
    }

    const player = ++this.entered;
    this.spectators.set(player, { name });
    known?.(player);

    if (!this.begun) {
      this.tell();
    } else {
      this.say(player, {
        t: 'watching',
        room: this.code,
        seats: this.entrants,
        settings: this.settings,
      });
      this.say(player, { t: 'turns', from: 0, to: this.tick, commands: this.log });

      for (const { id } of this.entrants) {
        const other = [...this.members.values()].find((one) => one.seat.id === id);

        if (!other || other.out) {
          this.say(player, { t: 'left', player: id, ...(other && { away: true }) });
        }
      }
    }

    return player;
  }

  /** Host enables or disables spectators before battle. Returns IDs of removed spectators. */
  setWatchable(player: number, watchable: boolean): number[] {
    if (player !== this.host || this.begun || watchable === this.watchable) {
      return [];
    }

    this.watchable = watchable;
    const removed = watchable ? [] : [...this.spectators.keys()];

    if (!watchable) {
      this.spectators.clear();
    }

    this.tell();
    return removed;
  }

  /** Switch a non-host participant between seated player and spectator before battle starts. */
  setRole(player: number, spectator: boolean, kit?: Kit): void {
    if (this.begun) {
      return;
    }

    if (spectator) {
      const member = this.members.get(player);

      if (
        !member
        || player === this.host
        || !this.watchable
        || this.spectators.size >= MAX_SPECTATORS
      ) {
        return;
      }

      this.members.delete(player);
      this.spectators.set(player, { name: member.seat.name });
      this.stopCountdown();
      this.tell();
      return;
    }

    if (!this.spectators.has(player) || this.full || !kit) {
      return;
    }

    this.spectators.delete(player);
    this.place(player, kit);
    this.stopCountdown();
    this.tell();
  }

  /** Update a spectator's display name in an open room. */
  renameSpectator(player: number, name: string): void {
    const spec = this.spectators.get(player);

    if (spec && !this.begun && spec.name !== name) {
      spec.name = name;
      this.tell();
    }
  }

  /** The host removes a player by seat ID. Returns the removed player's internal ID, or null. */
  kick(player: number, seatId: number): number | null {
    if (player !== this.host || this.begun) {
      return null;
    }

    const found = [...this.members].find(
      ([id, member]) => id !== this.host && member.seat.id === seatId,
    );

    if (!found) {
      return null;
    }

    this.members.delete(found[0]);
    this.stopCountdown();
    this.tell();
    return found[0];
  }

  /** The host removes one who watches. Returns whether he was there to be removed. */
  dismiss(player: number, spectator: number): boolean {
    if (player !== this.host || this.begun || !this.spectators.delete(spectator)) {
      return false;
    }

    this.tell();
    return true;
  }

  /** The host hands control of the room to another player by seat ID. */
  transferHost(player: number, seatId: number): boolean {
    if (player !== this.host || this.begun) {
      return false;
    }

    const found = [...this.members].find(
      ([id, member]) => id !== this.host && member.seat.id === seatId,
    );

    if (!found) {
      return false;
    }

    this.host = found[0];
    found[1].ready = false;
    this.stopCountdown();
    this.tell();
    return true;
  }

  private stopCountdown(): void {
    this.launchAt = null;
    this.counted = null;
  }

  private resetReady(): void {
    for (const member of this.members.values()) {
      member.ready = false;
    }
  }

  /** The host starts the battle, once there is somebody to fight. */
  begin(player: number, now: number): void {
    if (player !== this.host || this.begun || this.members.size < FEWEST) {
      return;
    }

    this.stopCountdown();
    this.state = 'fighting';
    this.due = now + this.turnMs;
    const seats = this.seats();

    for (const [member, { seat, key }] of this.members) {
      this.say(member, { t: 'start', you: seat.id, seats, settings: this.settings, key });
    }

    for (const spec of this.spectators.keys()) {
      this.say(spec, { t: 'watching', room: this.code, seats, settings: this.settings });
    }

    this.entrants = seats;
  }

  /** Commands for the next turn. Whoever they say they are from, they are the sender's. */
  order(player: number, commands: readonly Command[]): void {
    const side = this.members.get(player)?.seat.id;

    if (this.state !== 'fighting' || side === undefined) {
      return;
    }

    let given = this.orders.filter((order) => order.player === player).length;

    for (const command of commands) {
      // Who is there and who is not is for the room to say.
      if (command.t !== 'presence' && given++ < MAX_ORDERS) {
        this.orders.push({ player, command: { ...command, player: side } });
      }
    }
  }

  /** Tell the battle itself who has left it or is back: his consent to a Draw is not waited for. */
  private mark({ seat }: Member, absent: boolean): void {
    this.orders.push({ player: 0, command: { t: 'presence', player: seat.id, absent } });
  }

  /** How far a player's battle is, and its hash when he gives one. */
  report(player: number, tick: number, hash: number | null): void {
    const member = this.members.get(player);

    // Nobody has played a turn that was never sent.
    if (this.state !== 'fighting' || !member || tick > this.tick) {
      return;
    }

    member.tick = Math.max(member.tick, tick);
    member.behind &&= this.tick - member.tick >= MAX_LAG / 2;

    if (hash === null) {
      return;
    }

    const first = this.hashes.get(tick);

    if (first === undefined) {
      this.hashes.set(tick, hash);
    } else if (first !== hash && member.behind) {
      // He has come back with another battle than the one the others are still fighting.
      this.say(player, { t: 'split', tick });
      this.leave(player);
    } else if (first !== hash) {
      this.state = 'over';
      this.tellAll({ t: 'split', tick });
    }
  }

  /** His line is lost: before the battle his seat is free again, in it he may come back. */
  lose(player: number): void {
    if (this.spectators.delete(player)) {
      if (!this.begun) {
        this.tell();
      }

      return;
    }

    const member = this.members.get(player);

    if (this.state !== 'fighting' || !member) {
      return this.leave(player);
    }

    member.away = true;

    if (member.behind) {
      // Nobody was waiting for him.
      this.giveUp(member);
    }
  }

  /**
   * A player is back with the key of his seat, having played the battle up to `tick`. Returns his
   * number, told to `known` before anything is said to him; null when there is no way back.
   */
  resume(key: string, tick: number, known?: (player: number) => void): number | null {
    const found = [...this.members].find(([, member]) => member.key === key);

    if (this.state !== 'fighting' || !found || tick < this.since || tick > this.tick) {
      return null;
    }

    const [player, member] = found;
    const { out, seat } = member;
    const behind = this.tick - tick >= MAX_LAG;
    Object.assign(member, { tick, behind, late: null, away: false, out: false });
    known?.(player);
    this.say(player, {
      t: 'resumed',
      you: seat.id,
      seats: this.entrants,
      settings: this.settings,
    });
    const commands = this.log.filter(([at]) => at > tick);
    this.say(player, { t: 'turns', from: tick, to: this.tick, commands });

    // Who is not there any more: he may have missed that too.
    for (const { id } of this.entrants) {
      const other = [...this.members.values()].find((one) => one.seat.id === id);

      if (!other || other.out) {
        this.say(player, { t: 'left', player: id, ...(other && { away: true }) });
      }
    }

    if (out) {
      this.mark(member, false);
      this.tellAll({ t: 'back', player: seat.id });
    }

    return player;
  }

  /** He is gone for good. */
  leave(player: number): void {
    if (this.spectators.delete(player)) {
      if (!this.begun) {
        this.tell();
      }

      return;
    }

    const member = this.members.get(player);

    if (!member) {
      return;
    }

    this.members.delete(player);

    if (player === this.host) {
      // Whoever of the others came first.
      this.host = [...this.members.keys()][0] ?? 0;
      const successor = this.members.get(this.host);

      if (successor) {
        successor.ready = false;
      }
    }

    if (!this.begun) {
      this.stopCountdown();
      this.tell();
    } else if (!member.out) {
      this.mark(member, true);
      this.tellAll({ t: 'left', player: member.seat.id });
    }

    if ([...this.members.values()].every(({ out }) => out)) {
      // Whoever could still come back would find nobody.
      this.members.clear();
    }
  }

  /** Send the turns due by `now`, unless someone is too far behind for the battle to go on. */
  advance(now: number): void {
    if (!this.begun) {
      if (this.launchAt !== null) {
        const left = Math.ceil((this.launchAt - now) / MS_PER_SECOND);

        if (left <= 0) {
          this.begin(this.host, now);
        } else if (left !== this.counted) {
          this.counted = left;
          this.tell();
        }
      }

      return;
    }

    if ([...this.members.values()].every(({ away }) => away)) {
      // Nobody hears the turns: the battle stands until the first of them is back.
      this.deserted ??= now;
      this.due = now + this.turnMs;

      if (now - this.deserted >= DESERTED_MS) {
        this.members.clear();
      } else if (now - this.reminded >= REMIND_MS) {
        // Only those who watch hear it: their lines are not dead, and the battle may go on.
        this.remind(
          [...this.members.values()].map(({ seat }) => seat.id),
          now,
        );
      }

      return;
    }

    if (this.deserted !== null) {
      this.deserted = null;

      // The others are likely to be back in a moment too.
      for (const member of this.members.values()) {
        member.late = null;
      }
    }

    if (this.state === 'over') {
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
      this.keep(commands);
      this.tellAll({ t: 'turn', tick: this.tick, commands });
    }
  }

  /** Keep the commands of this tick for those who come back. */
  private keep(commands: Command[]): void {
    if (!commands.length) {
      return;
    }

    this.log.push([this.tick, commands]);
    this.logged += commands.length;

    if (this.logged > MAX_LOG) {
      const forgotten = this.log.splice(0, Math.ceil(this.log.length / 2));
      this.since = forgotten.at(-1)![0];
      this.logged = this.log.reduce((sum, [, kept]) => sum + kept.length, 0);
    }
  }

  /** Whether the battle has to wait for somebody. One who keeps the others waiting too long is out
   * of it, until he comes back. */
  private wait(now: number): boolean {
    const late: number[] = [];

    for (const [id, member] of [...this.members]) {
      if (member.out || member.behind || this.tick - member.tick < MAX_LAG) {
        member.late = null;
        continue;
      }

      member.late ??= now;

      if (now - member.late < (member.away ? AWAY_MS : PATIENCE_MS)) {
        late.push(member.seat.id);
        continue;
      }

      if (!member.away) {
        this.say(id, { t: 'refused', why: 'late' });
        member.away = true;
      }

      this.giveUp(member);
    }

    if (late.join() !== this.awaited || (late.length && now - this.reminded >= REMIND_MS)) {
      this.remind(late, now);
    }

    return late.length > 0;
  }

  private remind(players: number[], now: number): void {
    this.awaited = players.join();
    this.reminded = now;
    this.tellAll({ t: 'waiting', players });
  }

  /** The others fight on without one whose line is lost, though he may still come back. */
  private giveUp(member: Member): void {
    member.out = true;
    member.behind = false;
    this.mark(member, true);
    this.tellAll({ t: 'left', player: member.seat.id, away: true });
  }

  private seats(): Seat[] {
    return [...this.members.values()].map(({ seat }) => seat).sort((a, b) => a.id - b.id);
  }

  private tell(): void {
    const host = this.members.get(this.host)?.seat.id ?? 0;
    const ready = [...this.members.values()]
      .filter((member) => member.ready)
      .map((member) => member.seat.id)
      .sort((a, b) => a - b);
    const pings: Record<number, number> = {};

    for (const { seat, ping } of this.members.values()) {
      if (ping !== null) {
        pings[seat.id] = ping;
      }
    }

    const hasPings = Object.keys(pings).length > 0;
    const spectators = [...this.spectators].map(([id, { name }]) => ({ id, name }));
    const shared = {
      t: 'room' as const,
      room: this.code,
      host,
      seats: this.seats(),
      settings: this.settings,
      shown: this.shown,
      size: this.size,
      ready,
      watchable: this.watchable,
      ...(spectators.length > 0 && { spectators }),
      ...(this.counted !== null && { countdown: this.counted }),
      ...(hasPings && { pings }),
    };

    for (const [player, { seat }] of this.members) {
      this.say(player, { ...shared, you: seat.id });
    }

    for (const spec of this.spectators.keys()) {
      this.say(spec, { ...shared, you: 0 });
    }
  }

  private tellAll(message: ServerMessage): void {
    for (const [player, { away }] of this.members) {
      if (!away) {
        this.say(player, message);
      }
    }

    for (const spec of this.spectators.keys()) {
      this.say(spec, message);
    }
  }
}
