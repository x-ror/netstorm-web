import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type ServerMessage,
  type Settings,
} from '@netstorm/net';
import { RULES_VERSION } from '@netstorm/sim';
import { PATH, startServer } from '../src/server.js';
import { Hand, kitOf } from './battle.js';

/** Turns come faster than in a real battle, so that the test is short. */
const TURN_MS = 4;
/** And so do the words that the line is whole. */
const ALIVE_MS = 20;

async function serve(t: TestContext) {
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    turnMs: TURN_MS,
    pulseMs: TURN_MS,
    aliveMs: ALIVE_MS,
  });
  t.after(() => server.close());
  return `127.0.0.1:${server.port}`;
}

/** A connection that keeps what it hears and can be asked for the next message of a kind. */
async function connect(address: string) {
  const socket = new WebSocket(`ws://${address}${PATH}`);
  const heard: ServerMessage[] = [];
  const listeners = new Set<(message: ServerMessage) => void>();
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as ServerMessage;
    heard.push(message);

    for (const listen of [...listeners]) {
      listen(message);
    }
  });
  const closed = new Promise<number>((resolve) => socket.once('close', resolve));
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  const until = (is: (message: ServerMessage) => boolean) =>
    new Promise<ServerMessage>((resolve) => {
      const found = heard.find(is);

      if (found) {
        return resolve(found);
      }

      const listen = (message: ServerMessage) => {
        if (is(message)) {
          listeners.delete(listen);
          resolve(message);
        }
      };
      listeners.add(listen);
    });
  const say = (message: ClientMessage) => socket.send(JSON.stringify(message));
  return { socket, heard, listeners, until, say, closed };
}

const hello = { protocol: PROTOCOL_VERSION, rules: RULES_VERSION };
const settings: Settings = { seed: 7 };

async function opened(address: string) {
  const host = await connect(address);
  host.say({ t: 'open', ...hello, kit: kitOf('One', 'wind'), settings });
  const { room } = (await host.until(({ t }) => t === 'room')) as { room: string };
  return { host, room };
}

test('two players meet by the code of a room and fight one battle', async (t) => {
  const address = await serve(t);
  const { host, room } = await opened(address);
  assert.match(room, /^[A-HJ-NP-Z2-9]{6}$/);
  const guest = await connect(address);
  // Typed by hand, the code may come in small letters.
  guest.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room: room.toLowerCase() });
  await host.until((m) => m.t === 'room' && m.seats.length === 2);
  const hands = [host, guest].map((player) => {
    const hand = new Hand(player.say);
    player.listeners.add((message) => hand.hear(message));
    return hand;
  });
  host.say({ t: 'begin' });
  const long = (m: ServerMessage) => m.t === 'turn' && m.tick >= 400;
  await Promise.all([host.until(long), guest.until(long)]);
  const [one, two] = hands;
  assert.ok(one!.played.length > 0);
  // Each has played as many turns as had come; the shorter battle is a part of the longer.
  const common = Math.min(one!.played.length, two!.played.length);
  assert.deepEqual(one!.played.slice(0, common), two!.played.slice(0, common));
  assert.ok(![...host.heard, ...guest.heard].some((m) => m.t === 'split' || m.t === 'waiting'));

  guest.say({ t: 'leave' });
  assert.deepEqual(await host.until((m) => m.t === 'left'), { t: 'left', player: 2 });
});

test('whoever is not in a battle hears all the time that his line is whole', async (t) => {
  const address = await serve(t);
  const watcher = await connect(address);
  watcher.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Looker' });
  const { host, room } = await opened(address);
  const guest = await connect(address);
  guest.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  await host.until((m) => m.t === 'room' && m.seats.length === 2);
  const beats = ({ heard }: typeof host) => heard.filter((m) => m.t === 'alive').length;

  for (const one of [watcher, host, guest]) {
    const before = beats(one);
    await one.until(() => beats(one) > before + 2);
  }

  // In a battle the turns say as much.
  host.say({ t: 'begin' });
  await Promise.all([host, guest].map((one) => one.until(({ t }) => t === 'start')));
  const [atStart, looker] = [beats(host), beats(watcher)];
  await watcher.until(() => beats(watcher) > looker + 3);
  assert.equal(beats(host), atStart);
});

