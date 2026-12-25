import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiMove,
  createAiMemory,
  createSkirmish,
  DIFFICULTIES,
  Terrain,
  threatMap,
  TPS,
} from '../src/index.js';
import { defendScore, pushing } from '../src/ai/goals.js';
import { covers } from '../src/ai/skirmish/placing.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { geysers, MOVE, mk } from './ai-battle.js';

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

test('a unit about to fall is salvaged, and a Workshop below half is Upgraded to be whole again', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 5000;
  const wreck = world.spawnBuilding('sunarcher', 2, 144, 84);
  const sound = world.spawnBuilding('sunarcher', 2, 144, 88);
  const workshop = world.buildingsOf(2).find((b) => world.def(b.type).cls === 'Production')!;
  wreck.hp = Math.floor(wreck.hpMax * 0.19);
  sound.hp = Math.ceil(sound.hpMax * 0.21);
  // An Ice Tower grows back by itself.
  const tower = world.spawnBuilding('rainblocker', 2, 150, 88);
  tower.hp = 1;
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

test('a hoard shoots at the gun by the way to a fallen Priest from wherever one reaches it', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 50_000;
  world.priestOf(1)!.state = 'down';
  world.priestOf(1)!.hp = 1;
  // The own ground that leads home ends out of reach of his gun; a piece of it beyond does not.
  world.addIsland(75, 99, 80, 1, 2);
  world.addIsland(70, 99, 5, 45, 0);
  world.addIsland(76, 128, 6, 6, 1);
  world.addIsland(88, 124, 12, 14, 2);
  world.spawnBuilding('sunbattery', 2, 96, 126);
  const gun = world.spawnBuilding('sunarcher', 1, 77, 130);
  world.invalidateTerrain();

  for (const e of world.entities.values()) {
    if (e.kind === 'transport') {
      e.hp = 1;
    }
  }

  const told: string[] = [];
  aiMove(world.view(), { player: 2, difficulty: 'emperor' }, createAiMemory(), (l) => told.push(l));
  const shots = told.flatMap((line) =>
    line.includes('guns for those that would kill it →')
      ? [line.match(/type (\w+), x (\d+), y (\d+), facing (\d)/)!]
      : [],
  );
  assert.equal(shots.length, 1);
  const [, type, x, y, facing] = shots[0]!;
  const shooter = world.spawnBuilding(
    type!,
    2,
    Number(x),
    Number(y),
    Number(facing) as 0 | 1 | 2 | 3,
  );
  assert.ok(covers(world.view(), shooter, gun));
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

test('with nothing else of the enemy left, the bridge goes for the gun that keeps the Priest down', () => {
  const world = equipWorkshops(mk());
  // The enemy's Priest waits on the Altar, his Temple is gone, and one gun of his is left, which
  // lets nobody up to sacrifice him.
  const altar = world.spawnBuilding('altar', 2, 150, 94);
  const captive = world.priestOf(1)!;
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  [captive.x, captive.y] = [altar.x + 1, altar.y + 1];
  world.entities.delete(world.templeOf(1)!.id);
  world.addIsland(118, 110, 5, 5, 1);
  const gun = world.spawnBuilding('sunarcher', 1, 119, 111);
  world.spawnBuilding('suncannon', 2, 141, 83); // enough of its own guns to push
  world.spawnBuilding('suncannon', 2, 145, 83);
  const priest = world.priestOf(2)!;
  world.addIsland(124, 112, 3, 3, 0);
  world.invalidateTerrain();
  [priest.x, priest.y] = [125, 113];
  const first = () => {
    const told: string[] = [];
    aiMove(
      world.view(),
      { player: 2, difficulty: 'emperor', geysers: 0 },
      createAiMemory(),
      (line) => told.push(line),
    );
    return told.find((line) => line.includes('bridge targets'))!;
  };
  priest.state = 'normal';
  assert.ok(!first().includes('the enemy at'));
  priest.state = 'down';
  priest.hp = 1;
  assert.match(first(), new RegExp(`the enemy at (${gun.x}|${gun.x + 1}),(${gun.y}|${gun.y + 1})`));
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

test('a hoard buys first a gun that hits the enemy, and only then ones that merely stand there', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 50_000;
  world.spawnBuilding('suncannon', 2, 141, 83); // its defence guns, so none is laid for that
  world.spawnBuilding('suncannon', 2, 145, 83);
  world.spawnBuilding('suncannon', 2, 149, 83);
  // Own ground, with Energy, lies a dozen cells below the enemy: too far for a Disc Thrower, and a
  // Sun Cannon hits him only from his own columns.
  world.addIsland(85, 99, 70, 1, 2);
  world.addIsland(85, 99, 5, 79, 2);
  world.addIsland(60, 170, 26, 8, 2);
  world.invalidateTerrain();
  world.spawnBuilding('rainbattery', 2, 62, 172);
  world.spawnBuilding('sunbattery', 2, 78, 172);
  const marks = [world.priestOf(1)!, world.templeOf(1)!];
  const gun = aiMove(world.view(), { player: 2, difficulty: 'prince', geysers: 0 }).find(
    (c) => c.t === 'build' && defs.get(c.type)!.dps > 0,
  );
  assert.ok(gun?.t === 'build');
  world.step([gun]);
  const laid = world.buildingsOf(2).find((b) => b.x === gun.x && b.y === gun.y)!;
  assert.ok(marks.some((mark) => covers(world.view(), laid, mark)));
});
