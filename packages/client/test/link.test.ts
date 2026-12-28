import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '@netstorm/net';
import { RULES_VERSION } from '@netstorm/sim';
import { Link, type Heard } from '../src/match/net.js';

/** A socket whose other end is the test. */
class Socket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static all: Socket[] = [];
  readyState = Socket.CONNECTING;
  readonly said: ClientMessage[] = [];

  constructor(readonly address: string) {
    super();
    Socket.all.push(this);
  }

  send(text: string): void {
    this.said.push(JSON.parse(text) as ClientMessage);
  }

  close(): void {
    this.readyState = Socket.CLOSED;
  }

  open(): void {
    this.readyState = Socket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  tell(message: ServerMessage): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  }

  break(): void {
    this.readyState = Socket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }
}

/** A line on a clock of the test's own, and what is heard on it. */
function lined(t: TestContext) {
  Socket.all = [];
  const before = globalThis.WebSocket;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  t.after(() => {
    globalThis.WebSocket = before;
  });
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.mock.method(performance, 'now', () => now);
  const pass = (ms: number): void => {
    for (const end = now + ms; now < end; ) {
      now += 50;
      t.mock.timers.tick(50);
    }
  };
  const link = new Link('ws://server/net');
  const heard: Heard['t'][] = [];
  link.listen((message) => heard.push(message.t));
  return { link, heard, pass, last: () => Socket.all.at(-1)! };
}

const ticket = { room: 'ABC234', key: 'a-key' };
const rejoin = { t: 'rejoin', protocol: PROTOCOL_VERSION, rules: RULES_VERSION, ...ticket };
const back: ServerMessage = { t: 'resumed', you: 1, seats: [], settings: {} };
const orders: ClientMessage = {
  t: 'orders',
  commands: [{ t: 'movePriest', player: 1, x: 3, y: 4 }],
};

test('a line broken in battle is taken up again after the last turn that came', (t) => {
  const { link, heard, pass, last } = lined(t);
  last().open();
  link.hold(ticket);
  last().tell({ t: 'turn', tick: 1, commands: [] });
  last().tell({ t: 'turn', tick: 2, commands: [] });
  const old = last();
  old.break();
  assert.deepEqual(heard, ['turn', 'turn', 'broken']);
  // What is ordered meanwhile is not lost; how far the battle was is told anew by the way back.
  link.say(orders);
  link.say({ t: 'at', tick: 2, hash: null });

  // The server is not there at once.
  pass(300);
  assert.equal(Socket.all.length, 2);
  last().break();
  pass(600);
  assert.equal(Socket.all.length, 3);
  last().open();
  assert.deepEqual(last().said, [{ ...rejoin, tick: 2 }, orders]);
  last().tell(back);
  last().tell({ t: 'turns', from: 2, to: 9, commands: [] });
  // The line given up is not heard any more.
  old.tell({ t: 'turn', tick: 3, commands: [] });
  assert.deepEqual(heard, ['turn', 'turn', 'broken', 'resumed', 'turns']);

  last().break();
  pass(300);
  last().open();
  assert.deepEqual(last().said, [{ ...rejoin, tick: 9 }]);
});

test('a line on which nothing comes for long is a broken one', (t) => {
  const { link, heard, pass, last } = lined(t);
  last().open();
  link.hold(ticket);

  for (let i = 0; i < 10; i++) {
    pass(2000);
    last().tell({ t: 'waiting', players: [2] });
  }

  assert.ok(!heard.includes('broken'));
  pass(8000);
  assert.ok(heard.includes('broken'));
  assert.equal(Socket.all[0]!.readyState, Socket.CLOSED);
  assert.ok(Socket.all.length > 1);
});

test('one who only watches hears that a silent line is lost, and is not brought back', (t) => {
  const { link, heard, pass, last } = lined(t);
  last().open();
  link.attend();
  pass(5000);
  last().tell({ t: 'waiting', players: [1] });
  pass(5000);
  assert.deepEqual(heard, ['waiting']);
  pass(3000);
  assert.deepEqual(heard, ['waiting', 'lost']);
  pass(20_000);
  assert.equal(Socket.all.length, 1);
});

test('before a battle a line is lost once the server that kept saying it is whole falls silent', (t) => {
  const { heard, pass, last } = lined(t);
  last().open();

  for (let i = 0; i < 10; i++) {
    last().tell({ t: 'alive' });
    pass(2000);
  }

  // Whoever listens has no need to know.
  assert.deepEqual(heard, []);
  pass(6000);
  assert.deepEqual(heard, ['lost']);
  assert.equal(Socket.all[0]!.readyState, Socket.CLOSED);
});

test('a server of before may be silent for as long as nothing changes', (t) => {
  const { heard, pass, last } = lined(t);
  last().open();
  last().tell({ t: 'hall', rooms: [], people: [], online: 1 });
  pass(60_000);
  assert.deepEqual(heard, ['hall']);
});

test('the tries end some time, and at once when the battle is no more', (t) => {
  const { link, heard, pass, last } = lined(t);
  last().open();
  link.hold(ticket);
  last().break();

  for (let i = 0; i < 200; i++) {
    pass(500);

    if (last().readyState === Socket.CONNECTING) {
      last().break();
    }
  }

  assert.deepEqual(heard, ['broken', 'lost']);
  const tried = Socket.all.length;
  pass(20_000);
  assert.equal(Socket.all.length, tried);

  const again = new Link('ws://server/net', ticket);
  const said: Heard['t'][] = [];
  again.listen((message) => said.push(message.t));
  last().open();
  assert.deepEqual(last().said, [{ ...rejoin, tick: 0 }]);
  last().tell({ t: 'refused', why: 'no room' });
  last().break();
  pass(20_000);
  assert.deepEqual(said, ['refused', 'lost']);
  assert.equal(Socket.all.length, tried + 1);
});

test('one who hangs up says so, unless he is to come back', (t) => {
  const { link, last } = lined(t);
  last().open();
  link.hold(ticket);
  link.close();
  assert.deepEqual(last().said, [{ t: 'leave' }]);

  const late = new Link('ws://server/net');
  last().open();
  late.hold(ticket);
  last().tell({ t: 'refused', why: 'late' });
  late.close();
  assert.deepEqual(last().said, []);

  new Link('ws://server/net', ticket).leaveBe();
  assert.deepEqual(last().said, []);
});
