import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  aiMove,
  createAiMemory,
  createSkirmish,
  INCOME_ROOM,
  loadDefs,
  Terrain,
  TPS,
  type AiOptions,
  type Command,
  type Transport,
  World,
} from '../src/index.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);
const ME = 2;
const EAST_WEST = 10; // the sides a straight cell of bridge joins on
const TECH = ['sunwalker', 'sunarcher', 'suncannon', 'rainbattery', 'raincannon'];

const mk = (seed = 42) =>
  createSkirmish(
    defs,
    seed,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 80, y: 130 },
      { id: ME, name: 'AI', theme: 'rain', x: 130, y: 110, tech: TECH, storm: 6000 },
    ],
    [
      [130, 90],
      [150, 120],
    ],
  );

test('a mission takes the price of an Upgrade from its computer side twice, from the player once', () => {
  for (const [ai, multiplayer, times] of [
    [true, false, 2],
    [false, false, 1],
    [true, true, 1],
  ] as const) {
    const world = mk();
    world.multiplayer = multiplayer;
    const side = world.players.get(ME)!;
    side.ai = ai;
    side.storm = 1000;
    const workshop = world.spawnBuilding('rainfactory', ME, 134, 114)!;
    assert.equal(world.apply({ t: 'upgradeWorkshop', player: ME, workshop: workshop.id }), null);
    assert.equal(side.storm, 200);
    workshop.upgrading = 1;
    world.step();
    assert.equal(workshop.upgrades, 1);
    assert.equal(side.storm, 1000 - times * 800);
    // The computer gets the world as a snapshot, in debt or not.
    assert.equal(World.fromSnapshot(world.snapshot()).players.get(ME)!.storm, side.storm);
  }
});

/** Let the original's AI play side 2 for so many seconds; every order it gives, move by move. */
function play(world: World, seconds: number, options: Partial<AiOptions> = {}): Command[][] {
  const memory = createAiMemory();
  const moves: Command[][] = [];

  for (let i = 0; i < seconds * TPS && world.winner === null; i++) {
    let commands: Command[] = [];

    if (world.tick >= memory.wakeAt) {
      commands = aiMove(world.view(), { ...options, player: ME, original: true }, memory);
      moves.push(commands);
    }

    world.step(commands);
    const refused = world.drainEvents().filter((e) => e.what === 'rejected' && e.who === ME);
    assert.deepEqual(refused, [], JSON.stringify([world.tick, commands]));
  }

  return moves;
}

/** The orders to transports and to the Priest, his building included, which costs the original's AI
 * a move once he lays it: all else costs one at once. */
const isOrder = (command: Command) =>
  ['collect', 'pickupCrystal', 'movePriest', 'moveTransport', 'capturePriest'].includes(command.t)
  || (command.t === 'build'
    && ['Energy', 'Production', 'Altar'].includes(defs.get(command.type)!.cls));

const transports = (world: World) =>
  [...world.entities.values()].filter(
    (e): e is Transport => e.kind === 'transport' && e.owner === ME,
  );

test('the original’s AI does one thing a move, none of it refused, and the same each time', () => {
  // An island with room inside its rim for two Workshops beside the Temple and the Altar.
  const roomy = () => {
    const made = mk();
    made.addIsland(114, 98, 36, 30, ME);
    return made;
  };
  const world = roomy();
  const moves = play(world, 330);
  const acts = moves.map((commands) => commands.filter((command) => !isOrder(command)));
  assert.ok(acts.every((commands) => commands.length <= 1));
  const again = play(roomy(), 60);
  assert.deepEqual(again, moves.slice(0, again.length));

  // Its Workshops are built and stocked, its three transports bought, the enemy's Temple is down.
  const slots = world.buildingsOf(ME).flatMap((b) => b.slots ?? []);
  assert.ok(
    ['sunarcher', 'suncannon', 'rainbattery', 'raincannon'].every((id) => slots.includes(id)),
  );
  assert.equal(transports(world).length, 3);
  assert.equal(world.templeOf(1), undefined);
});

