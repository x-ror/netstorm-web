/**
 * What the player keeps from one skirmish to the next, as the original keeps it in its core data
 * (ch.cpp): the units the Furies have granted him and the Level of his Altar. Remembered per
 * browser; storage may be unavailable.
 */
import {
  MAX_ALTAR_UPGRADES,
  MULTIPLAYER_TECH,
  type DeepReadonly,
  type Player,
} from '@netstorm/sim';

export interface Profile {
  known: string[];
  altarLevel: number;
  /** The Sacrifices made in all, by which a later profile is known from an earlier one. */
  sacrifices: number;
}

const STORAGE_KEY = 'netstorm.profile';
const EMPTY: Profile = { known: [], altarLevel: 1, sacrifices: 0 };

export function loadProfile(): Profile {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');

    if (saved && typeof saved === 'object') {
      const { known, altarLevel, sacrifices } = saved as Partial<Record<keyof Profile, unknown>>;
      return {
        known: Array.isArray(known) ? known.filter((id) => typeof id === 'string') : [],
        altarLevel:
          Number.isInteger(altarLevel)
          && (altarLevel as number) >= 1
          && (altarLevel as number) <= MAX_ALTAR_UPGRADES + 1
            ? (altarLevel as number)
            : 1,
        // A profile of before they were counted has none.
        sacrifices:
          Number.isInteger(sacrifices) && (sacrifices as number) >= 0 ? (sacrifices as number) : 0,
      };
    }
  } catch {
    // Blocked storage: a new player.
  }

  return EMPTY;
}

/** After a Sacrifice, keep what the player knows beyond the start of every battle, and his Altar's
 * Level. */
export function saveProfile(player: DeepReadonly<Player>): void {
  keepProfile({
    known: [...player.tech].filter((id) => !MULTIPLAYER_TECH.includes(id)).sort(),
    altarLevel: player.altarLevel,
    sacrifices: loadProfile().sacrifices + 1,
  });
}

export function keepProfile(profile: Profile): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Not remembering is harmless.
  }
}
