import type { Command, CommandError } from './commands.js';

type Payloads = {
  bridge: [number, number][];
  /** A cell of bridge cracked: worn down, or shaken by a blast beside it. */
  'bridge cracked': { x: number; y: number };
  /** A cell of bridge fell away. */
  'bridge fell': { x: number; y: number };
  /** The islet of a unit laid off a bridge fell with it. */
  'islet fell': { x: number; y: number; w: number; h: number };
  build: { id: number; type: string };
  produce: { workshop: number; type: string };
  upgrade: { workshop: number; level: number };
  /** `melted`: a Generator that its player let melt down. */
  destroyed: { id: number; type: string; melted?: true };
  /** An Acid Barricade dissolved a unit; `from` and `to` are its posts. */
  dissolved: { id: number; type: string; from: number; to: number };
  /** An Ice Tower was destroyed; it stands on as a stump and grows back. */
  shattered: { id: number };
  reward: { id: number; amount: number };
  salvaged: { id: number; type: string; refund: number };
  delivered: { transport: number };
  /** A Crystal Crab took what an enemy's transport or Priest carried. */
  stolen: { crab: number };
  spell: { transport: number; spell: string };
  cast: { transport: number; spell: string };
  captured: { priest: number };
  chained: { priest: number; altar: number };
  /** "Too Early! Priests may not be Sacrificed within the first few minutes": the carrier holds
   * its captive and stops. */
  /** The Priest is in his place for a rune, 0 to 4, and calls its Fury. */
  'rune call': { priest: number; rune: number };
  rune: { priest: number; runes: number };
  released: { priest: number };
  saved: { priest: number; owner: number };
  /** `gift`: GIFT_STORM, GIFT_UPGRADE (the Altar stays) or the unit now known. */
  sacrifice: { victim: number; altar: number; gift: string };
  /** An Altar's Upgrade has played: it is of `level` now. */
  'altar upgrade': { altar: number; level: number };
  /** The Furies have sent the side Storm Power ("Resource Injections"). */
  injection: { amount: number };
  'storm sent': { to: number; amount: number };
  /** A new geyser came up during the battle. */
  geyser: { id: number };
  /** An Ice Cannon shot hit `hit` and threw a ricochet into `to`. */
  ricochet: { hit: number; to: number };
  rejected: { cmd: Command['t']; err: CommandError };
  victory: undefined;
  /** A player wishes a Draw; his wish was not shared in time; all wished it, and the battle is over. */
  'alliance asked': { to: number };
  'alliance refused': { to: number };
  'alliance made': { with: number };
  'alliance broken': { with: number };
  'draw wished': undefined;
  'draw refused': undefined;
  draw: undefined;
  'priest up': undefined;
  'priest down': undefined;
};

export type Event = {
  [K in keyof Payloads]: {
    tick: number;
    what: K;
    who: number;
  } & (Payloads[K] extends undefined ? { data?: undefined } : { data: Payloads[K] });
}[keyof Payloads];

export type EventInput = {
  [K in keyof Payloads]: {
    what: K;
    who: number;
  } & (Payloads[K] extends undefined ? { data?: undefined } : { data: Payloads[K] });
}[keyof Payloads];