test('its transports get no orders on a move that stocks a Workshop or lays a gun', () => {
  const world = mk();
  world.players.get(ME)!.tech = new Set(['sunwalker', 'sunarcher']);
  world.spawnBuilding('sunfactory', ME, 126, 106);
  world.spawnTransport('sunwalker', ME, 128, 116);
  // The enemy's Priest lies within the walker's reach from the start.
  const his = world.priestOf(1)!;
  [his.x, his.y, his.hp, his.state] = [130, 117, 1, 'down'];
  const moves = play(world, 12, { transports: 1 }).map((commands) => commands.map((c) => c.t));
  assert.deepEqual(moves[0], ['produce']);
  assert.ok(moves.some((types) => types.includes('capturePriest')));
  assert.ok(moves.every((types) => !(types.includes('capturePriest') && types.includes('build'))));
});

test('it buys a flyer for the fallen Priest into debt, and nothing else', () => {
  for (const [ai, state, bought] of [
    [true, 'down', true],
    [true, 'normal', false],
    [false, 'down', false],
  ] as const) {
    const world = mk();
    const me = world.players.get(ME)!;
    me.ai = ai;
    me.tech = new Set(['sunwalker', 'rainballoon']);
    me.storm = 300;
    const shop = world.spawnBuilding('rainfactory', ME, 126, 106);
    shop.slots = ['rainballoon'];
    world.spawnBuilding('rainbattery', ME, 134, 114);
    world.spawnBuilding('rainbattery', ME, 134, 104);
    const his = world.priestOf(1)!;
    [his.hp, his.state] = [state === 'down' ? 1 : his.hpMax, state];
    play(world, 6, { transports: 1 });
    const flyers = transports(world).filter((t) => t.type === 'rainballoon');
    assert.equal(flyers.length, bought ? 1 : 0, `${ai} ${state}`);
    assert.equal(me.storm < 0, bought);
  }
});

test('a computer side’s transport stops with its crystal, and again at the Temple', () => {
  for (const [ai, multiplayer, goes] of [
    [true, false, false],
    [false, false, true],
    [true, true, true],
  ] as const) {
    const world = mk();
    world.multiplayer = multiplayer;
    world.players.get(ME)!.ai = ai;
    const temple = world.templeOf(ME)!;
    const geyser = world.addGeyser(temple.x - 3, temple.y);
    const golem = world.spawnTransport('sunwalker', ME, temple.x - 2, temple.y + 1);
    const order = { t: 'collect', player: ME, transport: golem.id, geyser: geyser.id } as const;
    const wait = (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        world.step([]);
      }
    };
    assert.equal(world.apply(order), null);
    wait(3 * TPS);
    assert.equal(golem.goal !== 'idle' || golem.path.length > 0, goes);

    if (!goes) {
      assert.equal(world.entities.get(golem.carrying!)?.kind, 'crystal');
      const { x, y } = { x: temple.x - 1, y: temple.y + 1 };
      const home = { t: 'moveTransport', player: ME, transport: golem.id, x, y } as const;
      const before = world.players.get(ME)!.storm;
      assert.equal(world.apply(home), null);
      wait(3 * TPS);
      assert.equal(golem.carrying, null);
      assert.ok(world.players.get(ME)!.storm >= before + 200);
      assert.equal(golem.goal, 'idle');
    }
  }
});

test('it rests between its moves, and looks for a place for one type at a time', () => {
  const world = bridgehead();
  const player = world.players.get(ME)!;
  player.tech = new Set(['suncannon', 'sunarcher']);
  player.storm = 5000;
  world.spawnBuilding('sunfactory', ME, 126, 106).slots = ['sunarcher', 'suncannon'];
  world.priestOf(ME)!.state = 'down';
  const memory = createAiMemory();
  const acts: [number, string][] = [];

  while (world.tick < 30 * TPS) {
    const options = { player: ME, original: true, transports: 0, collect: false, between: 4 };
    const commands = world.tick >= memory.wakeAt ? aiMove(world.view(), options, memory) : [];
    acts.push(
      ...commands.filter((c) => !isOrder(c)).map((c): [number, string] => [world.tick, c.t]),
    );
    world.step(commands);
  }

  assert.ok(acts.length > 2);
  assert.ok(acts.every(([tick], i) => i === 0 || tick - acts[i - 1]![0] >= 4 * TPS));
});

