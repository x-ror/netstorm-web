import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiMove, createAiMemory, DIFFICULTY, TPS, type Difficulty } from '../src/index.js';
import { wantedTransports } from '../src/ai/economy.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { MOVE, mk } from './ai-battle.js';

test('one transport goes for a downed priest, and the others keep working', () => {
  const world = mk();
  world.spawnTransport('rainwalker', 2, 151, 97);
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1; // stays down while the transports walk over
  // A strip of the AI's ground from under its home island to the idle player's, past the Workshop.
  world.addIsland(70, 99, 85, 1, 2);
  world.addIsland(70, 99, 5, 45, 2);
  world.invalidateTerrain();
  const sent = () =>
    aiMove(world.view(), { player: 2 }).filter((command) => command.t === 'capturePriest');
  // Both transports go, in case one is shot down; nobody else is sent after them.
  assert.equal(sent().length, 2);
  world.step(sent());
  assert.ok(world.drainEvents().every((event) => event.what !== 'rejected'));
  assert.deepEqual(sent(), []);
});

test('with no geyser to walk to, the AI buys a transport that flies and sends it out', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 5000;

  // Deleting from a Map while walking it is safe.
  for (const e of world.entities.values()) {
    if (e.kind === 'transport' && e.owner === 2) {
      world.entities.delete(e.id);
    }
  }

  // A Cloud Floater takes Energy of three sources: the Temple and two Generators.
  world.spawnBuilding('rainbattery', 2, 141, 83);
  world.spawnBuilding('rainbattery', 2, 145, 83);
  const order = aiMove(world, { player: 2 }).find(
    (c) => c.t === 'build' && c.type === 'rainballoon',
  );
  assert.ok(order);
  world.step([order]);
  const sent = aiMove(world, { player: 2 }).find((c) => c.t === 'collect');
  assert.ok(sent);
  world.step([sent]);
  const balloon = [...world.entities.values()].find((e) => e.kind === 'transport' && e.owner === 2);
  assert.equal(balloon?.kind === 'transport' && balloon.goal, 'collect');
});

test("transports follow the geysers in reach: one each and a spare, within the level's most", () => {
  assert.equal(wantedTransports(0, 3), 1);
  assert.equal(wantedTransports(1, 3), 2);
  assert.equal(wantedTransports(5, 3), 3);
  assert.equal(wantedTransports(5, 4), 4);
});

test('an idle transport fetches a crystal lying on the ground before it goes mining', () => {
  const world = mk();
  const temple = world.templeOf(2)!;
  const t = world.spawnTransport('rainwalker', 2, temple.x - 2, temple.y + 2);
  const crystal = world.spawnCrystal(t, 200);
  crystal.carriedBy = null;
  crystal.x = temple.x - 4;
  crystal.y = temple.y + 2;
  const order = aiMove(world.view(), { player: 2 }).find((c) => c.t === 'pickupCrystal');
  assert.ok(order && order.t === 'pickupCrystal' && order.crystal === crystal.id);
  world.step([order]);
  const sent = world.entities.get(order.transport);
  assert.equal(sent?.kind === 'transport' && sent.goal, 'pickup');
});

test('a crystal under guns that would kill the transport is left for one farther off', () => {
  const world = mk();
  // On the AI's island (140-160 x 82-98): the transport in the south-west corner.
  const t = world.spawnTransport('sunwalker', 2, 142, 96);

  for (const e of world.entities.values()) {
    if (e.kind === 'transport' && e.id !== t.id) {
      world.entities.delete(e.id);
    }
  }

  const drop = (x: number, y: number) => {
    const crystal = world.spawnCrystal(t, 200);
    crystal.carriedBy = null;
    [crystal.x, crystal.y] = [x, y];
    return crystal.id;
  };

  t.carrying = null;
  const far = drop(142, 84);
  const near = drop(148, 96);
  t.carrying = null;
  const fetched = (difficulty: Difficulty) =>
    aiMove(world.view(), { player: 2, difficulty }).flatMap((c) =>
      c.t === 'pickupCrystal' && c.transport === t.id ? [c.crystal] : [],
    );
  assert.deepEqual(fetched('prince'), [near]);

  for (let i = 0; i < 6; i++) {
    world.spawnBuilding('sunarcher', 1, 152, 84 + i * 2);
  }

  assert.deepEqual(fetched('prince'), [far]);
});

test('the transports with the shortest way go for a downed priest, nearest first', () => {
  const world = mk();
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1;
  world.addIsland(70, 99, 85, 1, 2);
  world.addIsland(70, 99, 5, 45, 2);
  world.invalidateTerrain();
  const near = world.spawnTransport('rainwalker', 2, 72, 140);
  world.spawnTransport('rainwalker', 2, 151, 97);
  world.spawnTransport('rainwalker', 2, 153, 97);
  const sent = aiMove(world.view(), { player: 2 }).filter((c) => c.t === 'capturePriest');
  assert.equal(sent.length, 2);
  assert.ok(sent[0]!.t === 'capturePriest' && sent[0]!.transport === near.id);
});

