/**
 * What a player's game and the server that keeps his progress say to each other: a question and its
 * answer in JSON, over HTTP. An account has no name, no address and no password, only a code that the
 * server makes up and tells once; whoever has the code has the account.
 */
import { choice, integer, keys, MAX_ALTAR_UPGRADES, record } from '@netstorm/sim';
import { MAX_KNOWN, short, word } from './protocol.js';

/** More than the campaign has missions, at every difficulty. */
const MAX_DONE = 256;
const MAX_RANK = 999;
const MAX_SACRIFICES = 1_000_000;
/** Longer than any code the server gives, with whatever is typed between its letters. */
const MAX_CODE = 64;

/** All that a player has won: it is the same whichever of his browsers it was won in. */
export interface Progress {
  /** The missions completed. */
  done: string[];
  /** How often he has given up his Knowledge for a higher Rank. */
  rank: number;
  /** Units the Furies have granted him since, beyond those every battle starts with. */
  known: string[];
  /** The Sacrifices he has made in all: of two progresses, the one with more of them is the later. */
  sacrifices: number;
  /** The Level of his Altar, which a Sacrifice raises, or takes back to 1 for its gift. */
  altarLevel: number;
}

export type AccountRequest =
  /** Make an account of this progress. */
  | { t: 'new'; progress: Progress }
  /** Add this progress to the account's, and tell the two together. */
  | { t: 'sync'; code: string; progress: Progress }
  /** Delete the account. */
  | { t: 'forget'; code: string };

export type AccountAnswer =
  | { t: 'made'; code: string; progress: Progress }
  | { t: 'synced'; progress: Progress }
  | { t: 'forgotten' }
  /** `unknown`: there is no account by this code. */
  | { t: 'refused'; why: 'unknown' | 'busy' | 'bad message' };

/** Whether the Altar of `a` is as it was left after that of `b`. */
function later(a: Progress, b: Progress): boolean {
  return a.sacrifices === b.sacrifices ? a.altarLevel > b.altarLevel : a.sacrifices > b.sacrifices;
}

function union(a: readonly string[], b: readonly string[], max: number): string[] {
  return [...new Set([...a, ...b])].sort().slice(0, max);
}

/**
 * Two progresses of one player in one, in whichever order they come and however often: nothing he
 * has won in one browser is lost to another. What he has spent does not come back either: the Level
 * of the Altar is the later one, not the higher, and a higher Rank was paid for with the Knowledge
 * of the one before.
 */
export function joined(a: Progress, b: Progress): Progress {
  const rank = Math.max(a.rank, b.rank);
  const knownAt = (progress: Progress) => (progress.rank === rank ? progress.known : []);
  return {
    done: union(a.done, b.done, MAX_DONE),
    rank,
    known: union(knownAt(a), knownAt(b), MAX_KNOWN),
    sacrifices: Math.max(a.sacrifices, b.sacrifices),
    altarLevel: (later(a, b) ? a : b).altarLevel,
  };
}

export function parseProgress(raw: unknown): Progress {
  const value = record(raw, 'progress');
  keys(value, ['done', 'rank', 'known', 'sacrifices', 'altarLevel'], 'progress');
  return {
    done: short(value.done, 'progress.done', MAX_DONE).map((id) => word(id, 'progress.done')),
    rank: integer(value.rank, 'progress.rank', 0, MAX_RANK),
    known: short(value.known, 'progress.known', MAX_KNOWN).map((id) => word(id, 'progress.known')),
    sacrifices: integer(value.sacrifices, 'progress.sacrifices', 0, MAX_SACRIFICES),
    altarLevel: integer(value.altarLevel, 'progress.altarLevel', 1, MAX_ALTAR_UPGRADES + 1),
  };
}

/** Decode what a player's game asked; throws a TypeError at anything that is not a request. */
export function parseAccountRequest(raw: unknown): AccountRequest {
  const value = record(raw, 'request');
  const t = choice(value.t, ['new', 'sync', 'forget'], 'request type');

  switch (t) {
    case 'new':
      keys(value, ['t', 'progress'], 'request');
      return { t, progress: parseProgress(value.progress) };
    case 'sync':
      keys(value, ['t', 'code', 'progress'], 'request');
      return {
        t,
        code: word(value.code, 'code', MAX_CODE),
        progress: parseProgress(value.progress),
      };
    case 'forget':
      keys(value, ['t', 'code'], 'request');
      return { t, code: word(value.code, 'code', MAX_CODE) };
  }
}

/** Decode the server's answer; throws a TypeError at anything else, such as the page of a proxy. */
export function parseAccountAnswer(raw: unknown): AccountAnswer {
  const value = record(raw, 'answer');
  const t = choice(value.t, ['made', 'synced', 'forgotten', 'refused'], 'answer type');

  switch (t) {
    case 'made':
      return {
        t,
        code: word(value.code, 'code', MAX_CODE),
        progress: parseProgress(value.progress),
      };
    case 'synced':
      return { t, progress: parseProgress(value.progress) };
    case 'forgotten':
      return { t };
    case 'refused':
      return { t, why: choice(value.why, ['unknown', 'busy', 'bad message'], 'refusal') };
  }
}
