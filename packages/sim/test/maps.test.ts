import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createMission,
  growIslands,
  islandChunks,
  type MissionMap,
  TPS,
  Terrain,
  World,
} from '../src/index.js';
import { growFarms } from '../src/farms.js';
import { homeIsland, islandAt } from '../src/rules/islands.js';
import { defs } from './data.js';
import { campaign } from './skirmish.js';

test('the island builder grows the same islands from the same descriptions', () => {
  // The two islands of the Raw Power map: a square of four chunks and a shape of six.
  const specs = [
    { shape: 7, cx: 6, cy: 3, seed: 17 },
    { shape: 20, cx: 8, cy: 5, seed: 68 },
  ];
  const ground = growIslands(specs);
  const size = (island: number) => ground.reduce((n, of) => n + (of === island ? 1 : 0), 0);
  assert.deepEqual([size(0), size(1)], [759, 1118]);
  assert.deepEqual([...growIslands(specs)], [...ground]);
  // Ground stays inside the chunks of its island.
  const chunks = specs.map((spec) => new Set(islandChunks(spec).map(([cx, cy]) => cx * 16 + cy)));

  for (const [i, island] of ground.entries()) {
    if (island >= 0) {
      assert.ok(chunks[island]!.has(((i % 256) >> 4) * 16 + (i >> 12)));
    }
  }

  // The second chunk of an island holds a square of ten cells for the Temple.
  const [cx, cy] = islandChunks(specs[0]!)[1]!;

  for (let y = cy * 16 + 3; y < cy * 16 + 13; y++) {
    for (let x = cx * 16 + 3; x < cx * 16 + 13; x++) {
      assert.equal(ground[y * 256 + x], 0);
    }
  }
});

test('the maps fit the islands grown: every base on ground, no bridge on it, no unit on a farm', () => {
  const maps = JSON.parse(
    readFileSync(new URL('../../../data/maps.json', import.meta.url), 'utf8'),
  ) as Record<string, MissionMap>;
  let bases = 0;

  // The maps were drawn on the original's islands, so whatever is off by a cell shows here.
  for (const [name, map] of Object.entries(maps).filter(([, m]) => m.islands?.length)) {
    const specs = map.islands.map(([shape, cx, cy, seed]) => ({ shape, cx, cy, seed }));
    const ground = growIslands(specs);
    const farms = growFarms(ground, specs);
    assert.ok(farms.size > 0, name);

    for (const [x, y] of map.bridges) {
      assert.equal(ground[y * 256 + x], -1, `${name}: bridge at ${x},${y}`);
    }

    for (const [type, , x, y] of map.units) {
      const def = defs.get(type);

      if (!def || def.cls === 'Aerial Transport') {
        continue;
      }

      const base = ['Energy', 'Production', 'Altar'].includes(def.cls);
      bases += Number(base);

      // A unit is saved by the far corner of its footprint.
      for (let cy = y - def.footY + 1; cy <= y; cy++) {
        for (let cx: number = x - def.footX + 1; cx <= x; cx++) {
          assert.ok(!farms.has(cy * 256 + cx), `${name}: ${type} on a farm at ${cx},${cy}`);
          assert.ok(!base || ground[cy * 256 + cx]! >= 0, `${name}: ${type} off its island`);
        }
      }
    }
  }

  assert.ok(bases > 0);
});

