import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, aiAlignment, aiMove, TPS, CRYSTAL_VALUE, type Crystal } from '../src/index.js';
import { defs } from './data.js';

function mk() {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(10, 10, 60, 40, 1);
  world.spawnBuilding('windvortex', 1, 12, 12);
  return world;
}

function run(world: World, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    world.step();
  }
}

const crystalOf = (world: World, id: number | null) => world.entities.get(id!) as Crystal;

test('a transport goes where it is sent, with whatever it holds', () => {
  const world = mk();
  const golem = world.spawnTransport('sunwalker', 1, 40, 30);
  const go = (transport: number, x: number, y: number, player = 1) =>
    world.apply({ t: 'moveTransport', player, transport, x, y });
  assert.equal(go(golem.id, 45, 30), null);
  run(world, 5 * TPS);
  assert.deepEqual([golem.x, golem.y, golem.goal, golem.path.length], [45, 30, 'idle', 0]);

  // Nowhere to walk, not its player's, not a transport at all: it stays as it is.
  assert.equal(go(golem.id, 90, 30), 'no path');
  assert.equal(go(golem.id, 41, 30, 2), 'bad target');
  assert.equal(go(world.templeOf(1)!.id, 41, 30), 'bad target');

  // The order ends an errand.
  const geyser = world.addGeyser(60, 30, 400, false);
  world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: geyser.id });
  assert.equal(go(golem.id, 44, 30), null);
  assert.deepEqual([golem.goal, golem.target], ['idle', null]);

  // A crystal it takes along, and banks it only where the way ends at the Temple.
  const crystal = world.spawnCrystal(golem, CRYSTAL_VALUE);
  golem.carrying = crystal.id;
  go(golem.id, 42, 30);
  run(world, 5 * TPS);
  assert.deepEqual([golem.x, golem.carrying, golem.goal], [42, crystal.id, 'idle']);
  const temple = world.templeOf(1)!;
  const { storm } = world.players.get(1)!;
  assert.equal(go(golem.id, temple.x + temple.fx, temple.y + 1), null);
  run(world, 40 * TPS);
  assert.equal(golem.carrying, null);
  assert.equal(world.players.get(1)!.storm, storm + CRYSTAL_VALUE);

  // One that flies crosses open sky and waits over it.
  const balloon = world.spawnTransport('sunballoon', 1, 40, 30);
  assert.equal(go(balloon.id, 90, 30), null);
  run(world, 60 * TPS);
  assert.deepEqual([balloon.x, balloon.y], [90, 30]);
});

test('a Crab takes a captive Priest and stays; the robbed Golem stops; never its own Priest', () => {
  const world = mk();
  const golem = world.spawnTransport('sunwalker', 1, 40, 30);
  const red = world.addPriest(2, 41, 30);
  red.state = 'carried';
  red.carriedBy = golem.id;
  golem.carrying = red.id;
  golem.path = [
    [41, 30],
    [42, 30],
  ];
  const crab = world.spawnTransport('rainwalker', 2, 40, 30);
  // The Crab's owner's own Priest it leaves where he is.
  run(world, 1);
  assert.equal(crab.carrying, null);
  assert.equal(golem.carrying, red.id);

  // A third side's Crab takes him from the Golem.
  world.addPlayer(3, 'Green', 'thunder', 0, []);
  const thief = world.spawnTransport('rainwalker', 3, golem.x, golem.y);
  run(world, 1);
  assert.equal(thief.carrying, red.id);
  assert.deepEqual([golem.carrying, golem.path, golem.goal], [null, [], 'idle']);
  assert.deepEqual([thief.path, thief.goal], [[], 'idle']);
});

