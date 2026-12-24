import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import {
  joined,
  parseAccountRequest,
  type AccountAnswer,
  type AccountRequest,
  type Progress,
} from '@netstorm/net';
import { GIFT_RANK, loadDefs, type Player } from '@netstorm/sim';
import {
  createAccount,
  deleteAccount,
  leaveAccount,
  loadCode,
  progressHere,
  syncAccount,
} from '../src/game/account.js';
import { markDone } from '../src/game/campaign.js';
import { codeOf } from '../src/match/net.js';
import { keepProfile, loadProfile, saveProfile, standingOf } from '../src/game/profile.js';

const units = JSON.parse(
  readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8'),
) as { id: string }[];
const defs = loadDefs(units);
const SERVER = 'wss://battles.example/net';
const CODE = 'ABCD-EFGH-JKLM-NPQR';
const NOTHING: Progress = { done: [], rank: 0, known: [], sacrifices: 0, altarLevel: 1 };

/** A player as a Sacrifice leaves him, with these units known. */
const knowing = (...tech: string[]) =>
  ({ tech: new Set(tech), altarLevel: 1 }) as unknown as Player;

/** A server of one account, and what it was asked. */
let account: Progress | null;
let asked: AccountRequest[];
let reply: (request: AccountRequest) => AccountAnswer | Promise<AccountAnswer>;

/** Another browser: nothing is kept in it. */
function newBrowser(): void {
  const kept = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  });
}

beforeEach(() => {
  newBrowser();
  account = null;
  asked = [];
  reply = (request) => {
    if (request.t === 'new') {
      account = request.progress;
      return { t: 'made', code: CODE, progress: account };
    }

    if (!account || codeOf(request.code) !== codeOf(CODE)) {
      return { t: 'refused', why: 'unknown' };
    }

    if (request.t === 'forget') {
      account = null;
      return { t: 'forgotten' };
    }

    account = joined(account, request.progress);
    return { t: 'synced', progress: account };
  };
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://battles.example/net');
    const request = parseAccountRequest(JSON.parse(String(init?.body)));
    asked.push(request);
    return Response.json(await reply(request));
  };
});

test('what was won before the account goes with the player to another browser and back', async () => {
  markDone('WarBegins');
  keepProfile({ rank: 0, known: ['golem'], altarLevel: 2, sacrifices: 3 });
  assert.equal(await createAccount(SERVER), 'done');
  assert.equal(loadCode(), CODE);
  const here = globalThis.localStorage;
  newBrowser();
  markDone('noose');
  // Typed by hand: in small letters, a Cyrillic one among them, with other dashes.
  assert.equal(await syncAccount(SERVER, ' аbcd–efgh jklm-npqr '), 'done');
  const both: Progress = {
    done: ['noose', 'warbegins'],
    rank: 0,
    known: ['golem'],
    sacrifices: 3,
    altarLevel: 2,
  };
  assert.deepEqual(progressHere(), both);
  assert.equal(loadCode(), CODE);
  Object.assign(globalThis, { localStorage: here });
  assert.equal(await syncAccount(SERVER), 'done');
  assert.deepEqual(progressHere(), both);
});

test('the gift of a Sacrifice costs the Altar its Level in the account too', async () => {
  keepProfile({ rank: 1, known: [], altarLevel: 3, sacrifices: 2 });
  await createAccount(SERVER);
  saveProfile(knowing('sunwalker', 'windaviary'), 'windaviary');
  assert.equal(await syncAccount(SERVER), 'done');
  const spent = { rank: 1, known: ['windaviary'], altarLevel: 1, sacrifices: 3 };
  assert.deepEqual(loadProfile(), spent);
  assert.deepEqual(account, { ...NOTHING, ...spent });
});

