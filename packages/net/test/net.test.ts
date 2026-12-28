import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '@netstorm/sim';
import {
  isServerMessage,
  Lockstep,
  MAX_NAME,
  MAX_ORDERS,
  parseClientMessage,
  type ClientMessage,
  type Kit,
} from '../src/index.js';

const kit: Kit = { name: 'Ґреллін', theme: 'wind', known: ['windarcher'], altarLevel: 2, rank: 1 };
const move: Command = { t: 'movePriest', player: 1, x: 3, y: 4 };

test('every message a player may send survives the wire', () => {
  const messages: ClientMessage[] = [
    { t: 'watch', protocol: 1, name: 'Ґреллін' },
    { t: 'watch', protocol: 1, name: '' },
    { t: 'profile', theme: 'thunder', standing: '2.15' },
    { t: 'show', shown: false },
    { t: 'size', size: 4 },
    { t: 'ready', ready: true },
    { t: 'kick', seat: 2 },
    { t: 'host', seat: 3 },
    { t: 'chat', text: 'Привіт!' },
    { t: 'countdown', start: true },
    { t: 'say', text: 'Гайда!' },
    { t: 'say', text: 'Союзникам', targets: [1, 3] },
    { t: 'invite', to: 42 },
    { t: 'spectate', protocol: 1, rules: 112, room: 'ABC234', name: 'Глядач' },
    { t: 'watchable', watchable: false },
    { t: 'dismiss', spectator: 3 },
    { t: 'role', spectator: true },
    { t: 'role', spectator: false, kit },
    { t: 'rematch', protocol: 1, rules: 112, kit, from: 'ABC234', settings: { seed: 9 } },
    { t: 'open', protocol: 1, rules: 112, kit, settings: { mapSize: 5, spells: 'none' } },
    { t: 'join', protocol: 1, rules: 112, kit, room: 'ABC234' },
    { t: 'kit', kit },
    { t: 'sit', seat: 8 },
    { t: 'settings', settings: { seed: 7 } },
    { t: 'begin' },
    { t: 'rejoin', protocol: 1, rules: 112, room: 'ABC234', key: 'a-b-c', tick: 0 },
    { t: 'leave' },
    { t: 'orders', commands: [move] },
    { t: 'at', tick: 50, hash: 0xffffffff },
    { t: 'at', tick: 55, hash: null },
  ];

  for (const message of messages) {
    assert.deepEqual(parseClientMessage(JSON.parse(JSON.stringify(message))), message);
  }
});

test('what is not a message is refused', () => {
  const bad: unknown[] = [
    null,
    [],
    'begin',
    { t: 'turn', tick: 1, commands: [] },
    { t: 'begin', extra: 1 },
    { t: 'rejoin', protocol: 1, rules: 112, room: 'ABC234', key: 'x'.repeat(65), tick: 0 },
    { t: 'watch', protocol: 1, name: 'x'.repeat(MAX_NAME + 1) },
    { t: 'watch', protocol: 1 },
    { t: 'profile', theme: 'sun', standing: '1.1' },
    { t: 'profile', theme: 'wind', standing: 'x'.repeat(13) },
    { t: 'show', shown: 1 },
    { t: 'size', size: 1 },
    { t: 'size', size: 9 },
    { t: 'ready', ready: 'yes' },
    { t: 'kick', seat: 0 },
    { t: 'host', seat: 9 },
    { t: 'chat', text: 'x'.repeat(201) },
    { t: 'countdown', start: 'yes' },
    { t: 'say', text: 'x'.repeat(201) },
    { t: 'say', text: 'ok', targets: [0] },
    { t: 'say', text: 'ok', targets: [9] },
    { t: 'invite', to: 0 },
    { t: 'watchable', watchable: 'yes' },
    { t: 'dismiss', spectator: 0 },
    { t: 'role', spectator: 'yes' },
    { t: 'spectate', protocol: 1, rules: 112, room: 'ABC234', name: 'x'.repeat(MAX_NAME + 1) },
    { t: 'rematch', protocol: 1, rules: 112, kit, from: 'x'.repeat(33), settings: {} },
    { t: 'sit', seat: 0 },
    { t: 'sit', seat: 9 },
    { t: 'at', tick: -1, hash: null },
    { t: 'at', tick: 1.5, hash: null },
    { t: 'orders', commands: [{ t: 'win', player: 1 }] },
    { t: 'orders', commands: Array(MAX_ORDERS + 1).fill(move) },
    { t: 'kit', kit: { ...kit, theme: 'sun' } },
    { t: 'kit', kit: { ...kit, altarLevel: 9 } },
    { t: 'kit', kit: { ...kit, rank: -1 } },
    { t: 'kit', kit: { ...kit, name: 'x'.repeat(MAX_NAME + 1) } },
    { t: 'kit', kit: { ...kit, known: Array(65).fill('a') } },
    { t: 'settings', settings: { a: { b: 1 } } },
    { t: 'settings', settings: Object.fromEntries([...Array(33).keys()].map((i) => [`k${i}`, i])) },
  ];

  for (const message of bad) {
    assert.throws(() => parseClientMessage(message), TypeError, JSON.stringify(message));
  }
});