test('a transport puts its crystal down to go for an enemy Priest who is down', () => {
  const world = mk();
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1;
  world.addIsland(70, 99, 85, 1, 2);
  world.addIsland(70, 99, 5, 45, 2);
  world.invalidateTerrain();
  const loaded = world.spawnTransport('rainwalker', 2, 72, 140);
  const crystal = world.spawnCrystal(loaded, 200);
  loaded.carrying = crystal.id;
  const orders = aiMove(world.view(), { player: 2 }).filter(
    (c) => 'transport' in c && c.transport === loaded.id,
  );
  assert.deepEqual(
    orders.slice(-2).map((c) => c.t),
    ['dropCargo', 'capturePriest'],
  );
  world.step(orders);
  assert.equal(loaded.goal, 'capture');
  assert.equal(loaded.carrying, null);
});

test('an enemy Priest down where nothing walks is flown off, by a transport bought for it', () => {
  const world = equipWorkshops(mk());
  const [player, priest] = [world.players.get(2)!, world.priestOf(1)!];
  player.storm = 5000;
  priest.state = 'down';
  priest.hp = 1;
  // A Cloud Floater takes Energy of three sources: the Temple and two Generators.
  world.spawnBuilding('rainbattery', 2, 141, 83);
  world.spawnBuilding('rainbattery', 2, 145, 83);
  const orders = () => aiMove(world.view(), { player: 2, difficulty: 'emperor' });
  // The transports on foot have no way to him, and are not sent.
  const bought = orders();
  assert.ok(!bought.some((c) => c.t === 'capturePriest'));
  const balloon = bought.find((c) => c.t === 'build' && c.type === 'rainballoon');
  assert.ok(balloon);
  world.step([balloon]);
  const sent = orders();
  assert.ok(!sent.some((c) => c.t === 'build' && c.type === 'rainballoon')); // one is enough
  const fetch = sent.find((c) => c.t === 'capturePriest');
  assert.ok(fetch);
  world.step([fetch]);

  for (let i = 0; i < 120 * TPS && world.priestOf(1)!.state !== 'chained'; i++) {
    priest.hp = 1; // guns would keep him down while the transport comes
    world.step(i % MOVE === 0 ? orders().filter((c) => c.t === 'capturePriest') : []);
  }

  assert.equal(world.priestOf(1)!.state, 'chained');
});

test('a balloon flies round the guns on the straight way to a fallen Priest and home with him', () => {
  const world = mk();
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  const home = world.templeOf(2)!;
  const balloon = world.spawnTransport('rainballoon', 2, home.x - 2, home.y + 4);
  const orders = () =>
    aiMove(world.view(), { player: 2, difficulty: 'emperor' }).filter(
      (c) => (c.t === 'capturePriest' || c.t === 'moveTransport') && c.transport === balloon.id,
    );
  // Nothing on the way: straight to him.
  assert.deepEqual(
    orders().map((c) => c.t),
    ['capturePriest'],
  );
  // Four Disc Throwers half way: twice what the balloon has to lose.
  world.addIsland(106, 116, 10, 10, 1);

  for (const [x, y] of [
    [107, 117],
    [111, 117],
    [107, 121],
    [111, 121],
  ] as const) {
    world.spawnBuilding('sunarcher', 1, x, y);
  }

  world.invalidateTerrain();
  assert.deepEqual(
    orders().map((c) => c.t),
    ['moveTransport'],
  );

  for (let i = 0; i < 180 * TPS && world.priestOf(1)!.state !== 'chained'; i++) {
    priest.hp = 1; // guns would keep him down while the balloon comes
    world.step(i % TPS === 0 ? orders() : []);
  }

  assert.equal(world.priestOf(1)!.state, 'chained');
  assert.equal(balloon.hp, balloon.hpMax);
});

test('a transport on foot is not sent for a downed Priest through fire that would kill it', () => {
  const world = mk();
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1;
  world.addIsland(70, 99, 85, 1, 2);
  world.addIsland(70, 99, 5, 45, 2);
  world.invalidateTerrain();

  for (const e of world.entities.values()) {
    if (e.kind === 'transport') {
      e.hp = 50; // as weak as a Golem
    }
  }

  const sent = () =>
    aiMove(world.view(), { player: 2 }).filter((command) => command.t === 'capturePriest').length;
  assert.equal(sent(), 1);
  // A battery of the enemy's beside the only way there.
  world.addIsland(76, 118, 6, 12, 1);

  for (const y of [118, 122, 126]) {
    world.spawnBuilding('sunarcher', 1, 77, y);
  }

  world.invalidateTerrain();
  assert.equal(sent(), 0);
});

test('a transport leaves a geyser under fire alone while another remains, unless told not to', () => {
  const world = mk();
  world.players.get(2)!.storm = 100;
  const temple = world.templeOf(2)!;
  // Two geysers on the AI's island; a Disc Thrower of the idle side covers the nearer.
  const hot = world.addGeyser(temple.x - 4, temple.y + 12, 2000, false);
  const calm = world.addGeyser(temple.x + 13, temple.y - 1, 2000, false);
  world.spawnBuilding('sunarcher', 1, hot.x - 4, hot.y);
  const t = world.spawnTransport('rainwalker', 2, temple.x + 6, temple.y + 12);
  const to = (options: object) =>
    aiMove(world.view(), { player: 2, ...options }).find(
      (c) => c.t === 'collect' && c.transport === t.id,
    );
  const careful = to({});
  assert.ok(careful?.t === 'collect' && careful.geyser === calm.id);
  const told = to({ avoidDanger: false });
  assert.ok(told?.t === 'collect' && told.geyser === hot.id);
});

