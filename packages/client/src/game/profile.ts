/**
 * What the player keeps from one skirmish to the next, as the original keeps it in its core data
 * (ch.cpp): his Rank, the units the Furies have granted him and the Level of his Altar. Remembered per
 * browser; storage may be unavailable.
 */
import { MAX_RANK } from '@netstorm/net';
import {
  GIFT_RANK,
  MAX_ALTAR_UPGRADES,
  MULTIPLAYER_TECH,
  type DeepReadonly,
  type DefTable,
  type Player,
} from '@netstorm/sim';
import { m } from '../paraglide/messages.js';

export interface Profile {
  /** How often he has given up his Knowledge for a higher Rank. */
  rank: number;
  known: string[];
  altarLevel: number;
  /** The Sacrifices made in all, by which a later profile is known from an earlier one. */
  sacrifices: number;
}

const STORAGE_KEY = 'netstorm.profile';
const EMPTY: Profile = { rank: 0, known: [], altarLevel: 1, sacrifices: 0 };

const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

export function loadProfile(): Profile {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');

    if (saved && typeof saved === 'object') {
      const { rank, known, altarLevel, sacrifices } = saved as Partial<
        Record<keyof Profile, unknown>
      >;
      return {
        // A profile of before there were Ranks has none, nor its Sacrifices counted.
        rank: isCount(rank) ? Math.min(rank, MAX_RANK) : 0,
        known: Array.isArray(known) ? known.filter((id) => typeof id === 'string') : [],
        altarLevel:
          Number.isInteger(altarLevel)
          && (altarLevel as number) >= 1
          && (altarLevel as number) <= MAX_ALTAR_UPGRADES + 1
            ? (altarLevel as number)
            : 1,
        sacrifices: isCount(sacrifices) ? sacrifices : 0,
      };
    }
  } catch {
    // Blocked storage: a new player.
  }

  return EMPTY;
}

/** After a Sacrifice and its gift, keep what the player knows beyond the start of every battle, his
 * Altar's Level, and the Rank he has chosen to advance to. */
export function saveProfile(player: DeepReadonly<Player>, gift: string): void {
  const { rank, sacrifices } = loadProfile();
  keepProfile({
    rank: gift === GIFT_RANK ? Math.min(rank + 1, MAX_RANK) : rank,
    known: [...player.tech].filter((id) => !MULTIPLAYER_TECH.includes(id)).sort(),
    altarLevel: player.altarLevel,
    sacrifices: sacrifices + 1,
  });
}

export function keepProfile(profile: Profile): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Not remembering is harmless.
  }
}

type Standing = Omit<Profile, 'sacrifices'>;

/**
 * A player's Level: 1, and the Level of every unit the Furies have granted him, with the Upgrades of
 * his Altar (FUN_0042dd70). It is 43 for him who knows all.
 */
export function levelOf(defs: DefTable, { known, altarLevel }: Omit<Standing, 'rank'>): number {
  return known.reduce((sum, id) => sum + (defs.get(id)?.level ?? 0), altarLevel);
}

/** "The numbers before the name, example 1.43, are the Rank and Level." The Ranks count from 1. */
export function standingOf(defs: DefTable, profile: Standing): string {
  return `${profile.rank + 1}.${levelOf(defs, profile)}`;
}

export function standingText(defs: DefTable, profile: Standing = loadProfile()): string {
  return m.standing({ rank: profile.rank + 1, level: levelOf(defs, profile) });
}
