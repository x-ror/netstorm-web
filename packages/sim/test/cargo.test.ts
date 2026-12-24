import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TPS } from '../src/index.js';
import { footOf, hitBox } from '../src/rules/reach.js';
import { defs } from './data.js';
import { aimed, mk, run } from './shooting.js';

const to = (x: number, y: number) => (cell: [number, number]) => cell[0] === x && cell[1] === y;

test('transports cut across island ground diagonally, but step onto bridge straight', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 0, 20, 20, 1);
  // Three diagonal steps instead of six straight ones.
  assert.deepEqual(world.findPath(1, 2, 2, to(5, 5)), [
    [3, 3],
    [4, 4],
    [5, 5],
  ]);
  // A bridge off the east shore (x = 19) is entered straight on, never across its corner.
  world.terrain[5 * 256 + 20] = 2;
  world.owner[5 * 256 + 20] = 1;
  assert.deepEqual(world.findPath(1, 19, 4, to(20, 5)), [
    [19, 5],
    [20, 5],
  ]);
  // The inside of a building in the way of one of the straight steps closes the diagonal past it;
  // the edge of its footprint does not.
  aimed(world.spawnBuilding('suncannon', 1, 10, 9));
  assert.equal(world.findPath(1, 12, 10, to(11, 9))!.length, 2);
  assert.equal(world.findPath(1, 9, 9, to(10, 8))!.length, 1);
});

test('a Bulf takes two crystals from a geyser at once', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'thunder', 0, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('thundervortex', 1, 20, 20);
  const bulf = world.spawnTransport('bulf', 1, 30, 30);
  const geyser = world.addGeyser(60, 40);
  const stock = geyser.stock;
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: bulf.id, geyser: geyser.id }),
    null,
  );

  while (bulf.carrying === null) {
    world.step();
  }

  assert.equal(stock - geyser.stock, 400);

  while (bulf.carrying !== null) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 400);
});

test('a Crystal Crab robs an enemy transport on its cell, but not a fellow Crab', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'rain', 0, []);
  world.addPlayer(2, 'Red', 'thunder', 0, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('rainvortex', 1, 20, 20);
  const load = (type: string, x: number, value: number) => {
    const victim = world.spawnTransport(type, 2, x, 50);
    victim.carrying = world.spawnCrystal(victim, value).id;
    victim.path = [[x, 51]];
    return victim;
  };
  const golem = load('sunwalker', 50, 200);
  const bulf = load('bulf', 60, 400);
  const fellow = load('rainwalker', 70, 200);
  const crabs = [50, 60, 70].map((x) => world.spawnTransport('rainwalker', 1, x, 50));
  world.step();
  // The Golem is left with nothing and stands still.
  assert.equal(golem.carrying, null);
  assert.deepEqual([golem.goal, golem.path.length], ['idle', 0]);
  assert.equal(crabs[0]!.goal, 'home');
  assert.deepEqual(
    world.drainEvents().flatMap((e) => (e.what === 'stolen' ? [e.data.crab] : [])),
    [crabs[0]!.id, crabs[1]!.id],
  );
  // A Crab carries one crystal, so the Bulf keeps the other of its two.
  const kept = world.entities.get(bulf.carrying!)!;
  const taken = world.entities.get(crabs[1]!.carrying!)!;
  assert.ok(kept.kind === 'crystal' && taken.kind === 'crystal');
  assert.deepEqual([kept.value, taken.value], [200, 200]);
  assert.notEqual(fellow.carrying, null);
  assert.equal(crabs[2]!.carrying, null);
});

test('a Golem walks off a broken bridge; other transports stop at the gap', () => {
  const world = mk();
  world.addIsland(0, 30, 50, 20, 1);
  const send = (type: string, y: number) => {
    for (let x = 50; x < 56; x++) {
      world.terrain[world.at(x, y)] = 2;
    }

    const t = world.spawnTransport(type, 1, 49, y);
    t.path = [50, 51, 52, 53, 54].map((x) => [x, y] as [number, number]);
    world.terrain[world.at(53, y)] = 0;
    return t;
  };
  const golem = send('sunwalker', 40);
  const bulf = send('bulf', 44);

  for (let i = 0; i < 5 * TPS; i++) {
    world.step();
  }

  assert.ok(!world.entities.has(golem.id));
  assert.deepEqual([bulf.x, bulf.hp], [52, bulf.hpMax]);
});

