import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseClientMessage,
  type ClientMessage,
  type Kit,
  type ServerMessage,
} from '@netstorm/net';
import { TPS, type Command } from '@netstorm/sim';
import {
  AWAY_MS,
  DESERTED_MS,
  MAX_LAG,
  MAX_SPECTATORS,
  PATIENCE_MS,
  REMIND_MS,
  Room,
} from '../src/room.js';
import { Hand, kitOf } from './battle.js';

const TURN_MS = 1000 / TPS;
const move = (player: number, x = 3): Command => ({ t: 'movePriest', player, x, y: 4 });

/** A room whose messages are kept by who they were for. */
function quiet(size?: number) {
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

/** A room and players with the computer's hands, on a clock of the test's own. */
function fought(seed: number, themes: readonly Kit['theme'][] = ['wind', 'thunder']) {
  const hands = new Map<number, Hand>();
  const room = new Room('ABC234', { seed }, {}, (player, message) => {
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

  for (const theme of themes) {
    room.enter(kitOf(theme, theme), (id) => hands.set(id, new Hand((said) => hear(id, said))));
  }

  room.begin(1, 0);
  return { room, one: hands.get(1)!, two: hands.get(2)!, hands: [...hands.values()] };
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

test('eight players see the same battle, and those who stay fight on when some have left', () => {
  const themes = ['wind', 'rain', 'thunder', 'wind', 'rain', 'thunder', 'wind', 'rain'] as const;
  const { room, hands } = fought(9, themes);
  let now = 0;
  const until = (seconds: number) => {
    for (; now <= seconds * 1000; now += TURN_MS) {
      room.advance(now);
    }
  };
  until(60);
  assert.deepEqual([...new Set(hands[0]!.played.map(({ player }) => player))].length, 8);
  room.leave(3);
  room.leave(1);
  until(100);
  const staying = hands.filter((_, i) => i !== 0 && i !== 2);
  const [first] = staying;
  assert.equal(first!.world!.tick, room.tick);
  assert.ok(staying.every(({ world }) => world!.hash() === first!.world!.hash()));
  assert.ok(!first!.heard.some(({ t }) => t === 'split' || t === 'waiting'));
  assert.deepEqual(
    first!.heard.filter(({ t }) => t === 'left'),
    [
      { t: 'left', player: 3 },
      { t: 'left', player: 1 },
    ],
  );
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
  const { room, last } = quiet(2);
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
    shown: false,
    size: 2,
    ready: [],
    watchable: true,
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

test('a room is offered to everybody only at the word of its host, while there is a seat in it', () => {
  const { room, last } = quiet(3);
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  assert.equal(room.offer, null);
  room.show(2, true);
  assert.equal(room.offer, null);
  room.show(1, true);
  const host = { ...kitOf('One', 'wind'), id: 1 };
  assert.deepEqual(room.offer, {
    room: 'ABC234',
    host,
    players: 2,
    seats: 3,
    settings: { seed: 7 },
    watchable: true,
  });
  assert.equal((last(2) as { shown: boolean }).shown, true);
  const third = room.enter(kitOf('Three', 'wind'));
  assert.equal(room.offer, null);
  room.leave(third);
  // Whoever is the host after him finds it as it was, and may take it out.
  room.leave(1);
  assert.deepEqual(room.offer, {
    room: 'ABC234',
    host: { ...kitOf('Two', 'rain'), id: 2 },
    players: 1,
    seats: 3,
    settings: { seed: 7 },
    watchable: true,
  });
  room.show(2, false);
  assert.equal(room.offer, null);
  room.show(2, true);
  room.enter(kitOf('Four', 'wind'));
  room.begin(2, 0);
  assert.equal(room.offer, null);
});

test('host controls size, kick and host transfer; guests ready resets on changes', () => {
  const { room, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.enter(kitOf('Three', 'thunder'));

  // Guests cannot change room size, kick, or transfer host.
  room.setSize(2, 4);
  assert.equal((last(1) as { size: number }).size, 8);
  assert.equal(room.kick(2, 3), null);
  assert.equal(room.transferHost(2, 3), false);

  // Ready check works only for guests and resets when host changes settings or size.
  room.setReady(1, true);
  room.setReady(2, true);
  room.setReady(3, true);
  assert.deepEqual((last(1) as { ready: number[] }).ready, [2, 3]);
  room.choose(1, { seed: 99 });
  assert.deepEqual((last(1) as { ready: number[] }).ready, []);
  room.setReady(2, true);
  // Cannot shrink below current member count (3).
  room.setSize(1, 2);
  assert.equal((last(1) as { size: number }).size, 3);
  assert.deepEqual((last(1) as { ready: number[] }).ready, []);
  assert.ok(room.full);

  // Players can still move to seat 6 even when size is 3 (e.g. vsai seating).
  room.sit(3, 6);
  assert.equal((last(3) as { you: number }).you, 6);

  // Kick removes guest by seat ID; host transfer hands over control and clears successor ready.
  assert.equal(room.kick(1, 6), 3);
  assert.equal((last(1) as { seats: unknown[] }).seats.length, 2);
  room.setReady(2, true);
  assert.equal(room.transferHost(1, 2), true);
  const transferred = last(2) as Extract<ServerMessage, { t: 'room' }>;
  assert.equal(transferred.host, 2);
  assert.deepEqual(transferred.ready, []);
});

test('countdown ticks down, cancels on changes, and pings throttle small jitter', () => {
  const { room, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));

  // Pings appear on room updates and ignore deltas under 10 ms.
  room.setPing(1, 42);
  assert.deepEqual((last(1) as Extract<ServerMessage, { t: 'room' }>).pings, { 1: 42 });
  room.setPing(1, 45);
  assert.deepEqual((last(1) as Extract<ServerMessage, { t: 'room' }>).pings, { 1: 42 });
  room.setPing(1, 60);
  assert.deepEqual((last(1) as Extract<ServerMessage, { t: 'room' }>).pings, { 1: 60 });

  // Only host may start countdown; ticks 3 -> 2 -> 1 -> start.
  room.startCountdown(2, 0);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, undefined);
  room.startCountdown(1, 100);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, 3);
  room.advance(1099);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, 3);
  room.advance(1100);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, 2);

  // Guest un-readying auto-cancels countdown.
  room.setReady(2, true);
  room.setReady(2, false);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, undefined);

  // So does a move to another seat, which may leave everybody in one team.
  room.startCountdown(1, 2000);
  room.sit(2, 4);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, undefined);
  room.advance(5000);
  assert.equal(room.begun, false);

  // Explicit cancel works, and full countdown starts the battle.
  room.startCountdown(1, 2000);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, 3);
  room.cancelCountdown(1);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, undefined);
  room.startCountdown(1, 3000);
  room.advance(5000);
  assert.equal((last(1) as Extract<ServerMessage, { t: 'room' }>).countdown, 1);
  assert.equal(room.begun, false);
  room.advance(6000);
  assert.equal(room.begun, true);
  assert.equal(last(1)?.t, 'start');
});