test('a lost line is taken up again where it broke, and a battle from its start', async (t) => {
  const address = await serve(t);
  const { host, room } = await opened(address);
  const guest = await connect(address);
  guest.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  await host.until((m) => m.t === 'room' && m.seats.length === 2);
  let line = guest;
  const one = new Hand(host.say);
  const two = new Hand((message) => line.say(message));
  host.listeners.add((message) => one.hear(message));
  guest.listeners.add((message) => two.hear(message));
  host.say({ t: 'begin' });
  const at = (tick: number) => (m: ServerMessage) => m.t === 'turn' && m.tick >= tick;
  await guest.until(at(100));
  guest.listeners.clear();
  guest.socket.terminate();
  await guest.closed;
  const rejoin = { t: 'rejoin', ...hello, room, key: two.key } as const;

  // As after a moment without the network: his battle stands where it did.
  line = await connect(address);
  line.listeners.add((message) => two.hear(message));
  line.say({ ...rejoin, tick: two.world!.tick });
  await Promise.all([line.until(at(250)), host.until(at(250))]);

  // As after the page was loaded anew, while the old line still seems alive.
  const before = line;
  line = await connect(address);
  const anew = new Hand(line.say);
  line.listeners.add((message) => anew.hear(message));
  before.listeners.clear();
  line.say({ ...rejoin, tick: 0 });
  assert.deepEqual(await before.until((m) => m.t === 'refused'), { t: 'refused', why: 'moved' });
  await Promise.all([line.until(at(450)), host.until(at(450))]);
  assert.ok(anew.world!.tick >= 450);
  assert.ok(one.played.length > 0);
  const common = Math.min(one.played.length, anew.played.length);
  assert.deepEqual(one.played.slice(0, common), anew.played.slice(0, common));
  assert.ok(![...host.heard, ...line.heard].some((m) => m.t === 'split' || m.t === 'left'));

  const stranger = await connect(address);
  stranger.say({ ...rejoin, key: 'guess', tick: 0 });
  assert.deepEqual(await stranger.until((m) => m.t === 'refused'), {
    t: 'refused',
    why: 'no room',
  });
});

test('a room that is not there, taken or fought in is refused, and so is another version', async (t) => {
  const address = await serve(t);
  const { host, room } = await opened(address);
  const refused = async (message: ClientMessage) => {
    const stranger = await connect(address);
    stranger.say(message);
    const said = await stranger.until((m) => m.t === 'refused');
    assert.equal(await stranger.closed, 4000);
    return (said as { why: string }).why;
  };
  const kit = kitOf('Two', 'rain');
  assert.equal(await refused({ t: 'join', ...hello, kit, room: 'ZZZZZZ' }), 'no room');
  assert.equal(await refused({ t: 'join', ...hello, rules: 1, kit, room }), 'rules');
  assert.equal(await refused({ t: 'open', ...hello, protocol: 0, kit, settings }), 'version');
  const guests = await Promise.all(Array.from({ length: 7 }, () => connect(address)));

  for (const guest of guests) {
    guest.say({ t: 'join', ...hello, kit, room });
  }

  const guest = guests[0]!;
  await host.until((m) => m.t === 'room' && m.seats.length === 8);
  assert.equal(await refused({ t: 'join', ...hello, kit, room }), 'full');
  host.say({ t: 'begin' });
  await guest.until(({ t: type }) => type === 'start');
  assert.equal(await refused({ t: 'join', ...hello, kit, room }), 'begun');
});

test("a stranger's nonsense closes his own connection and nobody else's", async (t) => {
  const address = await serve(t);
  const { host } = await opened(address);

  for (const nonsense of ['{', '[]', '{"t":"win"}', Buffer.from([1, 2, 3])]) {
    const stranger = await connect(address);
    stranger.socket.send(nonsense);
    assert.equal(await stranger.closed, 4000);
  }

  // Too long a message, which the socket itself will not take.
  const long = await connect(address);
  long.socket.send('x'.repeat(20_000));
  assert.equal(await long.closed, 1009);

  // Too many of them.
  const loud = await connect(address);

  for (let i = 0; i < 300; i++) {
    loud.say({ t: 'begin' });
  }

  assert.equal(await loud.closed, 4000);
  host.say({ t: 'kit', kit: kitOf('Still here', 'thunder') });
  await host.until((m) => m.t === 'room' && m.seats[0]!.name === 'Still here');
});

test('a room is gone with the last of its players, and the server tells how many there are', async (t) => {
  const address = await serve(t);
  const health = async () => (await fetch(`http://${address}/health`)).text();
  const { host } = await opened(address);
  assert.equal(await health(), 'ok, 1 rooms, 1 players, 0 accounts\n');
  host.socket.close();
  await host.closed;

  while ((await health()) !== 'ok, 0 rooms, 0 players, 0 accounts\n') {
    // The server hears of it a moment later.
  }

  assert.equal((await fetch(`http://${address}/`)).status, 404);
  // What the deploy asks.
  const about = await (await fetch(`http://${address}${PATH}`)).text();
  assert.equal(about, `protocol ${PROTOCOL_VERSION}, build none\n`);
});

