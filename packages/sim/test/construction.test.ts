import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORM_TICKS, Terrain, streamWay, TPS } from '../src/index.js';
import { equipWorkshops } from './workshops.js';
import { mk, run } from './shooting.js';

test('a unit forms in 0.6 s once the Storm Power Stream has come from its Workshop', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 5000, ['suncannon']);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('windvortex', 1, 20, 36);
  const workshop = world.spawnBuilding('sunfactory', 1, 40, 60);
  workshop.slots.push('suncannon');
  const target = world.spawnTransport('sunwalker', 2, 60, 40);
  const order = { t: 'build', player: 1, type: 'suncannon', x: 40, y: 39, facing: 1 } as const;
  assert.equal(world.apply(order), null);
  const cannon = world.buildingsOf(1).find((b) => b.type === 'suncannon')!;
  const way = streamWay(world, cannon)!;
  // From the middle of the side that faces the site to the middle of the site's far side.
  assert.deepEqual(way[0], [workshop.x + (workshop.fx >> 1) + 0.5, workshop.y + 0.5]);
  assert.deepEqual(way.at(-1), [cannon.x + (cannon.fx >> 1) + 0.5, cannon.y + 0.5]);
  // Some 21 cells at 12 a second, then the 0.6 s.
  const flight = cannon.rising - FORM_TICKS;
  assert.ok(flight >= 1.7 * TPS && flight <= 1.9 * TPS, `${flight} ticks`);

  run(world, flight / TPS);
  assert.deepEqual([cannon.hp, cannon.rising], [1, FORM_TICKS]);
  run(world, FORM_TICKS / 2 / TPS);
  assert.equal(cannon.hp, cannon.hpMax / 2);
  assert.equal(target.hp, target.hpMax);
  // Nothing takes it for a target while it is built.
  const foe = world.spawnBuilding('sunarcher', 2, 44, 44);
  run(world, 1 / TPS);
  assert.equal(foe.target, null);
  assert.ok(world.entities.has(cannon.id) && cannon.hp > cannon.hpMax / 2);
  foe.hp = 0;
  run(world, FORM_TICKS / 2 / TPS);
  assert.deepEqual([cannon.hp, cannon.rising], [cannon.hpMax, 0]);
  // Built with its barrel flat, it raises it to the east first.
  run(world, 4);
  assert.ok(target.hp < target.hpMax);
});

test('a unit is laid only where ground joins it to its Workshop or an Outpost, a Golem to the Temple', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 9000, ['sunblocker', 'sunwalker']);
  world.addIsland(0, 30, 60, 30, 1); // the Temple's
  world.addIsland(100, 30, 30, 30, 1); // the Workshop's
  const temple = world.spawnBuilding('windvortex', 1, 20, 36);
  const shop = world.spawnBuilding('sunfactory', 1, 110, 36);
  shop.slots.push('sunblocker');
  world.spawnBuilding('sunbattery', 1, 102, 50);
  const at = (type: string, x: number, y: number) => ({ player: 1, type, x, y });
  assert.equal(world.canBuild(at('sunblocker', 40, 40)), 'workshop cut off');
  assert.equal(world.canBuild(at('sunblocker', 120, 50)), null);
  assert.equal(world.canBuild(at('sunwalker', 40, 40)), null);
  assert.equal(world.canBuild(at('sunwalker', 120, 50)), 'workshop cut off');

  // Bridge may be carried on from the Workshop's island all the same: that is home too.
  const player = world.players.get(1)!;
  player.hand = [{ piece: 1, age: 0 }];
  assert.equal(world.canDropPiece({ player: 1, hand: 0, x: 98, y: 40, rot: 1 }), null);
  // Off a bridge of his own that leads nowhere the unit has no way to come.
  world.terrain[world.at(40, 27)] = Terrain.Bridge;
  world.owner[world.at(40, 27)] = 1;
  world.invalidateTerrain();
  assert.equal(world.canBuild(at('sunblocker', 41, 26)), 'workshop cut off');

  // "Units can be teleported directly from an Outpost", of whatever kind; not when no Workshop
  // makes them.
  const outpost = world.spawnBuilding('outpost', 1, 45, 50);
  const order = { t: 'build', ...at('sunblocker', 40, 40) } as const;
  assert.equal(world.canBuild(order), null);
  shop.slots = [];
  assert.equal(world.canBuild(order), 'not in production');
  shop.slots.push('sunblocker');
  assert.equal(world.apply(order), null);
  const laid = world.buildingsOf(1).find((b) => b.type === 'sunblocker')!;
  const setsOff = (b: typeof laid, unit: Parameters<typeof streamWay>[1]) => {
    const [x, y] = streamWay(world, unit)![0]!;
    return x > b.x && x < b.x + b.fx && y > b.y && y < b.y + b.fy;
  };
  assert.ok(setsOff(outpost, laid));

  // Bridge between the two islands lets either serve both: the Golem still comes of the Temple.
  for (let x = 60; x < 100; x++) {
    world.terrain[world.at(x, 45)] = Terrain.Bridge;
    world.owner[world.at(x, 45)] = 1;
  }

  world.invalidateTerrain();
  outpost.hp = 0;
  run(world, 1 / TPS);
  assert.ok(setsOff(shop, laid));
  const golem = world.spawnTransport('sunwalker', 1, 120, 50);
  assert.ok(setsOff(temple, golem));
});

