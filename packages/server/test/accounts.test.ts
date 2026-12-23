import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { AccountAnswer, AccountRequest, Progress } from '@netstorm/net';
import { Accounts } from '../src/accounts.js';
import { PATH, startServer } from '../src/server.js';

const progress = (part: Partial<Progress> = {}): Progress => ({
  done: [],
  rank: 0,
  known: [],
  sacrifices: 0,
  altarLevel: 1,
  ...part,
});
const CODE = /^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/;

function folder(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), 'netstorm-accounts-'));
  t.after(() => rmSync(path, { recursive: true }));
  return path;
}

async function serve(t: TestContext) {
  const server = await startServer({ port: 0, host: '127.0.0.1' });
  t.after(() => server.close());
  const address = `http://127.0.0.1:${server.port}`;
  const post = (body: string) => fetch(address + PATH, { method: 'POST', body });
  const ask = async (question: AccountRequest) =>
    (await (await post(JSON.stringify(question))).json()) as AccountAnswer;
  return { address, post, ask };
}

test('an account brings together what a player has won in two browsers', async (t) => {
  const { ask } = await serve(t);
  const made = await ask({ t: 'new', progress: progress({ done: ['a'], known: ['golem'] }) });
  assert.ok(made.t === 'made');
  assert.match(made.code, CODE);
  // Typed by hand, the code may come in small letters and without its dashes.
  const code = made.code.toLowerCase().replaceAll('-', ' ');
  const both = progress({ done: ['a', 'b'], known: ['golem'], altarLevel: 2 });
  assert.deepEqual(
    await ask({ t: 'sync', code, progress: progress({ done: ['b'], altarLevel: 2 }) }),
    { t: 'synced', progress: both },
  );
  assert.deepEqual(await ask({ t: 'sync', code: made.code, progress: progress() }), {
    t: 'synced',
    progress: both,
  });
  // Another's account is another's.
  const other = await ask({ t: 'new', progress: progress() });
  assert.ok(other.t === 'made' && other.code !== made.code);
  assert.deepEqual(await ask({ t: 'sync', code: other.code, progress: progress() }), {
    t: 'synced',
    progress: progress(),
  });
});

test('an account that is deleted, or never was, is unknown', async (t) => {
  const { ask } = await serve(t);
  const unknown = { t: 'refused', why: 'unknown' };
  assert.deepEqual(await ask({ t: 'forget', code: 'AAAA-AAAA-AAAA-AAAA' }), unknown);
  const made = await ask({ t: 'new', progress: progress() });
  assert.ok(made.t === 'made');
  assert.deepEqual(await ask({ t: 'forget', code: made.code }), { t: 'forgotten' });
  assert.deepEqual(await ask({ t: 'sync', code: made.code, progress: progress() }), unknown);
});

test('nonsense is refused, too much of it from one address too, and the server lives on', async (t) => {
  const { address, post, ask } = await serve(t);

  for (const body of ['', '{', 'null', '{"t":"open"}', JSON.stringify('x'.repeat(100_000))]) {
    const response = await post(body);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { t: 'refused', why: 'bad message' });
  }

  assert.equal((await fetch(address + PATH)).status, 200);
  assert.equal((await fetch(`${address}/health`, { method: 'POST' })).status, 200);
  assert.equal((await fetch(`${address}/`, { method: 'POST', body: '{}' })).status, 404);
  const answers = [];

  for (let i = 0; i < 10; i++) {
    answers.push((await ask({ t: 'new', progress: progress() })).t);
  }

  assert.deepEqual(
    answers,
    Array.from({ length: 10 }, (_, i) => (i < 8 ? 'made' : 'refused')),
  );
  const statuses = await Promise.all(
    Array.from({ length: 40 }, async () => (await post('{')).status),
  );
  assert.ok(statuses.includes(429));
});

test('one who hangs up while asking harms nobody', async (t) => {
  const { address, ask } = await serve(t);
  const asking = request(address + PATH, { method: 'POST', headers: { 'Content-Length': 100 } });
  asking.on('error', () => undefined);
  asking.write('{');
  await new Promise((resolve) => setTimeout(resolve, 50));
  asking.destroy();
  assert.equal((await ask({ t: 'new', progress: progress() })).t, 'made');
});

test('the accounts outlive the server, and their file does not tell the codes', async (t) => {
  const path = join(folder(t), 'accounts.db');
  const first = new Accounts(path);
  const code = first.open(progress({ done: ['a'] }))!;
  await first.close();
  const second = new Accounts(path);
  assert.equal(second.size, 1);
  assert.deepEqual(second.sync(code, progress()), progress({ done: ['a'] }));
  await second.close();
  const file = readFileSync(path, 'latin1');
  assert.ok(file.includes('"done":["a"]'));
  assert.ok(!file.includes(code) && !file.includes(code.replaceAll('-', '')));
  // And a copy of the day's start lies beside them.
  const copies = join(path, '..', 'copies');
  const [copy] = readdirSync(copies);
  assert.ok(copy && existsSync(join(copies, copy)));
  const third = new Accounts(join(copies, copy));
  assert.deepEqual(third.sync(code, progress()), progress({ done: ['a'] }));
  await third.close();
});

test('the accounts of a later server are left alone', async (t) => {
  const path = join(folder(t), 'accounts.db');
  const db = new DatabaseSync(path);
  db.exec('PRAGMA user_version = 99');
  db.close();
  assert.throws(() => new Accounts(path), /later server/);
});
