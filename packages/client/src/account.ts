/**
 * The player's account on the server of battles: his progress, kept there beside this browser's own,
 * so that he finds it in another. It is known by a code alone (accounts.ts of the server). The
 * browser's own progress is what the game goes by, with a server or without.
 */
import {
  joined,
  parseAccountAnswer,
  type AccountAnswer,
  type AccountRequest,
  type Progress,
} from '@netstorm/net';
import { doneMissions, keepDone } from './campaign.js';
import { codeOf } from './net.js';
import { keepProfile, loadProfile } from './profile.js';

const CODE_KEY = 'netstorm.account';
const PATIENCE_MS = 10_000;
/** A code is told, and shown, in groups of four signs. */
const GROUPS = /.{4}(?=.)/g;
const NOTHING: Progress = { done: [], rank: 0, known: [], sacrifices: 0, altarLevel: 1 };

/** What came of asking the server: done, or why not. `offline`: it did not answer. */
export type Outcome = 'done' | 'offline' | 'busy' | 'unknown';

/** The code of the account this browser is signed in to, or nothing. */
export function loadCode(): string {
  try {
    return localStorage.getItem(CODE_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveCode(code: string): void {
  try {
    if (code) {
      localStorage.setItem(CODE_KEY, code);
    } else {
      localStorage.removeItem(CODE_KEY);
    }
  } catch {
    // Then the account is this page's alone, and its code is on the screen.
  }
}

/** What the player has won in this browser. */
export function progressHere(): Progress {
  return { ...NOTHING, done: [...doneMissions()].sort(), ...loadProfile() };
}

function keepHere({ done, known, altarLevel, sacrifices }: Progress): void {
  keepDone(done);
  keepProfile({ known, altarLevel, sacrifices });
}

/** Ask the server of battles, which hears of accounts at the same address; null: no answer. */
async function ask(server: string, request: AccountRequest): Promise<AccountAnswer | null> {
  try {
    const response = await fetch(server.replace(/^ws/, 'http'), {
      method: 'POST',
      body: JSON.stringify(request),
      // The page may be closed right after a victory.
      keepalive: true,
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    return parseAccountAnswer(await response.json());
  } catch {
    return null;
  }
}

function outcomeOf(answer: AccountAnswer | null): Outcome {
  if (!answer) {
    return 'offline';
  }

  if (answer.t !== 'refused') {
    return 'done';
  }

  return answer.why === 'unknown' ? 'unknown' : 'busy';
}

/** Make an account of what was won here. */
export async function createAccount(server: string): Promise<Outcome> {
  const answer = await ask(server, { t: 'new', progress: progressHere() });

  if (answer?.t === 'made') {
    saveCode(answer.code);
  }

  return outcomeOf(answer);
}

/** Bring the account and this browser to the same progress, the whole of both; with a code typed in,
 * sign in by it. */
export async function syncAccount(server: string, typed = loadCode()): Promise<Outcome> {
  const code = codeOf(typed);
  const answer = await ask(server, { t: 'sync', code, progress: progressHere() });

  if (answer?.t === 'synced') {
    // A battle may have been won while the server was asked.
    keepHere(joined(answer.progress, progressHere()));
    saveCode(code.replace(GROUPS, '$&-'));
  }

  return outcomeOf(answer);
}

/** Sign out: once all of it is on the server, the browser is a new player's. An account that is no
 * more leaves the progress here. */
export async function leaveAccount(server: string): Promise<Outcome> {
  const outcome = await syncAccount(server);

  if (outcome === 'done') {
    keepHere(NOTHING);
  }

  if (outcome === 'done' || outcome === 'unknown') {
    saveCode('');
    return 'done';
  }

  return outcome;
}

/** Delete the account from the server; the progress stays here. */
export async function deleteAccount(server: string): Promise<Outcome> {
  const outcome = outcomeOf(await ask(server, { t: 'forget', code: loadCode() }));

  if (outcome === 'done' || outcome === 'unknown') {
    saveCode('');
    return 'done';
  }

  return outcome;
}