test('who looks at the list sees the open rooms and who is online', async (t) => {
  const address = await serve(t);
  type Hall = Extract<ServerMessage, { t: 'hall' }>;
  const watch = (name: string) => ({ t: 'watch', protocol: PROTOCOL_VERSION, name }) as const;
  const looker = await connect(address);
  /** Until the list, as it was last told, is so. */
  const sees = (is: (hall: Hall) => boolean) =>
    looker.until((m) => m.t === 'hall' && is(m)) as Promise<Hall>;
  looker.say(watch('Looker'));
  const firstHall = await sees(() => true);
  assert.equal(firstHall.me, 1);
  assert.deepEqual(firstHall.rooms, []);
  assert.equal(firstHall.online, 1);
  assert.deepEqual(firstHall.people, [{ id: 1, name: 'Looker', doing: 'free' }]);

  // Profile updates theme and standing shown in the online list.
  looker.say({ t: 'profile', theme: 'thunder', standing: '2.15' });

  // One of an older page has opened a room: he is counted, and neither he nor his room is named.
  await opened(address);
  const { rooms, people } = await sees(({ people: all }) => all[1]?.doing === 'room');
  assert.deepEqual(rooms, []);
  assert.equal(people[1]!.name, '');
  assert.equal(people[0]!.theme, 'thunder');
  assert.equal(people[0]!.standing, '2.15');

  // Another opens his to everybody.
  const host = await connect(address);
  host.say(watch('Before'));
  host.say({ t: 'open', ...hello, kit: kitOf('Host', 'wind'), settings });
  const { room } = (await host.until(({ t }) => t === 'room')) as { room: string };
  host.say({ t: 'show', shown: true });
  const listed = await sees((hall) => hall.rooms.length === 1 && hall.online === 3);
  assert.deepEqual(listed.rooms, [
    {
      room,
      rules: RULES_VERSION,
      host: { ...kitOf('Host', 'wind'), id: 1 },
      players: 1,
      seats: 8,
      settings,
      watchable: true,
    },
  ]);
  // The nameless come last.
  assert.deepEqual(
    listed.people.map(({ name, doing }) => ({ name, doing })),
    [
      { name: 'Looker', doing: 'free' },
      { name: 'Host', doing: 'room' },
      { name: '', doing: 'room' },
    ],
  );

  // It fills, and is gone from the list with the start of the battle.
  const guest = await connect(address);
  guest.say(watch('Guest'));
  guest.say({ t: 'join', ...hello, kit: kitOf('Guest', 'rain'), room });
  await sees((hall) => hall.rooms[0]?.players === 2);

  // Renaming inside the room updates the online list too.
  guest.say({ t: 'kit', kit: kitOf('Guest2', 'rain') });
  await sees((hall) => hall.people.some(({ name }) => name === 'Guest2'));
  guest.say({ t: 'kit', kit: kitOf('Guest', 'rain') });
  await sees((hall) => hall.people.some(({ name }) => name === 'Guest'));

  host.say({ t: 'begin' });
  const { key } = (await guest.until(({ t }) => t === 'start')) as { key: string };
  const fighting = ({ rooms: open, people: all }: Hall) =>
    !open.length && all.filter(({ doing }) => doing === 'battle').length === 2;
  await sees(fighting);
  // Those in battle are not told of the list.
  const told = guest.heard.filter(({ t }) => t === 'hall').length;

  // One who comes back on another line has kept his name.
  looker.heard.length = 0;
  guest.socket.terminate();
  await sees((hall) => hall.online === 3);
  looker.heard.length = 0;
  const back = await connect(address);
  back.say({ t: 'rejoin', ...hello, room, key, tick: 0 });
  assert.ok((await sees(fighting)).people.some(({ name }) => name === 'Guest'));
  assert.equal(guest.heard.filter(({ t }) => t === 'hall').length, told);
  assert.ok(!back.heard.some(({ t }) => t === 'hall'));

  // Out of the battle and still here, he sees the list again.
  back.say({ t: 'leave' });
  const hall = (await back.until(({ t }) => t === 'hall')) as Hall;
  assert.ok(hall.people.some(({ name, doing }) => name === 'Guest' && doing === 'free'));
});