test('a Bulf takes two crystals only from two crystals’ worth, tops one up, drops one at a time', () => {
  const world = mk();
  const g = world.addGeyser(30, 30, 300, false);
  const bulf = world.spawnTransport('bulf', 1, 31, 30);
  assert.equal(world.apply({ t: 'collect', player: 1, transport: bulf.id, geyser: g.id }), null);
  run(world, 1);
  assert.equal(crystalOf(world, bulf.carrying).value, CRYSTAL_VALUE);
  assert.equal(g.stock, 100);

  // Holding one, it may be sent for another: from the ground or from a geyser.
  const ground = world.spawnCrystal(bulf, CRYSTAL_VALUE);
  ground.carriedBy = null;
  [ground.x, ground.y] = [32, 31];
  bulf.path = [];
  assert.equal(
    world.apply({ t: 'pickupCrystal', player: 1, transport: bulf.id, crystal: ground.id }),
    null,
  );
  run(world, 1 * TPS);
  assert.equal(crystalOf(world, bulf.carrying).value, 2 * CRYSTAL_VALUE);
  assert.ok(!world.entities.has(ground.id));

  bulf.path = [];
  assert.equal(world.apply({ t: 'dropCargo', player: 1, transport: bulf.id }), null);
  assert.equal(crystalOf(world, bulf.carrying).value, CRYSTAL_VALUE);
  assert.equal([...world.entities.values()].filter((e) => e.kind === 'crystal').length, 2);
});

test('an Aerial Transport rises and sinks 4/speed s at each end of a trip, and casts nothing aloft', () => {
  const world = mk();
  const balloon = world.spawnTransport('sunballoon', 1, 40, 20);
  balloon.spell = 'bombheal';
  balloon.path = [
    [41, 20],
    [42, 20],
  ];
  // Speed 2: two seconds up before it moves.
  run(world, 2 * TPS - 1);
  assert.equal(balloon.x, 40);
  assert.ok(balloon.aloft);
  assert.equal(world.apply({ t: 'castSpell', player: 1, transport: balloon.id }), 'not ready');
  run(world, 2 * TPS);
  assert.equal(balloon.x, 42);
  // Down again.
  assert.ok(!balloon.aloft);
  run(world, 2 * TPS);
  assert.equal(balloon.climbing, 0);
  world.players.get(1)!.storm = 1000;
  assert.equal(world.apply({ t: 'castSpell', player: 1, transport: balloon.id }), null);
});

/** A Golem of player 1 on (x, y) with the enemy's Priest in its hands. */
const withCaptive = (world: World, x: number, y: number) => {
  const golem = world.spawnTransport('sunwalker', 1, x, y);
  const red = world.addPriest(2, x, y);
  red.state = 'carried';
  red.carriedBy = golem.id;
  golem.carrying = red.id;
  const send = { t: 'capturePriest', player: 1, transport: golem.id, target: red.id } as const;
  return { golem, red, send };
};

test('a carrier lays its captive in the centre of the Altar, by its far side, and goes five cells off', () => {
  const world = mk();
  const altar = world.spawnBuilding('altar', 1, 30, 20);
  const [cx, cy] = [altar.x + 3, altar.y + 3];
  // Of the inside of the Altar only the way from the middle of its far side is open.
  const open: string[] = [];

  for (let y = altar.y + 1; y < altar.y + 6; y++) {
    for (let x = altar.x + 1; x < altar.x + 6; x++) {
      if (world.walkable(1, x, y)) {
        open.push(`${x - altar.x},${y - altar.y}`);
      }
    }
  }

  assert.deepEqual(open, ['3,1', '3,2', '3,3']);
  const { golem, red, send } = withCaptive(world, altar.x + 8, altar.y + 8);
  // Until it is sent it stands.
  run(world, 3 * TPS);
  assert.deepEqual([golem.x, golem.y, red.state], [altar.x + 8, altar.y + 8, 'carried']);
  assert.equal(world.apply(send), null);

  while (red.state === 'carried') {
    world.step();
  }

  assert.deepEqual([red.state, red.x, red.y, red.chainedAt], ['chained', cx, cy, altar.id]);
  assert.deepEqual([golem.x, golem.y, golem.carrying, golem.goal], [cx, cy, null, 'idle']);
  run(world, 30 * TPS);
  assert.equal(golem.path.length, 0);
  assert.equal(Math.abs(golem.x - cx) + Math.abs(golem.y - cy), 5);

  // The circle holds one: the next carrier goes off with its captive still in its hands.
  const next = withCaptive(world, altar.x + 3, altar.y - 2);
  assert.equal(world.apply(next.send), null);
  run(world, 30 * TPS);
  assert.deepEqual([next.red.state, next.golem.carrying], ['carried', next.red.id]);
  assert.equal(Math.abs(next.golem.x - cx) + Math.abs(next.golem.y - cy), 5);
});

