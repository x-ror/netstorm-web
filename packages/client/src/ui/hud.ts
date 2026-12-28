import type { ChatLine } from '@netstorm/net';
import { mount, unmount } from 'svelte';
import type { WorldView } from '@netstorm/sim';
import type { Atlas } from '../render/assets.js';
import { Counter } from './counter.js';
import type { Encyclopedia } from '../game/unit-data.js';
import { hudModel, type HudActions, type LogLine } from './hud-model.js';
import type { Card } from './knowledge-model.js';
import type { UiState } from '../input/ui-state.js';
import { contract, typed, type HudExports, type HudProps } from './contracts.js';
import Hud from './Hud.svelte';

export type { HudActions } from './hud-model.js';

/** The panels around the map: drawn by Hud.svelte from the world as `render` finds it. */
export function createHud(
  root: HTMLElement,
  world: WorldView,
  ui: UiState,
  actions: HudActions,
  atlas: Atlas,
  encyclopedia: Encyclopedia,
  /** The computer plays a side: its reasons can be copied. */
  aiLog: boolean,
  /** Whether the server supports in-battle chat. */
  canChat = false,
) {
  const hud = contract(
    'Hud',
    mount(typed<HudProps, HudExports>(Hud), {
      target: root,
      props: { atlas, encyclopedia, actions },
    }),
    [
      'update',
      'count',
      'addLog',
      'showPage',
      'hidePage',
      'openContext',
      'toggleCard',
      'toggleChat',
      'addChat',
      'setChatHistory',
    ],
  );

  const storm = () => Math.floor(world.players.get(ui.viewer)!.storm);
  let side = ui.viewer;
  let counter = new Counter(storm());
  const count = () => hud.count(counter.shown, counter.level, counter.out);
  count();

  return {
    render(): void {
      hud.update(hudModel(world, ui.viewer, ui, atlas, aiLog, canChat));
    },
    /** `ms` later: the Storm Power rolls on to the player's. Another side's is shown at once. */
    advance(ms: number): void {
      if (side !== ui.viewer) {
        side = ui.viewer;
        counter = new Counter(storm());
        count();
      } else if (counter.advance(storm(), ms)) {
        count();
      }
    },
    /** The Storm Power does not cover what was asked for: its amount blinks. */
    blink(): void {
      counter.blink();
    },
    /** Put lines of the battle log on top, the newest last in `lines`. */
    log(lines: LogLine[]): void {
      if (lines.length) {
        hud.addLog(lines);
      }
    },
    /** Show a page of the mission's script over the map, with its buttons; `actions.page` is
     * told which one is pressed. */
    showPage(title: string, text: string, buttons: readonly string[]): void {
      hud.showPage({ title, text, buttons });
    },
    hidePage(): void {
      hud.hidePage();
    },
    /** Bring up a card over the map, or put it away if it is the one shown. */
    toggleCard(card: Card): void {
      hud.toggleCard(card);
    },
    /** The menu of the selected unit, opened at a point on the screen. */
    context(x: number, y: number): void {
      hud.openContext(x, y);
    },
    toggleChat(): void {
      hud.toggleChat();
    },
    addChat(line: ChatLine, me: number | null): boolean {
      return hud.addChat(line, me);
    },
    setChatHistory(lines: ChatLine[], me: number | null): void {
      hud.setChatHistory(lines, me);
    },
    dispose(): void {
      void unmount(hud);
      root.replaceChildren();
    },
  };
}