test('hall and room chat keep history, stay out of the journal, and kick bans until host changes', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'stats.db');
  const server = await startServer({ port: 0, host: '127.0.0.1', turnMs: TURN_MS, journal: file });
  const address = `127.0.0.1:${server.port}`;

  const one = await connect(address);
  one.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'One' });
  await one.until(({ t }) => t === 'hall');
  one.say({ t: 'chat', text: 'secret hall phrase' });
  await one.until((m) => m.t === 'chat' && m.scope === 'hall');

  const two = await connect(address);
  two.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Two' });
  const hallHistory = (await two.until((m) => m.t === 'history' && m.scope === 'hall')) as Extract<
    ServerMessage,
    { t: 'history' }
  >;
  assert.equal(hallHistory.lines[0]?.text, 'secret hall phrase');

  // Open a room, send room chat, then join with a third connection and see history.
  one.say({ t: 'open', ...hello, kit: kitOf('One', 'wind'), settings });
  const { room } = (await one.until(({ t }) => t === 'room')) as { room: string };
  one.say({ t: 'chat', text: 'secret room phrase' });
  await one.until((m) => m.t === 'chat' && m.scope === 'room');

  two.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  const roomHistory = (await two.until((m) => m.t === 'history' && m.scope === 'room')) as Extract<
    ServerMessage,
    { t: 'history' }
  >;
  assert.equal(roomHistory.lines[0]?.text, 'secret room phrase');

  // Kick bans Two's address while One remains host.
  one.say({ t: 'kick', seat: 2 });
  assert.deepEqual(await two.until((m) => m.t === 'refused'), { t: 'refused', why: 'kicked' });
  const retry = await connect(address);
  retry.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  assert.deepEqual(await retry.until((m) => m.t === 'refused'), { t: 'refused', why: 'kicked' });

  // Once a new host takes over, the ban list clears.
  const other = await connect(address);
  other.say({ t: 'open', ...hello, kit: kitOf('Other', 'thunder'), settings });
  const { room: room2 } = (await other.until(({ t }) => t === 'room')) as { room: string };
  const third = await connect(address);
  third.say({ t: 'join', ...hello, kit: kitOf('Third', 'wind'), room: room2 });
  await other.until((m) => m.t === 'room' && m.seats.length === 2);
  other.say({ t: 'host', seat: 2 });
  await third.until((m) => m.t === 'room' && m.host === 2);

  // Public rooms per address are capped at 2.
  const roomsMade: string[] = [];

  for (let i = 0; i < 3; i++) {
    const maker = await connect(address);
    maker.say({ t: 'open', ...hello, kit: kitOf(`H${i}`, 'wind'), settings });
    const opened = (await maker.until(({ t }) => t === 'room')) as { room: string };
    maker.say({ t: 'show', shown: true });

    if (i < 2) {
      await maker.until((m) => m.t === 'room' && m.shown === true);
    }

    roomsMade.push(opened.room);
  }

  // Wait briefly for the third show message to be processed by the server.
  await new Promise((resolve) => setTimeout(resolve, 25));

  const watcher = await connect(address);
  watcher.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Watcher' });
  const seen = (await watcher.until(({ t }) => t === 'hall')) as Extract<
    ServerMessage,
    { t: 'hall' }
  >;
  assert.equal(seen.rooms.filter((r) => roomsMade.includes(r.room)).length, 2);

  // Chat text is never stored in the journal.
  await server.close();
  const db = new DatabaseSync(file, { readOnly: true });
  const all = JSON.stringify(db.prepare('SELECT * FROM event').all());
  db.close();
  assert.ok(!all.includes('secret hall phrase'));
  assert.ok(!all.includes('secret room phrase'));
});