test('a carrier whose Altar falls on the way goes to its place and stands there with the captive', () => {
  const world = mk();
  const altar = world.spawnBuilding('altar', 1, 30, 20);
  const { golem, red, send } = withCaptive(world, altar.x + 8, altar.y + 8);
  assert.equal(world.apply(send), null);
  run(world, TPS);
  assert.ok(golem.path.length > 0);
  altar.hp = 0;
  run(world, 30 * TPS);
  assert.deepEqual([golem.x, golem.y], [altar.x + 3, altar.y + 3]);
  assert.deepEqual([golem.goal, golem.carrying, red.state], ['idle', red.id, 'carried']);
  // Another Altar can be told it.
  world.spawnBuilding('altar', 1, 20, 25);
  assert.equal(world.apply(send), null);
});

test('a captive is chained on an Altar of an ally too, whose Priest sacrifices him', () => {
  const world = mk();
  world.addPlayer(3, 'Friend', 'sun', 0, [], { allies: [1] });
  world.addIsland(70, 10, 20, 40, 3);
  const altar = world.spawnBuilding('altar', 3, 75, 20);
  const foe = world.spawnBuilding('altar', 2, 75, 35);
  const { golem, red, send } = withCaptive(world, 65, 24);
  assert.equal(world.apply(send), 'no altar'); // of its own
  const to = (b: { x: number; y: number }) =>
    world.apply({
      t: 'moveTransport',
      player: 1,
      transport: golem.id,
      x: b.x + 3,
      y: b.y + 3,
    });
  assert.equal(to(foe), null);
  run(world, 40 * TPS);
  assert.equal(red.state, 'carried');
  assert.equal(to(altar), null);
  assert.deepEqual([golem.goal, golem.target], ['altar', altar.id]);
  run(world, 60 * TPS);
  assert.deepEqual([red.state, red.chainedAt, golem.carrying], ['chained', altar.id, null]);
  const friend = world.addPriest(3, altar.x - 1, altar.y);
  run(world, 20 * TPS);
  assert.ok(red.runes > 0 && friend.state === 'normal');
});

test('in multiplayer the Sacrifice does not begin in the first 120 s, though the captive is chained', () => {
  const world = mk();
  world.multiplayer = true;
  const altar = world.spawnBuilding('altar', 1, 30, 20);
  const { red, send } = withCaptive(world, altar.x + 3, altar.y - 1);
  const blue = world.addPriest(1, altar.x - 5, altar.y);
  assert.equal(world.apply(send), null);
  run(world, 10 * TPS);
  assert.equal(red.state, 'chained');
  // Sent to sacrifice him, the Priest refuses; merely standing by he does not begin.
  const kill = { t: 'movePriest', player: 1, x: altar.x, y: altar.y + 1 } as const;
  assert.equal(world.apply(kill), 'too early');
  assert.equal(world.apply({ ...kill, x: altar.x - 1 }), null);
  run(world, 60 * TPS);
  assert.deepEqual([blue.x, red.runes, red.runeTimer], [altar.x - 1, 0, 0]);
  run(world, 50 * TPS);
  assert.equal(world.apply(kill), null);
  run(world, 20 * TPS);
  assert.ok(red.runes > 0);
});

test('a unit goes up on an ally’s island that his ground joins to the player’s own', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 9000, ['sunblocker'], { allies: [2] });
  world.addPlayer(2, 'Green', 'rain', 0, []);
  world.addIsland(10, 10, 30, 20, 1);
  world.spawnBuilding('windvortex', 1, 12, 12);
  world.spawnBuilding('windbattery', 1, 36, 14);
  world.spawnBuilding('sunfactory', 1, 14, 22).slots.push('sunblocker');
  world.addIsland(40, 10, 20, 20, 2);
  world.addIsland(42, 40, 10, 10, 2); // the ally's, joined to nothing of Blue's
  const order = (x: number, y: number) => world.canBuild({ player: 1, type: 'sunblocker', x, y });
  assert.equal(order(42, 15), null);
  assert.equal(order(44, 42), 'blocked');
});

