import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiMove,
  createAiMemory,
  DIFFICULTIES,
  DIFFICULTY,
  HANDOUTS,
  MEMORY_MOVES,
  parseCommand,
  playReplay,
  ReplayRecorder,
  threatMap,
  TPS,
  upgradeCost,
  World,
  type Difficulty,
} from '../src/index.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { MOVE, mk } from './ai-battle.js';

const LIMIT = 30 * 60 * TPS;

test('the AI wins against an idle player, and its recorded commands replay exactly', () => {
  const match = new ReplayRecorder(mk());
  const seen = new Set<string>();
  const refused: unknown[] = [];
  const memory = createAiMemory();

  for (let i = 0; i < LIMIT && match.view().winner === null; i++) {
    const commands = i % MOVE === 0 ? aiMove(match.view(), { player: 2 }, memory) : [];

    for (const command of commands) {
      assert.deepEqual(parseCommand(JSON.parse(JSON.stringify(command))), command);
      seen.add(command.t);
    }

    // A move never spends more Storm Power than the AI has.
    const cost = commands.reduce(
      (sum, command) =>
        sum
        + (command.t === 'build' ? defs.get(command.type)!.cost : 0)
        + (command.t === 'upgradeWorkshop'
          ? upgradeCost(
              defs.get((match.view().entities.get(command.workshop) as { type: string }).type)!,
            )
          : 0),
      0,
    );
    assert.ok(cost <= match.view().players.get(2)!.storm);

    // The move wrote what it started with and what it spent into its memory.
    if (i % MOVE === 0) {
      assert.equal(memory.storm.at(-1), match.view().players.get(2)!.storm);
      assert.equal(memory.spent.at(-1), cost);
    }

    match.step(commands);

    for (const event of match.drainEvents()) {
      if (event.what === 'rejected' && event.who === 2) {
        refused.push(event.data);
      }
    }
  }

  // Each command of a move holds against the others: none is refused.
  assert.deepEqual(refused, []);

  const world = match.view();
  assert.equal(world.winner, 2);
  assert.equal(world.players.get(1)!.alive, false);
  assert.equal(memory.storm.length, MEMORY_MOVES);

  // It collected, bridged, built, filled its Workshops, captured and warded the runes on its own.
  for (const kind of ['build', 'capturePriest', 'collect', 'dropPiece', 'movePriest', 'produce']) {
    assert.ok(seen.has(kind), kind);
  }

  const replayed = playReplay(JSON.parse(JSON.stringify(match.export())));
  assert.equal(replayed.tick, world.tick);
  assert.equal(replayed.winner, 2);
});

test('the AI has nothing to do for a missing player, and plays on without its Priest', () => {
  const world = mk();
  assert.deepEqual(aiMove(world.view(), { player: 5 }), []);
  world.players.get(2)!.alive = false;
  world.entities.delete(world.priestOf(2)!.id);

  for (const original of [false, true]) {
    const orders = aiMove(world.view(), { player: 2, original }, createAiMemory());
    assert.ok(orders.length > 0, `original: ${original}`);
    assert.ok(orders.every((c) => c.t !== 'movePriest'));
  }
});

test('an AI move reads the world without changing it', () => {
  const world = mk();

  for (let i = 0; i < 2 * MOVE; i++) {
    world.step();
  }

  const hash = world.hash();
  const first = aiMove(world.view(), { player: 2 });
  assert.equal(world.hash(), hash);
  assert.deepEqual(aiMove(world.view(), { player: 2 }), first);
  assert.ok(first.length > 0);
});

