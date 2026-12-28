import { GIFT_RANK, TPS, type Event, type WorldView } from '@netstorm/sim';
import { loadProfile, saveProfile } from '../game/profile.js';
import { outcome } from '../game/setup.js';
import type { UiState } from '../input/ui-state.js';
import { m } from '../paraglide/messages.js';
import { playerName } from '../render/owner-colours.js';
import { playOn, rematchButton, toMenu, type Course, type Pages } from './pages.js';

/** Seconds from an Altar's blast to the page of the battle's end: the original clears the Altar's
 * site 3 s later (FUN_00455fd0), and in the recorded mission the page came then. */
const AFTERMATH_SECONDS = 3;

export interface EndingOptions {
  world: WorldView;
  me: number;
  ui: UiState;
  pages: Pages;
  course: Course;
  /** The battle is over: called before its last page. */
  ended: () => void;
  music: (track: string, loop: boolean) => void;
  onprogress: () => void;
  /** Offer a rematch / back-to-room button after a network battle. */
  rematch?: boolean;
}

/** How a skirmish comes to its end, and what the player is told on the way there: that his Priest is
 * dead, of a Rank achieved, of an alliance wished. A mission ends by its script. */
export class Ending {
  /** Whether the player has been told that his Priest is dead while the battle goes on. */
  private fallen = false;
  /** Those whose request for an alliance he has been shown. */
  private readonly heardOut = new Set<number>();
  /** Whether he has achieved a new Rank and is yet to be told of it. */
  private promoted = false;

  constructor(private readonly options: EndingOptions) {}

  /** A Sacrifice is over: what the Furies gave the player is his for the battles to come. */
  sacrificed({ who, data }: Extract<Event, { what: 'sacrifice' }>): void {
    const { world, me, ui, course, onprogress } = this.options;
    course.curtain = world.tick + AFTERMATH_SECONDS * TPS;

    if (who === me && world.multiplayer && !ui.watching) {
      saveProfile(world.players.get(me)!, data.gift);
      this.promoted = data.gift === GIFT_RANK;
      ui.rank = loadProfile().rank + 1;
      onprogress();
    }
  }

  /** A skirmish ends on the simulation's verdict, with the multiplayer end's music. */
  conclude(): void {
    const { world, me, ui, pages, course } = this.options;

    if (course.ended || world.tick < course.curtain) {
      return;
    }

    const result = outcome(world, me);
    const { players } = world;

    // "Priest is Dead!": his side fights on without him, and wins if its allies do.
    if (!result && !this.fallen && !ui.watching && players.get(me)?.alive === false) {
      this.fallen = true;
      const helped = [...players.values()].some((p) => p.alive && !world.hostile(p.id, me));
      pages.show(m.page_fallen(), {
        text: helped ? m.page_fallen_allies() : m.page_fallen_alone(),
        buttons: [playOn(), toMenu()],
      });
    }

    const rank = this.promoted ? m.page_new_rank_text({ rank: ui.rank }) : '';
    this.promoted = false;

    if (result) {
      this.end(result, rank);
      return;
    }

    if (rank) {
      pages.show(m.page_new_rank(), { text: rank, buttons: [playOn()] });
    }

    if (!ui.watching) {
      this.askForAlliance();
    }
  }

  private end(result: 'won' | 'lost' | 'draw', rank: string): void {
    const { world, ui, pages, course, ended, music } = this.options;
    course.ended = true;
    ended();

    if (ui.watching && result !== 'draw' && world.winner !== null) {
      music('fanfare', false);
      pages.show(m.page_battle_over(), {
        text: m.page_winner({ name: playerName(world, world.winner) }),
        buttons: [toMenu()],
      });
      return;
    }

    const beaten = world.players.size > 2 ? m.page_enemies_sacrificed() : m.page_enemy_sacrificed();
    // A Draw has no music of its own: it is over with the menu's (0x4e93fa).
    const { title, text, track } = {
      won: { title: m.page_victory(), text: beaten, track: 'fanfare' },
      lost: { title: m.page_defeat(), text: m.page_own_sacrificed(), track: 'defeat' },
      draw: { title: m.page_draw(), text: m.page_draw_text(), track: 'ser22' },
    }[result];
    music(track, result === 'draw');
    pages.show(title, {
      text: [text, rank].filter(Boolean).join('\n\n'),
      buttons: this.options.rematch ? [rematchButton(), toMenu()] : [toMenu()],
    });
  }

  /** "Alliance Requested": a page with the answers, once no other is read. What it asks can be
   * agreed to in the menu of the other's units as well. */
  private askForAlliance(): void {
    const { world, me, pages } = this.options;

    for (const { id, asks } of world.players.values()) {
      if (!asks.includes(me)) {
        this.heardOut.delete(id);
      } else if (!pages.reading && !this.heardOut.has(id)) {
        this.heardOut.add(id);
        pages.show(m.page_alliance(), {
          text: m.page_alliance_asked({ player: playerName(world, id) }),
          buttons: [
            { label: m.page_alliance_yes(), action: 'ConfirmAlliance', arg: `${id}` },
            { label: m.page_alliance_no(), action: 'RefuseAlliance', arg: `${id}` },
          ],
        });
      }
    }
  }
}
