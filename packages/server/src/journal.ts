/**
 * Who comes to the server and what is done there, kept in SQLite beside the accounts but apart from
 * them. An address is kept for 30 days, with all that can tell one player from another; after that
 * only the country and what happened remain. Nothing here ever stops a battle: what cannot be
 * written is left out.
 */
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Reader, type CountryResponse } from 'mmdb-lib';
import { Meters } from './allowance.js';

const MS_PER_DAY = 86_400_000;
/** Days an address is kept, and those an event is. */
export const DAYS_OF_ADDRESSES = 30;
const DAYS_OF_EVENTS = 365;
/** More than a small server sees in a year, and no more than its disk can bear. */
const MAX_EVENTS = 1_000_000;
/** Events one address may add at once, and in a second: who connects in a loop fills no disk. */
const PER_ADDRESS = { burst: 120, rate: 1 };

export interface Who {
  /** One connection, by a number of its own. */
  session?: string;
  ip?: string;
}

/** What is told of an event besides; `name` is the player's own word, forgotten with the address. */
export type Details = Record<string, unknown> & { name?: string };

export interface JournalOptions {
  /** The file of the database; without one nothing is written. */
  file?: string;
  /** A database of countries by address (.mmdb); without one the country is not known. */
  geoip?: string;
  /** The time, for tests. */
  now?: () => number;
}

export class Journal {
  private db: DatabaseSync | null = null;
  private added: StatementSync | null = null;
  private places: Reader<CountryResponse> | null = null;
  private readonly allowed = new Meters(PER_ADDRESS);
  private readonly now: () => number;
  private daily: ReturnType<typeof setInterval> | undefined;

  constructor({ file, geoip, now = Date.now }: JournalOptions) {
    this.now = now;

    if (geoip) {
      this.attempt('No countries', () => {
        this.places = new Reader<CountryResponse>(readFileSync(geoip));
      });
    }

    if (file) {
      this.attempt('No journal', () => this.open(file));
    }
  }

  /** The country of an address, by its two letters. */
  country(ip: string): string | null {
    return (isIP(ip) && this.places?.get(ip)?.country?.iso_code) || null;
  }

  /** `room`: the code of the room it happened in. */
  write(kind: string, who: Who, details: Details = {}, room: string | null = null): void {
    const { ip } = who;

    if (ip && !this.allowed.take(ip)) {
      return;
    }

    this.add(kind, who, ip ? this.country(ip) : null, details, room);
  }

  /** An event of nobody in particular, of which only the country is to be kept. */
  writeUnnamed(kind: string, ip: string, details: Details): void {
    this.add(kind, {}, this.country(ip), details, null);
  }

  /** Forget what has been kept long enough. */
  prune(): void {
    this.attempt('The journal is not pruned', () => {
      if (!this.db) {
        return;
      }

      const before = (days: number): number => this.now() - days * MS_PER_DAY;
      const wiped = this.db
        .prepare(
          'UPDATE event SET ip = NULL, session = NULL, name = NULL WHERE at < ? AND (ip IS NOT NULL OR session IS NOT NULL OR name IS NOT NULL)',
        )
        .run(before(DAYS_OF_ADDRESSES)).changes;
      const old = this.db
        .prepare('DELETE FROM event WHERE at < ?')
        .run(before(DAYS_OF_EVENTS)).changes;
      const extra = this.db
        .prepare('DELETE FROM event WHERE rowid <= (SELECT max(rowid) FROM event) - ?')
        .run(MAX_EVENTS).changes;

      if (wiped || old || extra) {
        // Move the erasures out of the WAL file so forgotten addresses do not linger there.
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      }
    });
  }

  close(): void {
    clearInterval(this.daily);
    this.db?.close();
    this.db = null;
    this.added = null;
  }

  private add(
    kind: string,
    { session, ip }: Who,
    country: string | null,
    { name, ...rest }: Details,
    room: string | null,
  ): void {
    this.attempt('Not written to the journal', () => {
      this.added?.run(
        this.now(),
        kind,
        session ?? null,
        ip ?? null,
        country,
        room,
        name ?? null,
        JSON.stringify(rest),
      );
    });
  }

  private open(file: string): void {
    const db = new DatabaseSync(file);
    // What is deleted is to be gone from the file too.
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS event (
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        session TEXT,
        ip TEXT,
        country TEXT,
        room TEXT,
        name TEXT,
        data TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS event_at ON event (at)`);
    this.db = db;
    this.added = db.prepare('INSERT INTO event VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    this.daily = setInterval(() => this.prune(), MS_PER_DAY);
    this.prune();
  }

  private attempt(failure: string, deed: () => void): void {
    try {
      deed();
    } catch (error) {
      console.error(`${failure}:`, error);
    }
  }
}
