import {
  TPS,
  PIECE_HARDEN,
  rotatePiece,
  PIECES,
  rotateLinks,
  makerError,
  energyNeed,
  type Theme,
  type WorldView,
  type UnitDef,
} from '@netstorm/sim';
import type { VolumeKind } from '../audio/volumes.js';
import { placeable, hasFacing, type Tool, type UiState } from '../input/ui-state.js';
import { m } from '../paraglide/messages.js';
import type { Atlas } from '../render/assets.js';
import { TW, TH } from '../render/projection.js';
import { bridgeSlot } from '../render/texture-selection.js';
import { giftWindow, FURIES, type GiftWindow } from './knowledge-model.js';
import { unitName, className } from './messages.js';
import { selected, type Selected } from './selected-model.js';

/**
 * What the panels around the map show, as plain data: built from the world and the UI state on
 * each refresh, and drawn by Hud.svelte, which decides nothing.
 */
export interface HudModel {
  energy: { own: number; total: number };
  clock: string;
  paused: boolean;
  /** Others fight in the battle too: it cannot be paused. */
  online: boolean;
  /** What the battle is held up by, or nothing. */
  holdup: string;
  muted: boolean;
  bridgeSlots: number;
  /** Every slot of the Production Window, filled or waiting for the Temple's next piece. */
  slots: Slot[];
  hasTemple: boolean;
  hasPriest: boolean;
  /** No Workshop yet, so the Production Window holds the Golem alone: how to get more is told. */
  hasWorkshop: boolean;
  units: UnitCard[];
  tool: Tool['kind'];
  /** What is in hand is laid with a finger: buttons turn it, lay it and put it away. */
  inFingers: { turns: boolean } | null;
  selected: Selected | null;
  /** What the tool in hand does, shown when nothing is selected. */
  hint: string;
  /** How to get units to make, told while there is no Workshop. */
  noUnits: string;
  /** The computer plays every side; the panels show the side looked through and give no orders. */
  watching: boolean;
  /** The sides that can be looked through when watching, the one looked through marked. */
  sides: { id: number; name: string; on: boolean }[];
  /** The computer plays a side, and the reasons for its moves can be copied. */
  aiLog: boolean;
  /** Whether in-battle chat is available over the server connection. */
  canChat: boolean;
  /** Whether this player has at least one ally to whisper to. */
  hasAllies: boolean;
  /** The window of the Sacrifice's gift, while it is open. */
  gift: GiftWindow | null;
}

const ENERGY_LETTERS: Readonly<Record<string, Theme>> = { w: 'wind', r: 'rain', t: 'thunder' };

/** What the panels ask of the match. */
export interface HudActions {
  setTool(tool: Tool): void;
  /** Turn, lay or put away what is in hand, for a finger that has no keys. */
  turn(): void;
  lay(): void;
  cancel(): void;
  togglePause(): void;
  toggleSound(): void;
  /** Bring up the sliders of the sound, or put them away. */
  soundCard(): void;
  setVolume(kind: VolumeKind, volume: number): void;
  /** Select the player's Priest and bring him into view. */
  findPriest(): void;
  /** Open the card of the keys, or put it away. */
  keys(): void;
  /** Open the card of the player's Knowledge, or put it away. */
  knowledge(): void;
  salvageSelected(): void;
  /** Put a unit into a free Production Slot of the selected Workshop. */
  produceSelected(type: string): void;
  upgradeSelected(): void;
  meltdownSelected(): void;
  /** Send Storm Power to another side. */
  sendStorm(to: number, amount: number): void;
  /** Ask for an alliance or agree to one, or else refuse or break it. */
  alliance(to: number, wish: boolean): void;
  castSelected(): void;
  /** Choose the gift of the selected Altar's next Sacrifice: a unit, Storm Power or its Upgrade. */
  giftSelected(gift: string): void;
  /** Choose the gift in the window of a Sacrifice, which closes it. */
  gift(gift: string): void;
  /** Have the player's Priest pray for a Spell. */
  pray(spell: string): void;
  /** A button of the page shown over the map was pressed: its place among the page's buttons. */
  page(button: number): void;
  dropSelected(): void;
  /** Send the selected transport on to the Altar with the captive it holds. */
  deliverSelected(): void;
  /** Look through another side's eyes, when watching the computer play. */
  view(player: number): void;
  /** Copy the reasons the computer gave for its moves, for reading them elsewhere. */
  copyAiLog(): void;
  toggleChat(): void;
  sendChat(text: string, allies: boolean): void;
  exit(): void;
}

