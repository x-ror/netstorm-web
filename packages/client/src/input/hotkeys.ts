/**
 * The original's keys for looking around and taking things in hand ("Hotkeys" and "Advanced
 * Hotkeys" of its help). Left out, as they mean something else here: F5 (the browser's reload; the
 * Priest is under P), R and F (they turn what is in hand), and 0-9 for places on the map (the digits
 * pick a piece of bridge).
 */
import type { DeepReadonly, Entity, WorldView } from '@netstorm/sim';
import type { Mission } from '../game/game-data.js';
import { m } from '../paraglide/messages.js';
import type { Tool, UiState } from './ui-state.js';

export type Hotkey =
  | 'keys'
  | 'buildings'
  | 'chat'
  | 'colours'
  | 'knowledge'
  | 'temple'
  | 'priest'
  | 'lost'
  | 'transport'
  | 'placed'
  | 'pause'
  | 'sound'
  | 'again'
  | 'last piece'
  | { piece: number }
  /** Build the first of these the player's Priest can; pressed again, the next one. */
  | { build: readonly string[] };

const TEMPLES = ['windvortex', 'rainvortex', 'thundervortex'];
const OUTPOST = { build: ['outpost'] };

/** By where a key lies on the keyboard, not by its letter: so they work in a Ukrainian layout too. */
const KEYS: Readonly<Record<string, Hotkey>> = {
  F1: 'keys',
  F2: 'buildings',
  F3: 'chat',
  F4: 'temple',
  F6: 'knowledge',
  F7: 'colours',
  'Shift+F9': 'pause',
  Pause: 'pause',
  Tab: 'placed',
  KeyH: 'temple',
  KeyP: 'priest',
  KeyU: 'lost',
  KeyN: 'transport',
  // Ours: the original has no key for it.
  KeyM: 'sound',
  KeyD: 'again',
  KeyQ: { piece: 0 },
  KeyW: { piece: 1 },
  KeyA: { piece: 2 },
  KeyS: { piece: 3 },
  KeyZ: { piece: 4 },
  KeyX: { piece: 5 },
  KeyE: 'last piece',
  'Shift+KeyQ': { build: ['thunderfactory'] },
  'Shift+KeyW': { build: ['windfactory'] },
  'Shift+KeyA': { build: ['rainfactory'] },
  'Shift+KeyS': { build: ['sunfactory'] },
  'Shift+KeyZ': { build: TEMPLES },
  'Shift+KeyX': OUTPOST,
  KeyO: OUTPOST,
};
/** Keys that only change what is seen: they work for one who looks on as well. */
const LOOKING: ReadonlySet<Hotkey> = new Set<Hotkey>([
  'keys',
  'buildings',
  'chat',
  'colours',
  'knowledge',
  'temple',
  'priest',
  'lost',
  'pause',
  'sound',
]);
/** "Cycle through the last five units you've placed." */
const REMEMBERED = 5;

type Press = Pick<KeyboardEvent, 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

/** What a key press asks for; null for a key with no meaning, or one meant for the browser. */
export function hotkeyOf(press: Press): Hotkey | null {
  if (press.ctrlKey || press.altKey || press.metaKey) {
    return null;
  }

  return KEYS[press.shiftKey ? `Shift+${press.code}` : press.code] ?? null;
}

/** The keys as the player reads them, these and the ones of controls.ts. */
export function keyList(): { keys: string; what: string }[] {
  return [
    { keys: '← ↑ → ↓', what: m.key_pan() },
    { keys: 'F2', what: m.key_buildings() },
    { keys: 'F3', what: m.key_chat() },
    { keys: 'F6', what: m.key_knowledge() },
    { keys: 'F7', what: m.key_colours() },
    { keys: 'F8', what: m.key_objectives() },
    { keys: 'H', what: m.key_temple() },
    { keys: 'P', what: m.key_priest() },
    { keys: 'N', what: m.key_transport() },
    { keys: 'Tab', what: m.key_placed() },
    { keys: 'U', what: m.key_lost() },
    { keys: 'M', what: m.key_sound() },
    { keys: 'Q W A S Z X, 1–6', what: m.key_pieces() },
    { keys: 'R', what: m.key_turn() },
    { keys: 'D', what: m.key_again() },
    { keys: 'Shift + Q W A S', what: m.key_workshops() },
    { keys: 'Shift + Z, O', what: m.key_build() },
    { keys: 'Delete', what: m.key_salvage() },
    { keys: 'Escape', what: m.key_cancel() },
    { keys: 'Space', what: m.key_pause() },
  ];
}

/** A row of the Knowledge table: a Fury with its units, those the player knows lit. */
export interface KnowledgeRow {
  fury: 'sun' | 'wind' | 'rain' | 'thunder';
  units: { id: string; known: boolean }[];
}

