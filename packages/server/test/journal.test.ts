import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { Journal } from '../src/journal.js';

const DAY = 86_400_000;

function file(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), 'journal-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, 'stats.db');
}

const rows = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const found = db.prepare('SELECT kind, session, ip, name, data FROM event').all();
  db.close();
  return found.map((row) => ({ ...row }));
};

test('after 30 days only what happened is left, and after a year nothing', (t) => {
  const path = file(t);
  let time = DAY;
  const journal = new Journal({ file: path, now: () => time });
  t.after(() => journal.close());
  journal.write('join', { session: 's', ip: '203.0.113.7' }, { name: 'Ann', theme: 'rain' });

  time += 29 * DAY;
  journal.prune();
  assert.equal(rows(path)[0]!.ip, '203.0.113.7');

  time += 2 * DAY;
  journal.prune();
  assert.deepEqual(rows(path), [
    { kind: 'join', session: null, ip: null, name: null, data: '{"theme":"rain"}' },
  ]);
  const files = [path, `${path}-wal`].filter((name) => existsSync(name));
  const onDisk = Buffer.concat(files.map((name) => readFileSync(name))).toString('latin1');
  assert.ok(!onDisk.includes('203.0.113.7') && !onDisk.includes('Ann'));

  time += 365 * DAY;
  journal.prune();
  assert.deepEqual(rows(path), []);
});

test('one address cannot fill the journal', (t) => {
  const path = file(t);
  const journal = new Journal({ file: path });
  t.after(() => journal.close());

  for (let i = 0; i < 1000; i++) {
    journal.write('connect', { ip: '203.0.113.7' });
  }

  const flood = rows(path).length;
  assert.ok(flood >= 120 && flood < 130, `${flood}`);
  journal.write('connect', { ip: '203.0.113.8' });
  assert.equal(rows(path).length, flood + 1);
});

test('a journal or a database of countries that cannot be had stops nothing', (t) => {
  t.mock.method(console, 'error', () => {});
  const journal = new Journal({ file: '/nowhere/stats.db', geoip: '/nowhere/country.mmdb' });
  journal.write('connect', { ip: '203.0.113.7' });
  assert.equal(journal.country('203.0.113.7'), null);
  journal.close();
});

test('an event of nobody keeps the country and no address', (t) => {
  const path = file(t);
  const journal = new Journal({ file: path });
  t.after(() => journal.close());
  t.mock.method(journal, 'country', () => 'UA');
  journal.writeUnnamed('account', '203.0.113.7', { action: 'new' });
  const db = new DatabaseSync(path, { readOnly: true });
  const found = db.prepare('SELECT ip, country, data FROM event').all();
  db.close();
  assert.deepEqual(
    found.map((row) => ({ ...row })),
    [{ ip: null, country: 'UA', data: '{"action":"new"}' }],
  );
});