test('a name keeps its letters and loses its control characters', () => {
  const message = parseClientMessage({ t: 'kit', kit: { ...kit, name: ' Марк\u0000із\n\u202e ' } });
  assert.equal(message.t === 'kit' && message.kit.name, 'Маркіз');
  // A page opened before there were Ranks says nothing of one.
  const { rank: _, ...before } = kit;
  const old = parseClientMessage({ t: 'kit', kit: before });
  assert.equal(old.t === 'kit' && old.kit.rank, 0);
});

test("a server's message is known by its type", () => {
  assert.ok(isServerMessage({ t: 'hall', rooms: [], people: [], online: 0 }));
  assert.ok(
    isServerMessage({ t: 'chat', scope: 'battle', from: 1, name: 'A', text: 'hi', allies: true }),
  );
  assert.ok(isServerMessage({ t: 'history', scope: 'hall', lines: [] }));
  assert.ok(isServerMessage({ t: 'free', people: [] }));
  assert.ok(isServerMessage({ t: 'unlisted' }));
  assert.ok(
    isServerMessage({
      t: 'invited',
      room: 'ABC234',
      from: 'A',
      rules: 1,
      players: 1,
      seats: 8,
      settings: {},
    }),
  );
  assert.ok(isServerMessage({ t: 'watching', room: 'ABC234', seats: [], settings: {} }));
  assert.ok(isServerMessage({ t: 'turn', tick: 1, commands: [] }));
  assert.ok(!isServerMessage({ t: 'orders', commands: [] }));
  assert.ok(!isServerMessage(null));
});

test('turns are played in order, each once, and none before it has come', () => {
  const lockstep = new Lockstep(0);
  assert.equal(lockstep.take(), null);
  lockstep.receive(1, []);
  lockstep.receive(2, [move]);
  assert.equal(lockstep.backlog, 2);
  assert.deepEqual(lockstep.take(), []);
  assert.deepEqual(lockstep.take(), [move]);
  assert.equal(lockstep.take(), null);
  lockstep.receive(3, []);
  assert.deepEqual(lockstep.take(), []);
});

test('the turns missed come at once, the empty ones left out', () => {
  const lockstep = new Lockstep(4);
  lockstep.receiveAll(4, 7, [[6, [move]]]);
  assert.deepEqual([lockstep.latest, lockstep.backlog], [7, 3]);
  assert.deepEqual([lockstep.take(), lockstep.take(), lockstep.take()], [[], [move], []]);
  assert.throws(() => lockstep.receiveAll(6, 8, []), /Turn 7 came instead of 8/);
});

test('a lost or repeated turn is an error, not a different battle', () => {
  const lockstep = new Lockstep(0);
  lockstep.receive(1, []);
  assert.throws(() => lockstep.receive(1, []), /Turn 1 came instead of 2/);
  assert.throws(() => lockstep.receive(3, []), /Turn 3 came instead of 2/);
});

test('the battle hurries when behind and eases off with nothing in hand', () => {
  const lockstep = new Lockstep(0);
  const paces = [lockstep.pace];

  for (let tick = 1; tick <= 1000; tick++) {
    lockstep.receive(tick, []);
    paces.push(lockstep.pace);
  }

  assert.equal(paces[0], 0.9);
  assert.equal(paces[1], 1);
  assert.ok(Math.abs(paces[11]! - 2) < 1e-9);
  assert.equal(paces.at(-1), 50);
});