test('an AI that explains its moves makes the same ones, and gives a reason for each command', () => {
  const quiet = new ReplayRecorder(mk());
  const told = new ReplayRecorder(mk());
  const quietMemory = createAiMemory(7);
  const toldMemory = createAiMemory(7);
  const lines: string[] = [];

  for (let i = 0; i < 4 * 60 * TPS; i++) {
    const due = i % MOVE === 0;
    const plain = due ? aiMove(quiet.view(), { player: 2 }, quietMemory) : [];
    const before = lines.length;
    const explained = due
      ? aiMove(told.view(), { player: 2 }, toldMemory, (line) => lines.push(line))
      : [];
    assert.deepEqual(explained, plain);

    // Every command of the move is written down with a reason before it.
    const reasons = lines.slice(before).filter((line) => line.includes(' → '));
    assert.equal(reasons.length, explained.length);
    quiet.step(plain);
    told.step(explained);
  }

  assert.deepEqual(told.export(), quiet.export());
  assert.ok(lines.some((line) => line.startsWith('[0.0s] side 2')));
  assert.ok(lines.some((line) => line.includes('a bridge toward')));
});

test('a beaten player is no target', () => {
  const world = mk();
  const ai = world.players.get(2)!;
  ai.storm = 100_000; // rich enough to attack at once
  world.players.get(1)!.alive = false;
  world.entities.delete(world.priestOf(1)!.id);

  for (let i = 0; i < 2 * MOVE; i++) {
    world.step();
  }

  // With no free geyser worth taking and no live enemy, no bridge heads for the beaten Temple.
  for (const geyser of world.entities.values()) {
    if (geyser.kind === 'geyser') {
      world.entities.delete(geyser.id);
    }
  }

  assert.deepEqual(
    aiMove(world.view(), { player: 2 }).filter((command) => command.t === 'dropPiece'),
    [],
  );
});

test('a mission can keep its AI from collecting, capturing and bridging to the enemy', () => {
  const world = mk();
  world.players.get(2)!.storm = 5000;
  world.addGeyser(156, 96, undefined, false); // one on its own island, to walk to

  for (let i = 0; i < 6 * TPS; i++) {
    world.step(); // until its Temple has handed out bridge pieces
  }

  const kinds = (options: object) =>
    new Set(aiMove(world.view(), { player: 2, ...options }).map((c) => c.t));
  assert.ok(kinds({}).has('collect'));
  assert.ok(!kinds({ collect: false }).has('collect'));
  const priest = world.priestOf(1)!;
  priest.hp = 10;
  priest.state = 'down';
  world.spawnBuilding('altar', 2, 142, 84);
  // The fallen Priest stands on the AI's own island here, so a transport can walk to him.
  world.occupant[world.at(priest.x, priest.y)] = 0;
  priest.x = 152;
  priest.y = 98;
  world.occupant[world.at(priest.x, priest.y)] = priest.id;
  assert.ok(kinds({}).has('capturePriest'));
  assert.ok(!kinds({ capture: false }).has('capturePriest'));
});

test('a side with an income is given its Storm Power every second', () => {
  const world = mk();
  world.addPlayer(3, 'Paid', 'thunder', 100, [], { income: 8 });
  const copy = World.fromSnapshot(JSON.parse(JSON.stringify(world.snapshot())));

  for (let i = 0; i < 3 * TPS; i++) {
    copy.step();
  }

  assert.equal(copy.players.get(3)!.storm, 100 + 3 * 8);
  // No more is given once it has 1800 above what the dearest unit it knows costs.
  const dearest = copy.defs.get('sunwalker')!.cost;
  copy.players.get(3)!.tech.add('sunwalker');
  copy.players.get(3)!.storm = dearest + 1800 - 1;

  for (let i = 0; i < 3 * TPS; i++) {
    copy.step();
  }

  assert.equal(copy.players.get(3)!.storm, dearest + 1800 - 1 + 8);
});