test('a mission is built from its map: islands, bridges, and the units of every side', () => {
  const map: MissionMap = {
    islands: [
      [7, 2, 2, 5],
      [7, 8, 2, 9],
    ],
    geysers: [[100, 100]],
    // Three bridge cells running east from the first island: a hard, a normal and a cracked one.
    bridges: [
      [70, 40, 40, 1],
      [71, 40, 41, 1],
      [72, 40, 43, 1],
      [102, 100, 41, 1],
    ],
    units: [
      // Each Temple in the square the builder leaves in the second chunk of an island.
      ['windvortex', 1, 60, 42, 0],
      ['priest', 1, 58, 40, 0],
      ['suncannon', 1, 40, 40, 0],
      ['rainvortex', 2, 156, 42, 0],
      ['priest', 2, 150, 40, 0],
      ['thundercannon', 2, 200, 200, 18], // out in the sky, on an islet of its own
      ['sunwalker', 2, 150, 50, 0],
      ['residence', 0, 45, 45, 0], // nobody's, saved by its far corner like a building
    ],
  };
  const w = createMission(defs, 1, map, (id) =>
    id === 1
      ? { name: 'Blue', theme: 'thunder', storm: 1000 }
      : { name: 'Red', theme: 'thunder', storm: 500, tech: ['suncannon', 'nosuchunit'] },
  );
  assert.deepEqual([...w.players.get(2)!.tech], ['suncannon']);
  // A side follows the Fury of the Temple the map gives it.
  assert.deepEqual(
    [...w.players.values()].map((p) => [p.id, p.theme, p.storm]),
    [
      [1, 'wind', 1000],
      [2, 'rain', 500],
    ],
  );
  // A position is the far corner of the footprint, and an island is its Temple owner's.
  const temple = w.templeOf(1)!;
  assert.deepEqual([temple.x, temple.y, temple.fx, temple.fy], [53, 35, 8, 8]);
  assert.ok(w.isOwnGround(1, 53, 37));
  assert.ok(w.isOwnGround(2, 149, 37));
  // The Priest saved inside his Temple's footprint steps out of it.
  assert.notDeepEqual([w.priestOf(1)!.x, w.priestOf(1)!.y], [58, 40]);
  assert.ok(w.isOwnGround(1, w.priestOf(1)!.x, w.priestOf(1)!.y));
  const cannon = w.buildingsOf(2).find((b) => b.type === 'thundercannon')!;
  assert.deepEqual([cannon.x, cannon.y, cannon.facing, cannon.islet], [198, 198, 2, true]);
  assert.equal(w.terrain[w.at(198, 198)], 1);
  assert.deepEqual(
    [70, 71, 72].map((x) => w.terrain[w.at(x, 40)]),
    [4, 2, 3],
  );
  assert.equal(w.links[w.at(71, 40)], 10);
  assert.equal([...w.entities.values()].filter((e) => e.kind === 'transport').length, 1);
  assert.equal([...w.entities.values()].filter((e) => e.kind === 'geyser').length, 1);
  // A bridge the map lays to a geyser has attached it: the islet is its owner's.
  assert.ok(w.isOwnGround(1, 99, 99) && w.isOwnGround(1, 101, 101));
  // "You cannot move or destroy a residence. And you can't build on top of it." It is walked over.
  assert.deepEqual(w.residences, [[42, 42]]);
  assert.equal(w.canBuild({ player: 1, type: 'sunwalker', x: 44, y: 44 }), 'blocked');
  assert.ok(w.walkable(1, 43, 43));
  assert.deepEqual(World.fromSnapshot(w.snapshot()).residences, [[42, 42]]);

  for (let i = 0; i < 5 * TPS; i++) {
    w.step();
  }
});

test('an island grows its farms where another touches it, and none beyond its own chunks', () => {
  // Read off the board of the running original, cell by cell.
  const boards: Record<string, { farms: [number, number][]; ground: [number, number][] }> = {
    thunderingpower: {
      farms: [
        [120, 111],
        [120, 112],
        [121, 112],
        [122, 112],
      ],
      ground: [
        [127, 124],
        [127, 125],
        [127, 126],
      ],
    },
    masterofwhirligigs: { farms: [[72, 111]], ground: [[64, 112]] },
    finalconfrontation: {
      farms: [[191, 211]],
      ground: [
        [150, 179],
        [151, 179],
        [190, 210],
      ],
    },
  };

  for (const [id, { farms, ground }] of Object.entries(boards)) {
    const w = campaign(id);

    for (const [x, y] of farms) {
      assert.equal(w.terrain[w.at(x, y)], Terrain.EdgeFarm, `${id}: ${x},${y}`);
    }

    for (const [x, y] of ground) {
      assert.equal(w.terrain[w.at(x, y)], Terrain.Island, `${id}: ${x},${y}`);
    }
  }
});

test('two islands that touch are still two, before a save and after it', () => {
  const start = campaign('finalconfrontation');

  for (const w of [start, World.fromSnapshot(start.snapshot())]) {
    // Bare ground of both, side by side: the west one holds a Temple, the east one is nobody's.
    const [west, east] = [w.at(191, 212), w.at(192, 212)];
    assert.equal(w.terrain[west], Terrain.Island);
    assert.equal(w.terrain[east], Terrain.Island);
    assert.deepEqual([w.owner[west], w.owner[east]], [4, 0]);
    assert.ok(!islandAt(w, west).has(east));
    assert.ok(!islandAt(w, east).has(west));
    assert.deepEqual(homeIsland(w, 4), islandAt(w, west));
  }
});

test('the enemy of Breaking Through has his Altar from the start, beside his Priest', () => {
  const maps = JSON.parse(
    readFileSync(new URL('../../../data/maps.json', import.meta.url), 'utf8'),
  ) as Record<string, MissionMap>;
  const w = createMission(defs, 1, maps.breakingthrough!, () => ({
    name: '',
    theme: 'sun',
    storm: 0,
  }));
  const altar = w.buildingsOf(2).find((b) => b.type === 'altar')!;
  assert.deepEqual([altar.x, altar.y, altar.rising], [162, 119, 0]);
  assert.deepEqual([w.priestOf(2)!.x, w.priestOf(2)!.y], [168, 126]);
});