test('the Priest carries crystals like a transport, and drops his load when he goes down', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('windvortex', 1, 20, 20);
  const priest = world.addPriest(1, 30, 30);
  const geyser = world.addGeyser(40, 30);
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: priest.id, geyser: geyser.id }),
    null,
  );

  while (world.players.get(1)!.storm === 0) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 200);
  // He goes back for more, as a transport does.
  assert.equal(priest.goal, 'collect');

  while (priest.carrying === null) {
    world.step();
  }

  const crystal = world.entities.get(priest.carrying!)!;
  priest.hp = 10;
  world.step();
  assert.equal(priest.state, 'down');
  assert.equal(priest.carrying, null);
  assert.ok(crystal.kind === 'crystal' && crystal.carriedBy === null);
  assert.deepEqual([crystal.x, crystal.y], [priest.x, priest.y]);
});

test('the cell of an Aerial Transport is the far one of its footprint', () => {
  const ship = defs.get('windballoon')!;
  assert.deepEqual(footOf(ship, { x: 50, y: 50 }), { x: 47, y: 47, fx: 4, fy: 4 });
  assert.deepEqual(footOf(defs.get('sunwalker')!, { x: 50, y: 50 }), { x: 50, y: 50 });
  const { x0, x1, y1 } = hitBox(ship, { x: 50, y: 50 });
  assert.deepEqual([x0, x1, y1], [47, 50, 50]);

  // Laid on four cells by four, it stands on them.
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 9000, ['windballoon']);
  world.addIsland(0, 0, 60, 60, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  world.spawnBuilding('windbattery', 1, 20, 10);
  world.spawnBuilding('windbattery', 1, 24, 10);
  const shop = world.spawnBuilding('windfactory', 1, 10, 20);
  shop.upgrades = 3;
  shop.slots = ['windballoon'];
  assert.equal(world.apply({ t: 'build', player: 1, type: 'windballoon', x: 20, y: 20 }), null);
  const laid = [...world.entities.values()].find(({ kind }) => kind === 'transport')!;
  assert.deepEqual([laid.x, laid.y], [23, 23]);
});

test('an Aerial Transport flies over the sky to a geyser and back', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 30, 30, 20, 1);
  world.spawnBuilding('windvortex', 1, 10, 36);
  const balloon = world.spawnTransport('sunballoon', 1, 25, 40);
  const golem = world.spawnTransport('sunwalker', 1, 25, 42);
  const geyser = world.addGeyser(60, 40); // on an islet of its own, no bridge to it
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: geyser.id }),
    'no path',
  );
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: balloon.id, geyser: geyser.id }),
    null,
  );
  run(world, 40);
  assert.ok(world.players.get(1)!.storm >= 200);
  assert.equal(balloon.hp, balloon.hpMax);
  // It flies a straight line, not all its diagonal steps first: no cell is a cell off the line.
  const way = world.wayOf(
    balloon,
    (cell) => cell[0] === balloon.x + 12 && cell[1] === balloon.y + 4,
  )!;
  assert.equal(way.length, 12);

  for (const [index, [x, y]] of way.entries()) {
    assert.equal(x, balloon.x + index + 1);
    assert.ok(Math.abs(y - balloon.y - ((index + 1) * 4) / 12) < 1, `${x},${y}`);
  }
});

test('a cannon hits an Aerial Transport that stands, and none in flight; archers hit both', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const balloon = world.spawnTransport('sunballoon', 1, 48, 39);
  balloon.aloft = true;
  balloon.path = Array.from({ length: 8 }, (_, i) => [49 + i, 39]);
  const cannon = aimed(world.spawnBuilding('suncannon', 2, 40, 39, 1));
  world.spawnBuilding('thunderfence', 2, 30, 39);
  world.spawnBuilding('thunderfence', 2, 60, 39);
  run(world, 3);
  assert.equal(balloon.hp, balloon.hpMax);
  const vander = world.spawnBuilding('thunderarcher', 2, 54, 44);
  world.step();
  assert.equal(vander.target, balloon.id);
  const crossbow = world.spawnBuilding('windarcher', 2, 53, 46, 0);
  world.step();
  assert.equal(crossbow.target, balloon.id);
  assert.equal(cannon.target, null);
  // It has eleven of its forty-four to go, and is out of reach of the cannon till they are done.
  balloon.hp = balloon.hpMax;
  balloon.path = [];
  balloon.aloft = false;
  balloon.climbing = 6;
  world.entities.delete(crossbow.id);
  world.entities.delete(vander.id);
  cannon.cooldown = 0;
  world.step();
  assert.equal(balloon.climbing, 5);
  assert.equal(cannon.target, null);
  cannon.cooldown = 0;
  world.step();
  assert.equal(cannon.target, balloon.id);
});

