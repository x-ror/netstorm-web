import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  battleField,
  createMission,
  generateMap,
  homeChunk,
  homeIsland,
  MAP_DENSITIES,
  MAP_MODES,
  MAP_SIZES,
  Terrain,
  W,
} from '../src/index.js';
import { defs } from './data.js';

/** An index into DIRS. */
const EAST = 1;

const THEMES = ['wind', 'rain', 'thunder'] as const;
const sidesOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1, theme: THEMES[i % THEMES.length]! }));

function worldOf(seed: number, options: Parameters<typeof generateMap>[1]) {
  const map = generateMap(seed, options);
  const world = createMission(
    defs,
    seed,
    map,
    (id) => ({ name: String(id), theme: options.sides[id - 1]!.theme, storm: 0 }),
    { multiplayer: {} },
  );
  return { map, world };
}

test('the homes stand in a ring, players 1 and 2 at its opposite ends', () => {
  // The chunks FUN_00435fe0 gives on a Large map.
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8].map((id) => homeChunk(id, { size: 5 })),
    [
      [7, 12],
      [7, 2],
      [2, 7],
      [12, 7],
      [2, 2],
      [12, 12],
      [2, 12],
      [12, 2],
    ],
  );
  assert.deepEqual(battleField({ size: 5 }), { x0: 64, y0: 64, x1: 192, y1: 192 });
});

test('every side of up to eight gets a home of its own with its Temple and Priest', () => {
  for (const [seed, size] of MAP_SIZES.entries()) {
    const { world } = worldOf(seed + 1, { size, sides: sidesOf(8) });
    const homes = [...world.players.keys()].map((id) => homeIsland(world, id));
    assert.equal(homes.length, 8);

    for (const [i, home] of homes.entries()) {
      const temple = world.templeOf(i + 1)!;
      assert.ok(home.has(world.at(temple.x, temple.y)));
      assert.equal(world.priestOf(i + 1)?.state, 'normal');
      // Two by two chunks, half of them ground or more, and no other home's. An islet of a geyser
      // may have come up flush with it.
      const own = [...home].filter((cell) => world.owner[cell] === i + 1);
      assert.ok(own.length > 400 && own.length < 1024, `home of ${own.length} cells`);
      assert.ok([...home].every((cell) => [0, i + 1].includes(world.owner[cell]!)));
    }
  }
});

test('the ground between the homes covers what Map Density asks for, in many islands', () => {
  for (const [density, least, most] of [
    ['low', 15, 25],
    ['medium', 20, 30],
    ['high', 25, 35],
    ['extreme', 35, 45],
    ['random', 15, 50],
  ] as const) {
    assert.ok(MAP_DENSITIES.includes(density));
    const { map, world } = worldOf(7, { density, sides: sidesOf(2) });
    const { coverage } = map.archipelago!;
    // Two draws of half the range each, the odd per cent lost.
    assert.ok(coverage >= least - 1 && coverage <= most);
    const { x0, y0, x1, y1 } = battleField({ size: 5 });
    let ground = 0;

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const cell = world.terrain[y * W + x];
        ground += cell === Terrain.Island || cell === Terrain.EdgeFarm ? 1 : 0;
      }
    }

    const share = (100 * ground) / ((x1 - x0) * (y1 - y0));
    assert.ok(Math.abs(share - coverage) < 6, `${share} per cent of ground for ${coverage}`);
  }
});

test('the same seed gives the same map', () => {
  const sides = sidesOf(3);
  assert.deepEqual(generateMap(42, { sides }), generateMap(42, { sides }));
  assert.notDeepEqual(generateMap(43, { sides }), generateMap(42, { sides }));
  assert.equal(worldOf(42, { sides }).world.hash(), worldOf(42, { sides }).world.hash());
});

/** Cells of ground in a rectangle of the map. */
function groundIn(world: ReturnType<typeof worldOf>['world'], x0: number, x1: number) {
  let ground = 0;

  for (const [cell, terrain] of world.terrain.entries()) {
    const x = cell % W;
    const land = terrain === Terrain.Island || terrain === Terrain.EdgeFarm;
    ground += land && x >= x0 && x < x1 ? 1 : 0;
  }

  return ground;
}

test('Single Island leaves the homes alone in the sky', () => {
  const { world } = worldOf(3, { mode: 'single', sides: sidesOf(2) });
  const homes = [1, 2].map((id) => [...homeIsland(world, id)]);
  const lone = [...world.terrain.entries()].filter(
    ([cell, terrain]) => terrain === Terrain.Island && !homes.some((home) => home.includes(cell)),
  );
  // What else there is are the islets of the geysers, nine cells each.
  const geysers = [...world.entities.values()].filter(({ kind }) => kind === 'geyser').length;
  assert.ok(geysers > 0);
  assert.equal(lone.length, 9 * geysers);
});