test('countdown cancels cleanly and in-battle chat filters ally messages without logging', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'battle-chat-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'stats.db');
  const server = await startServer({ port: 0, host: '127.0.0.1', turnMs: TURN_MS, journal: file });
  const address = `127.0.0.1:${server.port}`;

  const one = await connect(address);
  one.say({ t: 'open', ...hello, kit: kitOf('One', 'wind'), settings });
  const { room } = (await one.until(({ t }) => t === 'room')) as { room: string };
  const two = await connect(address);
  two.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  const three = await connect(address);
  three.say({ t: 'join', ...hello, kit: kitOf('Three', 'thunder'), room });
  await one.until((m) => m.t === 'room' && m.seats.length === 3);

  // Countdown starts and can be cancelled by host.
  one.say({ t: 'countdown', start: true });
  await two.until((m) => m.t === 'room' && m.countdown === 3);
  one.say({ t: 'countdown', start: false });
  await two.until((m) => m.t === 'room' && m.countdown === undefined);

  // Start battle immediately for chat testing.
  one.say({ t: 'begin' });
  const startTwo = (await two.until(({ t }) => t === 'start')) as Extract<
    ServerMessage,
    { t: 'start' }
  >;
  assert.equal(startTwo.chat, true);
  assert.equal(typeof startTwo.me, 'number');

  // Public message reaches everyone; ally message reaches only sender + target.
  one.say({ t: 'say', text: 'battle public' });
  await three.until((m) => m.t === 'chat' && m.scope === 'battle' && m.text === 'battle public');
  one.say({ t: 'say', text: 'battle secret', targets: [2] });
  const allyMsg = (await two.until(
    (m) => m.t === 'chat' && m.scope === 'battle' && m.text === 'battle secret',
  )) as Extract<ServerMessage, { t: 'chat' }>;
  assert.equal(allyMsg.allies, true);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(!three.heard.some((m) => m.t === 'chat' && m.text === 'battle secret'));

  // Rejoining player gets filtered battle chat history.
  two.socket.terminate();
  await two.closed;
  const twoBack = await connect(address);
  twoBack.say({ t: 'rejoin', ...hello, room, key: startTwo.key, tick: 0 });
  const historyTwo = (await twoBack.until(
    (m) => m.t === 'history' && m.scope === 'battle',
  )) as Extract<ServerMessage, { t: 'history' }>;
  assert.deepEqual(
    historyTwo.lines.map((line) => line.text),
    ['battle public', 'battle secret'],
  );

  three.socket.terminate();
  await three.closed;
  const startThree = three.heard.find((m) => m.t === 'start') as Extract<
    ServerMessage,
    { t: 'start' }
  >;
  const threeBack = await connect(address);
  threeBack.say({ t: 'rejoin', ...hello, room, key: startThree.key, tick: 0 });
  const historyThree = (await threeBack.until(
    (m) => m.t === 'history' && m.scope === 'battle',
  )) as Extract<ServerMessage, { t: 'history' }>;
  assert.deepEqual(
    historyThree.lines.map((line) => line.text),
    ['battle public'],
  );

  // Battle chat text never touches the journal.
  await server.close();
  const db = new DatabaseSync(file, { readOnly: true });
  const all = JSON.stringify(db.prepare('SELECT * FROM event').all());
  db.close();
  assert.ok(!all.includes('battle public'));
  assert.ok(!all.includes('battle secret'));
});

test('summary endpoint, direct invites, and rematch grouping work together', async (t) => {
  const address = await serve(t);
  const summary = async () =>
    (await (await fetch(`http://${address}${PATH}?summary=1`)).json()) as {
      online: number;
      open: number[];
    };

  assert.deepEqual(await summary(), { online: 0, open: [] });

  const host = await connect(address);
  host.say({ t: 'open', ...hello, kit: kitOf('Host', 'wind'), settings });
  const { room } = (await host.until(({ t }) => t === 'room')) as { room: string };
  // Private room is counted in online, not in open.
  assert.deepEqual(await summary(), { online: 1, open: [] });

  const guest = await connect(address);
  guest.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Guest' });
  await guest.until(({ t }) => t === 'hall');

  // Host receives free list and can invite even into a private room.
  const free = (await host.until((m) => m.t === 'free' && m.people.length === 1)) as Extract<
    ServerMessage,
    { t: 'free' }
  >;
  assert.equal(free.people[0]!.name, 'Guest');
  host.say({ t: 'invite', to: free.people[0]!.id! });
  const invited = (await guest.until((m) => m.t === 'invited')) as Extract<
    ServerMessage,
    { t: 'invited' }
  >;
  assert.equal(invited.room, room);
  assert.equal(invited.from, 'Host');
  assert.equal(invited.rules, RULES_VERSION);
  assert.equal(invited.players, 1);

  // Public room appears in summary.
  host.say({ t: 'show', shown: true });
  await host.until((m) => m.t === 'room' && m.shown === true);
  assert.deepEqual(await summary(), { online: 2, open: [RULES_VERSION] });

  // Rematch groups two fresh connections by the finished room's code.
  const r1 = await connect(address);
  r1.say({
    t: 'rematch',
    ...hello,
    kit: kitOf('Host', 'wind'),
    from: room,
    settings: { seed: 123 },
  });
  const newRoom = (await r1.until(({ t }) => t === 'room')) as Extract<
    ServerMessage,
    { t: 'room' }
  >;
  assert.notEqual(newRoom.room, room);

  const r2 = await connect(address);
  r2.say({
    t: 'rematch',
    ...hello,
    kit: kitOf('Guest', 'rain'),
    from: room.toLowerCase(),
    settings: { seed: 456 },
  });
  const joined = (await r2.until(({ t }) => t === 'room')) as Extract<ServerMessage, { t: 'room' }>;
  assert.equal(joined.room, newRoom.room);
  assert.equal(joined.seats.length, 2);
});