test('a high rank earns more, draws and lays faster and holds more pieces, and a snapshot keeps it', () => {
  const start = mk();
  const { advantage, income } = HANDOUTS.immortal;
  Object.assign(start.players.get(2)!, { advantage, income });
  const world = World.fromSnapshot(JSON.parse(JSON.stringify(start.snapshot())));
  const [player, high] = [world.players.get(1)!, world.players.get(2)!];
  assert.deepEqual(high.advantage, advantage);
  const { storm } = high;

  for (let i = 0; i < 3 * TPS; i++) {
    world.step();
  }

  assert.equal(high.hand.length, 12);
  assert.ok(player.hand.length <= 3);
  assert.equal(high.storm - storm, 3 * 20 * 2.5);
  // A type it lays can be laid again after its own second, not the battle's Unit Rate.
  equipWorkshops(world);
  high.storm = 5000;
  const built = world.apply({ t: 'build', player: 2, type: 'suncannon', x: 142, y: 84 });
  assert.equal(built, null);
  assert.deepEqual(high.refresh, [{ type: 'suncannon', ticks: TPS }]);
});

test('the lowest ranks leave a fallen Priest; only the highest raise an Altar against a player', () => {
  const orders = (difficulty: Difficulty, against: 'player' | 'computer' = 'player') => {
    const world = equipWorkshops(mk());
    const own = world.buildingsOf(2).find((b) => b.type === 'altar')!;
    world.apply({ t: 'salvage', player: 2, target: own.id });
    world.players.get(1)!.ai = against === 'computer';
    world.players.get(2)!.storm = 2000;
    world.spawnTransport('sunwalker', 2, 142, 84);
    const priest = world.priestOf(1)!;
    priest.state = 'down';
    world.occupant[world.at(priest.x, priest.y)] = 0;
    [priest.x, priest.y] = [152, 98]; // on the AI's own island
    world.occupant[world.at(priest.x, priest.y)] = priest.id;
    const commands = aiMove(world.view(), { player: 2, difficulty });
    return {
      captures: commands.some((c) => c.t === 'capturePriest'),
      altar: commands.some((c) => c.t === 'build' && c.type === 'altar'),
    };
  };

  assert.deepEqual(orders('knight'), { captures: false, altar: false });
  assert.deepEqual(orders('baron'), { captures: false, altar: false });
  assert.deepEqual(orders('countess'), { captures: true, altar: false });
  assert.deepEqual(orders('king'), { captures: true, altar: false });
  assert.deepEqual(orders('king', 'computer'), { captures: true, altar: true });
  assert.deepEqual(orders('emperor'), { captures: true, altar: true });
});

test("under the enemy's guns the Priest of every rank stands, and builds nothing there", () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 5000;
  const priest = world.priestOf(2)!;
  // A Disc Thrower of the idle side right beside him: his cell is in its square.
  world.spawnBuilding('sunarcher', 1, priest.x + 2, priest.y + 2);
  assert.ok(threatMap(world.view(), 2)[world.at(priest.x, priest.y)]! > 0);

  // As the original's, in a mission and in a skirmish: one who steps aside could not be brought
  // down with nothing but a Sun Cannon.
  for (const difficulty of [undefined, ...DIFFICULTIES]) {
    const orders = aiMove(world.view(), { player: 2, ...(difficulty && { difficulty }) });
    assert.ok(!orders.some((c) => c.t === 'movePriest'), difficulty ?? 'a mission');
    assert.ok(!orders.some((c) => c.t === 'build' && c.type === 'altar'), difficulty);
  }
});

test('the Knight takes three moves to notice a gun, the Prince none', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 5000;
  const priest = world.priestOf(2)!;
  const gun = world.spawnBuilding('sunarcher', 1, priest.x + 2, priest.y + 2);
  /** Whether a move lays a unit within the gun's 8 cells, as it does only while not aware of it. */
  const unaware = (difficulty: Difficulty, memory = createAiMemory()) =>
    aiMove(world.view(), { player: 2, difficulty }, memory).some(
      (c) => c.t === 'build' && Math.hypot(c.x - gun.x, c.y - gun.y) <= 8,
    );
  const memory = createAiMemory();
  assert.ok(!unaware('prince'));
  assert.ok(unaware('knight', memory));
  const { reactionMoves, moveSeconds } = DIFFICULTY.knight;

  for (let i = 0; i < reactionMoves * moveSeconds * TPS; i++) {
    world.step();
  }

  assert.ok(!unaware('knight', memory));
});
