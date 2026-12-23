import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseCommand,
  World,
  applyOptions,
  assertWorldInvariants,
  createMission,
  generateMap,
  loadDefs,
  TPS,
  Terrain,
  type Geyser,
} from '../src/index.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);
const sides = [
  { id: 1, theme: 'wind' },
  { id: 2, theme: 'rain' },
] as const;

function battle(geysers = {}) {
  const map = generateMap(42, { sides });
  return createMission(
    defs,
    42,
    map,
    (id) => ({
      name: String(id),
      theme: id === 1 ? 'wind' : 'rain',
      storm: 5000,
    }),
    { multiplayer: geysers },
  );
}

const geysersOf = (world: World) =>
  [...world.entities.values()].filter((e): e is Geyser => e.kind === 'geyser');

function run(world: World, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    world.step();
  }
}

test('a battle starts with geysers by each home and over the map, and keeps more in the pool', () => {
  const world = battle();
  const geysers = geysersOf(world);
  // 3 by each home; of N = 4 × (6 + 2) − 8 = 24, about 18 more, the rest kept for the battle.
  assert.ok(geysers.length >= 3 * 2 + 12, `${geysers.length}`);
  assert.equal(world.geysers.made, geysers.length);
  assert.ok(world.geysers.pool.reduce((sum, p) => sum + p, 0) >= 12 * world.geyserStock);

  // Each stands in the middle of three by three cells all sky (its islet now) or all island.
  for (const g of geysers) {
    assert.equal(world.terrain[world.at(g.x, g.y)], Terrain.Island);
    assert.equal(g.stock, world.geyserStock);
  }

  // The same seed makes the same battle.
  assert.deepEqual(
    geysersOf(battle()).map((g) => [g.x, g.y]),
    geysers.map((g) => [g.x, g.y]),
  );
});

test('Balanced: a pair of geysers comes up every Geyser Interval while the pool holds two', () => {
  const world = battle({ interval: 30 });
  const before = geysersOf(world).length;
  run(world, 1);
  const first = geysersOf(world).length;
  assert.ok(first >= before + 2, `${before} → ${first}`);
  run(world, 30 * TPS - 1);
  assert.equal(geysersOf(world).length, first);
  run(world, 1);
  assert.ok(geysersOf(world).length > first);
});

test('Timed: one geyser comes up every Geyser Interval, whatever the pool holds, off the homes', () => {
  const world = battle({ placement: 'timed', interval: 30, start: 0 });
  const before = geysersOf(world).length;
  assert.equal(world.geysers.loose, 0);
  run(world, 1);
  assert.equal(geysersOf(world).length, before + 1);
  run(world, 30 * TPS);
  assert.equal(geysersOf(world).length, before + 2);
  assert.equal(world.geysers.loose, 0);
  assertWorldInvariants(world);
});

test('Synced: once the pool holds a geyser for every zone, one comes up in each of the 16', () => {
  const world = battle({ placement: 'synced', interval: 30, start: 0 });
  const before = new Set(geysersOf(world).map((g) => g.id));
  world.geysers.loose = 16 * world.geyserStock - 1;
  run(world, 1);
  assert.equal(geysersOf(world).length, before.size);
  world.geysers.loose = 16 * world.geyserStock;
  run(world, 30 * TPS);
  const { x0, y0, x1, y1 } = world.geysers.field;
  const zones = geysersOf(world)
    .filter((g) => !before.has(g.id))
    .map(
      (g) =>
        Math.floor(((g.x - x0) * 4) / (x1 - x0)) + 4 * Math.floor(((g.y - y0) * 4) / (y1 - y0)),
    );
  assert.ok(zones.length >= 14, `${zones.length}`);
  assert.equal(new Set(zones).size, zones.length);
  assert.equal(world.geysers.loose, (16 - zones.length) * world.geyserStock);
  assertWorldInvariants(world);
});

test('Resource Injections: the Furies send every side as much, the first after an interval', () => {
  const world = battle({ placement: 'none', injections: 30, injection: 1000 });
  world.players.get(2)!.advantage = {
    gain: 1.5,
    unitSeconds: 1,
    pieceSeconds: 1,
    hand: 6,
  };
  run(world, 30 * TPS - 1);
  assert.equal(world.players.get(1)!.storm, 5000);
  run(world, 1);
  assert.equal(world.players.get(1)!.storm, 6000);
  assert.equal(world.players.get(2)!.storm, 6500);
  assert.deepEqual(
    world.events.filter((e) => e.what === 'injection').map((e) => [e.who, e.data.amount]),
    [
      [1, 1000],
      [2, 1500],
    ],
  );
  run(World.fromSnapshot(world.snapshot()), 1);
  run(world, 30 * TPS);
  assert.equal(world.players.get(1)!.storm, 7000);
  // Without the option nothing comes.
  const plain = battle({ placement: 'none' });
  run(plain, 60 * TPS);
  assert.equal(plain.players.get(1)!.storm, 5000);
});

