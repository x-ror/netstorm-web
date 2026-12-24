import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  aiMove,
  createAiMemory,
  createSkirmish,
  DIFFICULTIES,
  DIFFICULTY,
  H,
  HANDOUTS,
  loadDefs,
  MEMORY_MOVES,
  parseCommand,
  PIECE_HARDEN,
  playReplay,
  ReplayRecorder,
  Terrain,
  threatMap,
  RUNE_PLACES,
  TPS,
  upgradeCost,
  W,
  WORKSHOP_SLOTS,
  World,
  type Difficulty,
} from '../src/index.js';
import { skyCosts } from '../src/ai/threat.js';
import { wantedTransports } from '../src/ai/economy.js';
import { defendScore, pushing } from '../src/ai/goals.js';
import { siteError } from '../src/rules/sites.js';
import { equipWorkshops } from './workshops.js';

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../data/${name}.json`, import.meta.url), 'utf8'));
const defs = loadDefs(read('units'));
const forts = read('forts') as Record<string, { geysers: [number, number][] }>;
// The geysers of The War Begins! that do not fall on the two rectangular home islands.
const geysers = forts.thewarbegins!.geysers.filter(([x, y]) =>
  [
    [70, 150],
    [150, 90],
  ].every(([hx, hy]) => Math.abs(x - hx!) > 13 || Math.abs(y - hy!) > 11),
);
const MOVE = 6 * TPS;
const LIMIT = 30 * 60 * TPS;

const mk = () =>
  createSkirmish(
    defs,
    42,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 70, y: 150 },
      { id: 2, name: 'AI', theme: 'rain', x: 150, y: 90 },
    ],
    geysers,
  );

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

test('the AI builds its Altar once it pushes for the enemy or his Priest is down', () => {
  const world = equipWorkshops(mk());
  const altar = world.buildingsOf(2).find((b) => b.type === 'altar')!;
  world.apply({ t: 'salvage', player: 2, target: altar.id });
  const ordered = (options: object = {}) =>
    aiMove(world, { player: 2, ...options }).find((c) => c.t === 'build' && c.type === 'altar');

  // Early on, with no geysers and no push, the Storm Power goes elsewhere.
  world.players.get(2)!.storm = 2000;
  assert.equal(ordered(), undefined);

  // His Priest down, it is wanted at once; told not to capture, never.
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  assert.ok(ordered());
  assert.equal(ordered({ capture: false }), undefined);
  priest.state = 'normal';

  // Rich enough to push for an enemy without guns: the Altar comes with the push.
  world.players.get(2)!.storm = 5000;
  const order = ordered();
  assert.ok(order);
  world.step([order]);

  // The Priest walks over, the Altar rises in ten seconds, and no second one is ordered.
  for (let i = 0; i < 40 * TPS; i++) {
    world.step();
  }

  const built = world.buildingsOf(2).filter((b) => b.type === 'altar');
  assert.deepEqual(
    built.map((b) => b.rising),
    [0],
  );
  assert.ok(!aiMove(world, { player: 2 }).some((c) => c.t === 'build' && c.type === 'altar'));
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

test('the AI sets a second fence post in line with one that stands alone', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 1500; // short of hoarding, which would crowd the island
  const temple = world.templeOf(2)!;
  // Enough shooters for it to think of a barrier, and one post on its island.
  world.spawnBuilding('suncannon', 2, 141, 83);
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);
  const post = world.spawnBuilding('rainfence', 2, temple.x - 5, temple.y + 8);
  // Told it has geysers enough, it turns to the enemy, and closes its bridge head.
  const orders = aiMove(world, { player: 2, geysers: 0 }).filter(
    (c) => c.t === 'build' && c.type === 'rainfence',
  );
  assert.equal(orders.length, 1);
  const second = orders[0]!;
  assert.ok(second.t === 'build' && (second.x === post.x || second.y === post.y));
});

// A Thunder side with Energy enough for a Vander Tower by its Temple.
const thunder = () => {
  const world = createSkirmish(
    defs,
    42,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 70, y: 150 },
      { id: 2, name: 'AI', theme: 'thunder', x: 150, y: 90, storm: 9000 },
    ],
    geysers,
  );
  world.spawnBuilding('thunderbattery', 2, 141, 83);
  world.spawnBuilding('thunderbattery', 2, 145, 83);
  return equipWorkshops(world);
};

test('the AI answers enemy air with anti-air guns, and does not buy them otherwise', () => {
  const buys = (world: ReturnType<typeof thunder>) =>
    aiMove(world, { player: 2 }).flatMap((c) => (c.t === 'build' ? [c.type] : []));
  assert.ok(!buys(thunder()).includes('thunderarcher'));
  const flown = thunder();
  flown.spawnBuilding('sunaviary', 1, 62, 143);
  assert.ok(buys(flown).includes('thunderarcher'));
});

test('the AI fetches a Spell it can walk to, casts it at the enemy, and raises an Outpost', () => {
  const world = equipWorkshops(mk()); // nothing of theirs left for the Priest to raise first
  const ai = world.players.get(2)!;
  ai.storm = 5000;
  const golem = [...world.entities.values()].find((e) => e.kind === 'transport' && e.owner === 2)!;
  const obelisk = world.addObelisk(152, 96, 'bombIIMano');
  const orders = () => aiMove(world.view(), { player: 2 });
  assert.deepEqual(
    orders().find((c) => c.t === 'takeSpell'),
    {
      t: 'takeSpell',
      player: 2,
      transport: golem.id,
      obelisk: obelisk.id,
    },
  );
  assert.ok(!orders().some((c) => c.t === 'castSpell'));

  // With the Spell and an enemy unit within its range of 28, it casts; with nothing there, not.
  if (golem.kind === 'transport') {
    golem.spell = 'bombiimano';
  }

  assert.ok(!orders().some((c) => c.t === 'takeSpell' || c.t === 'castSpell'));
  world.spawnBuilding('sunblocker', 1, 165, 105);
  assert.deepEqual(
    orders().find((c) => c.t === 'castSpell'),
    {
      t: 'castSpell',
      player: 2,
      transport: golem.id,
    },
  );
  ai.storm = 900; // a Wave costs 1000
  assert.ok(!orders().some((c) => c.t === 'castSpell'));

  // Unowned island ground its transports can walk to: the Priest is told to raise an Outpost.
  ai.storm = 5000;
  assert.ok(!orders().some((c) => c.t === 'build' && c.type === 'outpost'));
  world.addIsland(161, 82, 12, 12, 0);
  world.invalidateTerrain();
  const outpost = orders().find((c) => c.t === 'build' && c.type === 'outpost');
  assert.ok(outpost && world.execute(outpost).ok);
  assert.ok(!orders().some((c) => c.t === 'build' && c.type === 'outpost')); // one at a time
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

test('a unit about to fall is salvaged, and a Workshop below half is Upgraded to be whole again', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 5000;
  const wreck = world.spawnBuilding('sunarcher', 2, 144, 84);
  const sound = world.spawnBuilding('sunarcher', 2, 144, 88);
  const workshop = world.buildingsOf(2).find((b) => world.def(b.type).cls === 'Production')!;
  wreck.hp = Math.floor(wreck.hpMax * 0.19);
  sound.hp = Math.ceil(sound.hpMax * 0.21);
  // Still being made: it has few hit points yet, and is no wreck.
  const made = world.spawnBuilding('sunarcher', 2, 150, 84);
  Object.assign(made, { hp: 1, rising: 5 });
  workshop.hp = Math.floor(workshop.hpMax * 0.49);
  const move = (_: unknown, seed: number) =>
    aiMove(world.view(), { player: 2, difficulty: 'immortal' }, createAiMemory(seed + 1));
  // A matter of chance: only ever the wreck, and not every time.
  const salvaged = Array.from({ length: 40 }, move).map((commands) =>
    commands.flatMap((c) => (c.t === 'salvage' ? [c.target] : [])),
  );
  assert.deepEqual([...new Set(salvaged.flat())], [wreck.id]);
  assert.ok(salvaged.some((targets) => !targets.length));
  assert.ok(move(null, 0).some((c) => c.t === 'upgradeWorkshop' && c.workshop === workshop.id));
});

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

test("the threat map covers a cannon's line and a Disc Thrower's circle, not an invisible gun", () => {
  const world = mk();
  const cannon = world.spawnBuilding('raincannon', 1, 60, 140, 1); // Ice Cannon facing east
  const archer = world.spawnBuilding('sunarcher', 1, 80, 160);
  const threat = threatMap(world.view(), 2);
  // The line runs along the top row of the footprint, and a walker is hit a row over his cell too.
  const beside = [-1, 0, 1, 2].map((row) => threat[world.at(cannon.x + 4, cannon.y + row)]);
  const { dps } = defs.get('raincannon')!;
  assert.deepEqual(beside, [0, dps, dps, 0]);
  const disc = (dx: number, dy: number) => threat[world.at(archer.x + 1 + dx, archer.y + 1 + dy)];
  assert.equal(disc(8, 0), defs.get('sunarcher')!.dps);
  assert.equal(disc(9, 0), 0);
  assert.equal(disc(-6, -6), defs.get('sunarcher')!.dps);
  assert.equal(disc(-7, -6), 0);
  archer.invisible = 100;
  assert.equal(threatMap(world.view(), 2)[world.at(archer.x + 1, archer.y + 1)], 0);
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

test('a Production Slot never goes to a blocker, and an Aerial Transport only when stranded', () => {
  const world = mk();
  world.players.get(2)!.storm = 5000;
  world.players.get(2)!.tech.add('rainblocker');
  world.spawnBuilding('rainfactory', 2, 141, 83);
  const made = aiMove(world.view(), { player: 2 }).flatMap((c) =>
    c.t === 'produce' ? [c.type] : [],
  );
  assert.ok(made.length > 0);
  assert.ok(!made.includes('rainblocker'));
  assert.ok(!made.includes('rainballoon'));
});

test('hoarded Storm Power buys several shooters a move, each of another type', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 50_000;
  // Open ground west of the Temple, toward the enemy, with room for a row of guns.
  world.addIsland(126, 84, 14, 20, 2);
  world.spawnBuilding('rainbattery', 2, 127, 86);
  world.spawnBuilding('rainbattery', 2, 127, 98);
  const guns = (difficulty: 'knight' | 'prince') =>
    aiMove(world.view(), { player: 2, difficulty }).flatMap((c) =>
      c.t === 'build' && defs.get(c.type)!.dps > 0 ? [c.type] : [],
    );
  const hard = guns('prince');
  assert.ok(
    hard.length >= 2,
    `hard laid ${JSON.stringify(aiMove(world.view(), { player: 2, difficulty: 'prince' }))}`,
  );
  assert.equal(new Set(hard).size, hard.length);
  assert.ok(guns('knight').length <= 2);
});

test('however rich, a side that sacrifices leaves ground by its Temple for the Altar', () => {
  const world = equipWorkshops(mk());
  world.apply({
    t: 'salvage',
    player: 2,
    target: world.buildingsOf(2).find((b) => b.type === 'altar')!.id,
  });
  const own = world.priestOf(2)!;
  const memory = createAiMemory();
  const move = () => aiMove(world.view(), { player: 2, difficulty: 'emperor' }, memory);

  // Its Priest is down, so nothing of his is raised, and it can only lay guns: about the whole island.
  for (let i = 0; i < 90; i++) {
    own.state = 'down';
    world.players.get(2)!.storm = 50_000;
    world.step(move());

    for (let tick = 1; tick < 2 * TPS; tick++) {
      world.step();
    }
  }

  assert.ok(world.buildingsOf(2).filter((b) => defs.get(b.type)!.dps > 0).length > 20);
  own.state = 'normal';
  own.hp = own.hpMax;
  let raised = false;

  // Not at the first move for sure: a flyer to fetch him with may be laid on that ground, and leave.
  for (let i = 0; i < 5 && !raised; i++) {
    world.priestOf(1)!.state = 'down';
    const commands = move();
    raised = commands.some((c) => c.t === 'build' && c.type === 'altar');
    world.step(commands);

    for (let tick = 1; tick < 2 * TPS; tick++) {
      world.step();
    }
  }

  assert.ok(raised);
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

test('an enemy bridge coming within the alarm of its island gets a gun on that shore', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 1500;
  // Guns enough that it would otherwise build none this far from the enemy.
  world.spawnBuilding('suncannon', 2, 141, 83);
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);
  const quiet = aiMove(world.view(), { player: 2 }).filter(
    (c) => c.t === 'build' && defs.get(c.type)!.dps > 0,
  );
  assert.equal(quiet.length, 0);

  // A bridge of the idle side a few cells east of the AI's island.
  for (let x = 162; x < 170; x++) {
    world.terrain[world.at(x, 88)] = Terrain.Bridge;
    world.owner[world.at(x, 88)] = 1;
  }

  world.invalidateTerrain();
  const guns = aiMove(world.view(), { player: 2 }).filter(
    (c) => c.t === 'build' && defs.get(c.type)!.dps > 0,
  );
  assert.ok(guns.length >= 1);
  assert.ok(
    guns.every((c) => c.t === 'build' && c.x >= 150),
    JSON.stringify(guns),
  );
  assert.equal(defendScore({ fired: false, losses: 0, approach: null }), 0);
  assert.ok(defendScore({ fired: false, losses: 0, approach: 6 }) > 0.5);
  assert.equal(defendScore({ fired: true, losses: 0, approach: null }), 1);
});

test('a building under fire gets a gun beside it that reaches the gun firing', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 1500;
  world.spawnBuilding('rainbattery', 2, 141, 83);
  // An Ice Cannon of the idle side, out in the sky, firing west along the battery's row.
  world.spawnBuilding('raincannon', 1, 170, 83, 3);
  const guns = aiMove(world.view(), { player: 2 }).filter(
    (c) => c.t === 'build' && defs.get(c.type)!.dps > 0,
  );
  assert.ok(guns.length >= 1, 'a gun is laid');
  // Its guns reach 8, 22 and 32 cells; the first laid is of the kind that reaches the cannon, by
  // the battery.
  const first = guns[0]!;
  assert.ok(first.t === 'build' && defs.get(first.type)!.range >= 32, JSON.stringify(guns));
  assert.ok(first.t === 'build' && Math.abs(first.x - 141) <= 9 && Math.abs(first.y - 83) <= 9);
});

const buyer = () => {
  const world = mk();
  world.spawnBuilding('rainfactory', 2, 141, 86);
  world.spawnBuilding('rainbattery', 2, 155, 84); // Rain Energy for a Rain Walker
  equipWorkshops(world);
  world.spawnBuilding('altar', 2, 150, 94);
  world.spawnBuilding('suncannon', 2, 141, 83);
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);
  // A Rain Walker costs 600, the savings kept with it 600; the reserve is one Disc Thrower, 250.
  world.players.get(2)!.storm = 1449;
  return world;
};

/** Storm Power a move spends on transports. */
const spent = (difficulty: 'knight' | 'countess') =>
  aiMove(buyer().view(), { player: 2, difficulty, transports: 2 }).reduce(
    (sum, c) => sum + (c.t === 'build' ? defs.get(c.type)!.cost : 0),
    0,
  );

test('a reserve for a defence is kept from a transport on Normal, not on Easy', () => {
  // Both buy a transport; Normal keeps 250 for a Disc Thrower out of what it spends.
  assert.ok(spent('knight') >= 400);
  assert.ok(spent('countess') >= 400);
  assert.ok(spent('countess') <= 1449 - 250);
});

test('a side that lost its Temple saves for another, salvages for it, and has its Priest raise it', () => {
  const world = mk();
  const memory = createAiMemory();
  const player = world.players.get(2)!;
  const move = () => aiMove(world.view(), { player: 2 }, memory);
  move();
  const lost = world.templeOf(2)!;
  lost.hp = 0;
  world.step();
  assert.equal(world.templeOf(2), undefined);

  // Too little even with all it could salvage: nothing is spent.
  player.storm = 3000;
  assert.deepEqual(
    move().filter((c) => c.t === 'build' || c.t === 'salvage'),
    [],
  );
  // A Generator nobody draws on pays the rest.
  const spare = world.spawnBuilding('rainbattery', 2, 155, 84);
  player.storm = 4900;
  assert.deepEqual(
    move().filter((c) => c.t === 'salvage'),
    [{ t: 'salvage', player: 2, target: spare.id }],
  );
  // With nothing idle left a gun goes that has an enemy before it, and a Workshop after it.
  world.entities.delete(spare.id);
  const gun = world.spawnBuilding('sunarcher', 2, 146, 84);
  const foe = world.spawnBuilding('sunblocker', 1, 146, 79);
  const sold = () => move().flatMap((c) => (c.t === 'salvage' ? [c.target] : []));
  assert.deepEqual(sold(), [gun.id]);
  world.entities.delete(gun.id);
  assert.deepEqual(
    sold().map((id) => world.def(world.building(id)!.type).cls),
    ['Production'],
  );
  world.entities.delete(foe.id);

  player.storm = 6000;
  world.step(move());
  const site = world.buildingsOf(2).find((b) => b.type === 'rainvortex')!;
  assert.ok(Math.abs(site.x - lost.x) + Math.abs(site.y - lost.y) < 32);

  for (let i = 0; i < 60 * TPS && !world.templeOf(2); i++) {
    world.step(i % (5 * TPS) === 0 ? move() : []);
  }

  assert.equal(world.templeOf(2), site);
  // One with no Temple to remember and nothing built was meant to have none.
  world.entities.delete(site.id);

  for (const b of world.buildingsOf(2)) {
    world.entities.delete(b.id);
  }

  assert.ok(!aiMove(world.view(), { player: 2 }, createAiMemory()).some((c) => c.t === 'build'));
});

test('the Priest casts no Spell while he has something to raise', () => {
  const world = mk();
  const memory = createAiMemory();
  const player = world.players.get(2)!;
  const priest = world.priestOf(2)!;
  player.storm = 9000;
  priest.spell = 'bombspecialone';
  const casts = () => aiMove(world.view(), { player: 2 }, memory).some((c) => c.t === 'castSpell');

  // Away from what is his own, and enough of the enemy's about him to be worth the price.
  world.addIsland(100, 40, 20, 12, 0);
  world.invalidateTerrain();
  [priest.x, priest.y] = [110, 49];

  for (let i = 0; i < 6; i++) {
    world.spawnBuilding('suncannon', 1, 106 + 3 * (i % 3), 42 + 3 * (i >> 1));
  }

  assert.ok(casts());
  const site = world.spawnBuilding('outpost', 2, 150, 92);
  site.rising = 100;
  site.builder = priest.id;
  assert.ok(!casts());
});

test('with its island in enemy hands the Priest raises the Temple on another he can walk to', () => {
  const world = mk();
  const memory = createAiMemory();
  const player = world.players.get(2)!;
  const move = () => aiMove(world.view(), { player: 2 }, memory);
  move();
  const lost = world.templeOf(2)!;
  // An island of nobody's a bridge away, farther than a site is looked for about the lost Temple.
  world.addIsland(lost.x + 20, lost.y, 30, 1, 2);
  world.addIsland(lost.x + 50, lost.y - 5, 14, 14, 0);
  world.entities.delete(lost.id);
  const priest = world.priestOf(2)!;
  [priest.x, priest.y] = [lost.x + 30, lost.y];

  for (let i = 0; i < world.owner.length; i++) {
    if (world.owner[i] === 2 && i % 256 < lost.x + 20) {
      world.owner[i] = 1;
    }
  }

  world.invalidateTerrain();
  player.storm = 6000;
  const site = move().find((c) => c.t === 'build');
  assert.ok(site?.t === 'build' && site.type === 'rainvortex' && site.x >= lost.x + 50);
  // A Priest who is down builds nothing: the Storm Power is not kept for a Temple then.
  priest.state = 'down';
  priest.hp = 1;
  assert.ok(!move().some((c) => c.t === 'build' && c.type === 'rainvortex'));
});

test('no rank salvages a gun that merely stands idle: what a map gives its computer stays', () => {
  for (const difficulty of [undefined, ...DIFFICULTIES]) {
    const world = equipWorkshops(mk());
    world.players.get(2)!.storm = 100;

    // Five Disc Throwers on the island, far from anything of the enemy.
    for (let i = 0; i < 5; i++) {
      world.spawnBuilding('sunarcher', 2, 141 + i * 3, 83);
    }

    const memory = createAiMemory(7);
    const move = () =>
      aiMove(world.view(), { player: 2, ...(difficulty && { difficulty }) }, memory);
    move();

    for (let i = 0; i < 120 * TPS; i++) {
      world.step();
    }

    assert.ok(!move().some((c) => c.t === 'salvage'), difficulty ?? 'a mission');
  }
});

test("a push waits for the guns to outweigh the enemy's, and holds on once begun", () => {
  assert.ok(pushing(0, 0, 1.2, false));
  assert.ok(!pushing(100, 100, 1.2, false));
  assert.ok(pushing(120, 100, 1.2, false));
  assert.ok(pushing(90, 100, 1.2, true));
  assert.ok(!pushing(80, 100, 1.2, true));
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

test('a full Workshop is Upgraded for a shooter it has no slot for, once Storm Power is plenty', () => {
  const world = mk();
  world.spawnBuilding('sunfactory', 2, 150, 94); // a Workshop for each Fury it knows comes first
  const shop = world.spawnBuilding('rainfactory', 2, 141, 86);
  shop.slots = ['rainwalker', 'rainfence', 'rainaviary', 'rainballoon'].slice(0, WORKSHOP_SLOTS);
  world.players.get(2)!.storm = 600;
  assert.ok(!aiMove(world.view(), { player: 2 }).some((c) => c.t === 'upgradeWorkshop'));
  world.players.get(2)!.storm = 5000;
  assert.ok(aiMove(world.view(), { player: 2 }).some((c) => c.t === 'upgradeWorkshop'));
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

test('where a transport to fetch a fallen Priest lacks Energy alone, a Generator comes first', () => {
  const world = equipWorkshops(mk());
  // Of what flies the side knows a Cloud Floater alone, which takes more than the Temple gives.
  const player = world.players.get(2)!;
  player.storm = 5000;
  player.tech.delete('sunballoon');
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1;
  const told: string[] = [];
  const commands = aiMove(
    world.view(),
    { player: 2, difficulty: 'emperor' },
    createAiMemory(),
    (line) => told.push(line),
  );
  assert.ok(commands.some((c) => c.t === 'build' && c.type === 'rainbattery'));
  assert.ok(
    told.some((line) => line.includes('one is bought by him') && line.includes('rainbattery')),
  );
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

test('guns about a fallen Priest that would bring down any carrier are shot at first', () => {
  const world = equipWorkshops(mk());
  const player = world.players.get(2)!;
  player.storm = 5000;
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1;
  // Ground of the side's own within reach of his island, and his guns about him.
  world.addIsland(82, 130, 12, 12, 2);
  world.addIsland(93, 99, 60, 1, 2);
  world.addIsland(93, 99, 1, 31, 2);

  for (const [x, y] of [
    [66, 150],
    [70, 150],
    [74, 150],
    [70, 154],
  ] as const) {
    world.spawnBuilding('sunarcher', 1, x, y);
  }

  world.spawnBuilding('rainbattery', 2, 84, 132);
  world.spawnBuilding('sunbattery', 2, 88, 132);
  world.invalidateTerrain();

  for (const e of world.entities.values()) {
    if (e.kind === 'transport' && e.owner === 2) {
      e.hp = 50;
    }
  }

  const told: string[] = [];
  aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory(), (line) =>
    told.push(line),
  );
  assert.ok(told.some((line) => line.includes('guns for those that would kill it')));
});

test('a side that lost its Temple lives on by its Outpost: it buys a transport there', () => {
  const world = mk();
  const player = world.players.get(2)!;
  const temple = world.templeOf(2)!;
  player.storm = 900;
  player.tech.add('outpost');
  equipWorkshops(world);
  world.spawnBuilding('outpost', 2, temple.x - 6, temple.y);
  // The Energy the Temple gave.
  world.spawnBuilding('rainbattery', 2, temple.x + 9, temple.y - 3);
  world.spawnBuilding('rainbattery', 2, temple.x + 9, temple.y + 1);
  temple.hp = 0;
  world.priestOf(2)!.state = 'down'; // nobody to raise another
  world.priestOf(2)!.hp = 1;

  for (const e of world.entities.values()) {
    if (e.kind === 'transport' && e.owner === 2) {
      world.entities.delete(e.id);
    }
  }

  world.step();
  assert.equal(world.templeOf(2), undefined);
  const orders = aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory());
  // No geyser can be walked to, so one that flies; a Golem would take a Temple.
  const balloon = orders.find((c) => c.t === 'build' && c.type === 'sunballoon');
  assert.ok(balloon);
  world.step([balloon]);
  assert.ok([...world.entities.values()].some((e) => e.kind === 'transport' && e.owner === 2));
});

test('with no Temple left to go for, the side goes for whoever holds its own Priest', () => {
  const world = mk();
  const [mine, his] = [world.priestOf(2)!, world.priestOf(1)!];
  // Enough to push for the enemy.
  world.players.get(2)!.storm = 5000;
  world.spawnBuilding('suncannon', 2, 142, 84);
  const targets = () => {
    const told: string[] = [];
    aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory(), (line) =>
      told.push(line),
    );
    return told.find((line) => line.includes('bridge targets')) ?? '';
  };
  const captor = world.spawnTransport('sunwalker', 1, 66, 156);
  captor.carrying = mine.id;
  mine.state = 'carried';
  mine.carriedBy = captor.id;
  const held = [...world.entities.values()].find((e) => e.kind === 'transport' && e.owner === 2)!;
  assert.ok(held.kind === 'transport');
  held.carrying = his.id;
  his.state = 'carried';
  his.carriedBy = held.id;
  // His Temple comes first while it stands.
  assert.ok(!targets().includes('66,156'));
  world.templeOf(1)!.hp = 0;
  world.step();
  assert.ok(targets().includes('the enemy at 66,156'));
});

test('a Workshop makes a transport that flies before anything else for a Priest nothing walks to', () => {
  const world = mk();
  world.players.get(2)!.storm = 5000;
  world.spawnBuilding('rainfactory', 2, 141, 83);
  world.priestOf(1)!.state = 'down';
  const made = aiMove(world.view(), { player: 2, difficulty: 'emperor' }).flatMap((c) =>
    c.t === 'produce' ? [c.type] : [],
  );
  assert.equal(made[0], 'rainballoon');
});

test('with nobody by a fallen Priest, the gun by the only way to him is shot at', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 5000;
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 1;
  // The side's own ground ends far from him: the rest of the way is nobody's.
  world.addIsland(75, 99, 80, 1, 2);
  world.addIsland(70, 99, 5, 45, 0);
  world.spawnBuilding('sunbattery', 2, 80, 96);
  world.invalidateTerrain();

  for (const e of world.entities.values()) {
    if (e.kind === 'transport') {
      e.hp = 50; // as weak as a Golem
    }
  }

  const told = () => {
    const lines: string[] = [];
    aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory(), (line) =>
      lines.push(line),
    );
    return lines.filter((line) => line.includes('guns for those that would kill it →'));
  };
  assert.deepEqual(told(), []);
  world.addIsland(76, 112, 6, 12, 1);

  for (const y of [112, 116, 120]) {
    world.spawnBuilding('sunarcher', 1, 77, y);
  }

  world.invalidateTerrain();
  assert.notDeepEqual(told(), []);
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

test('guns are laid against the one that keeps the own Priest down', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 3000;
  const priest = world.priestOf(2)!;
  priest.state = 'down';
  priest.hp = 1;
  const range = world.defs.get('suncannon')!.range;
  world.addIsland(priest.x - range, priest.y - 2, 5, 5, 1);
  const gun = world.spawnBuilding('suncannon', 1, priest.x - range + 1, priest.y - 1)!;
  world.invalidateTerrain();
  const reasons: string[] = [];
  aiMove(world.view(), { player: 2, difficulty: 'emperor' }, undefined, (line) =>
    reasons.push(line),
  );
  const laid = reasons.filter((line) => line.includes('the own Priest lies under enemy guns'));
  assert.ok(laid.some((line) => line.includes('build type')));
  assert.ok(gun);
});

test('the Priest collects by ways out of fire, and near home while there are transports', () => {
  const world = mk();
  world.players.get(2)!.storm = 0;
  const priest = world.priestOf(2)!;

  for (const e of [...world.entities.values()].filter((one) => one.kind === 'geyser')) {
    world.entities.delete(e.id);
  }

  // The one geyser stands on a strip of own ground west of the island.
  world.addIsland(80, 96, 60, 3, 2);
  const geyser = world.addGeyser(120, 97, 2000, false);
  world.invalidateTerrain();
  const collects = () =>
    aiMove(world.view(), { player: 2 }).some((c) => c.t === 'collect' && c.transport === priest.id);
  assert.ok(collects());
  // Too far for him, unless he is all the side has.
  [geyser.x, geyser.y] = [84, 97];
  assert.ok(!collects());

  for (const e of [...world.entities.values()]) {
    if (e.kind === 'transport') {
      world.entities.delete(e.id);
    }
  }

  assert.ok(collects());
  // An archer of the enemy's by the way, out of reach of the geyser and of him.
  world.addIsland(130, 100, 4, 4, 1);
  world.spawnBuilding('sunarcher', 1, 131, 100);
  world.invalidateTerrain();
  assert.equal(threatMap(world.view(), 2)[world.at(geyser.x, geyser.y)], 0);
  assert.ok(!collects());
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

/** Side 2 without its Altar and its Sun Workshop, whose ground is a yard of its own, and with a Disc
 * Thrower on every other cell of the rest of its ground, and of the yard as well where it is not
 * left `open`. The yard has room inside its rim for one Altar or one Workshop, not for both. */
function crowded(open: boolean): World {
  const world = equipWorkshops(mk());
  const shop = world.buildingsOf(2).find((b) => b.type === 'sunfactory')!;
  const [left, top, width, height] = [shop.x - 2, shop.y - 2, shop.fx + 4, shop.fy + 4];
  world.addIsland(left, top, width, height, 2);

  for (const b of [shop, world.buildingsOf(2).find((other) => other.type === 'altar')!]) {
    b.hp = 0;
  }

  world.step();

  for (const i of world.terrain.keys()) {
    const [x, y] = [i % W, Math.floor(i / W)];
    const yard = x >= left && x < left + width && y >= top && y < top + height;

    if (
      x % 2 === 0
      && y % 2 === 0
      && !(open && yard)
      && siteError(world, 2, defs.get('sunarcher')!, x, y) === null
    ) {
      world.spawnBuilding('sunarcher', 2, x, y);
    }
  }

  return world;
}

test('with a captive in hand and no room for an Altar, guns by the Temple make way for it', () => {
  const world = crowded(false);
  const altar = defs.get('altar')!;
  const room = () =>
    Array.from(world.terrain.keys()).some(
      (i) => siteError(world, 2, altar, i % W, Math.floor(i / W)) === null,
    );
  assert.ok(!room());
  const kept = world.buildingsOf(2).filter((b) => b.type !== 'sunarcher').length;
  const temple = world.templeOf(2)!;
  const golem = world.spawnTransport('sunwalker', 2, temple.x + 1, temple.y + temple.fy);
  const captive = world.priestOf(1)!;
  captive.state = 'carried';
  captive.carriedBy = golem.id;
  golem.carrying = captive.id;
  const memory = createAiMemory();

  for (let i = 0; i < 20 && !world.buildingsOf(2).some((b) => b.type === 'altar'); i++) {
    world.step(aiMove(world.view(), { player: 2, difficulty: 'emperor' }, memory));

    for (let tick = 1; tick < 2 * TPS; tick++) {
      world.step();
    }
  }

  assert.ok(world.buildingsOf(2).some((b) => b.type === 'altar'));
  assert.ok(world.buildingsOf(2).filter((b) => b.type !== 'sunarcher').length > kept);
});

test('where one site is left by the Temple, another Workshop does not take it from the Altar', () => {
  const raised = (difficulty: Difficulty) => {
    const world = crowded(true);
    const memory = createAiMemory();
    const types = new Set<string>();

    for (let i = 0; i < 10; i++) {
      world.players.get(2)!.storm = 3000; // not enough to push for the enemy, and raise the Altar
      const commands = aiMove(world.view(), { player: 2, difficulty }, memory);
      commands.forEach((c) => c.t === 'build' && types.add(c.type));
      world.step(commands);

      for (let tick = 1; tick < 2 * TPS; tick++) {
        world.step();
      }
    }

    return types;
  };

  assert.ok(!raised('emperor').has('sunfactory'));
  assert.ok(raised('king').has('sunfactory')); // he raises no Altar against a player
});

test('a rank that raises no Altar takes the captive to one of an ally, else home, and stands', () => {
  const world = mk();
  const temple = world.templeOf(2)!;
  world.buildingsOf(2).find((b) => b.type === 'altar')!.hp = 0;
  world.step();
  const golem = world.spawnTransport('sunwalker', 2, temple.x + 2, temple.y + temple.fy + 4);
  const priest = world.priestOf(1)!;
  priest.state = 'carried';
  priest.carriedBy = golem.id;
  golem.carrying = priest.id;
  const sent = () =>
    aiMove(world.view(), { player: 2, difficulty: 'countess' }).find(
      (c) => 'transport' in c && c.transport === golem.id,
    );
  const order = sent();
  assert.ok(order?.t === 'moveTransport');
  world.step([order]);
  assert.equal(sent(), undefined); // on its way

  for (let i = 0; i < 20 * TPS; i++) {
    world.step();
  }

  assert.ok(world.adjacentTo(golem.x, golem.y, temple));
  assert.equal(golem.carrying, priest.id);
  assert.equal(sent(), undefined);

  // An ally with an Altar on ground it can walk to.
  world.addPlayer(3, 'Friend', 'sun', 0, [], { allies: [2] });
  const altar = world.spawnBuilding('altar', 3, 152, 83);
  const there = sent();
  assert.ok(there?.t === 'moveTransport');
  assert.deepEqual([there.x, there.y], [altar.x + 3, altar.y + 3]);
});

test('guns stand about the Altar while a captive is chained on it, on Hard', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 1500; // short of hoarding, so only a guard would be laid
  // Its three defence guns stand north of the Temple, out of reach of the Altar.
  world.spawnBuilding('suncannon', 2, 141, 83);
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);
  const altar = world.spawnBuilding('altar', 2, 150, 94);
  const priest = world.priestOf(1)!;
  priest.state = 'chained';
  priest.chainedAt = altar.id;
  priest.x = altar.x + 3;
  priest.y = altar.y + 3;
  const guards = (difficulty: 'knight' | 'prince') =>
    aiMove(world.view(), { player: 2, difficulty }).filter(
      (c) =>
        c.t === 'build'
        && defs.get(c.type)!.dps > 0
        && Math.abs(c.x - 153) <= 12
        && Math.abs(c.y - 97) <= 12,
    );
  assert.ok(guards('prince').length >= 1);
  assert.equal(guards('knight').length, 0);
});

test("Easy lays one gun on the enemy's Priest and waits; Hard keeps laying until three reach him", () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 1500; // short of hoarding
  world.spawnBuilding('suncannon', 2, 141, 83); // its defence guns, so none is laid for that
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);
  const priest = world.priestOf(1)!;
  // The AI's own ground right beside the enemy's island, joined to its home by a strip of land
  // so its transports can walk there, with Energy, so guns can stand there.
  world.addIsland(85, 99, 70, 1, 2);
  world.addIsland(85, 99, 5, 69, 2);
  world.addIsland(60, 160, 26, 8, 2);
  world.invalidateTerrain();
  world.spawnBuilding('rainbattery', 2, 62, 162);
  world.spawnBuilding('sunbattery', 2, 78, 162);
  // One Disc Thrower already in reach of him.
  world.spawnBuilding('sunarcher', 2, priest.x - 1, 161);
  const laid = (difficulty: 'knight' | 'prince') =>
    aiMove(world.view(), { player: 2, difficulty, geysers: 0 }).filter(
      (c) => c.t === 'build' && defs.get(c.type)!.dps > 0 && c.y >= 159,
    );
  assert.equal(laid('knight').length, 0);
  assert.ok(laid('prince').length >= 1);
});

test('a gun of another Fury gets a Generator of its own, in the Workshop and before the enemy', () => {
  const mine = mk();
  const { tech } = mine.players.get(2)!;
  mine.players.get(2)!.storm = 3000;
  ['thundercannon', 'thunderbattery', 'bulf'].forEach((id) => tech.add(id));
  ['outpost', 'raincannon'].forEach((id) => tech.delete(id)); // the Storm Power is for the gun
  const shop = mine.spawnBuilding('thunderfactory', 2, 141, 83);
  const slots = aiMove(mine.view(), { player: 2 }).flatMap((c) =>
    c.t === 'produce' && c.workshop === shop.id ? [c.type] : [],
  );
  assert.deepEqual(slots, ['thundercannon', 'thunderbattery']);

  // Own ground on the rows of the enemy's Temple, where the Thunder Cannon alone reaches it from,
  // with the Energy of the side's own Fury.
  equipWorkshops(mine);
  const temple = mine.templeOf(1)!;
  const reach = mine.defs.get('suncannon')!.range + 6;
  mine.addIsland(temple.x + reach, 99, 155 - temple.x - reach, 1, 2);
  mine.addIsland(temple.x + reach, 99, 12, temple.y + 10 - 99, 2);
  mine.invalidateTerrain();
  mine.spawnBuilding('rainbattery', 2, temple.x + reach + 8, temple.y - 6);
  const laid = () =>
    aiMove(mine.view(), { player: 2, difficulty: 'emperor', geysers: 0 }).flatMap((c) =>
      c.t === 'build' && c.type.startsWith('thunder') ? [c.type] : [],
    );
  assert.deepEqual(laid(), ['thunderbattery']);
  mine.spawnBuilding('thunderbattery', 2, temple.x + reach + 8, temple.y - 3);
  assert.deepEqual(laid(), ['thundercannon']);
});

test('with nothing to build the Priest carries crystals from a safe geyser, unless denied', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 0; // nothing to pay for a build with
  const temple = world.templeOf(2)!;
  const priest = world.priestOf(2)!;
  // Two geysers on the AI's island; a Disc Thrower of the idle side covers the nearer one, out
  // of reach of the Priest.
  const hot = world.addGeyser(temple.x - 4, temple.y + 9, 2000, false);
  const calm = world.addGeyser(temple.x + 12, temple.y + 2, 2000, false);
  world.spawnBuilding('sunarcher', 1, hot.x - 2, hot.y + 1);
  assert.equal(threatMap(world.view(), 2)[world.at(priest.x, priest.y)], 0);
  assert.ok(threatMap(world.view(), 2)[world.at(hot.x, hot.y)]! > 0);
  const sent = (options: object) =>
    aiMove(world.view(), { player: 2, ...options }).find(
      (c) => c.t === 'collect' && c.transport === priest.id,
    );
  const order = sent({});
  assert.ok(order?.t === 'collect' && order.geyser === calm.id);
  assert.equal(sent({ priestCollects: false }), undefined);
  assert.equal(sent({ collect: false }), undefined);

  // Sent, he is left to his work.
  world.step([order]);
  assert.equal(sent({}), undefined);
});

test('the Priest beside the Altar of a chained captive stays there and does not go collecting', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 0; // nothing to pay for a build with
  const temple = world.templeOf(2)!;
  const priest = world.priestOf(2)!;
  world.addGeyser(temple.x + 12, temple.y + 2, 2000, false);
  const altar = world.spawnBuilding('altar', 2, 150, 94);
  priest.x = altar.x - 1;
  priest.y = altar.y;
  const orders = () =>
    aiMove(world.view(), { player: 2 }).filter(
      (c) => (c.t === 'collect' && c.transport === priest.id) || c.t === 'movePriest',
    );
  // With no captive he goes mining, so the refusal below is the ritual's.
  assert.ok(orders().some((c) => c.t === 'collect'));

  const captive = world.priestOf(1)!;
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  captive.x = altar.x + 1;
  captive.y = altar.y + 1;
  assert.deepEqual(orders(), []);

  // Nor is he called off the places of the runes, which are on the Altar itself.
  for (const [dx, dy] of RUNE_PLACES) {
    [priest.x, priest.y] = [altar.x + dx, altar.y + dy];
    assert.deepEqual(orders(), []);
  }
});

test('guns go to the side facing the enemy, not by the geysers the bridge grows toward', () => {
  const world = mk();
  world.players.get(2)!.storm = 2000;
  const temple = world.templeOf(2)!;
  const enemy = world.templeOf(1)!;
  const far = (x: number, y: number) => Math.hypot(x - enemy.x, y - enemy.y);
  // A geyser in the sky on the far side of the AI from the enemy: the bridge goes for it first.
  world.addGeyser(temple.x + 20, temple.y - 14, 2000);
  const memory = createAiMemory();
  const guns: { x: number; y: number }[] = [];

  for (let i = 0; i < 2 * 60 * TPS; i++) {
    const commands = i % MOVE === 0 ? aiMove(world.view(), { player: 2 }, memory) : [];
    guns.push(
      ...commands
        .filter((c) => c.t === 'build' && defs.get(c.type)!.dps > 0)
        .map((c) => c as { x: number; y: number }),
    );
    world.step(commands);
  }

  assert.ok(guns.length > 0);

  for (const gun of guns) {
    assert.ok(far(gun.x, gun.y) < far(temple.x, temple.y), JSON.stringify(gun));
  }
});

test('a side with no transport buys its first before its guns, without savings, or saves for it', () => {
  const world = equipWorkshops(mk());
  const fare = Math.min(defs.get('sunwalker')!.cost, defs.get('rainwalker')!.cost);
  const isTransport = (c: { t: string; type?: string }) =>
    c.t === 'build' && defs.get(c.type!)!.cls.endsWith('Transport');
  // The skirmish gives each side a transport: this one has lost it.
  const given = [...world.entities.values()].find((e) => e.kind === 'transport' && e.owner === 2)!;
  world.apply({ t: 'salvage', player: 2, target: given.id });
  world.step();
  world.players.get(2)!.storm = fare + 100; // short of the savings a second transport waits for
  assert.ok(aiMove(world.view(), { player: 2 }).some(isTransport));

  // Too poor for one: nothing that would eat its price is bought.
  world.players.get(2)!.storm = fare - 50;
  const poor = aiMove(world.view(), { player: 2, difficulty: 'knight' });
  assert.ok(!poor.some((c) => c.t === 'build' && defs.get(c.type)!.cost > 50));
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

test('an enemy bridge within the alarm is broken: a cheap unit beside it, salvaged once it stands', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 3000;
  world.spawnBuilding('suncannon', 2, 141, 83);
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);

  for (let x = 162; x < 170; x++) {
    world.terrain[world.at(x, 88)] = Terrain.Bridge;
    world.owner[world.at(x, 88)] = 1;
  }

  world.invalidateTerrain();

  for (let i = 0; i < 20 * TPS; i++) {
    world.step(); // the hand hardens
  }

  const memory = createAiMemory();
  let built = false;
  let blasted = false;

  // A piece toward the bridge, the unit at its end, the salvage once it stands: within a minute.
  for (let i = 0; i < 90 * TPS && !blasted; i++) {
    const commands =
      i % (3 * TPS) === 0 ? aiMove(world.view(), { player: 2, difficulty: 'prince' }, memory) : [];
    built ||= commands.some(
      (c) => c.t === 'build' && Math.abs(c.x + 1 - 162) <= 2 && Math.abs(c.y + 1 - 88) <= 2,
    );
    blasted ||= commands.some((c) => c.t === 'salvage');
    world.step(commands);
    assert.ok(world.drainEvents().every((e) => !(e.what === 'rejected' && e.who === 2)));
  }

  assert.ok(built, 'a unit within the blast of the bridge');
  assert.ok(blasted, 'salvaged once it stood');
  assert.equal(memory.breach, null);
  assert.ok(
    !aiMove(world.view(), { player: 2, difficulty: 'knight' }, createAiMemory()).some(
      (c) => c.t === 'salvage',
    ),
  );
});

test('with an enemy Priest down and no transport, an idle Generator on the island is salvaged for the fare', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 100;
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.hp = 10;
  priest.y = 159; // a step from the own ground below
  // Own ground up to him, so he can be walked to.
  world.addIsland(85, 99, 70, 1, 2);
  world.addIsland(85, 99, 5, 69, 2);
  world.addIsland(60, 160, 26, 8, 2);
  world.invalidateTerrain();
  const spare = world.spawnBuilding('sunbattery', 2, 155, 92); // deep on the island, powering nothing
  const transports = [...world.entities.values()].filter(
    (e) => e.kind === 'transport' && e.owner === 2,
  );

  for (const t of transports) {
    world.entities.delete(t.id);
  }

  const salvage = aiMove(world.view(), { player: 2, difficulty: 'prince' }).filter(
    (c) => c.t === 'salvage',
  );
  assert.deepEqual(
    salvage.map((c) => c.target),
    [spare.id],
  );
});

test("with an enemy Priest down in reach and no Altar, the Altar's price goes to nothing else", () => {
  const world = equipWorkshops(mk());
  const own = world.buildingsOf(2).find((b) => b.type === 'altar')!;
  world.apply({ t: 'salvage', player: 2, target: own.id });
  world.players.get(2)!.storm = 500;
  const priest = world.priestOf(1)!;
  priest.state = 'down';
  priest.y = 159; // a step from the own ground below
  world.addIsland(85, 99, 70, 1, 2);
  world.addIsland(85, 99, 5, 69, 2);
  world.addIsland(60, 160, 26, 8, 2);
  world.invalidateTerrain();
  // Not even the reserve for a defence nobody calls for keeps it.
  const builds = aiMove(world.view(), { player: 2, difficulty: 'emperor' }).filter(
    (c) => c.t === 'build',
  );
  assert.deepEqual(
    builds.map((c) => c.t === 'build' && c.type),
    ['altar'],
  );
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

test('the Outpost goes forward on the unowned ground, but not past the middle to the enemy', () => {
  const world = equipWorkshops(mk()); // nothing of theirs left for the Priest to raise first
  const player = world.players.get(2)!;
  player.tech.add('outpost');
  player.storm = 5000;
  const site = () => {
    const order = aiMove(world.view(), { player: 2, difficulty: 'prince' }).find(
      (c) => c.t === 'build' && c.type === 'outpost',
    );
    return order?.t === 'build' ? order : undefined;
  };
  // The Temples are at 70,150 and 150,90. All of this ground is joined to the AI's island: some at
  // the far side of it, some toward the enemy, and some under his very shore.
  world.addIsland(161, 82, 12, 12, 0);
  world.addIsland(120, 94, 20, 5, 0);
  world.addIsland(85, 99, 36, 4, 0);
  world.addIsland(85, 103, 5, 45, 0);
  world.invalidateTerrain();
  const { x, y } = site()!;
  const off = (id: number) => {
    const t = world.templeOf(id)!;
    return Math.abs(t.x + t.fx / 2 - x) + Math.abs(t.y + t.fy / 2 - y);
  };
  assert.ok(x < 140, `built at ${x},${y}, away from the enemy`);
  assert.ok(off(1) >= off(2) - 4, `built at ${x},${y}, past the middle`);

  // With guns over all that ground he stays at home.
  for (let i = 0; i < 6; i++) {
    world.spawnBuilding('suncannon', 1, 100 + i * 8, 110);
  }

  const under = site();
  assert.ok(!under || under.x > 160, 'the Priest is not sent under the guns');
});

test('the Priest is not called off to an Outpost from the Workshop he is raising', () => {
  const world = mk();
  const player = world.players.get(2)!;
  player.tech = new Set(['sunwalker', 'sunarcher', 'outpost']);
  player.storm = 5000;
  world.addIsland(161, 82, 12, 12, 0);
  world.invalidateTerrain();
  const orders = () =>
    aiMove(world.view(), { player: 2, difficulty: 'prince' }).flatMap((c) =>
      c.t === 'build' && ['sunfactory', 'outpost'].includes(c.type) ? [c] : [],
    );
  const first = orders();
  assert.deepEqual(
    first.map(({ type }) => type),
    ['sunfactory'],
  );
  world.step(first);
  const workshop = world.buildingsOf(2).find((b) => b.type === 'sunfactory')!;
  assert.notEqual(workshop.builder, null);
  assert.deepEqual(orders(), []);

  while (workshop.builder !== null || workshop.rising > 0) {
    world.step();
  }

  assert.deepEqual(
    orders().map(({ type }) => type),
    ['outpost'],
  );
});

test('with nowhere to stand for the next Workshop, the one there is Upgraded', () => {
  const world = mk();
  const player = world.players.get(2)!;
  player.tech = new Set(['sunarcher', 'suncannon', 'windarcher', 'sunbattery']);
  player.storm = 20_000;
  world.spawnBuilding('sunfactory', 2, 141, 83).slots.push('sunarcher', 'sunbattery');
  world.addIsland(161, 82, 10, 16, 2);
  world.invalidateTerrain();
  const orders = () => aiMove(world.view(), { player: 2, difficulty: 'prince' });
  const upgrades = () => orders().some((c) => c.t === 'upgradeWorkshop');
  // While there is room, the Storm Power is for the Workshop of the other Fury.
  assert.ok(orders().some((c) => c.t === 'build' && c.type === 'windfactory'));
  assert.ok(!upgrades());

  // Guns four cells apart leave no ground of a Workshop's size.
  for (let y = 82; y < 98; y += 4) {
    for (let x = 140; x < 171; x += 4) {
      if (world.canBuild({ player: 2, type: 'sunarcher', x, y }) !== 'blocked') {
        world.spawnBuilding('sunarcher', 2, x, y);
      }
    }
  }

  assert.ok(!orders().some((c) => c.t === 'build' && c.type === 'windfactory'));
  assert.ok(upgrades());
});

/** Whether the AI's Priest, put down at (x, y), has a way to his Temple within a minute. */
function fetched(world: World, x: number, y: number): boolean {
  const priest = world.priestOf(2)!;
  const temple = world.templeOf(2)!;
  priest.x = x;
  priest.y = y;
  const home = () =>
    world.findPath(
      2,
      priest.x,
      priest.y,
      ([cx, cy]) => Math.max(Math.abs(cx - temple.x), Math.abs(cy - temple.y)) <= temple.fx,
    );
  assert.ok(!home());
  const memory = createAiMemory();

  for (let i = 0; i < 60 * TPS && !home(); i++) {
    world.step(i % MOVE === 0 ? aiMove(world.view(), { player: 2 }, memory) : []);
  }

  return home() !== null;
}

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
