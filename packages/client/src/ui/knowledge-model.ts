/**
 * The windows of what a player knows: the card of his Knowledge and the choice of a gift.
 */
import {
  knowsAll,
  GIFT_RANK,
  MAX_ALTAR_UPGRADES,
  GIFT_UPGRADE,
  homeIsland,
  giftsOf,
  TPS,
  type WorldView,
  type DeepReadonly,
  type Building,
  type Theme,
} from '@netstorm/sim';
import type { Volumes } from '../audio/volumes.js';
import { knowledgeTable } from '../input/hotkeys.js';
import type { UiState } from '../input/ui-state.js';
import { m } from '../paraglide/messages.js';
import { unitName } from './messages.js';

/** "Glory be to the Furies!" (tell `SacrificeMenu`): the gifts a Sacrifice on the player's Altar
 * may bring, with the one chosen marked. */
export interface GiftWindow {
  text: string;
  seconds: number;
  /** The units of the Altar's Level, a column for each Fury: those known are shown, not offered. */
  furies: { name: string; units: { id: string; name: string; known: boolean }[] }[];
  /** The Altar's Upgrade, or "at Max Level", and whether it can be had; for him who knows all there
   * is, a new Rank in its place. */
  upgrade: { gift: string; label: string; open: boolean };
  storm: string;
  chosen: string;
}

const GIFT_FURIES = ['wind', 'rain', 'thunder', 'sun'] as const;

/** The card of the player's Knowledge, but what the mission has `refused` him yet. */
export function knowledgeCard(
  world: WorldView,
  me: number,
  refused: ReadonlySet<string> = new Set(),
): Card {
  const known = [...(world.players.get(me)?.tech ?? [])];
  const tech = new Set(known.filter((type) => !refused.has(type)));
  return {
    kind: 'knowledge',
    rows: knowledgeTable(tech).map(({ fury, units }) => ({
      fury,
      name: (FURIES[fury] ?? m.fury_sun)(),
      units: units.map(({ id, known }) => ({
        id,
        known,
        name: unitName(id, world.defs.get(id)?.name ?? id),
      })),
    })),
  };
}

/** The way up that a Sacrifice offers beside its units (FUN_00506210). */
function higher(
  world: WorldView,
  me: number,
  ui: UiState,
  { upgrades, x, y }: DeepReadonly<Building>,
): GiftWindow['upgrade'] {
  if (knowsAll(world, me)) {
    return { gift: GIFT_RANK, label: m.gift_rank_button({ rank: ui.rank + 1 }), open: true };
  }

  if (upgrades >= MAX_ALTAR_UPGRADES) {
    return { gift: GIFT_UPGRADE, label: m.gift_altar_top(), open: false };
  }

  return {
    gift: GIFT_UPGRADE,
    label: m.gift_upgrade_button({ level: upgrades + 2 }),
    open: homeIsland(world, me).has(world.at(x, y)),
  };
}

/** The gift window of `ui.gift`, or null when it is not open. */
export function giftWindow(world: WorldView, me: number, ui: UiState): GiftWindow | null {
  const site = ui.gift === null ? undefined : world.entities.get(ui.gift.altar);
  const player = world.players.get(me);

  if (!ui.gift || site?.kind !== 'building' || !player || world.tick >= ui.gift.until) {
    return null;
  }

  const level = site.upgrades + 1;
  const offered = giftsOf(world, site);
  const top = site.upgrades >= MAX_ALTAR_UPGRADES;
  const upgrade = higher(world, me, ui, site);
  return {
    text:
      top || upgrade.gift === GIFT_RANK ? m.gift_window_top({ level }) : m.gift_window({ level }),
    seconds: Math.max(0, Math.ceil((ui.gift.until - world.tick) / TPS)),
    furies: GIFT_FURIES.map((fury) => ({
      name: (FURIES[fury] ?? m.fury_sun)(),
      units: offered
        .filter((id) => world.defs.get(id)?.theme === fury)
        .map((id) => ({
          id,
          name: unitName(id, world.defs.get(id)?.name ?? id),
          known: player.tech.has(id),
        })),
    })),
    upgrade,
    storm: m.gift_storm(),
    chosen: site.gift,
  };
}

/** A page of the mission's script over the map, with its buttons. */
/** A card a key brings up over the map, and puts away again. */
export type Card =
  /** "Show the Knowledge you control" (F6): a row for each Fury, the units known lit. */
  | {
      kind: 'knowledge';
      rows: {
        fury: Theme;
        name: string;
        units: { id: string; name: string; known: boolean }[];
      }[];
    }
  /** The keys, and what each does (F1). */
  | { kind: 'keys'; rows: { keys: string; what: string }[] }
  /** How loud each kind of sound is. */
  | { kind: 'sound'; volumes: Readonly<Volumes> };

/** The Furies by name, for the sides of a match the computer plays alone. */
export const FURIES: Record<string, () => string> = {
  wind: m.fury_wind,
  rain: m.fury_rain,
  thunder: m.fury_thunder,
};
