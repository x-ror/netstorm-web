import type { Component } from 'svelte';
import type { DefTable } from '@netstorm/sim';
import type { Atlas } from '../render/assets.js';
import type { VolumeKind, Volumes } from '../audio/volumes.js';
import type { Level } from './counter.js';
import type { Chapter } from '../game/campaign-data.js';
import type { Encyclopedia } from '../game/unit-data.js';
import type { Mission } from '../game/game-data.js';
import type { Card } from './knowledge-model.js';
import type { HudActions, HudModel, LogLine, Page } from './hud-model.js';
import type { ChatLine } from '@netstorm/net';
import type { NetBattle, Rematch } from '../match/net.js';
import type { MatchOptions, PlayableTheme } from '../game/options.js';
import type { Entrant } from '../game/setup.js';

/**
 * What each component takes and what it lets its caller do. Nothing reads the types of a .svelte
 * file (svelte-check needs TypeScript 5 or 6, the project is on 7), so they are written down here
 * once: the components type their props with them, `mount` checks the props passed in, and
 * `contract` checks at mount that the component has every function it promises.
 */
export type HudProps = {
  atlas: Atlas;
  encyclopedia: Encyclopedia;
  actions: HudActions;
};

export type HudExports = {
  /** Draw the panels anew from the world as it is now. */
  update(model: HudModel): void;
  /** Show an amount of Storm Power, which rolls apart from the rest, coloured by how low it is;
   * `out` while a blink hides it. */
  count(storm: number, level: Level, out: boolean): void;
  /** Put lines on top of the log, the newest last in `lines`. */
  addLog(lines: LogLine[]): void;
  showPage(page: Page): void;
  hidePage(): void;
  /** Show a card, or put it away if one of its kind is shown. */
  toggleCard(card: Card): void;
  /** Open the menu of the selected unit at a point on the screen. */
  openContext(x: number, y: number): void;
  toggleChat(): void;
  /** Append a battle chat line; returns false if the sender is ignored. */
  addChat(line: ChatLine, me: number | null): boolean;
  setChatHistory(lines: ChatLine[], me: number | null): void;
};

export type VolumeProps = {
  volumes: Readonly<Volumes>;
  /** A slider has moved. */
  onvolume(kind: VolumeKind, volume: number): void;
};

export type AgreementProps = {
  /** The address of the rules in the player's language. */
  policy: string;
  /** He has agreed to them. */
  onagree(): void;
};

export type IntroProps = {
  lang: MatchOptions['lang'];
  muted: boolean;
  /** It is over, or skipped. */
  onclose(): void;
};

export type LineUpProps = {
  /** Everybody in the battle; each says which team is his. */
  entrants: readonly Entrant[];
};

export type FuriesProps = {
  /** The name of the choice in its form. */
  name: string;
  defs: DefTable;
  atlas: Atlas;
  /** Small cards, without the units a Fury is known by. */
  small?: boolean;
  value: PlayableTheme;
};

export type BattleOptionsProps = {
  options: MatchOptions;
  fixed?: boolean;
  shared?: boolean;
};

export type ChatProps = {
  lines: readonly ChatLine[];
  me: number | null;
  ignored: ReadonlySet<number>;
  ontoggleignore(id: number): void;
  onsend(text: string): void;
  placeholder: string;
  focusOnMount?: boolean;
  onclose?: () => void;
};

export type LobbyProps = {
  /** The address of the server of battles between people. */
  server: string;
  /** The code of the room the player was invited to, or nothing. */
  room: string;
  /** Finished battle to open or join a rematch room for. */
  rematch?: Rematch;
  defs: DefTable;
  atlas: Atlas;
  options: MatchOptions;
  /** Whether the player is currently inside a room (used to guard Escape). */
  inRoom?: boolean;
  /** Play a short UI sound by name. */
  playSound?: (name: string) => void;
  /** Remove the `?room=` invite code from the page address. */
  onclearroom?: () => void;
  /** The server has started the battle. */
  onbattle(battle: NetBattle): void;
};

export type AccountProps = {
  /** The address of the server that keeps the accounts. */
  server: string;
  defs: DefTable;
  /** What this browser knows of the player's progress may have changed. */
  onprogress(): void;
};

export type MenuProps = {
  /** The missions with the original's English texts, and with Ukrainian ones. */
  missions: Mission[];
  translated: Mission[];
  /** The chapters of the campaign in English and in Ukrainian, and the missions completed. */
  campaign: Record<'uk' | 'en', Chapter[]>;
  done: ReadonlySet<string>;
  defs: DefTable;
  atlas: Atlas;
  initial: MatchOptions;
  onstart: (options: MatchOptions) => void;
  /** The server of battles between people, if there is one, and the room the player was invited to. */
  server: string | undefined;
  room: string;
  rematch?: Rematch;
  playSound?: (name: string) => void;
  onclearroom?: () => void;
  onbattle(options: MatchOptions, battle: NetBattle): void;
  /** Whether the player has turned the sound off. */
  muted: boolean;
  sound: VolumeProps;
  /** The introduction starts or is over: the music of the menu makes room for it. */
  onmovie(playing: boolean): void;
};

/** A component as its contract says it is. */
export function typed<
  Props extends Record<string, unknown>,
  Exports extends Record<string, unknown>,
>(component: unknown): Component<Props, Exports> {
  return component as Component<Props, Exports>;
}

/** The exports of a mounted component, once each promised function is found on it. */
export function contract<Exports extends Record<string, unknown>>(
  name: string,
  instance: Exports,
  functions: readonly (keyof Exports & string)[],
): Exports {
  for (const fn of functions) {
    if (typeof instance[fn] !== 'function') {
      throw new TypeError(`${name}.svelte does not export ${fn}()`);
    }
  }

  return instance;
}