test('spectators watch open rooms, switch roles, and catch up on live battles', () => {
  const { room, told, last } = quiet(2);
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.show(1, true);
  assert.ok(room.full);

  // Spectator can enter a full room and does not occupy a seat.
  const spec = room.watch('Watcher')!;
  assert.equal((last(spec) as Extract<ServerMessage, { t: 'room' }>).you, 0);
  assert.deepEqual((last(1) as Extract<ServerMessage, { t: 'room' }>).spectators, [
    { id: spec, name: 'Watcher' },
  ]);

  // Guest can switch to spectator, freeing a seat for the waiting spectator.
  room.setRole(2, true);
  assert.equal((last(2) as Extract<ServerMessage, { t: 'room' }>).you, 0);
  assert.equal(room.full, false);
  room.setRole(spec, false, kitOf('Watcher', 'thunder'));
  assert.equal((last(spec) as Extract<ServerMessage, { t: 'room' }>).you, 2);

  // Host disabling watchable removes spectators.
  assert.deepEqual(room.setWatchable(1, false), [2]);
  assert.equal(room.unwatchable, 'unwatchable');
  room.setWatchable(1, true);
  room.enter(kitOf('Two', 'rain'));
  const watcher = room.watch('LiveSpec')!;

  // Spectator gets `watching` on start and catches up on late join without affecting turns.
  room.begin(1, 0);
  assert.equal(told(watcher, 'watching').length, 1);
  room.order(1, [move(1)]);
  room.advance(TURN_MS);
  const late = room.watch('LateSpec')!;
  assert.equal(told(late, 'watching').length, 1);
  assert.deepEqual(told(late, 'turns'), [
    { t: 'turns', from: 0, to: 1, commands: [[1, [move(1)]]] },
  ]);
  room.leave(watcher);
  assert.equal(told(1, 'left').length, 0);
});