test('spectators see live battles and observer chat stays isolated from fighters', async (t) => {
  const address = await serve(t);
  const one = await connect(address);
  one.say({ t: 'open', ...hello, kit: kitOf('One', 'wind'), settings });
  const { room } = (await one.until(({ t }) => t === 'room')) as { room: string };
  one.say({ t: 'show', shown: true });
  const two = await connect(address);
  two.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  await one.until((m) => m.t === 'room' && m.seats.length === 2);
  one.say({ t: 'begin' });
  await two.until(({ t }) => t === 'start');

  // Fighter sends a public line and an ally-only line before spectators arrive.
  one.say({ t: 'say', text: 'public line' });
  one.say({ t: 'say', text: 'ally line', targets: [1] });
  await one.until((m) => m.t === 'chat' && m.text === 'ally line');

  // Hall watcher sees the live battle listed.
  const spec1 = await connect(address);
  spec1.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Spec1' });
  const hall = (await spec1.until((m) => m.t === 'hall' && (m.live?.length ?? 0) === 1)) as Extract<
    ServerMessage,
    { t: 'hall' }
  >;
  assert.equal(hall.live![0]!.room, room);

  // Spectator joins live battle and gets only public history (no ally line).
  spec1.say({ t: 'spectate', ...hello, room, name: 'Spec1' });
  await spec1.until(({ t }) => t === 'watching');
  const history = (await spec1.until((m) => m.t === 'history' && m.scope === 'battle')) as Extract<
    ServerMessage,
    { t: 'history' }
  >;
  assert.deepEqual(
    history.lines.map((line) => line.text),
    ['public line'],
  );

  // Second spectator joins and receives observer-only chat from Spec1; fighters do not.
  const spec2 = await connect(address);
  spec2.say({ t: 'spectate', ...hello, room, name: 'Spec2' });
  await spec2.until(({ t }) => t === 'watching');
  spec1.say({ t: 'say', text: 'observer whisper' });
  const obs = (await spec2.until(
    (m) => m.t === 'chat' && m.text === 'observer whisper',
  )) as Extract<ServerMessage, { t: 'chat' }>;
  assert.equal(obs.observer, true);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(!one.heard.some((m) => m.t === 'chat' && m.text === 'observer whisper'));
  assert.ok(!two.heard.some((m) => m.t === 'chat' && m.text === 'observer whisper'));
});

test('who takes a seat after watching keeps his ping, and his name when he comes back', async (t) => {
  const address = await serve(t);
  const host = await connect(address);
  host.say({ t: 'open', ...hello, kit: kitOf('Host', 'wind'), settings });
  const { room } = (await host.until(({ t }) => t === 'room')) as { room: string };
  const watcher = await connect(address);
  watcher.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Watcher' });
  // A seat of his own first, so that his ping is measured.
  watcher.say({ t: 'join', ...hello, kit: kitOf('Watcher', 'rain'), room });
  await host.until((m) => m.t === 'room' && m.pings?.[2] !== undefined);
  watcher.say({ t: 'leave' });
  watcher.say({ t: 'spectate', ...hello, room, name: 'Watcher' });
  await watcher.until((m) => m.t === 'room' && m.you === 0);
  host.heard.length = 0;
  watcher.say({ t: 'role', spectator: false, kit: kitOf('Watcher', 'rain') });
  await host.until((m) => m.t === 'room' && m.pings?.[2] !== undefined);

  host.say({ t: 'begin' });
  const { key } = (await watcher.until(({ t }) => t === 'start')) as { key: string };
  const again = await connect(address);
  again.say({ t: 'rejoin', ...hello, room, key, tick: 0 });
  await again.until(({ t }) => t === 'resumed');
  const looker = await connect(address);
  looker.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: 'Looker' });
  const hall = (await looker.until(({ t }) => t === 'hall')) as Extract<
    ServerMessage,
    { t: 'hall' }
  >;
  assert.ok(hall.people.some(({ name, doing }) => name === 'Watcher' && doing === 'battle'));
});

