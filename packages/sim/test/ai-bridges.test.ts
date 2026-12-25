import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiMove,
  createAiMemory,
  createSkirmish,
  H,
  PIECE_HARDEN,
  Terrain,
  TPS,
  W,
  World,
} from '../src/index.js';
import { skyCosts } from '../src/ai/threat.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { mk, fetched } from './ai-battle.js';

test('with the geysers it is asked for, the AI bridges to the enemy, unless told to keep off him', () => {
  // Two islands close enough for a bridge to be worth starting.
  const world = createSkirmish(
    defs,
    42,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 70, y: 150 },
      { id: 2, name: 'AI', theme: 'rain', x: 100, y: 150 },
    ],
    [],
  );

  // The AI lays a piece once it has hardened in the window.
  for (let i = 0; i < 20 * TPS; i++) {
    world.step();
  }

  const lays = (options: object) =>
    aiMove(world.view(), { player: 2, ...options }).some((c) => c.t === 'dropPiece');
  assert.ok(lays({ geysers: 0 }));
  assert.ok(!lays({ geysers: 0, attack: false }));
});

test("a bridge goes around the enemy's fire when the detour is cheaper than crossing it", () => {
  // Open sky, a seed at (10, 10) and a wall of fire down column 15 from the top to row 14: the
  // straight way to (20, 10) crosses one cell of it, the way around its foot takes ten more.
  const world = new World(defs, 1);
  const threat = new Int32Array(W * H);

  for (let y = 0; y <= 14; y++) {
    threat[world.at(15, y)] = 100;
  }

  const cost = (weight: number) => {
    const field = new Int32Array(W * H).fill(-1);
    const queue = new Int32Array(1);
    field[world.at(10, 10)] = 0;
    queue[0] = world.at(10, 10);
    skyCosts(world.view(), field, queue, 1, threat, weight);
    return field[world.at(20, 10)];
  };

  assert.equal(cost(0), 10); // the breadth-first length
  assert.equal(cost(1), 20); // crossing costs 10 more: as cheap as the way around, which wins
  assert.equal(cost(2), 20); // crossing would cost 20 more: the way around
});

test('the bridge goes for the geyser nearest by the sky, not by the map', () => {
  // An island of the AI's at (100, 100), a geyser 12 cells east of it behind a wall of neutral
  // island that runs the whole way across, and one 20 cells south in open sky.
  const world = createSkirmish(
    defs,
    1,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 200, y: 200 },
      { id: 2, name: 'AI', theme: 'rain', x: 100, y: 100 },
    ],
    [
      [120, 100],
      [100, 128],
    ],
  );
  world.addIsland(112, 60, 3, 80, 0);

  for (let i = 0; i < 20 * TPS; i++) {
    world.step();
  }

  const pieces = aiMove(world.view(), { player: 2, difficulty: 'prince' }).filter(
    (c) => c.t === 'dropPiece',
  );
  assert.ok(pieces.length >= 1);
  const south = pieces[0]!;
  assert.ok(south.t === 'dropPiece' && south.y > 105, JSON.stringify(pieces));
});

test('Hard grows two bridges a move, from two pieces of its hand, and the drops both land', () => {
  const world = createSkirmish(
    defs,
    1,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 200, y: 200 },
      { id: 2, name: 'AI', theme: 'rain', x: 100, y: 100 },
    ],
    [
      [100, 130],
      [130, 100],
    ],
  );

  for (let i = 0; i < 20 * TPS; i++) {
    world.step();
  }

  const drops = (difficulty: 'knight' | 'prince') =>
    aiMove(world.view(), { player: 2, difficulty }).filter((c) => c.t === 'dropPiece');
  assert.equal(drops('knight').length, 1);
  // Two geysers and the enemy: Hard grows toward up to three targets at once.
  const several = drops('prince');
  assert.ok(several.length >= 2, JSON.stringify(several));
  world.step(several);
  assert.ok(
    world.drainEvents().every((e) => !(e.what === 'rejected' && e.who === 2)),
    'both drops land',
  );
});

test("the bridge heads for the enemy's Temple; without one, for where his Priest was until he strays", () => {
  const world = mk();
  world.players.get(2)!.storm = 9000; // attacking from the start
  const memory = createAiMemory();
  const lines: string[] = [];
  aiMove(world.view(), { player: 2 }, memory, (line) => lines.push(line));
  const temple = world.templeOf(1)!;
  // The siege point: a cell on one of the Temple's rows or columns, for a cannon's line.
  const at = lines.map((line) => /the enemy at (\d+),(\d+)/.exec(line)).find((m) => m)!;
  const [x, y] = [Number(at[1]), Number(at[2])];
  const onLine =
    (x >= temple.x && x < temple.x + temple.fx) || (y >= temple.y && y < temple.y + temple.fy);
  assert.ok(onLine, lines.join('\n'));
  assert.equal(memory.mark, null);
  // His Temple gone, his Priest is the target, where he was until he strays.
  world.entities.delete(temple.id);
  aiMove(world.view(), { player: 2 }, memory);
  const mark = { ...memory.mark! };
  const priest = world.priestOf(1)!;
  priest.x += 3;
  aiMove(world.view(), { player: 2 }, memory);
  assert.deepEqual(memory.mark, mark);
  priest.x += 9;
  aiMove(world.view(), { player: 2 }, memory);
  assert.deepEqual(memory.mark, { x: priest.x, y: priest.y });
});