test('a transport laid takes its orders at once and sets off when it is made', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 5000, ['sunwalker']);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('windvortex', 1, 20, 36);
  assert.equal(world.apply({ t: 'build', player: 1, type: 'sunwalker', x: 40, y: 40 }), null);
  const golem = [...world.entities.values()].find((e) => e.kind === 'transport')!;
  assert.ok(golem.kind === 'transport' && golem.rising > FORM_TICKS);
  const foe = world.spawnBuilding('sunarcher', 2, 44, 44);
  const crystal = world.spawnCrystal(world.spawnTransport('sunwalker', 1, 90, 40), 100);
  crystal.carriedBy = null;
  const pickup = { t: 'pickupCrystal', player: 1, crystal: crystal.id } as const;
  assert.equal(world.apply({ ...pickup, transport: golem.id }), null);

  while (golem.rising > 1) {
    world.step();
  }

  assert.deepEqual([golem.x, golem.hp, foe.target], [40, golem.hpMax, null]);
  foe.hp = 0;
  run(world, 2);
  assert.ok(golem.x > 40);
});

test('the Priest walks to an Altar he was told to build, and only then it rises', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 5000, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const priest = world.addPriest(1, 30, 33);
  const altar = { t: 'build', player: 1, type: 'altar' } as const;
  priest.state = 'down';
  assert.equal(world.apply({ ...altar, x: 50, y: 30 }), 'priest unavailable');
  priest.state = 'normal';
  assert.equal(world.apply({ ...altar, x: 50, y: 30 }), null);
  assert.equal(world.players.get(1)!.storm, 4500);
  const site = world.buildingsOf(1).find((b) => b.type === 'altar')!;
  world.step();
  assert.deepEqual([site.hp, site.rising, priest.goal], [1, 10 * TPS, 'build']);

  while (site.builder !== null) {
    world.step();
  }

  assert.ok(world.adjacentTo(priest.x, priest.y, site));
  // The enemy's Priest is picked up without an Altar, and held where the carrier stands.
  const crab = world.spawnTransport('rainwalker', 1, 40, 40);
  const captive = world.addPriest(2, 41, 40);
  captive.hp = 10;
  world.step();
  const take = { t: 'capturePriest', player: 1, transport: crab.id, target: captive.id } as const;
  assert.equal(world.apply(take), null);

  for (let i = 0; i < TPS; i++) {
    world.step();
  }

  assert.deepEqual([captive.state, crab.carrying, crab.goal], ['carried', captive.id, 'idle']);
  assert.deepEqual([crab.x, crab.y], [41, 40]);
  // An unfinished Altar is no Altar yet.
  assert.equal(world.apply(take), 'no altar');

  for (let i = 0; i < 10 * TPS; i++) {
    world.step();
  }

  assert.deepEqual([site.hp, site.rising], [site.hpMax, 0]);
  assert.deepEqual([captive.state, crab.carrying], ['carried', captive.id]);
  assert.equal(world.apply(take), null);
  assert.equal(crab.goal, 'altar');
});

test('a site the Priest does not reach is taken away and paid back', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 5000, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const priest = world.addPriest(1, 30, 33);
  assert.equal(world.apply({ t: 'build', player: 1, type: 'altar', x: 50, y: 30 }), null);
  world.step();
  assert.equal(world.buildingsOf(1).length, 2);
  // Sent elsewhere, he gives the building up.
  assert.equal(world.apply({ t: 'movePriest', player: 1, x: 30, y: 40 }), null);
  world.step();
  assert.equal(world.buildingsOf(1).length, 1);
  assert.equal(world.players.get(1)!.storm, 5000);
  // Struck down on the way, he does too.
  world.players.get(1)!.refresh = [];
  assert.equal(world.apply({ t: 'build', player: 1, type: 'altar', x: 50, y: 30 }), null);
  world.step();
  priest.hp = 10;
  world.step();
  world.step();
  assert.equal(world.buildingsOf(1).length, 1);
  assert.equal(world.players.get(1)!.storm, 5000);
});

test('an Altar needs the ground of an island; a gun may stand off the end of a bridge', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 5000, ['suncannon']);
  world.addIsland(0, 30, 30, 20, 1);
  world.spawnBuilding('windvortex', 1, 10, 36);
  world.addPriest(1, 28, 40);
  equipWorkshops(world);

  for (let x = 30; x < 34; x++) {
    world.terrain[world.at(x, 40)] = 2;
    world.owner[world.at(x, 40)] = 1;
  }

  // In the sky past the end of the bridge.
  assert.equal(world.canBuild({ player: 1, type: 'altar', x: 34, y: 37 }), 'blocked');
  assert.equal(world.canBuild({ player: 1, type: 'suncannon', x: 34, y: 39 }), null);
  assert.equal(world.canBuild({ player: 1, type: 'altar', x: 20, y: 31 }), null);
});