test('the host puts out one who watches, and a crowd of them closes the door', () => {
  const { room, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.show(1, true);
  const crowd = Array.from({ length: MAX_SPECTATORS }, (_, i) => room.watch(`W${i}`)!);
  assert.equal(room.unwatchable, 'full');
  assert.equal(room.offer?.watchable, false);
  assert.equal(room.dismiss(2, crowd[0]!), false);
  assert.equal(room.dismiss(1, 2), false); // who plays is not to be put out so
  assert.equal(room.dismiss(1, crowd[0]!), true);
  const { spectators } = last(1) as Extract<ServerMessage, { t: 'room' }>;
  assert.ok(!spectators!.some(({ id }) => id === crowd[0]));
  assert.equal(room.offer?.watchable, true);
});

test('who watches a battle all its players have lost hears that it waits', () => {
  const { room, told, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  const watcher = room.watch('Watcher')!;
  room.begin(1, 0);
  const { key } = last(1) as Extract<ServerMessage, { t: 'start' }>;
  room.lose(1);
  room.lose(2);

  for (let now = REMIND_MS; now <= 3 * REMIND_MS; now += TURN_MS) {
    room.advance(now);
  }

  assert.deepEqual(told(watcher, 'waiting'), Array(3).fill({ t: 'waiting', players: [1, 2] }));
  room.resume(key, 0);
  room.advance(3 * REMIND_MS + 2 * TURN_MS);
  assert.deepEqual(told(watcher, 'waiting').at(-1), { t: 'waiting', players: [] });
  assert.ok(told(watcher, 'turn').length > 0);
});

test('when the host leaves before the battle, the other is the host and his seat is free', () => {
  const { room, last } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.leave(1);
  assert.equal((last(2) as { host: number }).host, 2);
  const third = room.enter(kitOf('Three', 'wind'));
  const { you, host } = last(third) as { you: number; host: number };
  assert.deepEqual([you, host], [1, 2]);
  room.begin(2, 0);
  assert.ok(room.begun);
});

test('a player may move to a free seat before the battle, and commands from there', () => {
  const { room, last, told } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.sit(1, 2);
  assert.equal((last(1) as { you: number }).you, 1, 'taken');
  room.sit(1, 6);
  const said = last(2) as Extract<ServerMessage, { t: 'room' }>;
  assert.deepEqual([said.host, said.seats.map(({ id }) => id)], [6, [2, 6]]);
  room.begin(1, 0);
  room.sit(1, 5);
  const start = last(1) as Extract<ServerMessage, { t: 'start' }>;
  assert.deepEqual([start.t, start.you], ['start', 6]);
  room.order(1, [move(2)]);
  room.advance(TURN_MS);
  assert.deepEqual(told(2, 'turn'), [{ t: 'turn', tick: 1, commands: [move(6)] }]);
  room.leave(1);
  assert.deepEqual(last(2), { t: 'left', player: 6 });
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
  // Said again and again, so that those who wait know their line is alive.
  const waits = told(1, 'waiting');
  assert.equal(waits.length, Math.ceil(((100 - MAX_LAG) * TURN_MS) / REMIND_MS));
  assert.deepEqual(waits.at(-1), { t: 'waiting', players: [2] });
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

  assert.deepEqual(told(1, 'left'), [{ t: 'left', player: 2, away: true }]);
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

test('the battle itself is told who has left it and who is back, and by nobody but the room', () => {
  const { room, told } = begun();
  const marks = () =>
    told(1, 'turn').flatMap((m) =>
      m.t === 'turn' ? m.commands.filter(({ t }) => t === 'presence') : [],
    );
  room.order(1, [{ t: 'presence', player: 2, absent: true }]);
  room.advance(TURN_MS);
  assert.deepEqual(marks(), []);
  room.leave(2);
  room.advance(2 * TURN_MS);
  assert.deepEqual(marks(), [{ t: 'presence', player: 2, absent: true }]);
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

/** The key a player was given at the start. */
const keyOf = (said: ServerMessage | undefined) =>
  (said as Extract<ServerMessage, { t: 'start' }>).key;

test('one whose line is lost comes back to what he has missed', () => {
  const { room, told, last } = begun();
  const key = keyOf(told(2, 'start')[0]);
  assert.notEqual(key, keyOf(told(1, 'start')[0]));
  let now = 0;
  const run = (turns: number) => {
    for (let i = 0; i < turns; i++) {
      room.advance((now += TURN_MS));
      room.report(1, room.tick, null);
    }
  };
  run(3);
  room.report(2, 3, null);
  room.lose(2);
  room.order(1, [move(1)]);
  run(4);
  assert.equal(told(2, 'turn').length, 3, 'nothing is said into a lost line');
  assert.equal(told(1, 'left').length, 0, 'nobody is told while he may be back in a moment');

  assert.equal(room.resume('another', 3), null);
  assert.equal(room.resume(key, 8), null, 'ahead of the battle');
  assert.equal(room.resume(key, 3), 2);
  assert.deepEqual(told(2, 'resumed')[0], {
    t: 'resumed',
    you: 2,
    seats: (told(2, 'start')[0] as Extract<ServerMessage, { t: 'start' }>).seats,
    settings: { seed: 7 },
  });
  assert.deepEqual(last(2), { t: 'turns', from: 3, to: 7, commands: [[4, [move(1)]]] });
  run(1);
  assert.deepEqual(last(2), { t: 'turn', tick: 8, commands: [] });
  assert.equal(told(1, 'back').length, 0);
});

test('the battle goes on without a lost player, and he may still come back', () => {
  const { room, told } = begun();
  const key = keyOf(told(2, 'start')[0]);
  room.lose(2);
  let now = 0;

  while (now < AWAY_MS + 10_000) {
    room.advance((now += TURN_MS));
    room.report(1, room.tick, null);
  }

  assert.deepEqual(told(1, 'left'), [{ t: 'left', player: 2, away: true }]);
  const waited = room.tick;
  assert.ok(waited > MAX_LAG);
  assert.equal(room.resume(key, 0), 2);
  assert.deepEqual(told(1, 'back'), [{ t: 'back', player: 2 }]);
  room.advance((now += TURN_MS));
  room.report(1, room.tick, null);
  assert.deepEqual(
    told(1, 'turn').flatMap((m) => (m.t === 'turn' ? m.commands : [])),
    [
      { t: 'presence', player: 2, absent: true },
      { t: 'presence', player: 2, absent: false },
    ],
  );

  // Nobody waits while he plays all that anew.
  for (let i = 0; i < 100; i++) {
    room.advance((now += TURN_MS));
    room.report(1, room.tick, null);
  }

  assert.equal(room.tick, waited + 101);
  // Lost again before he has caught up, he is given up at once.
  room.lose(2);
  assert.equal(told(1, 'left').length, 2);
  assert.equal(room.resume(key, 0), 2);
  // Once he has caught up, he is waited for as anybody.
  room.report(2, room.tick, null);

  for (let i = 0; i < 100; i++) {
    room.advance((now += TURN_MS));
    room.report(1, room.tick, null);
  }

  assert.equal(room.tick, waited + 101 + MAX_LAG);
});

test('one who comes back with another battle is sent away, and the rest fight on', () => {
  const { room, told } = begun();
  const key = keyOf(told(2, 'start')[0]);
  room.lose(2);
  let now = 0;

  while (room.tick < 100) {
    room.advance((now += TURN_MS));
    room.report(1, room.tick, room.tick % 50 ? null : 5);
  }

  assert.equal(room.resume(key, 0), 2);
  room.report(2, 50, 6);
  assert.deepEqual(told(2, 'split'), [{ t: 'split', tick: 50 }]);
  assert.equal(told(1, 'split').length, 0);
  assert.deepEqual(told(1, 'left').at(-1), { t: 'left', player: 2 });
  room.advance(now + TURN_MS);
  assert.equal(room.tick, 101);
  assert.equal(room.resume(key, 0), null);
});

test('a battle everybody has lost his line to stands for a minute', () => {
  const { room, told } = begun();
  const [one, two] = [1, 2].map((player) => keyOf(told(player, 'start')[0]));
  let now = 0;
  const pass = (ms: number) => {
    for (const end = now + ms; now < end; ) {
      room.advance((now += TURN_MS));
    }
  };
  pass(500);
  room.lose(1);
  room.lose(2);
  pass(DESERTED_MS - 1000);
  assert.equal(room.tick, 5);
  assert.equal(room.resume(one!, 5), 1);
  pass(1000);
  assert.equal(room.tick, 15);
  // The other's line is lost for as long again before he is given up.
  assert.equal(told(1, 'left').length, 0);
  assert.equal(room.resume(two!, 5), 2);

  room.lose(1);
  room.lose(2);
  pass(DESERTED_MS + 1000);
  assert.ok(room.empty);
  assert.equal(room.resume(one!, 5), null);
});

test('there is nobody to come back to once the last of them has gone', () => {
  const { room, told } = begun();
  room.lose(2);

  for (let now = TURN_MS; now < AWAY_MS + 10_000; now += TURN_MS) {
    room.advance(now);
    room.report(1, room.tick, null);
  }

  assert.ok(!room.empty);
  room.leave(1);
  assert.ok(room.empty);
  assert.equal(told(1, 'back').length, 0);
});

test('one who comes back is told who has gone meanwhile', () => {
  const { room, told } = quiet();
  room.enter(kitOf('One', 'wind'));
  room.enter(kitOf('Two', 'rain'));
  room.enter(kitOf('Three', 'thunder'));
  room.begin(1, 0);
  room.lose(2);
  room.leave(3);
  assert.equal(room.resume(keyOf(told(2, 'start')[0]), 0), 2);
  assert.deepEqual(told(2, 'left'), [{ t: 'left', player: 3 }]);
});
