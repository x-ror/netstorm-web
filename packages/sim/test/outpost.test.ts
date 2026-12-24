import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, TPS, PIECE_HARDEN, Terrain, createSkirmish, siteFaults } from '../src/index.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';

function run(world: World, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    world.step();
  }
}

test('an Outpost takes a neutral island, takes crystals, and the most Outposts dominate', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 5000, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(10, 10, 20, 20, 1);
  world.spawnBuilding('windvortex', 1, 12, 12);
  world.addIsland(40, 10, 30, 20, 0);

  for (let x = 30; x < 40; x++) {
    world.terrain[world.at(x, 20)] = Terrain.Bridge;
    world.owner[world.at(x, 20)] = 1;
  }

  world.addPriest(1, 28, 20);
  // Within the Temple's Energy, which an Outpost needs one of.
  const order = { t: 'build', player: 1, type: 'outpost', x: 42, y: 15 } as const;
  // "Outposts are only available in multiplayer games."
  assert.equal(world.apply(order), 'unknown tech');
  world.players.get(1)!.tech.add('outpost');
  assert.equal(world.apply(order), null);
  assert.equal(world.owner[world.at(60, 25)], 0);
  run(world, 30 * TPS);
  assert.equal(world.owner[world.at(60, 25)], 1);
  assert.equal(world.depotsOf(1).length, 2);

  // A crystal brought to the Outpost is handed in there.
  const golem = world.spawnTransport('sunwalker', 1, 47, 17);
  golem.goal = 'home';
  golem.carrying = world.spawnCrystal(golem, 200).id;
  const before = world.players.get(1)!.storm;
  run(world, 3 * TPS);
  assert.equal(world.players.get(1)!.storm, before + 200);

  // The enemy matches it: nobody dominates. When his is destroyed the island is Blue's again.
  const rival = world.spawnBuilding('outpost', 2, 60, 22);
  rival.rising = 1;
  world.step();
  assert.equal(world.owner[world.at(60, 15)], 0);
  rival.hp = 0;
  world.step();
  assert.equal(world.owner[world.at(60, 15)], 1);
});

test('an Outpost processes crystals without a Temple, and a dry geyser sends on by the way', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(10, 10, 50, 40, 1);
  const golem = world.spawnTransport('sunwalker', 1, 16, 14);
  const dry = world.addGeyser(20, 14, 200);
  // Two more, the first of them the nearer as the crow flies, but round a wall of sky.
  const far = world.addGeyser(22, 40, 1000);
  const near = world.addGeyser(48, 14, 1000);

  for (let x = 10; x < 52; x++) {
    world.terrain[world.at(x, 30)] = Terrain.Sky;
  }

  world.invalidateTerrain();
  const order = { t: 'collect', player: 1, transport: golem.id, geyser: dry.id } as const;
  assert.equal(world.apply(order), 'no temple');
  world.spawnBuilding('outpost', 1, 12, 18);
  assert.equal(world.apply(order), null);

  for (let i = 0; i < 60 * TPS && golem.target !== near.id; i++) {
    world.step();
    assert.notEqual(golem.target, far.id);
  }

  assert.equal(world.players.get(1)!.storm, 200);
  assert.equal(golem.target, near.id);
});

test('a Temple counts as one Outpost when an island is shared out', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(10, 10, 40, 20, 0);
  const lordAfter = (type: string, owner: number, x: number) => {
    world.spawnBuilding(type, owner, x, 14).rising = 1;
    world.step();
    return world.owner[world.at(48, 28)];
  };
  assert.equal(lordAfter('windvortex', 1, 12), 1);
  assert.equal(lordAfter('outpost', 2, 22), 0);
  assert.equal(lordAfter('outpost', 2, 30), 2);
  assert.equal(lordAfter('outpost', 1, 38), 0);
});

test('an island is nobody’s without its Temple, until a Temple is built on it again', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 5000, ['suncannon']);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(10, 10, 30, 20, 1);
  world.addIsland(60, 10, 20, 20, 2);
  world.addPriest(1, 30, 20);
  const temple = world.spawnBuilding('windvortex', 1, 12, 12);
  temple.hp = 0;
  world.step();
  assert.equal(world.templeOf(1), undefined);
  assert.equal(world.owner[world.at(38, 28)], 0);
  assert.equal(world.owner[world.at(70, 20)], 2); // another island keeps its own

  // Nothing but a Temple goes up there, wherever the Priest can walk, and it takes the island.
  const at = { player: 1, x: 12, y: 12 } as const;
  assert.equal(world.canBuild({ ...at, type: 'sunfactory' }), 'blocked');
  assert.equal(world.canBuild({ ...at, type: 'windvortex', x: 62 }), 'blocked');
  assert.equal(world.apply({ t: 'build', ...at, type: 'windvortex' }), null);
  assert.equal(world.owner[world.at(38, 28)], 0);
  run(world, 30 * TPS);
  assert.ok(world.templeOf(1));
  assert.equal(world.owner[world.at(38, 28)], 1);
});

