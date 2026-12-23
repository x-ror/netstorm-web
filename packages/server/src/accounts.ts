/**
 * What the players have won, kept in SQLite. An account is a code the server makes up and tells
 * once: nothing else is known of a player, and only the hash of his code is kept, so that the file
 * lets nobody into an account.
 */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync, type StatementSync } from 'node:sqlite';
import { joined, parseProgress, type Progress } from '@netstorm/net';
import { newCode } from './codes.js';

/** Signs of an account's code, of 32 each: 80 bits, which nobody guesses. */
const CODE_LENGTH = 16;
const CODE_GROUP = 4;
/** What a small server has room for, at a few hundred bytes each. */
const MAX_ACCOUNTS = 100_000;
const MS_PER_DAY = 86_400_000;
const DAYS_PER_WEEK = 7;
const MEMORY = ':memory:';

/** The version of the tables, in the file's `user_version`; each change of them adds a step. */
const STEPS = [
  `CREATE TABLE account (
    key BLOB PRIMARY KEY,
    progress TEXT NOT NULL,
    made INTEGER NOT NULL,
    seen INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
];

const today = (): number => Math.floor(Date.now() / MS_PER_DAY);

/** The code as it was made, however it was typed. */
const keyOf = (code: string): Buffer =>
  createHash('sha256')
    .update(code.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .digest();

export class Accounts {
  private readonly db: DatabaseSync;
  private readonly found: StatementSync;
  private readonly made: StatementSync;
  private readonly kept: StatementSync;
  private readonly gone: StatementSync;
  private readonly counted: StatementSync;
  private readonly daily: ReturnType<typeof setInterval> | undefined;
  private copying = Promise.resolve();

  /** `path`: the file, made if there is none; without one they last as long as the server runs. */
  constructor(private readonly path = MEMORY) {
    this.db = new DatabaseSync(path);
    // No commit waits for the disk. What a power cut takes, the browser it came from still has.
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
    this.upgrade();
    this.found = this.db.prepare('SELECT progress FROM account WHERE key = ?');
    this.made = this.db.prepare('INSERT INTO account VALUES (?, ?, ?, ?)');
    this.kept = this.db.prepare('UPDATE account SET progress = ?, seen = ? WHERE key = ?');
    this.gone = this.db.prepare('DELETE FROM account WHERE key = ?');
    this.counted = this.db.prepare('SELECT count(*) AS count FROM account');

    if (path !== MEMORY) {
      const copy = () => (this.copying = this.copy());
      this.daily = setInterval(copy, MS_PER_DAY);
      void copy();
    }
  }

  get size(): number {
    return Number(this.counted.get()!.count);
  }

  /** A new account of this progress: its code, or null when there is no room for another. */
  open(progress: Progress): string | null {
    if (this.size >= MAX_ACCOUNTS) {
      return null;
    }

    const code = newCode(CODE_LENGTH);
    this.made.run(keyOf(code), JSON.stringify(progress), today(), today());
    return code.match(new RegExp(`.{${CODE_GROUP}}`, 'g'))!.join('-');
  }

  /** What an account has together with this progress, kept from now on; null without an account. */
  sync(code: string, progress: Progress): Progress | null {
    const key = keyOf(code);
    const row = this.found.get(key);

    if (!row) {
      return null;
    }

    const all = joined(parseProgress(JSON.parse(String(row.progress))), progress);
    this.kept.run(JSON.stringify(all), today(), key);
    return all;
  }

  /** Delete an account; false if there is none. */
  forget(code: string): boolean {
    return Number(this.gone.run(keyOf(code)).changes) > 0;
  }

  async close(): Promise<void> {
    clearInterval(this.daily);
    await this.copying;
    this.db.close();
  }

  /** Bring the tables of an older server up to date. */
  private upgrade(): void {
    const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);

    if (version > STEPS.length) {
      throw new Error(`The accounts are of a later server: version ${version}`);
    }

    for (const [i, step] of STEPS.entries()) {
      if (i >= version) {
        this.db.exec(`BEGIN; ${step}; PRAGMA user_version = ${i + 1}; COMMIT`);
      }
    }
  }

  /** A copy of the whole beside it, one for each day of the week. */
  private async copy(): Promise<void> {
    const folder = join(dirname(this.path), 'copies');

    try {
      mkdirSync(folder, { recursive: true });
      await backup(this.db, join(folder, `${today() % DAYS_PER_WEEK}.db`));
    } catch (error) {
      console.error('No copy of the accounts:', error);
    }
  }
}
