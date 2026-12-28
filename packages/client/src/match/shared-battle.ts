import type { Command, World } from '@netstorm/sim';
import {
  HASH_EVERY,
  Lockstep,
  MAX_ORDERS,
  REPORT_EVERY,
  type ChatLine,
  type Refusal,
} from '@netstorm/net';
import { m } from '../paraglide/messages.js';
import { playerName } from '../render/owner-colours.js';
import type { UiState } from '../input/ui-state.js';
import { saveTicket, type Heard, type Link, type NetBattle } from './net.js';
import { playOn, toMenu, type Course, type Pages } from './pages.js';

/** Turns still to be played at which the player is told he is behind. */
const FAR_BEHIND = 10;
/** And at which they are played unseen, as fast as they go: only one who comes back has so many. */
const RUSH_ABOVE = 50;
/** Milliseconds of that at once, between which the page answers. */
const RUSH_MS = 40;
const PERCENT = 100;

export interface SharedBattleOptions {
  world: World;
  net: NetBattle | undefined;
  me: number;
  ui: UiState;
  pages: Pages;
  course: Course;
  order: (command: Command) => void;
  /** Take one tick of the battle, or false while it cannot be taken yet. */
  step: () => boolean;
  /** A line for the log. */
  tell: (text: string) => void;
  resetClock: () => void;
  render: () => void;
  /** Draw the map anew, after many ticks that were not shown. */
  repaint: () => void;
  /** Nothing is drawn behind another tab: take in at least what the battle has come to. */
  settle: () => void;
  /** In-battle chat line received immediately over the line. */
  onChat?: (line: ChatLine) => void;
  onChatHistory?: (lines: ChatLine[]) => void;
}

/** The battle as it is shared with other people: the turns come over the line, everybody plays them,
 * and the line may break. Without one, or once it is given up, the battle is the player's own. */
export class SharedBattle {
  private link: Link | undefined;
  /** The turns that have come over it, which the battle steps on. */
  private readonly lockstep: Lockstep;
  /** What else has come, each to be heeded once the turns before it are played: one who leaves does
   * so at the same moment of the battle for everybody. */
  private readonly notices: { tick: number; heard: Heard }[] = [];
  private rush: ReturnType<typeof setTimeout> | undefined;
  /** Those on the line besides the player, and those who may be back on it. */
  private readonly others: Set<number>;
  private readonly away = new Set<number>();
  /** What the battle waits for, in words. */
  private awaited = '';

  constructor(private readonly options: SharedBattleOptions) {
    const { world, net, me } = options;
    this.link = net?.link;
    this.lockstep = new Lockstep(world.tick);
    this.others = new Set(
      net?.seats.map(({ id }) => id).filter((id) => net.spectator || id !== me),
    );
  }

  listen(): void {
    this.report();
    this.link?.listen((heard) => this.hear(heard));
  }

  /** Whether so many turns are to be played that they are not shown, as when he comes back. */
  get rushing(): boolean {
    return this.link !== undefined && this.lockstep.backlog > RUSH_ABOVE;
  }

  /** Whether the next turn is there to be played. */
  get ready(): boolean {
    return !this.link || this.lockstep.backlog > 0;
  }

  /** How fast the turns are to be played, to keep up with them. */
  get pace(): number {
    return this.link ? this.lockstep.pace : 1;
  }

  /** The commands of this turn: what the server has brought, or the player's own. */
  take(own: Command[]): Command[] {
    return (this.link ? this.lockstep.take() : null) ?? own.splice(0);
  }

  /** Send the player's commands over the line, for a turn to bring them back. */
  send(own: Command[]): void {
    if (this.options.net?.spectator) {
      own.length = 0;
      return;
    }

    if (this.link && own.length) {
      this.link.say({ t: 'orders', commands: own.splice(0, MAX_ORDERS) });
    }
  }

  /** Send an in-battle chat line to all players, or only to the given seat IDs. */
  say(text: string, targets?: number[]): void {
    if (this.link && this.options.net?.chat) {
      this.link.say({ t: 'say', text, ...(targets && { targets }) });
    }
  }

  /** How far this battle is, with its hash now and then, for the server to compare. */
  report(): void {
    const { world, net } = this.options;

    if (net?.spectator) {
      return;
    }

    // The server takes only so many messages a second.
    if (this.link && world.tick % (this.rushing ? HASH_EVERY : REPORT_EVERY) === 0) {
      const hash = world.tick % HASH_EVERY === 0 ? world.hash() : null;
      this.link.say({ t: 'at', tick: world.tick, hash });
    }
  }

  /** Say in the panels what the battle waits for. */
  refresh(): void {
    if (this.link) {
      this.options.ui.holdup = this.lockstep.backlog > FAR_BEHIND ? m.net_behind() : this.awaited;
    }
  }

  private hear(heard: Heard): void {
    if (heard.t === 'turn') {
      this.lockstep.receive(heard.tick, heard.commands);
      this.catchUp();
    } else if (heard.t === 'turns') {
      this.lockstep.receiveAll(heard.from, heard.to, heard.commands);
      this.catchUp();
    } else if (heard.t === 'chat' && heard.scope === 'battle') {
      const { t: _, scope: _scope, ...line } = heard;
      this.options.onChat?.(line);
    } else if (heard.t === 'history' && heard.scope === 'battle') {
      this.options.onChatHistory?.(heard.lines);
    } else {
      this.notices.push({ tick: this.lockstep.latest, heard });
    }
  }

