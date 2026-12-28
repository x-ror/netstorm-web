/**
 * What a player's game tells the server of itself, for the journal of what is played: that the page
 * was opened, that a battle began and how it ended, that the game broke. It goes to the address of
 * the accounts, and nothing comes back. A report names nobody: no account, no room, no name.
 */
import { choice, integer, keys, record } from '@netstorm/sim';
import { word } from './protocol.js';

export const SCREENS = ['phone', 'tablet', 'desktop'] as const;
/** `network`: a battle between people; `watch`: the computers fight and the player looks on. */
export const PLAYS = ['mission', 'skirmish', 'network', 'watch'] as const;
/** `left`: he went away before the end; `closed`: and shut the page at that. */
export const RESULTS = ['won', 'lost', 'draw', 'left', 'closed'] as const;
/** Of an error, as much as tells one from another. */
export const MAX_ERROR = 120;
const MAX_LANGUAGE = 8;
const MAX_SECONDS = 1_000_000;

interface Played {
  mode: (typeof PLAYS)[number];
  /** The mission played; a skirmish and a battle between people have none. */
  mission?: string;
}

export type Report = { t: 'event' } & (
  | { kind: 'visit'; screen: (typeof SCREENS)[number]; touch: boolean; language: string }
  | ({ kind: 'play' } & Played)
  | ({ kind: 'played'; result: (typeof RESULTS)[number]; seconds: number } & Played)
  | { kind: 'error'; message: string }
);

function played(value: Record<string, unknown>): Played {
  const mode = choice(value.mode, PLAYS, 'mode');
  return value.mission === undefined ? { mode } : { mode, mission: word(value.mission, 'mission') };
}

/** Whether what was posted to the accounts is a report and no question of an account. */
export function isReport(raw: unknown): boolean {
  return (raw as { t?: unknown } | null)?.t === 'event';
}

/** Decode a report; throws a TypeError at anything that is not one. */
export function parseReport(raw: unknown): Report {
  const value = record(raw, 'report');
  const t = choice(value.t, ['event'], 'report type');
  const kind = choice(value.kind, ['visit', 'play', 'played', 'error'], 'report kind');

  switch (kind) {
    case 'visit':
      keys(value, ['t', 'kind', 'screen', 'touch', 'language'], 'report');
      return {
        t,
        kind,
        screen: choice(value.screen, SCREENS, 'screen'),
        touch: value.touch === true,
        language: word(value.language, 'language', MAX_LANGUAGE),
      };
    case 'play':
      keys(value, ['t', 'kind', 'mode', 'mission'], 'report');
      return { t, kind, ...played(value) };
    case 'played':
      keys(value, ['t', 'kind', 'mode', 'mission', 'result', 'seconds'], 'report');
      return {
        t,
        kind,
        ...played(value),
        result: choice(value.result, RESULTS, 'result'),
        seconds: integer(value.seconds, 'seconds', 0, MAX_SECONDS),
      };
    case 'error':
      keys(value, ['t', 'kind', 'message'], 'report');
      // Line breaks and other control characters have no place in the journal.
      return {
        t,
        kind,
        message: word(value.message, 'message', MAX_ERROR).replace(/\p{C}/gu, ' '),
      };
  }
}