test('half the shots at a Cloud Floater miss, and it mends while it carries a crystal', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const cloud = world.spawnTransport('rainballoon', 1, 50, 40);
  world.spawnBuilding('thunderarcher', 2, 54, 44);
  cloud.hp = 1000;
  run(world, 10);
  // A strike of 35 each second, and neither all nor none of them land.
  const hits = (1000 - cloud.hp) / 35;
  assert.ok(Number.isInteger(hits) && hits > 0 && hits < 9, `${hits} hits`);
  const fresh = world.spawnTransport('rainballoon', 1, 10, 10);
  fresh.hp = 100;
  fresh.carrying = world.spawnCrystal(fresh, 200).id;
  run(world, 10);
  assert.equal(fresh.hp, 150);
});

test('where a mission allows it, a transport picks up a friendly Priest and is sent home with him', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, [], { allies: [2] });
  world.addPlayer(2, 'Friend', 'rain', 0, []);
  world.addIsland(0, 0, 120, 100, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const golem = world.spawnTransport('sunwalker', 1, 30, 30);
  const priest = world.addPriest(2, 32, 30);
  const order = { t: 'capturePriest', player: 1, transport: golem.id, target: priest.id } as const;
  assert.equal(world.apply(order), 'bad target');
  world.anyCapture = true;
  assert.equal(world.apply(order), null);
  const events = () => world.drainEvents().map((event) => event.what);
  run(world, 5);
  assert.ok(events().includes('captured'));
  // It waits for the player, who sets him down on his own island.
  assert.deepEqual([priest.state, golem.goal, golem.path.length], ['carried', 'idle', 0]);
  assert.equal(world.apply({ t: 'dropCargo', player: 1, transport: golem.id }), null);
  assert.ok(events().includes('saved'));
  assert.equal(priest.state, 'normal');
  assert.equal(world.players.get(2)!.alive, true);
});

test('a carrier drops its cargo where it stands, and a friend set down on its island is saved', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, [], { allies: [2] });
  world.addPlayer(2, 'Friend', 'rain', 0, []);
  world.addIsland(0, 0, 60, 60, 1);
  world.addIsland(70, 0, 20, 20, 0);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const golem = world.spawnTransport('sunwalker', 1, 30, 30);
  const drop = { t: 'dropCargo', player: 1, transport: golem.id } as const;
  assert.equal(world.apply(drop), 'bad target'); // nothing to drop
  const crystal = world.spawnCrystal(golem, 200);
  golem.carrying = crystal.id;
  golem.goal = 'home';
  golem.path = [[31, 30]];
  assert.equal(world.apply(drop), null);
  assert.deepEqual([golem.carrying, golem.goal, golem.path.length], [null, 'idle', 0]);
  assert.deepEqual([crystal.carriedBy, crystal.x, crystal.y], [null, 30, 30]);

  // A friendly Priest: set down on neutral ground he is merely free, on the carrier's island saved.
  const priest = world.addPriest(2, 75, 5);
  const carry = (x: number, y: number) => {
    world.occupant[world.at(priest.x, priest.y)] = 0;
    priest.state = 'carried';
    priest.carriedBy = golem.id;
    golem.carrying = priest.id;
    golem.x = x;
    golem.y = y;
    world.drainEvents();
    assert.equal(world.apply(drop), null);
    return world.drainEvents().map((event) => event.what);
  };
  assert.deepEqual(carry(76, 6), ['released']);
  assert.deepEqual(carry(30, 30), ['released', 'saved']);
  assert.equal(priest.state, 'normal');
});

test('a geyser spent on an island is gone; one in open sky stays, empty', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 0, 60, 60, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const inland = world.addGeyser(30, 30, 200, false);
  const golem = world.spawnTransport('sunwalker', 1, 28, 30);
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: inland.id }),
    null,
  );

  // It takes the last crystal: the geyser is gone and its ground is free, while the Golem carries
  // the crystal home with nowhere to go back to. The state stays sound all the while.
  for (let i = 0; i < 3 * TPS; i++) {
    world.step();
  }

  assert.ok(!world.entities.has(inland.id));
  assert.equal(world.occupant[world.at(30, 30)], 0);
  assert.equal(golem.goal, 'home');
  world.snapshot();

  for (let i = 0; i < 60 * TPS; i++) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 200);
  assert.equal(golem.goal, 'idle');

  // In open sky, on its own islet at the end of a bridge: it stays where it is, spent.
  const adrift = world.addGeyser(70, 30, 200);

  for (let x = 60; x < 69; x++) {
    world.terrain[world.at(x, 30)] = 2;
    world.owner[world.at(x, 30)] = 1;
  }

  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: adrift.id }),
    null,
  );

  for (let i = 0; i < 90 * TPS; i++) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 400);
  assert.deepEqual([world.entities.has(adrift.id), adrift.stock], [true, 0]);
});