/** A line of the battle log: when, what, and whether it is good or bad news. */
export interface LogLine {
  id: number;
  time: string;
  text: string;
  tone: string;
}

/** The log keeps this many lines, newest first. */
export const LOG_LINES = 60;

export interface Page {
  title: string;
  text: string;
  buttons: readonly string[];
}

export interface Slot {
  index: number;
  piece: Planks | null;
  active: boolean;
  cracked: boolean;
  title: string;
}

/** A piece drawn as the bridge it will be: for each cell the Bridge frame of the sides it joins
 * on, cut out of the atlas, in pixels of the original. */
export interface Planks {
  width: number;
  height: number;
  planks: { left: number; top: number; width: number; height: number; background: string }[];
}

export interface UnitCard {
  id: string;
  name: string;
  /** The Fury of the unit; null for one of no Fury. */
  theme: Theme | null;
  cost: number;
  active: boolean;
  /** Too dear, or laid a moment ago (the Unit Rate). */
  poor: boolean;
  /** Too dear: the cost the original draws in red. */
  short: boolean;
  title: string;
  /** The way a unit laid with a facing will face, while it is in hand. */
  facing: string | null;
  /** The Unit Rate running out: seconds left and the share of the wait still to go. */
  cooling: { seconds: number; left: number } | null;
  /** "Energy to Build": an icon for each Energy it needs, by Fury; Sun's stands for any. */
  energy: Theme[];
}

const PLANK_DROP = 9; // from the top of a cell down to the hot spot of its Bridge frame
const PLANK_FACE = 7; // pixels of a frame's front face under its cell
const SECONDS_PER_MINUTE = 60;

const FACING_NAMES = [m.facing_north, m.facing_east, m.facing_south, m.facing_west];

export function hudModel(
  world: WorldView,
  me: number,
  ui: UiState,
  atlas: Atlas,
  aiLog = false,
  canChat = false,
): HudModel {
  const player = world.players.get(me)!;
  const seconds = Math.floor(world.tick / TPS);
  const handTool = ui.tool.kind === 'piece' ? ui.tool.hand : -1;
  return {
    energy: world.energy(me),
    clock: `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(
      seconds % SECONDS_PER_MINUTE,
    ).padStart(2, '0')}`,
    paused: ui.paused,
    online: ui.online,
    holdup: ui.holdup,
    muted: ui.muted,
    bridgeSlots: world.bridgeSlots,
    slots: Array.from({ length: world.bridgeSlots }, (_, index) => {
      const h = player.hand[index];
      const cracked = !!h && h.age < PIECE_HARDEN;
      const rot = index === handTool ? ui.rot : 0;
      return {
        index,
        piece: h
          ? pieceArt(
              atlas,
              rotatePiece(PIECES[h.piece]!, rot),
              rotateLinks(h.piece, rot),
              cracked ? 'cracked' : 'whole',
            )
          : null,
        active: index === handTool,
        cracked,
        title: `${cracked ? m.piece_fresh() : m.piece_whole()} (${index + 1})`,
      };
    }),
    hasTemple: world.templeOf(me) !== undefined,
    hasPriest: world.priestOf(me) !== undefined,
    hasWorkshop: world.buildingsOf(me).some((b) => world.defs.get(b.type)?.cls === 'Production'),
    units: unitCards(world, me, ui),
    tool: ui.tool.kind,
    inFingers: inFingers(world, ui),
    selected: selected(world, me, ui),
    hint: ui.watching ? watchingHint(ui) : hint(world, ui),
    noUnits: ui.touch ? m.hud_no_units_fingers() : m.hud_no_units(),
    watching: ui.watching,
    gift: giftWindow(world, me, ui),
    aiLog,
    canChat,
    hasAllies: !ui.watching && [...player.allies].some((id) => id !== me),
    sides: ui.watching
      ? [...world.players.values()].map((side) => {
          const fury = FURIES[side.theme]?.() ?? side.theme;
          return {
            id: side.id,
            name: side.name ? `${side.name} (${fury})` : m.hud_side({ id: side.id, fury }),
            on: side.id === me,
          };
        })
      : [],
  };
}