test('an islet laid beside an island is none of it, whoever comes to hold the island', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 5000, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(40, 10, 20, 20, 2);
  const [mine, beside] = [world.at(60, 15), world.at(59, 15)];

  // The map's own island has a number, an islet has none.
  for (let y = 10; y < 30; y++) {
    world.isles.fill(1, world.at(40, y), world.at(60, y));
  }

  const temple = world.spawnBuilding('rainvortex', 2, 45, 15);
  // Blue's Generator on an islet of its own, side by side with Red's island.
  world.addIsland(60, 14, 2, 2, 1);
  world.spawnBuilding('windbattery', 1, 60, 14).islet = true;
  // An Outpost of his on the next one takes nothing that it touches.
  world.addIsland(60, 16, 2, 2, 1);
  const outpost = world.spawnBuilding('outpost', 1, 60, 16);
  Object.assign(outpost, { islet: true, rising: 1 });
  world.step();
  assert.equal(outpost.rising, 0);
  assert.deepEqual([world.owner[mine], world.owner[beside]], [1, 2]);
  // Red's Temple falls: his island is nobody's, the islets stay Blue's.
  temple.hp = 0;
  world.step();
  assert.deepEqual([world.owner[mine], world.owner[beside]], [1, 0]);
});

/** Blue's Temple island, bridge from it to an unowned island, and Red's island beyond. */
function unowned(): World {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 5000, ['sunblocker', 'sunwalker']);
  world.addPlayer(2, 'Red', 'rain', 5000, ['sunblocker']);
  world.addIsland(10, 10, 20, 20, 1);
  world.spawnBuilding('windvortex', 1, 12, 12);
  world.spawnBuilding('sunbattery', 1, 24, 14);
  world.addIsland(40, 10, 30, 20, 0);
  world.addIsland(90, 10, 20, 20, 2);
  world.spawnBuilding('rainvortex', 2, 92, 12);
  equipWorkshops(world);

  for (let x = 30; x < 39; x++) {
    world.terrain[world.at(x, 20)] = Terrain.Bridge;
    world.owner[world.at(x, 20)] = 1;
  }

  world.invalidateTerrain();
  return world;
}

test('units go up on an unowned island once bridges join it to the Temple; it stays unowned', () => {
  const world = unowned();
  const p = world.players.get(1)!;
  const blocker = { player: 1, type: 'sunblocker', x: 42, y: 18 } as const;
  const foreign = () => siteFaults(world.view(), 1, world.def('sunblocker'), 42, 18).foreign;
  // One cell of sky between the bridge and the island.
  assert.equal(world.canBuild(blocker), 'blocked');
  assert.ok(foreign());
  p.hand.push({ piece: 0, age: PIECE_HARDEN });
  assert.equal(world.apply({ t: 'dropPiece', player: 1, hand: 0, x: 39, y: 20, rot: 1 }), null);
  assert.ok(!foreign());
  assert.equal(world.apply({ t: 'build', ...blocker }), null);
  // "Neutral Islands can also be claimed as your own with an Outpost", not with a bridge: the
  // enemy who bridges to it may build there as well, and a transport is laid only on own ground.
  assert.equal(world.owner[world.at(60, 25)], 0);
  assert.equal(world.canBuild({ player: 1, type: 'sunwalker', x: 48, y: 25 }), 'blocked');
  const rival = { player: 2, type: 'sunblocker', x: 64, y: 18 } as const;
  assert.equal(world.canBuild(rival), 'blocked');

  for (let x = 70; x < 90; x++) {
    world.terrain[world.at(x, 20)] = Terrain.Bridge;
    world.owner[world.at(x, 20)] = 2;
  }

  world.invalidateTerrain();
  assert.notEqual(world.canBuild(rival), 'blocked');
  // Nor does bridge go on from ground that is not the player's.
  p.hand.push({ piece: 0, age: PIECE_HARDEN });
  assert.equal(
    world.canDropPiece({ player: 1, hand: p.hand.length - 1, x: 50, y: 30, rot: 0 }),
    'not connected',
  );
});

test('the island of a fallen Temple takes the units of whoever is joined to it', () => {
  const world = unowned();
  const at = { player: 1, type: 'sunblocker', x: 94, y: 22 } as const;

  // Blue's bridges run all the way, over the unowned island, to Red's.
  for (const [from, to] of [
    [39, 40],
    [70, 90],
  ] as const) {
    for (let x = from; x < to; x++) {
      world.terrain[world.at(x, 20)] = Terrain.Bridge;
      world.owner[world.at(x, 20)] = 1;
    }
  }

  world.invalidateTerrain();
  assert.equal(world.canBuild(at), 'blocked'); // "No enemy may build on it."
  world.templeOf(2)!.hp = 0;
  world.step();
  assert.equal(world.owner[world.at(100, 25)], 0);
  assert.notEqual(world.canBuild(at), 'blocked');
});

test("ground of the player's own cut off from the Temple takes no unit", () => {
  const world = unowned();
  const at = { player: 1, type: 'sunblocker', x: 42, y: 18 } as const;
  world.addIsland(40, 10, 30, 20, 1);
  assert.equal(world.canBuild(at), 'blocked');
  world.terrain[world.at(39, 20)] = Terrain.Bridge;
  world.owner[world.at(39, 20)] = 1;
  world.invalidateTerrain();
  assert.notEqual(world.canBuild(at), 'blocked');
});

test('a skirmish gives its sides the Outpost; nobody builds on an island warded by one', () => {
  const world = createSkirmish(
    defs,
    7,
    [
      { id: 1, name: 'Blue', theme: 'wind', x: 40, y: 40 },
      { id: 2, name: 'Red', theme: 'rain', x: 120, y: 40 },
    ],
    [],
  );
  assert.ok(world.players.get(1)!.tech.has('outpost'));
  world.players.get(1)!.storm = 5000;
  assert.equal(world.canBuild({ player: 1, type: 'outpost', x: 115, y: 42 }), 'blocked');
});
