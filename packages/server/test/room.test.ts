import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClientMessage, type ClientMessage, type ServerMessage } from '@netstorm/net';
import { TPS, type Command } from '@netstorm/sim';
import { MAX_LAG, PATIENCE_MS, Room } from '../src/room.js';
import { Hand, kitOf } from './battle.js';

const TURN_MS = 1000 / TPS;
const move = (player: number, x = 3): Command => ({ t: 'movePriest', player, x, y: 4 });

/** A room whose messages are kept by who they were for. */
function quiet(size = 2) {
  const said = new Map<number, ServerMessage[]>();
  const room = new Room('ABC234', { seed: 7 }, { size }, (player, message) => {
    said.set(player, [...(said.get(player) ?? []), message]);
  });
  const told = (player: number, t: ServerMessage['t']) =>
    (said.get(player) ?? []).filter((message) => message.t === t);
  return { room, told, last: (player: number) => said.get(player)?.at(-1) };
}

function begun() {
  const made = quiet();
  made.room.enter(kitOf('One', 'wind'));
  made.room.enter(kitOf('Two', 'rain'));
  made.room.begin(1, 0);
  return made;
}

/** A room and two players with the computer's hands, on a clock of the test's own. */
function fought(seed: number) {
  const hands = new Map<number, Hand>();
  const room = new Room('ABC234', { seed }, { size: 2 }, (player, message) => {
    // Through JSON, as on the wire.
    hands.get(player)?.hear(JSON.parse(JSON.stringify(message)));
  });
  const hear = (id: number, raw: ClientMessage) => {
    const message = parseClientMessage(JSON.parse(JSON.stringify(raw)));

    if (message.t === 'orders') {
      room.order(id, message.commands);
    } else if (message.t === 'at') {
      room.report(id, message.tick, message.hash);
    }
  };

  for (const theme of ['wind', 'thunder'] as const) {
    room.enter(kitOf(theme, theme), (id) => hands.set(id, new Hand((said) => hear(id, said))));
  }

  room.begin(1, 0);
  return { room, one: hands.get(1)!, two: hands.get(2)! };
}

test('two players see the same battle, whatever each of them does in it', () => {
  const { room, one, two } = fought(7);
  const minutes = 4;

  for (let now = 0; now <= minutes * 60 * 1000; now += TURN_MS) {
    room.advance(now);
  }

  assert.equal(one.world!.tick, minutes * 60 * TPS);
  assert.equal(two.world!.tick, one.world!.tick);
  assert.equal(two.world!.hash(), one.world!.hash());
  assert.ok(!one.heard.some(({ t }) => t === 'split'));
  // Both had their hands in it.
  const givers = new Set(one.played.map(({ player }) => player));
  assert.deepEqual([...givers].sort(), [1, 2]);
  assert.ok(one.played.length > 40, `${one.played.length} commands`);
  assert.deepEqual(two.played, one.played);
});

test('battles that part are stopped at the next hash', () => {
  const { room, one, two } = fought(8);
  two.astray = true;

  for (let now = 0; now <= 20_000; now += TURN_MS) {
    room.advance(now);
  }

  assert.deepEqual(one.heard.at(-1), { t: 'split', tick: 50 });
  assert.deepEqual(two.heard.at(-1), { t: 'split', tick: 50 });
  assert.equal(one.world!.tick, 50);
});

test('games that do not begin the same are told before the first turn', () => {
  const { room, last, told } = begun();
  room.report(1, 0, 11);
  room.report(2, 0, 12);
  room.advance(1000);
  assert.deepEqual(last(1), { t: 'split', tick: 0 });
  assert.equal(told(1, 'turn').length, 0);
});

test('players take the seats in turn and the room tells everyone', () => {
  const { room, last } = quiet();
  assert.equal(room.enter(kitOf('One', 'wind')), 1);
  room.begin(1, 0);
  assert.ok(!room.begun, 'not alone');
  assert.equal(room.enter(kitOf('Two', 'rain')), 2);
  assert.ok(room.full);
  assert.deepEqual(last(1), {
    t: 'room',
    room: 'ABC234',
    you: 1,
    host: 1,
    seats: [
      { ...kitOf('One', 'wind'), id: 1 },
      { ...kitOf('Two', 'rain'), id: 2 },
    ],
    settings: { seed: 7 },
  });
  assert.equal((last(2) as { you: number }).you, 2);
});