function pieceArt(
  atlas: Atlas,
  cells: [number, number][],
  links: number[],
  strength: 'whole' | 'cracked' | 'hard',
): Planks {
  const order = cells
    .map((cell, i) => [cell, links[i]!] as const)
    // A frame hangs a little over the cell under it: rows are laid top to bottom.
    .sort(([a], [b]) => a[1] - b[1] || a[0] - b[0]);
  const wide = Math.max(...cells.map(([x]) => x)) + 1;
  const tall = Math.max(...cells.map(([, y]) => y)) + 1;
  const planks = order.flatMap(([[x, y], joins]) => {
    const frame = atlas.frames[`slot:bridge:${bridgeSlot(joins, strength, 1)}`];

    if (!frame) {
      return [];
    }

    const [sheet, ax, ay, w, h, left = 0, top = 0] = frame as [
      number,
      number,
      number,
      number,
      number,
      number?,
      number?,
    ];
    return [
      {
        left: x * TW + TW - 1 + left,
        top: y * TH + PLANK_DROP + top,
        width: w,
        height: h,
        background: `url(${atlas.atlases[sheet]}) -${ax}px -${ay}px`,
      },
    ];
  });
  return { width: wide * TW, height: tall * TH + PLANK_FACE, planks };
}

function unitCards(world: WorldView, me: number, ui: UiState): UnitCard[] {
  const player = world.players.get(me)!;
  return (
    [...player.tech]
      .map((id) => world.defs.get(id))
      .filter((def): def is Readonly<UnitDef> => def !== undefined && placeable(def))
      .filter((def) => !ui.denied.has(def.id))
      // As the original's Production Window: the Golem of the Temple, and what a Workshop has in
      // its Production Slots, nothing that has no maker yet.
      .filter((def) => makerError(world, me, def) === null)
      .sort((a, b) => a.level - b.level || a.cost - b.cost)
      .map((def) => {
        const active = ui.tool.kind === 'build' && ui.tool.type === def.id;
        const cooling = player.refresh.find((entry) => entry.type === def.id);
        let warning = '';

        if (cooling) {
          warning = ` — ${m.unit_cooling()}`;
        } else if (player.storm < def.cost) {
          warning = ` — ${m.rejected_no_storm_power()}`;
        }

        return {
          id: def.id,
          name: unitName(def.id, def.name),
          theme: def.theme,
          cost: def.cost,
          active,
          poor: player.storm < def.cost || cooling !== undefined,
          short: player.storm < def.cost,
          title:
            m.unit_title({
              name: unitName(def.id, def.name),
              cls: className(def.cls),
              level: def.level,
              size: `${def.footX}×${def.footY}`,
            }) + warning,
          facing: active && hasFacing(def) ? FACING_NAMES[ui.facing]!() : null,
          cooling: cooling
            ? {
                seconds: Math.ceil(cooling.ticks / TPS),
                left: cooling.ticks / (world.unitRate * TPS),
              }
            : null,
          energy: [...energyNeed(def)].map((letter) => ENERGY_LETTERS[letter] ?? 'sun'),
        };
      })
  );
}

function inFingers(world: WorldView, { touch, tool }: UiState): HudModel['inFingers'] {
  if (!touch || (tool.kind !== 'piece' && tool.kind !== 'build')) {
    return null;
  }

  return { turns: tool.kind === 'piece' || hasFacing(world.def(tool.type)) };
}

/** Whose battle it is that is only watched: people's over the network, or the computer's own. */
function watchingHint(ui: UiState): string {
  return ui.spectator ? m.hud_watching_net_hint() : m.hud_watching_hint();
}

function hint(world: WorldView, ui: UiState): string {
  if (inFingers(world, ui)) {
    return m.hint_fingers();
  }

  switch (ui.tool.kind) {
    case 'piece':
      return m.hint_piece();
    case 'build':
      return world.defs.get(ui.tool.type)?.cls.endsWith('Transport')
        ? m.hint_build_transport()
        : `${m.hint_build()}${
            hasFacing(world.def(ui.tool.type)) ? ` ${m.hint_build_facing()}` : ''
          }`;
    case 'salvage':
      return ui.touch ? m.hint_salvage_fingers() : m.hint_salvage();
    case 'select':
      return ui.touch ? m.hint_select_fingers() : m.hint_select();
  }
}
