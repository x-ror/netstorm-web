import type { Command, WorldView } from '@netstorm/sim';
import { markDone } from '../game/campaign.js';
import type { MissionButton, MissionPage } from '../game/game-data.js';
import type { MissionScript } from '../game/mission-script.js';
import type { UiState } from '../input/ui-state.js';
import { m } from '../paraglide/messages.js';
import { playerName } from '../render/owner-colours.js';

const MS_PER_SECOND = 1000;

/** How far the battle has come, for all who ask. */
export interface Course {
  ended: boolean;
  /** The tick before which no page is opened, for a Sacrifice has just ended. */
  curtain: number;
}

/** What leaving a match asks for: a mission ID, a rematch room, or back to the menu. */
export type MatchExit = string | 'rematch' | undefined;

export interface PagesOptions {
  world: WorldView;
  me: number;
  ui: UiState;
  script: MissionScript;
  course: Course;
  /** The window the pages are shown in. */
  window: {
    showPage: (title: string, text: string, buttons: readonly string[]) => void;
    hidePage: () => void;
    render: () => void;
  };
  order: (command: Command) => void;
  resetClock: () => void;
  /** Bring up the card of what the player knows. */
  showKnowledge: () => void;
  /** Leave the match, for the mission `next` or a rematch if any. */
  leave: (next?: MatchExit) => void;
  onprogress: () => void;
}

export const rematchButton = (): MissionButton => ({
  label: m.page_rematch(),
  action: 'Rematch',
  arg: '0',
});

export const playOn = (): MissionButton => ({
  label: m.page_net_play_on(),
  action: 'DoNothing',
  arg: '0',
});

export const toMenu = (): MissionButton => ({
  label: m.page_to_menu(),
  action: 'MissionAbort',
  arg: '1',
});

/** The pages over the map: those of a mission's script, the menus of the battle and its end, and what
 * their buttons do. */
export class Pages {
  /** A page is open: the game stands still and no event is raised meanwhile. */
  reading = false;
  /** The buttons of the page that is shown, in their order on it. */
  private shown: MissionButton[] = [];
  /** The `$Timeout` of the page shown, pressing its button by itself. */
  private timeout: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: PagesOptions) {}

  /**
   * Show a page of the script with its buttons, the game standing still. A page with none has an
   * OK (config.english `OkButton`); one that holds `<$Config,Done…>` completes the mission; one
   * with a `$Timeout` presses its button by itself (in real seconds).
   */
  show(title: string, page: MissionPage): void {
    const { script, ui } = this.options;
    const { mission } = script;
    script.grant(page);

    if (!page.text && !page.buttons.length) {
      this.goOn();
      return;
    }

    this.reading = true;
    // The others fight on in a shared battle, whatever one of them reads.
    ui.paused = !ui.online;
    this.options.resetClock();
    clearTimeout(this.timeout);
    const reviews = (button: MissionButton) => button.action === 'ShowTechnology';
    this.shown = page.buttons.filter((button) => !reviews(button));

    if (!this.shown.length) {
      this.shown = [{ label: m.page_continue(), action: 'DoNothing', arg: '0' }];
    }

    // "Review Knowledge" comes last: the first button is the one that moves the page on.
    this.shown.push(...page.buttons.filter(reviews));

    if (page.done && mission) {
      markDone(mission.id);
      this.options.onprogress();
    }

    if (page.timeout) {
      const { button, seconds } = page.timeout;
      this.timeout = setTimeout(() => this.act(button), seconds * MS_PER_SECOND);
    }

    // The heading is the first line, on its own, unless it is the epigraph.
    const heading = title ? null : /^([^"«\n]{1,60})\n\n/.exec(page.text);
    this.options.window.showPage(
      heading?.[1] ?? (page.text ? title : (mission?.title ?? title)),
      page.text.slice(heading?.[0].length ?? 0),
      this.shown.map((button) => button.label),
    );
  }

  /** The button at this place on the page has been pressed. */
  press(at: number): void {
    this.act(this.shown[at]);
  }

  /** Put the page away and go on with the battle. */
  private goOn(): void {
    const { ui, window, resetClock } = this.options;
    this.reading = false;
    window.hidePage();
    ui.paused = false;
    resetClock();
    window.render();
  }

  /** Do what a button of the script says (guide.cpp, FUN_0047b540, FUN_0047b3c0). */
  private act(button: MissionButton | undefined): void {
    clearTimeout(this.timeout);
    const { script, course, me, order, leave } = this.options;
    const arg = button?.arg.toLowerCase() ?? '';

    switch (button?.action) {
      case 'Tell': {
        const next = script.page(arg);

        if (next) {
          this.show('', next);
          return;
        }

        break;
      }

      case 'ShowTechnology':
        // The page waits under the card, and is there again once it is closed.
        this.options.showKnowledge();
        return;
      case 'DoNothing':
        if (!course.ended) {
          this.goOn();
          return;
        }

        break;
      case 'DeclareDraw':
        order({ t: 'declareDraw', player: me });
        this.goOn();
        return;
      case 'ConfirmAlliance':
      case 'RefuseAlliance': {
        const wish = button.action === 'ConfirmAlliance';
        order({ t: 'alliance', player: me, to: Number(arg), wish });
        this.goOn();
        return;
      }

      case 'MissionBegin':
        leave(arg);
        return;
      case 'Rematch':
        leave('rematch');
        return;
      case 'MissionRestart':
        leave(script.mission?.id);
        return;
      case 'MissionAbort':
        if (arg === '0') {
          this.show('', script.tell('abort')!);
          return;
        }

        break;
      default:
        break;
    }

    // "LeaveBattle", "MissionAbort,1", and what the remake does not know.
    leave();
  }

  /** "Review Mission Objectives": the first page of the briefing again, or the page of the
   * tutorial's step. False if there is none. */
  review(): boolean {
    const { mission, objectives } = this.options.script;
    const page = mission?.pages[objectives];

    if (page) {
      this.show('', page);
    }

    return page !== undefined;
  }

  /** What the menu holds in battle: in a mission what the original's does there (FUN_00506820), the
   * objectives again, the mission from the start, and leaving it; else a Draw and leaving. */
  showMenu(): void {
    this.show('', this.options.script.mission ? this.missionMenu() : this.battleMenu());
  }

  private missionMenu(): MissionPage {
    const { mission, objectives } = this.options.script;
    return {
      text: mission?.title ?? '',
      buttons: [
        { label: m.page_review(), action: 'Tell', arg: objectives },
        { label: m.page_replay(), action: 'MissionRestart', arg: '0' },
        { label: m.page_leave_mission(), action: 'MissionAbort', arg: '0' },
        { label: m.page_continue_mission(), action: 'DoNothing', arg: '0' },
      ],
    };
  }

  /** The menu of a skirmish or a battle over the network. A Draw is for those still fighting: with
   * nobody else to ask it ends the battle at once. */
  private battleMenu(): MissionPage {
    const { world, me, ui } = this.options;
    const mine = world.players.get(me);
    const asked = [...world.players.values()].filter((p) => p.id !== me && p.draw > 0);
    const draw = {
      label: asked.length ? m.page_draw_agree() : m.page_draw_declare(),
      action: 'DeclareDraw',
      arg: '0',
    };
    return {
      text: asked.length
        ? m.page_battle_draw({ name: asked.map((p) => playerName(world, p.id)).join(', ') })
        : (ui.online ? m.page_battle : m.page_battle_alone)(),
      buttons: [playOn(), ...(mine?.alive && mine.draw === 0 ? [draw] : []), toMenu()],
    };
  }
}