test('a full hand that comes nearer to nothing is rid of its worst piece, at the back of the island', () => {
  // No geyser to grow toward: the enemy is the only target.
  const world = equipWorkshops(
    createSkirmish(
      defs,
      42,
      [
        { id: 1, name: 'Idle', theme: 'wind', x: 70, y: 150 },
        { id: 2, name: 'AI', theme: 'rain', x: 150, y: 90 },
      ],
      [],
    ),
  );
  world.players.get(2)!.storm = 0; // nothing to build, so the move is about the hand alone
  const priest = world.priestOf(1)!;
  // The AI's ground has come up to the siege point beside the enemy's island, on his Temple's
  // row: no piece brings the bridge nearer.
  world.addIsland(85, 99, 70, 1, 2);
  world.addIsland(85, 99, 9, 69, 2);
  world.addIsland(60, 160, 26, 8, 2);
  world.invalidateTerrain();
  world.spawnBuilding('sunarcher', 2, priest.x - 1, 161);
  const player = world.players.get(2)!;
  player.hand = Array.from({ length: world.bridgeSlots }, (_, i) => ({
    piece: i + 2,
    age: PIECE_HARDEN,
  }));
  const drops = aiMove(world.view(), { player: 2, difficulty: 'prince', geysers: 0 }).filter(
    (c) => c.t === 'dropPiece',
  );
  // The dump, far from the enemy; a stub for a Generator along the arm may come with it.
  assert.ok(
    drops.some((drop) => drop.y < 140),
    `far from the enemy at ${priest.y}: ${JSON.stringify(drops)}`,
  );
  world.step(drops);
  assert.ok(
    world.drainEvents().every((e) => !(e.what === 'rejected' && e.who === 2)),
    'the drops land',
  );
  // Told to keep off the enemy, with him the only target, the hand is left alone.
  assert.equal(
    aiMove(world.view(), { player: 2, difficulty: 'prince', geysers: 0, attack: false }).filter(
      (c) => c.t === 'dropPiece',
    ).length,
    0,
  );
});

test('the AI brings a bridge to its Priest once the one behind him is gone', () => {
  const world = mk();
  world.addIsland(120, 84, 10, 10, 0);
  world.invalidateTerrain();
  assert.ok(fetched(world, 124, 88), 'no way home within a minute');
});

test('a cut-off Priest is fetched over a stretch of sky that is shut in too', () => {
  const world = mk();
  // His islet lies in a lagoon between the home island and walls that nobody owns.
  world.addIsland(98, 80, 42, 3, 0);
  world.addIsland(98, 98, 42, 3, 0);
  world.addIsland(98, 80, 3, 21, 0);
  world.addIsland(114, 86, 6, 6, 0);
  world.invalidateTerrain();
  assert.ok(fetched(world, 117, 88), 'no way home within a minute');
});

test('a Priest left hanging over the sky has a bridge laid under him, not round him', () => {
  for (const [x, y] of [
    [128, 88],
    [134, 106],
    [168, 96],
  ] as const) {
    const world = mk();
    assert.equal(world.terrain[world.at(x, y)], Terrain.Sky);
    assert.ok(fetched(world, x, y), `no way home from ${x},${y} within a minute`);
  }
});

test('a Priest hanging in a hole between bridges is still one cut off', () => {
  const world = mk();
  const priest = world.priestOf(2)!;
  // The home island ends at x = 140: he hangs right beside it.
  [priest.x, priest.y] = [139, 90];
  const told: string[] = [];
  aiMove(world.view(), { player: 2 }, createAiMemory(), (line) => told.push(line));
  assert.ok(told.some((line) => line.includes('best first: the one cut off at 139,90')));
});

test('a Priest beside a bridge home that his own does not join is one cut off', () => {
  const world = mk();
  const EAST_WEST = 0b1010;
  const lay = (from: number, to: number, y: number) => {
    for (let x = from; x <= to; x++) {
      const i = world.at(x, y);
      [world.terrain[i], world.owner[i], world.links[i]] = [Terrain.Bridge, 2, EAST_WEST];
    }
  };
  // Two bridges side by side: the upper leads home, his to an island and nowhere else.
  world.addIsland(112, 84, 8, 12, 0);
  lay(127, 139, 90);
  lay(120, 128, 91);
  world.invalidateTerrain();
  const told: string[] = [];
  Object.assign(world.priestOf(2)!, { x: 128, y: 91 });
  aiMove(world.view(), { player: 2 }, createAiMemory(), (line) => told.push(line));
  assert.ok(told.some((line) => line.includes('best first: the one cut off at 128,91')));
  assert.ok(fetched(world, 128, 91), 'no way home within a minute');
});

test('a Priest hanging over the sky is given no orders', () => {
  const world = mk();
  const [priest, captive] = [world.priestOf(2)!, world.priestOf(1)!];
  const altar = world.spawnBuilding('altar', 2, 150, 94);
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  const called = () => aiMove(world.view(), { player: 2 }).some((c) => c.t === 'movePriest');
  [priest.x, priest.y] = [142, 84];
  assert.ok(called()); // to the captive on his Altar
  [priest.x, priest.y] = [128, 88];
  assert.ok(!called());
});

test('a Priest chained on the own Altar is no target of the bridge', () => {
  const world = mk();
  // Enough to push for the enemy, whose Temple is gone.
  world.players.get(2)!.storm = 5000;
  world.spawnBuilding('suncannon', 2, 142, 84);
  world.templeOf(1)!.hp = 0;
  world.step();
  const captive = world.priestOf(1)!;
  const targets = () => {
    const told: string[] = [];
    aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory(), (line) =>
      told.push(line),
    );
    return told.find((line) => line.includes('bridge targets')) ?? '';
  };
  assert.ok(targets().includes('the enemy'));

  const altar = world.spawnBuilding('altar', 2, 150, 94);
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  [captive.x, captive.y] = [altar.x + 1, altar.y + 1];
  assert.ok(targets() !== '' && !targets().includes('the enemy'), targets());
});