/** The table F6 shows, in the original's order. */
const TABLE: readonly [KnowledgeRow['fury'], readonly string[]][] = [
  [
    'sun',
    ['sunbattery', 'suncannon', 'sunarcher', 'sunblocker', 'sunfence', 'sunaviary', 'sunballoon'],
  ],
  ['wind', ['windbattery', 'windarcher', 'windwalker', 'windblocker', 'windaviary', 'windballoon']],
  [
    'rain',
    [
      'rainbattery',
      'raincannon',
      'rainwalker',
      'rainblocker',
      'rainfence',
      'rainaviary',
      'rainballoon',
    ],
  ],
  [
    'thunder',
    ['thunderbattery', 'thundercannon', 'bulf', 'thunderblocker', 'thunderfence', 'thunderarcher'],
  ],
];

export function knowledgeTable(tech: ReadonlySet<string>): KnowledgeRow[] {
  return TABLE.map(([fury, ids]) => ({
    fury,
    units: ids.map((id) => ({ id, known: tech.has(id) })),
  }));
}

/** What the script of a mission gives the player on its way, page by page. */
export function grantedBy(mission: Pick<Mission, 'pages'> | undefined): string[] {
  const furies = new Set(Object.values(mission?.pages ?? {}).map((page) => page.grants));
  return TABLE.flatMap(([fury, ids]) => (furies.has(fury) ? ids : []));
}

export function createHotkeys(options: {
  world: WorldView;
  ui: UiState;
  setTool: (tool: Tool) => void;
  /** The types the player's Priest can be sent to build. */
  priestBuilds: () => readonly string[];
  /** Bring a cell of the map to the middle of the screen. */
  goTo: (x: number, y: number) => void;
  /** The selection changed, or what is shown of the map. */
  selected: () => void;
  repaint: () => void;
  togglePause: () => void;
  toggleSound: () => void;
  toggleChat?: () => void;
  /** Bring up a card, or put it away. */
  toggleCard: (card: 'knowledge' | 'keys') => void;
}) {
  const { world, ui, goTo } = options;
  /** The player's units by the order they were laid, the last first. */
  let placed: number[] = [];
  let lost: { x: number; y: number } | null = null;
  /** The unit last taken from the Production Window. */
  let last: string | null = null;

  function show(unit: DeepReadonly<Entity>, go: boolean): void {
    ui.selected = unit.id;
    options.selected();

    if (go) {
      goTo(unit.x, unit.y);
    }
  }

  /** The one after the selected among `ids`, or the first. */
  function next(ids: readonly number[]): void {
    const id = ids[(ids.indexOf(ui.selected ?? -1) + 1) % ids.length];
    const unit = id === undefined ? undefined : world.entities.get(id);

    if (unit) {
      show(unit, true);
    }
  }

  function pick(hand: number): void {
    if (hand >= 0 && hand < world.bridgeSlots) {
      options.setTool({ kind: 'piece', hand });
    }
  }

  function build(types: readonly string[]): void {
    const can = options.priestBuilds().filter((type) => types.includes(type));
    const now = ui.tool.kind === 'build' ? can.indexOf(ui.tool.type) : -1;
    const type = can[(now + 1) % can.length];

    if (type) {
      options.setTool({ kind: 'build', type });
    }
  }

  function act(key: Hotkey): void {
    if (typeof key === 'object') {
      return 'piece' in key ? pick(key.piece) : build(key.build);
    }

    switch (key) {
      case 'buildings':
        ui.seeThrough = !ui.seeThrough;
        return options.repaint();
      case 'chat':
        return options.toggleChat?.();
      case 'colours':
        ui.banners = !ui.banners;
        return options.repaint();
      case 'keys':
      case 'knowledge':
        return options.toggleCard(key);
      case 'pause':
        return options.togglePause();
      case 'sound':
        return options.toggleSound();
      case 'again':
        return last ? options.setTool({ kind: 'build', type: last }) : undefined;
      case 'last piece':
        return pick(world.players.get(ui.viewer)!.hand.map(Boolean).lastIndexOf(true));
      case 'temple': {
        const temple = world.templeOf(ui.viewer);
        return temple && goTo(temple.x + temple.fx / 2, temple.y + temple.fy / 2);
      }
      case 'priest': {
        const priest = world.priestOf(ui.viewer);
        return priest && show(priest, ui.selected === priest.id);
      }
      case 'lost':
        return lost ? goTo(lost.x, lost.y) : undefined;
      case 'placed':
        placed = placed.filter((id) => world.entities.has(id));
        return next(placed);
      case 'transport':
        return next(
          [...world.entities.values()]
            .filter((e) => e.kind === 'transport' && e.owner === ui.viewer)
            .map((e) => e.id),
        );
    }
  }

  return {
    /** Do what a key asks for; false if it asks for nothing. */
    press(press: Press): boolean {
      const key = hotkeyOf(press);

      if (!key || (ui.watching && !LOOKING.has(key))) {
        return false;
      }

      act(key);
      return true;
    },
    /** "View Your Priest": he is selected and shown at once, wherever he is. */
    findPriest(): void {
      const priest = world.priestOf(ui.viewer);

      if (priest) {
        show(priest, true);
      }
    },
    /** A unit was taken from the Production Window. */
    picked(type: string): void {
      last = type;
    },
    /** The player laid a unit. */
    laid(id: number): void {
      placed = [id, ...placed].slice(0, REMEMBERED);
    },
    /** The player lost a unit that stood here. */
    lost(at: { x: number; y: number } | undefined): void {
      lost = at ?? lost;
    },
  };
}
