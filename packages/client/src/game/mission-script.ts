import { TPS, type DeepReadonly, type Entity, type WorldView } from '@netstorm/sim';
import { grantedBy, knowledgeTable } from '../input/hotkeys.js';
import { m } from '../paraglide/messages.js';
import type { Mission, MissionPage } from './game-data.js';
import { nextEvent } from './mission-events.js';
import { Tutorial } from './tutorial.js';

/** The script of a mission as it is played: which of its pages comes up when, and what the player is
 * not given or allowed yet. A skirmish has none, and nothing comes up. */
export class MissionScript {
  readonly tutorial: Tutorial | undefined;
  /** Units left out of the player's windows. What the script gives later he has from the start, out
   * of sight until its page comes up. */
  readonly denied: ReadonlySet<string>;
  private readonly withheld: Set<string>;
  /** The events of the mission's script raised so far, and the next of its timed pages. */
  private readonly raised = new Set<string>();
  private timedAt = 0;
  /** The player has looked around and come back to his Temple, by the key or by scrolling. */
  private strayed = false;

  constructor(
    readonly mission: Mission | undefined,
    private readonly world: WorldView,
    private readonly me: number,
    /** Whether the player sees a point of the map, in cells. */
    private readonly sees: (x: number, y: number) => boolean,
  ) {
    const lesson = mission?.tutorial;
    this.tutorial = lesson && new Tutorial(lesson.number, lesson.allowed, world, me);
    const given = mission?.sides[me]?.tech ?? [];
    this.withheld = new Set(grantedBy(mission).filter((type) => !given.includes(type)));
    this.denied = this.tutorial?.denied ?? this.withheld;
  }

  /** The page a tutorial opens on: how to play is what it is there to say. */
  get opening(): MissionPage | undefined {
    return this.tutorial && this.mission?.pages['a.'];
  }

  /** The page that says what to do: the first of the briefing, or of a tutorial's step. */
  get objectives(): string {
    return this.tutorial?.page ?? 'a.';
  }

  /** The Knowledge a page gives is the player's from now on. */
  grant(page: MissionPage): void {
    for (const { fury, units } of page.grants ? knowledgeTable(this.withheld) : []) {
      for (const { id } of fury === page.grants ? units : []) {
        this.withheld.delete(id);
      }
    }
  }

  /** A page of the mission by its name, or one of those of tell.english the missions' buttons lead
   * to. */
  page(name: string): MissionPage | undefined {
    return this.mission?.pages[name] ?? this.tell(name);
  }

  /** The pages of tell.english. */
  tell(name: string): MissionPage | undefined {
    switch (name) {
      case 'denysalvage':
        return { text: m.page_deny_salvage(), buttons: [] };
      case 'tryagain':
        return {
          text: m.page_try_again({ title: this.mission?.title ?? '' }),
          buttons: [
            { label: m.page_replay(), action: 'MissionRestart', arg: '0' },
            { label: m.page_leave_missions(), action: 'MissionAbort', arg: '1' },
          ],
        };
      case 'abort':
        return {
          text: m.page_abort(),
          buttons: [
            { label: m.page_main_menu(), action: 'LeaveBattle', arg: '1' },
            { label: m.page_replay(), action: 'MissionRestart', arg: '0' },
            { label: m.page_continue_mission(), action: 'DoNothing', arg: '0' },
          ],
        };
      default:
        return undefined;
    }
  }

  /** The page that says no to what a tutorial does not let the player do yet. */
  refusal(what: 'bridge' | 'salvage'): MissionPage | undefined {
    if (what === 'bridge') {
      return this.tutorial?.bridges === false ? this.mission?.pages.nobridgeyet : undefined;
    }

    return this.mission?.noSalvage && !this.tutorial?.salvage
      ? this.tell('denysalvage')
      : undefined;
  }

  /** The next page the mission's script brings up: an event the engine raised, or a timed one
   * that has come, unless the player's own Priest is dead (FUN_004fa120). */
  next(): MissionPage | undefined {
    const { mission, world, me } = this;

    if (!mission) {
      return undefined;
    }

    const event = nextEvent(world, me, this.raised);

    if (event) {
      return mission.pages[event];
    }

    const due = mission.timed[this.timedAt];

    if (due && world.tick > due.at * TPS) {
      this.timedAt++;
      return world.players.get(me)?.alive === false ? undefined : mission.pages[due.page];
    }

    return undefined;
  }

  /** What the tutorial makes of the battle: its next page, if it is time for one, and whether the
   * selected unit is to be let go of. */
  teach(selected: DeepReadonly<Entity> | undefined): { page?: MissionPage; deselect: boolean } {
    this.comesHome();
    const move = this.tutorial?.look(selected);
    return {
      page: move?.page === undefined ? undefined : this.mission?.pages[move.page],
      deselect: move?.deselect === true,
    };
  }

  private comesHome(): void {
    const temple = this.world.templeOf(this.me);

    if (this.tutorial && temple) {
      const seen = this.sees(temple.x + temple.fx / 2, temple.y + temple.fy / 2);
      this.tutorial.wentHome ||= this.strayed && seen;
      this.strayed ||= !seen;
    }
  }
}