test('a side sends its Storm Power to any other, no more than it has, unless the option forbids', () => {
  const world = battle({ placement: 'none' });
  const storm = () => [1, 2].map((id) => world.players.get(id)!.storm);
  const send = (to: number, amount: number) =>
    world.apply({ t: 'sendStorm', player: 1, to, amount });
  // A computer of a high rank gets as much as was sent, not a share on top as of what it earns.
  world.players.get(2)!.advantage = { gain: 1.5, unitSeconds: 1, pieceSeconds: 1, hand: 6 };
  assert.equal(send(2, 600), null);
  assert.deepEqual(storm(), [4400, 5600]);
  assert.deepEqual(world.events.at(-1), {
    tick: world.tick,
    what: 'storm sent',
    who: 1,
    data: { to: 2, amount: 600 },
  });
  assert.equal(send(2, 4401), 'no storm power');
  assert.equal(send(1, 100), 'bad target');
  assert.equal(send(3, 100), 'bad target');
  assert.equal(send(2, 4400), null);
  assert.deepEqual(storm(), [0, 10000]);
  assert.throws(() => parseCommand({ t: 'sendStorm', player: 1, to: 2, amount: -100 }));
  assert.throws(() => parseCommand({ t: 'sendStorm', player: 1, to: 2, amount: 0.5 }));

  const strict = battle({ placement: 'none', sending: false });
  assert.equal(strict.apply({ t: 'sendStorm', player: 1, to: 2, amount: 100 }), 'bad target');
  assert.equal(World.fromSnapshot(world.snapshot()).sending, true);
  assert.equal(World.fromSnapshot(strict.snapshot()).sending, false);
});

test('what the killer is not paid, and what Salvage does not return, goes to the pool', () => {
  const world = battle({ placement: 'traditional', respawn: 0.9, start: 0 });
  assert.equal(world.geysers.loose, 0);
  const temple = world.templeOf(2)!;
  const golem = world.spawnTransport('sunwalker', 1, temple.x - 3, temple.y);
  const cost = world.def('sunwalker').cost;
  assert.equal(world.apply({ t: 'salvage', player: 1, target: golem.id }), null);
  // Undamaged, Salvage returns a quarter: three quarters times 0.9 go to the pool.
  assert.equal(world.geysers.loose, Math.trunc(Math.fround(0.9) * (cost - cost / 4)));
});

test('a mission with moreGeysers makes a geyser every 30 s once the pool holds a geyser’s worth', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(100, 100, 20, 20, 1);
  world.geysers.loose = world.geyserStock + 1;
  // Without it, none.
  run(world, 30 * TPS);
  assert.equal(geysersOf(world).length, 0);
  applyOptions(world, { moreGeysers: true });
  world.geysers.loose = world.geyserStock + 1;
  run(world, 1);
  assert.equal(geysersOf(world).length, 1);
  assert.equal(world.geysers.loose, 1);
  world.geysers.loose = world.geyserStock + 1;
  run(world, 30 * TPS - 1);
  assert.equal(geysersOf(world).length, 1);
  run(world, 1);
  assert.equal(geysersOf(world).length, 2);
});

test('a new geyser on the place of an empty one is what a transport on its way finds', () => {
  const world = new World(defs, 1);
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(100, 100, 6, 6, 1);
  const empty = world.addGeyser(110, 102, 200, true);

  for (let x = 106; x < 109; x++) {
    world.terrain[world.at(x, 102)] = Terrain.Bridge;
  }

  const golem = world.spawnTransport('sunwalker', 1, 101, 102);
  world.spawnBuilding('windvortex', 1, 101, 103);
  const order = { t: 'collect', player: 1, transport: golem.id, geyser: empty.id } as const;
  assert.equal(world.apply(order), null);
  empty.stock = 0;

  // Nowhere but there is room for a geyser.
  applyOptions(world, { moreGeysers: true });
  Object.assign(world.geysers.field, { x0: 109, x1: 111, y0: 101, y1: 103 });
  world.geysers.loose = world.geyserStock + 1;
  run(world, 1);
  const [fresh, ...rest] = geysersOf(world);
  assert.equal(rest.length, 0);
  assert.notEqual(fresh?.id, empty.id);
  assert.equal(golem.goal, 'collect');
  assert.equal(golem.target, fresh?.id);
  assertWorldInvariants(world.view());

  // It takes its crystal there.
  run(world, 20 * TPS);
  assert.ok(fresh!.stock < world.geyserStock);
});

test('Edge Farms grow on the rims of the islands; nothing goes on one', () => {
  const world = battle();
  const farms = [...world.terrain.keys()].filter((i) => world.terrain[i] === Terrain.EdgeFarm);
  assert.ok(farms.length > 0);

  for (const i of farms) {
    const [x, y] = [i % 256, Math.floor(i / 256)];
    // On the rim: sky somewhere about it, and nobody's.
    const around = [-1, 0, 1].flatMap((dy) =>
      [-1, 0, 1].map((dx) => world.terrain[(y + dy) * 256 + x + dx]),
    );
    assert.ok(around.includes(Terrain.Sky));
    assert.equal(world.owner[i], 0);
    assert.ok(!world.walkable(1, x, y));
  }

  // The same seed grows the same farms. The campaign's maps grow theirs too, always as many.
  const again = battle();
  assert.deepEqual(
    farms,
    [...again.terrain.keys()].filter((i) => again.terrain[i] === Terrain.EdgeFarm),
  );
  const map = generateMap(42, { sides });
  const campaign = (seed: number) =>
    createMission(defs, seed, map, (id) => ({ name: String(id), theme: 'wind', storm: 0 }));
  assert.ok(campaign(42).terrain.includes(Terrain.EdgeFarm));
  assert.deepEqual(campaign(42).terrain, campaign(7).terrain);
});