test('a new Rank takes the Knowledge of the one before, in the account and other browsers too', async () => {
  keepProfile({ rank: 0, known: ['windaviary', 'bulf'], altarLevel: 1, sacrifices: 40 });
  await createAccount(SERVER);
  const other = globalThis.localStorage;
  newBrowser();
  await syncAccount(SERVER, CODE);
  saveProfile(knowing('sunwalker', 'suncannon'), GIFT_RANK);
  const anew = { rank: 1, known: [], altarLevel: 1, sacrifices: 41 };
  assert.deepEqual(loadProfile(), anew);
  await syncAccount(SERVER);
  Object.assign(globalThis, { localStorage: other });
  await syncAccount(SERVER);
  assert.deepEqual(loadProfile(), anew);
});

test('a player’s Rank and Level are told as the original does: 1.43', () => {
  // Those with a bit in the original's core data, which are the units the Furies grant.
  const all = units.filter((unit) => 'techBit' in unit);
  assert.equal(standingOf(defs, { rank: 0, known: [], altarLevel: 1 }), '1.1');
  assert.equal(standingOf(defs, { rank: 0, known: ['windaviary'], altarLevel: 2 }), '1.5');
  assert.equal(
    standingOf(defs, { rank: 1, known: all.map(({ id }) => id.toLowerCase()), altarLevel: 1 }),
    '2.43',
  );
});

test('without the server, or without the account, the progress here stays as it is', async () => {
  markDone('noose');
  assert.equal(await syncAccount(SERVER, CODE), 'unknown');
  assert.equal(loadCode(), '');
  assert.equal(await createAccount(SERVER), 'done');

  for (const [answer, outcome] of [
    [() => Promise.reject(new TypeError('no network')), 'offline'],
    [() => 'protocol 4, build none' as unknown as AccountAnswer, 'offline'],
    [() => ({ t: 'refused', why: 'busy' }) as const, 'busy'],
  ] as const) {
    reply = answer;
    assert.equal(await syncAccount(SERVER), outcome);
    assert.equal(await leaveAccount(SERVER), outcome);
    assert.equal(await deleteAccount(SERVER), outcome);
    assert.equal(loadCode(), CODE);
    assert.deepEqual(progressHere().done, ['noose']);
  }
});

test('what is won while the server is asked is not lost', async () => {
  await createAccount(SERVER);
  const answer = reply;
  reply = (request) => {
    const told = answer(request);
    markDone('noose');
    return told;
  };
  assert.equal(await syncAccount(SERVER), 'done');
  assert.deepEqual(progressHere().done, ['noose']);
});

test('signed out, the browser is a new player’s and the account has it all', async () => {
  await createAccount(SERVER);
  markDone('noose');
  keepProfile({ rank: 0, known: ['golem'], altarLevel: 3, sacrifices: 2 });
  assert.equal(await leaveAccount(SERVER), 'done');
  assert.equal(loadCode(), '');
  assert.deepEqual(progressHere(), NOTHING);
  assert.deepEqual(account, {
    done: ['noose'],
    rank: 0,
    known: ['golem'],
    sacrifices: 2,
    altarLevel: 3,
  });
});

test('a deleted account leaves the progress in the browser, in this one and in others', async () => {
  markDone('noose');
  await createAccount(SERVER);
  const here = globalThis.localStorage;
  newBrowser();
  await syncAccount(SERVER, CODE);
  assert.equal(await deleteAccount(SERVER), 'done');
  assert.equal(account, null);
  assert.equal(loadCode(), '');
  assert.deepEqual(progressHere().done, ['noose']);
  // The other browser hears of it, and keeps the code until its player signs out.
  Object.assign(globalThis, { localStorage: here });
  assert.equal(await syncAccount(SERVER), 'unknown');
  assert.equal(loadCode(), CODE);
  assert.equal(await leaveAccount(SERVER), 'done');
  assert.equal(loadCode(), '');
  assert.deepEqual(progressHere().done, ['noose']);
  assert.deepEqual(loadProfile(), { rank: 0, known: [], altarLevel: 1, sacrifices: 0 });
});