test("the options and the start are the host's, a Fury is each player's own", () => {
  const { room, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.choose(2, { seed: 9 });
  room.begin(2, 0);
  assert.ok(!room.begun);
  room.change(2, kitOf('Two', 'thunder'));
  room.choose(1, { seed: 8 });
  room.begin(1, 0);
  const start = last(2) as Extract<ServerMessage, { t: 'start' }>;
  assert.equal(start.t, 'start');
  assert.deepEqual(start.settings, { seed: 8 });
  assert.equal(start.seats[1]!.theme, 'thunder');
  // And nothing of it changes under way.
  room.change(2, kitOf('Two', 'rain'));
  room.choose(1, { seed: 1 });
  assert.equal(last(2), start);
});

test('when the host leaves before the battle, the other is the host and his seat is free', () => {
  const { room, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.leave(1);
  assert.equal((last(2) as { host: number }).host, 2);
  assert.equal(room.enter(kitOf('Three', 'wind')), 1);
  assert.equal((last(1) as { host: number }).host, 2);
  room.begin(2, 0);
  assert.ok(room.begun);
});

test('a turn goes out each tenth of a second, with the commands that came before it', () => {
  const { room, told } = begun();
  room.order(1, [move(1)]);
  room.advance(TURN_MS - 1);
  assert.equal(told(1, 'turn').length, 0);
  room.advance(TURN_MS);
  room.advance(TURN_MS * 2);
  assert.deepEqual(told(1, 'turn'), [
    { t: 'turn', tick: 1, commands: [move(1)] },
    { t: 'turn', tick: 2, commands: [] },
  ]);
  assert.deepEqual(told(2, 'turn'), told(1, 'turn'));
});

test('nobody gives commands for another, nor more than his share', () => {
  const { room, told } = begun();
  room.order(2, [move(1)]);
  room.order(3, [move(1)]);
  room.order(1, Array(50).fill(move(1)));
  room.advance(TURN_MS);
  const [turn] = told(1, 'turn') as Extract<ServerMessage, { t: 'turn' }>[];
  assert.deepEqual(turn!.commands[0], move(2));
  assert.equal(turn!.commands.length, 33);
});

test('the battle waits for the one who is behind and goes on when he is not', () => {
  const { room, told, last } = begun();
  let now = 0;
  const run = (turns: number) => {
    for (let i = 0; i < turns; i++) {
      room.advance((now += TURN_MS));
      room.report(1, room.tick, null);
    }
  };
  run(100);
  assert.equal(room.tick, MAX_LAG);
  assert.deepEqual(told(1, 'waiting'), [{ t: 'waiting', players: [2] }]);
  room.report(2, MAX_LAG, null);
  run(1);
  assert.deepEqual(told(1, 'waiting').at(-1), { t: 'waiting', players: [] });
  // The time it stood still does not come back as a rush of turns.
  run(5);
  assert.ok(room.tick <= MAX_LAG + 6);
  assert.equal(last(1)!.t, 'turn');
});

test('after a minute the battle goes on without him', () => {
  const { room, told } = begun();

  for (let now = TURN_MS; now <= PATIENCE_MS + 10_000; now += TURN_MS) {
    room.advance(now);
    room.report(1, room.tick, null);
  }

  assert.deepEqual(told(1, 'left'), [{ t: 'left', player: 2 }]);
  assert.deepEqual(told(2, 'refused'), [{ t: 'refused', why: 'late' }]);
  assert.equal(told(1, 'refused').length, 0);
  assert.ok(room.tick > MAX_LAG + 50);
  assert.ok(!room.empty);
});

test('one who leaves in battle is told of, and the other plays on', () => {
  const { room, told, last } = begun();
  room.advance(TURN_MS);
  room.report(1, 1, 5);
  room.leave(2);
  assert.deepEqual(last(1), { t: 'left', player: 2 });
  room.advance(TURN_MS * 2);
  assert.equal(told(1, 'turn').length, 2);
  room.leave(1);
  assert.ok(room.empty);
});

test('a player cannot be ahead of the turns he was sent', () => {
  const { room, told } = begun();
  room.report(2, 1_000_000, 1);

  for (let now = 0; now < 10_000; now += TURN_MS) {
    room.advance(now);
    room.report(1, room.tick, null);
  }

  assert.equal(room.tick, MAX_LAG);
  assert.equal(told(1, 'split').length, 0);
});
