import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  battleSquare,
  createMission,
  generateMap,
  homeChunk,
  homeIsland,
  loadDefs,
  MAP_DENSITIES,
  MAP_SIZES,
  Terrain,
  W,
} from '../src/index.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);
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
    [1, 2, 3, 4, 5, 6, 7, 8].map((id) => homeChunk(id, 5)),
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
  assert.deepEqual(battleSquare(5), { x0: 64, y0: 64, x1: 192, y1: 192 });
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
    const { x0, y0, x1, y1 } = battleSquare(5);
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