test('in a Duel the homes are two chunks from the middle, and no geyser comes up by them', () => {
  const chunks = (size: number) => [1, 2].map((id) => homeChunk(id, { size, mode: 'duel' }));
  assert.deepEqual(chunks(3), [
    [7, 9],
    [7, 5],
  ]);
  assert.deepEqual(chunks(6), chunks(3));
  assert.deepEqual(battleField({ size: 5, mode: 'duel' }), battleField({ size: 5 }));
  const { world } = worldOf(5, { mode: 'duel', sides: sidesOf(2) });
  assert.ok(world.geysers.duel);
  // The Storm Power of a long battle, of which geysers come up one after another.
  const before = new Set(world.entities.keys());
  world.geysers.pool.fill(20 * world.geyserStock);

  for (let i = 0; i < 40; i++) {
    world.geysers.next = world.tick;
    world.step([]);
  }

  const made = [...world.entities.values()].filter((e) => e.kind === 'geyser' && !before.has(e.id));
  assert.ok(made.length > 20, `${made.length} geysers`);

  for (const id of [1, 2]) {
    const home = [...homeIsland(world, id)].filter((cell) => world.owner[cell] === id);
    const xs = home.map((cell) => cell % W);
    const ys = home.map((cell) => Math.floor(cell / W));

    for (const { x, y } of made) {
      const clear =
        x < Math.min(...xs) || x > Math.max(...xs) || y < Math.min(...ys) || y > Math.max(...ys);
      assert.ok(clear, `a geyser on the home of ${id}`);
    }
  }
});

test('a Wide Divide is ground from the west edge of the map to the east', () => {
  assert.deepEqual(battleField({ size: 5, mode: 'divide' }), { x0: 16, y0: 64, x1: 240, y1: 192 });
  const sides = sidesOf(2);
  const wide = worldOf(9, { mode: 'divide', density: 'low', sides });
  const usual = worldOf(9, { density: 'low', sides });
  assert.equal(usual.map.archipelago!.coverage < 24, true);
  assert.equal(wide.map.archipelago!.coverage, 24);
  assert.equal(groundIn(usual.world, 0, 60), 0);
  assert.ok(groundIn(wide.world, 0, 60) > 1000);
  assert.ok(groundIn(wide.world, 196, W) > 1000);
});

test('a home has as many Edge Farms on any map, 20 to a chunk drawn', () => {
  const farmsOf = (options: Omit<Parameters<typeof generateMap>[1], 'sides'>) => {
    const { map, world } = worldOf(7, { ...options, sides: sidesOf(2) });
    return map.islands.map(([, cx, cy]) => {
      const x0 = cx * 16;
      const y0 = cy * 16;
      const inside = (cell: number) => {
        const x = (cell % W) - x0;
        const y = Math.floor(cell / W) - y0;
        return x >= 0 && x < 32 && y >= 0 && y < 32;
      };
      return [...world.terrain.entries()].filter(
        ([cell, terrain]) => terrain === Terrain.EdgeFarm && inside(cell),
      ).length;
    });
  };
  const usual = farmsOf({ density: 'low' });
  // Four chunks a home; a farm that falls on an inside corner is counted and does not grow.
  assert.ok(
    usual.every((farms) => farms > 60 && farms <= 80),
    String(usual),
  );
  assert.deepEqual(farmsOf({ density: 'extreme' }), usual);
  assert.deepEqual(farmsOf({ mode: 'single' }), usual);
});

test('a home is an island of its own, whatever it touches and however many there are', () => {
  let touched = 0;

  for (const mode of MAP_MODES) {
    for (const [seed, size] of MAP_SIZES.entries()) {
      const { world } = worldOf(seed + 20, { mode, size, sides: sidesOf(8) });
      const { isles } = world;
      touched += isles.filter((isle, i) => isle && isles[i + 1] && isle !== isles[i + 1]).length;

      for (const id of world.players.keys()) {
        const home = [...homeIsland(world, id)];
        assert.ok(home.length > 400 && home.length < 1100, `${mode}: home of ${home.length} cells`);
        assert.ok(home.every((cell) => [0, id].includes(world.owner[cell]!)));
      }
    }
  }

  // The ground between the homes comes right up to them, as do the homes of a Duel of eight.
  assert.ok(touched > 0);
});

test("ground that touches a home is nobody's, and no way leads onto it without a bridge", () => {
  const { world } = worldOf(2, { density: 'medium', sides: sidesOf(8) });
  const joint = world.isles.findIndex(
    (isle, i) =>
      isle > 0
      && isle <= 8
      && world.isles[i + 1] === 9
      && [i, i + 1].every((cell) => world.terrain[cell] === Terrain.Island),
  );
  assert.ok(joint > 0);
  const owner = world.owner[joint]!;
  assert.equal(owner, world.isles[joint]);
  assert.equal(world.owner[joint + 1], 0);
  const [x, y] = [joint % W, Math.floor(joint / W)];
  assert.ok(!world.joined(x, y, EAST));
  assert.equal(world.attachedGround(owner)![joint + 1], 0);
  assert.equal(
    world.findPath(owner, x, y, ([cx, cy]) => cx === x + 1 && cy === y, false),
    null,
  );
  assert.ok(!homeIsland(world, owner).has(joint + 1));
});