test('a transport on its way to a geyser turns for another when guns on the way would kill it', () => {
  const world = mk();
  // On the AI's island (140-160 x 82-98): the transport in the north-west corner, a geyser in
  // the south-east and one in the south-west.
  const t = world.spawnTransport('sunwalker', 2, 142, 84);
  const near = world.addGeyser(158, 96, 2000, false);
  const far = world.addGeyser(142, 96, 2000, false);
  world.step([{ t: 'collect', player: 2, transport: t.id, geyser: near.id }]);
  assert.equal(t.goal, 'collect');

  // Enemy guns over the eastern half of the island: more damage over the walk than it has hit
  // points, while the way south-west stays out of their reach.
  for (let i = 0; i < 6; i++) {
    world.spawnBuilding('sunarcher', 1, 156, 84 + i * 2);
  }

  const orders = aiMove(world.view(), { player: 2, difficulty: 'prince' }).filter(
    (c) => c.t === 'collect' && c.transport === t.id,
  );
  assert.equal(orders.length, 1, JSON.stringify(orders));
  assert.ok(orders[0]!.t === 'collect' && orders[0].geyser === far.id);
});

test('no crystal is picked up with nowhere to take it to', () => {
  const world = mk();
  const { x, y } = world.templeOf(2)!;
  const carrier = world.spawnTransport('sunwalker', 2, x - 2, y);
  world.spawnCrystal(carrier, 200).carriedBy = null;
  const picked = () => aiMove(world.view(), { player: 2 }).some((c) => c.t === 'pickupCrystal');
  assert.ok(picked());
  world.entities.delete(world.templeOf(2)!.id);
  assert.ok(!picked());
});

test('a transport that holds a captive and has no way home has the bridge come to it', () => {
  const world = mk();
  world.addIsland(120, 84, 10, 10, 0);
  world.invalidateTerrain();
  const captive = world.priestOf(1)!;
  const carrier = world.spawnTransport('sunwalker', 2, 124, 88);
  carrier.carrying = captive.id;
  captive.state = 'carried';
  captive.carriedBy = carrier.id;
  [captive.x, captive.y] = [124, 88];
  const told: string[] = [];
  aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory(), (line) =>
    told.push(line),
  );
  const targets = told.find((line) => line.includes('bridge targets')) ?? '';
  assert.match(targets, /best first: the one cut off at 124,88/);
});

test('transports with no way home are not counted among those a side has', () => {
  const world = mk();
  world.addIsland(120, 84, 10, 10, 0);
  world.invalidateTerrain();
  world.players.get(2)!.storm = 2000;

  for (const t of [...world.entities.values()]) {
    if (t.kind === 'transport' && t.owner === 2) {
      world.entities.delete(t.id);
    }
  }

  const bought = () =>
    aiMove(world.view(), { player: 2, difficulty: 'emperor' }).some(
      (c) => c.t === 'build' && defs.get(c.type)!.cls === 'Ground Transport',
    );
  const [here, away] = [world.templeOf(2)!, { x: 124, y: 88 }];
  const crew = Array.from({ length: DIFFICULTY.emperor.maxTransports }, () =>
    world.spawnTransport('sunwalker', 2, here.x - 1, here.y),
  );
  assert.ok(!bought());

  for (const t of crew) {
    [t.x, t.y] = [away.x, away.y];
  }

  assert.ok(bought());
});

test("a transport mines the geyser of an enemy that it has a way to, and leaves an ally's alone", () => {
  const collects = (allied: boolean) => {
    const world = mk();
    const temple = world.templeOf(2)!;

    for (const e of world.entities.values()) {
      if (e.kind === 'geyser') {
        world.entities.delete(e.id);
      }
    }

    // A geyser by the computer's Temple, on ground the other side came to first.
    const geyser = world.addGeyser(temple.x + 13, temple.y - 1, 2000, false);

    for (let y = geyser.y - 1; y <= geyser.y + 1; y++) {
      for (let x = geyser.x - 1; x <= geyser.x + 1; x++) {
        world.owner[world.at(x, y)] = 1;
      }
    }

    if (allied) {
      world.players.get(1)!.allies.push(2);
      world.players.get(2)!.allies.push(1);
    }

    world.spawnTransport('rainwalker', 2, temple.x - 2, temple.y + 2);
    world.invalidateTerrain();
    const orders = aiMove(world.view(), { player: 2 }).filter((c) => c.t === 'collect');
    world.step(orders);
    assert.ok(world.drainEvents().every((event) => event.what !== 'rejected'));
    return orders.some((c) => c.t === 'collect' && c.geyser === geyser.id);
  };

  assert.ok(collects(false));
  assert.ok(!collects(true));
});