test('one who watches is told why he may not, and does not come back once put out', async (t) => {
  const address = await serve(t);
  const host = await connect(address);
  host.say({ t: 'open', ...hello, kit: kitOf('Host', 'wind'), settings });
  const { room } = (await host.until(({ t }) => t === 'room')) as { room: string };
  const watch = async () => {
    const one = await connect(address);
    one.say({ t: 'spectate', ...hello, room, name: 'Watcher' });
    return one;
  };
  const refused = (why: string) => (m: ServerMessage) => m.t === 'refused' && m.why === why;

  const first = await watch();
  await first.until(({ t }) => t === 'room');
  host.say({ t: 'watchable', watchable: false });
  await first.until(refused('unwatchable'));
  await (await watch()).until(refused('unwatchable'));

  host.say({ t: 'watchable', watchable: true });
  await host.until((m) => m.t === 'room' && m.watchable === true && !m.spectators);
  host.heard.length = 0;
  const second = await watch();
  const told = (await host.until((m) => m.t === 'room' && m.spectators?.length === 1)) as Extract<
    ServerMessage,
    { t: 'room' }
  >;
  host.say({ t: 'dismiss', spectator: told.spectators![0]!.id! });
  await second.until(refused('kicked'));
  await (await watch()).until(refused('kicked'));
});

test('a host is told when the list has enough rooms from his address', async (t) => {
  const address = await serve(t);

  for (const listed of [true, true, false]) {
    const host = await connect(address);
    host.say({ t: 'open', ...hello, kit: kitOf('Host', 'wind'), settings });
    host.say({ t: 'show', shown: true });
    await host.until((m) => (listed ? m.t === 'room' && m.shown === true : m.t === 'unlisted'));
  }
});

test('one address holds no more than its share of the connections', async (t) => {
  const address = await serve(t);
  const some = await Promise.all(Array.from({ length: 16 }, () => connect(address)));
  const more = await connect(address);
  assert.deepEqual(await more.until((m) => m.t === 'refused'), { t: 'refused', why: 'busy' });
  some[0]!.socket.close();
  await some[0]!.closed;
  await opened(address);
});

test('on a socket the players are told apart by what the proxy says of them', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'battles-'));
  const path = join(folder, 'battles.sock');
  const server = await startServer({ path });
  t.after(async () => {
    await server.close();
    rmSync(folder, { recursive: true });
  });
  assert.equal(server.port, 0);
  const come = async (from: string) => {
    const socket = new WebSocket(`ws+unix:${path}:${PATH}`, {
      headers: { 'X-Forwarded-For': from },
    });
    const first = new Promise<string>((resolve) => {
      socket.once('message', (data) => resolve(String(data)));
      socket.once('open', () => setTimeout(resolve, 100, 'welcome'));
    });
    return first;
  };
  // Whatever a player writes there himself comes before what the proxy adds.
  const flood = await Promise.all(
    Array.from({ length: 17 }, (_, i) => come(`10.0.0.${i}, 192.0.2.1`)),
  );
  assert.equal(flood.filter((said) => said === 'welcome').length, 16);
  assert.equal(await come('192.0.2.2'), 'welcome');
});