test('the keys of a mission’s header hold the original’s AI back', () => {
  const pieces = (options: Partial<AiOptions>) => {
    const world = mk();
    world.players.get(ME)!.storm = 0;
    return play(world, 60, options)
      .flat()
      .filter((command) => command.t === 'dropPiece').length;
  };
  // With nowhere to go it lays three pieces, and three more for each thing it raises.
  assert.equal(pieces({ collect: false, attack: false }), 3);
  assert.ok(pieces({ attack: false }) > 3);

  const collected = (options: Partial<AiOptions>) => {
    const world = mk();
    const priest = world.priestOf(ME)!.id;
    const orders = play(world, 60, options).flat();
    return {
      transports: transports(world).length,
      priest: orders.some((c) => c.t === 'collect' && c.transport === priest),
    };
  };
  assert.deepEqual(collected({ transports: 1, priestCollects: false }), {
    transports: 1,
    priest: false,
  });
});

/** Side 2 with a bridge eastward from its shore and an enemy unit in range of a gun at its end. */
function bridgehead(): World {
  const world = mk();
  const { x: x0, y } = world.templeOf(ME)!;
  let x = x0;

  while (world.terrain[world.at(x, y)] !== Terrain.Sky) {
    x++;
  }

  for (let k = 0; k < 5; k++) {
    world.terrain[world.at(x + k, y)] = Terrain.Bridge;
    world.links[world.at(x + k, y)] = EAST_WEST;
    world.owner[world.at(x + k, y)] = ME;
  }

  world.invalidateTerrain();
  world.spawnBuilding('sunarcher', 1, x + 10, y);
  return world;
}

test('it lays a unit at the end of a bridge, with 800 to spare till its Workshops stand', () => {
  const lays = (storm: number, tech: string[]) => {
    const world = bridgehead();
    const player = world.players.get(ME)!;
    player.tech = new Set(tech);
    player.storm = storm;
    world.spawnBuilding('sunfactory', ME, 126, 106).slots = ['sunarcher', 'windarcher'];
    world.priestOf(ME)!.state = 'down'; // or his work would come first
    return aiMove(world.view(), { player: ME, original: true, transports: 0 }).some(
      (c) => c.t === 'build' && c.type === 'sunarcher',
    );
  };
  // It wants no more Workshops than the Sun Workshop it has.
  assert.ok(lays(250, ['sunarcher']));
  // A Wind Workshop it has yet to build: it saves for the Crossbow and 800 over.
  const saved = defs.get('windarcher')!.cost + 800;
  assert.ok(!lays(saved - 1, ['sunarcher', 'windarcher']));
  assert.ok(lays(saved, ['sunarcher', 'windarcher']));
});

test('a computer side is paid up to 1800 over its dearest unit, and made up to it for a captive', () => {
  const world = mk();
  const player = world.players.get(ME)!;
  const room = defs.get('raincannon')!.cost + INCOME_ROOM;
  player.ai = true;
  player.income = 8;
  const after = (storm: number) => {
    player.storm = storm;

    for (let i = 0; i < TPS; i++) {
      world.step();
    }

    return player.storm;
  };
  assert.equal(after(room - 100), room - 92);
  assert.equal(after(room), room);

  const golem = world.spawnTransport('sunwalker', 1, 80, 126);
  const priest = world.priestOf(ME)!;
  priest.state = 'carried';
  priest.carriedBy = golem.id;
  golem.carrying = priest.id;
  assert.equal(after(0), room);
  // A battle of players has no such gift.
  world.multiplayer = true;
  assert.equal(after(0), 8);
});