test('a computer’s Temple gives one Energy, a player’s two; its Knowledge is one of 16 alignments', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 9000, ['windarcher'], { ai: true });
  world.addIsland(10, 10, 30, 20, 1);
  world.spawnBuilding('windvortex', 1, 12, 12);
  world.spawnBuilding('windfactory', 1, 30, 22).slots.push('windarcher');
  // A Crossbow needs `ws`: two Energy, where the computer's Temple gives one.
  const order = { player: 1, type: 'windarcher', x: 22, y: 14 } as const;
  assert.equal(world.canBuild(order), 'no energy');
  world.players.get(1)!.ai = false;
  assert.equal(world.canBuild(order), null);

  assert.equal(aiAlignment(1).name, 'Summer');
  assert.ok(aiAlignment(1).tech.includes('windballoon'));
  assert.equal(aiAlignment(16).name, 'Sun');
  assert.equal(aiAlignment(150).name, 'Sun');
});

test('in multiplayer an idle computer Priest prays for the Devastation', () => {
  const world = mk();
  world.multiplayer = true;
  world.addPriest(1, 30, 30);
  const orders = aiMove(world, { player: 1, collect: false });
  assert.ok(orders.some((c) => c.t === 'pray' && c.spell === 'bombspecialone'));
  world.multiplayer = false;
  assert.ok(!aiMove(world, { player: 1, collect: false }).some((c) => c.t === 'pray'));
});

test('a Bulf and a Sail Skater lose time at a turn, the others none', () => {
  const ticks = (type: string, path: [number, number][]) => {
    const world = mk();
    world.addIsland(0, 0, 60, 60, 1);
    const walker = world.spawnTransport(type, 1, 30, 30);
    walker.path = path;

    while (walker.path.length > 0) {
      world.step();
    }

    return world.tick;
  };
  const straight = (): [number, number][] => [1, 2, 3, 4, 5, 6].map((i) => [30 + i, 30]);
  const bent = (): [number, number][] => [
    ...[1, 2, 3].map((i): [number, number] => [30 + i, 30]),
    ...[1, 2, 3].map((i): [number, number] => [33, 30 + i]),
  ];
  const lost = (type: string) => ticks(type, bent()) - ticks(type, straight());
  // A right angle at 180 degrees a second, and at 360.
  assert.ok(Math.abs(lost('bulf') - TPS / 2) <= 1);
  assert.ok(Math.abs(lost('windwalker') - TPS / 4) <= 1);
  assert.equal(lost('sunwalker'), 0);
});

test('one flood gives the ways that a search for each place would', () => {
  const world = mk();
  const golem = world.spawnTransport('sunwalker', 1, 40, 30);
  world.addIsland(90, 10, 10, 10, 1); // out of reach
  const wayTo = world.floodFrom(1, golem.x, golem.y);
  const places: [number, number][][] = [
    [[60, 45]],
    [
      [11, 40],
      [45, 12],
      [90, 10],
    ],
    [[golem.x, golem.y]],
    [[90, 10]],
    [[-1, 30]],
    [],
  ];
  const ways = places.map(wayTo);
  const among =
    (cells: [number, number][]) =>
    ([x, y]: [number, number]) =>
      cells.some((cell) => cell[0] === x && cell[1] === y);
  const searched = places.map((cells) => world.findPath(1, golem.x, golem.y, among(cells)));
  assert.deepEqual(ways, searched);
  assert.equal(ways[1]!.length > 0, true);
  assert.deepEqual(ways.slice(2), [[], null, null, null]);
  // The searches since have taken its place.
  assert.throws(() => wayTo([[60, 45]]), /flood is gone/);
});