  /** Behind another tab nothing is drawn and no frame comes, but the others fight on: take every step
   * there is. Whatever a step may wait for has to call this when it comes, a turn and a move of the
   * computer alike: the server sends no more turns to one who is far behind. A battle come back to
   * is caught up with in the same way, in the tab one looks at too. */
  catchUp(): void {
    if (!this.link || !(document.hidden || this.rushing)) {
      return;
    }

    const { world, ui, step } = this.options;
    clearTimeout(this.rush);
    const missed = this.rushing;
    const until = performance.now() + RUSH_MS;
    let more = true;

    while (this.link && more && performance.now() < until && (document.hidden || this.rushing)) {
      more = step();
    }

    if (more && this.lockstep.backlog) {
      this.rush = setTimeout(() => this.catchUp());
    }

    if (this.rushing) {
      const percent = Math.floor((world.tick / this.lockstep.latest) * PERCENT);
      ui.holdup = m.net_catching_up({ percent });
      this.options.render();
      return;
    }

    if (missed) {
      // The battle as it is now, all at once.
      this.options.resetClock();
      this.options.repaint();
      this.options.render();
    }

    if (document.hidden) {
      this.options.settle();
      this.heed();
    }
  }

  /** The battle is the player's own from here on: it steps by itself, and can be paused. `returning`:
   * the one the others fight is still there to come back to. */
  unlink(returning = false): void {
    const { world, net, me, ui, order } = this.options;
    this.link?.close();
    this.link = undefined;
    clearTimeout(this.rush);

    if (!returning) {
      saveTicket(null);
    }

    // The others are out of it, and a Draw does not wait for them.
    for (const { id } of world.winner === null ? (net?.seats ?? []) : []) {
      if (id !== me) {
        order({ t: 'presence', player: id, absent: true });
      }
    }

    ui.online = false;
    ui.holdup = '';
    this.options.resetClock();
    this.options.render();
  }

  /** The player leaves the match: hang up if there is still a line. */
  leave(): void {
    if (this.link) {
      this.unlink();
    }
  }

  /** Heed what has come over the line, as far as the battle has got. */
  heed(): void {
    const { world, tell } = this.options;

    while (this.link && this.notices.length && this.notices[0]!.tick <= world.tick) {
      const { heard } = this.notices.shift()!;

      switch (heard.t) {
        case 'waiting': {
          const late = heard.players.find((player) => player !== this.options.me);
          this.holdUp(late === undefined ? '' : m.net_waiting({ name: playerName(world, late) }));
          break;
        }

        case 'broken':
          this.holdUp(m.net_broken());
          break;
        case 'resumed':
          this.holdUp('');
          tell(m.net_restored());
          break;
        case 'left':
          this.parted(heard.player, heard.away === true);
          break;
        case 'back':
          if (this.away.delete(heard.player)) {
            this.others.add(heard.player);
            tell(m.net_back({ name: playerName(world, heard.player) }));
          }

          break;
        case 'split':
          this.unlink();
          this.endElsewhere(m.page_net_split(), m.page_net_split_text());
          break;
        case 'lost':
          this.cutOff('lost');
          break;
        case 'refused':
          this.cutOff(heard.why);
          break;
        default:
          break;
      }
    }
  }

  private holdUp(what: string): void {
    this.awaited = what;
    this.options.ui.holdup = what;
    this.options.render();
  }

  /** One of the others is out of the battle, for good or while his line is broken. */
  private parted(player: number, lost: boolean): void {
    if (!this.others.delete(player)) {
      return;
    }

    const { world, tell } = this.options;
    const name = playerName(world, player);

    if (lost) {
      this.away.add(player);
    }

    if (this.others.size > 0) {
      tell(lost ? m.net_dropped({ name }) : m.net_left_battle({ name }));
    } else if (this.options.net?.spectator) {
      this.unlink();
      this.endElsewhere(m.page_net_left(), m.net_battle_gone());
    } else if (this.away.size > 0) {
      const names = [...this.away].map((id) => playerName(world, id)).join(', ');
      this.offer(m.page_net_left(), m.page_net_away_text({ name: names }));
    } else {
      this.unlink();
      this.offer(m.page_net_left(), m.page_net_left_text({ name }));
    }
  }

  /** Why there is no line any more, and whether the battle may be come back to. */
  private cutOff(why: Refusal | 'lost'): void {
    if (this.options.net?.spectator) {
      this.unlink(false);
      this.endElsewhere(
        m.page_net_lost(),
        why === 'expired' ? m.net_battle_gone() : m.page_net_lost_watching_text(),
      );
      return;
    }

    const returning = why === 'lost' || why === 'late' || why === 'moved';
    this.unlink(returning);

    if (why === 'moved') {
      this.endElsewhere(m.page_net_moved(), m.page_net_moved_text());
    } else {
      this.offer(m.page_net_lost(), returning ? m.page_net_lost_text() : m.page_net_gone_text());
    }
  }

  /** The player may fight on alone, or leave. */
  private offer(title: string, text: string): void {
    this.options.pages.show(title, { text, buttons: [playOn(), toMenu()] });
  }

  /** There is nothing left to fight here. */
  private endElsewhere(title: string, text: string): void {
    this.options.course.ended = true;
    this.options.pages.show(title, { text, buttons: [toMenu()] });
  }
}