test('the journal tells who came and what was played, and no key or code', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'visits-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'stats.db');
  const server = await startServer({ port: 0, host: '127.0.0.1', turnMs: TURN_MS, journal: file });
  const address = `127.0.0.1:${server.port}`;
  const { host, room } = await opened(address);
  const guest = await connect(address);
  guest.say({ t: 'join', ...hello, kit: kitOf('Two', 'rain'), room });
  await host.until((m) => m.t === 'room' && m.seats.length === 2);
  host.say({ t: 'begin' });
  const start = (await guest.until(({ t }) => t === 'start')) as { key: string };
  const asked = await fetch(`http://${address}${PATH}`, {
    method: 'POST',
    body: JSON.stringify({
      t: 'new',
      progress: { done: [], rank: 0, known: [], sacrifices: 0, altarLevel: 1 },
    }),
  });
  const { code } = (await asked.json()) as { code: string };
  await fetch(`http://${address}${PATH}`, {
    method: 'POST',
    body: JSON.stringify({ t: 'forget', code: 'AAAA-AAAA-AAAA-AAAA' }),
  });
  guest.socket.close();
  await guest.closed;

  while (
    (await (await fetch(`http://${address}/health`)).text())
    !== 'ok, 1 rooms, 1 players, 1 accounts\n'
  ) {
    // The server hears of the disconnect a moment later.
  }

  await server.close();

  const db = new DatabaseSync(file, { readOnly: true });
  const events = db.prepare('SELECT * FROM event ORDER BY rowid').all();
  db.close();
  const kinds = events.map(({ kind }) => kind);
  assert.deepEqual(
    kinds.filter((kind) => kind !== 'disconnect'),
    ['connect', 'open', 'connect', 'join', 'start', 'account', 'account', 'end'],
  );
  const dataOf = (wanted: string) =>
    events.filter(({ kind }) => kind === wanted).map(({ data }) => JSON.parse(String(data)));
  // What the battle began with, and no names.
  assert.deepEqual(dataOf('start'), [
    { players: 2, themes: ['wind', 'rain'], ranks: [0, 0], settings },
  ]);
  assert.deepEqual(dataOf('account'), [
    { action: 'new', answer: 'made' },
    { action: 'forget', answer: 'refused', why: 'unknown' },
  ]);
  // Who left the battle is known by its room.
  assert.ok(events.some((event) => event.kind === 'disconnect' && event.room === room));
  const joined = events.find(({ kind }) => kind === 'join')!;
  assert.equal(joined.name, 'Two');
  assert.equal(joined.ip, '127.0.0.1');
  assert.equal(joined.room, room);
  assert.equal(events.find(({ kind }) => kind === 'account')!.ip, null);
  const all = JSON.stringify(events);
  assert.ok(!all.includes(start.key) && !all.includes(code));
});

test('a refused connection is recorded once in the journal', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'refused-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'stats.db');
  const server = await startServer({ port: 0, host: '127.0.0.1', turnMs: TURN_MS, journal: file });
  const bad = await connect(`127.0.0.1:${server.port}`);

  for (let i = 0; i < 20; i++) {
    bad.socket.send('{');
  }

  await bad.closed;
  await server.close();

  const db = new DatabaseSync(file, { readOnly: true });
  const refused = db.prepare("SELECT kind, data FROM event WHERE kind = 'refused'").all();
  db.close();
  assert.deepEqual(
    refused.map((row) => ({ ...row })),
    [{ kind: 'refused', data: '{"why":"bad message"}' }],
  );
});

test('what a game tells of itself is kept without its address, and nonsense is not', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'reports-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'stats.db');
  const server = await startServer({ port: 0, host: '127.0.0.1', journal: file });
  const tell = (body: unknown) =>
    fetch(`http://127.0.0.1:${server.port}${PATH}`, { method: 'POST', body: JSON.stringify(body) });
  const event = { t: 'event' };
  const played = { mode: 'mission', mission: 'm01' };
  const good = [
    { ...event, kind: 'visit', screen: 'phone', touch: true, language: 'uk' },
    { ...event, kind: 'play', ...played },
    { ...event, kind: 'played', ...played, result: 'won', seconds: 754 },
    { ...event, kind: 'error', message: 'TypeError: x is\nundefined' },
  ];

  for (const body of good) {
    assert.equal((await tell(body)).status, 204);
  }

  const bad = [
    { ...event, kind: 'visit', screen: 'watch', touch: true, language: 'uk' },
    { ...event, kind: 'play', ...played, name: 'Ann' },
    { ...event, kind: 'error', message: 'x'.repeat(121) },
    { ...event, kind: 'open' },
  ];

  for (const body of bad) {
    assert.equal((await tell(body)).status, 400);
  }

  // Many of them use up no questions about accounts, and past 40, the bad ones among them, they
  // are no longer kept.
  for (let i = 0; i < 50; i++) {
    await tell(good[1]);
  }

  const asked = await tell({ t: 'forget', code: 'AAAA-AAAA-AAAA-AAAA' });
  assert.deepEqual(await asked.json(), { t: 'refused', why: 'unknown' });
  await server.close();

  const db = new DatabaseSync(file, { readOnly: true });
  const events = db
    .prepare("SELECT kind, ip, session, name, data FROM event WHERE kind <> 'account'")
    .all();
  db.close();
  assert.ok(events.every(({ ip, session, name }) => ip === null && session === null && !name));
  assert.deepEqual(
    events.slice(0, 4).map(({ kind, data }) => [kind, JSON.parse(String(data))]),
    [
      ['visit', { screen: 'phone', touch: true, language: 'uk' }],
      ['play', played],
      ['played', { ...played, result: 'won', seconds: 754 }],
      ['error', { message: 'TypeError: x is undefined' }],
    ],
  );
  assert.equal(events.length, 40 - bad.length);
});
