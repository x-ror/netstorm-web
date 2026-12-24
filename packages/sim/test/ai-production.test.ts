import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiMove, WORKSHOP_SLOTS } from '../src/index.js';
import { carryEnergy } from '../src/ai/skirmish/placing.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { mk, plainMove } from './ai-battle.js';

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

test('a Workshop makes the transport that would live to be by a fallen Priest', () => {
  const made = (guarded: boolean) => {
    const world = mk();
    world.players.get(2)!.storm = 5000;
    world.players.get(2)!.tech.delete('rainballoon'); // nothing it knows flies
    const shop = world.buildingsOf(2).find((b) => b.type === 'rainfactory')!;
    shop.slots = ['raincannon'];
    world.priestOf(1)!.state = 'down';
    // The way to him is a corridor under fire: a Golem dies there, a Rain Walker does not.
    world.addIsland(75, 99, 80, 1, 2);
    world.addIsland(70, 99, 5, 45, 0);
    world.addIsland(76, 112, 6, 12, 1);

    if (guarded) {
      world.spawnBuilding('sunarcher', 1, 77, 116);
    }

    world.invalidateTerrain();

    for (const e of world.entities.values()) {
      if (e.kind === 'transport') {
        Object.assign(e, { type: 'sunwalker', hp: 50, hpMax: 50 });
      }
    }

    return aiMove(world.view(), { player: 2, difficulty: 'emperor' }).flatMap((c) =>
      c.t === 'produce' && c.workshop === shop.id ? [c.type] : [],
    );
  };

  assert.equal(made(true)[0], 'rainwalker');
  assert.notEqual(made(false)[0], 'rainwalker');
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

test('Generators carry Energy to a far head in a chain, never in a heap', () => {
  const world = equipWorkshops(mk());
  const temple = world.templeOf(2)!;
  world.players.get(2)!.storm = 9000;
  // Own ground runs 60 cells east of the Temple, as a bridge does round what is in its way; the
  // enemy lies to the west, so the shore of the home is nearer to him than any of it.
  world.addIsland(temple.x + 4, temple.y, 60, 3, 2);
  const head = { x: temple.x + 62, y: temple.y + 1 };
  const laid: { x: number; y: number }[] = [];

  for (let turn = 0; turn < 12; turn++) {
    const move = plainMove(2, 9000);
    carryEnergy(world.view(), move, head);

    for (const c of move.commands) {
      if (c.t === 'build') {
        world.spawnBuilding(c.type, 2, c.x, c.y);
        laid.push({ x: c.x, y: c.y });
      }
    }
  }

  // Each a stretch farther than the one before, and none once the head has its Energy.
  assert.ok(laid.length >= 3 && laid.length <= 5, JSON.stringify(laid));
  assert.ok(laid.every((g, i) => i === 0 || g.x - laid[i - 1]!.x >= 9));
  assert.ok(head.x - laid.at(-1)!.x <= 18);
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
