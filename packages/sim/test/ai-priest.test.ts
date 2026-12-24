import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiMove,
  createAiMemory,
  threatMap,
  RUNE_PLACES,
  TPS,
  W,
  type World,
  type Difficulty,
} from '../src/index.js';
import { inBlast } from '../src/rules/damage.js';
import { siteError } from '../src/rules/sites.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { mk } from './ai-battle.js';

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

/** Side 2 without its Altar and its Sun Workshop, whose ground is a yard of its own, and with a Disc
 * Thrower on every other cell of the rest of its ground, and of the yard as well where it is not
 * left `open`. The yard has room inside its rim for one Altar or one Workshop, not for both. */
function crowded(open: boolean, fallen = ['sunfactory', 'altar']): World {
  const world = equipWorkshops(mk());
  const shop = world.buildingsOf(2).find((b) => b.type === 'sunfactory')!;
  const [left, top, width, height] = [shop.x - 2, shop.y - 2, shop.fx + 4, shop.fy + 4];
  world.addIsland(left, top, width, height, 2);

  for (const b of world.buildingsOf(2).filter((other) => fallen.includes(other.type))) {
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

test('a rich side with no room for a Workshop it lacks salvages guns for it, and raises it', () => {
  const world = crowded(false, ['sunfactory']);
  const player = world.players.get(2)!;
  const shops = () => world.buildingsOf(2).filter((b) => b.type.endsWith('factory')).length;
  const memory = createAiMemory();
  const move = () => aiMove(world.view(), { player: 2, difficulty: 'emperor' }, memory);
  const before = shops();
  // Without a hoard its guns are worth more to it than the room.
  player.storm = 1500;
  assert.ok(!move().some((c) => c.t === 'salvage'));
  player.storm = 50_000;

  for (let i = 0; i < 20 && shops() === before; i++) {
    const orders = move();

    for (const order of orders) {
      const gone = order.t === 'salvage' ? world.entities.get(order.target) : undefined;
      assert.ok(gone?.kind !== 'building' || !gone.type.endsWith('factory'));
    }

    world.step(orders);

    for (let tick = 1; tick < 2 * TPS; tick++) {
      world.step();
    }
  }

  assert.equal(shops(), before + 1);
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

test('with nothing to do the Priest waits outside the blast of his Temple, and under fire stands', () => {
  const world = equipWorkshops(mk());
  world.players.get(2)!.storm = 0;
  const temple = world.templeOf(2)!;
  const priest = world.priestOf(2)!;
  [priest.x, priest.y] = [temple.x + 2, temple.y + temple.fy]; // where he hands in a crystal
  const sent = () =>
    aiMove(world.view(), { player: 2, priestCollects: false }).find((c) => c.t === 'movePriest');
  assert.ok(inBlast(world, temple, priest));
  const order = sent();
  assert.ok(order?.t === 'movePriest');
  world.step([order]);

  for (let i = 0; i < 5 * TPS; i++) {
    world.step();
  }

  assert.deepEqual([priest.x, priest.y], [order.x, order.y]);
  assert.ok(!inBlast(world, temple, priest));
  assert.equal(sent(), undefined);

  // A gun that reaches him there does not move him.
  world.spawnBuilding('sunarcher', 1, priest.x + 4, priest.y);
  assert.ok(threatMap(world.view(), 2)[world.at(priest.x, priest.y)]! > 0);
  assert.equal(sent(), undefined);

  // The Temple gone, he is still up, and can raise another.
  temple.hp = 0;
  world.step();
  assert.equal(world.templeOf(2), undefined);
  assert.equal(priest.state, 'normal');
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

test('with an enemy Priest down to be fetched the own one comes back from afar, and stays', () => {
  const world = equipWorkshops(mk());
  const own = world.priestOf(2)!;
  const altar = world.buildingsOf(2).find((b) => b.type === 'altar')!;
  // Unowned ground far to the south, joined to the home island: room for an Outpost.
  world.addIsland(148, 99, 4, 60, 0);
  world.addIsland(140, 112, 8, 8, 0);
  world.invalidateTerrain();
  Object.assign(own, { x: 150, y: 155 });
  world.players.get(2)!.storm = 5000;
  world.players.get(2)!.tech.add('outpost');
  const orders = () => {
    const commands = aiMove(world.view(), { player: 2, difficulty: 'emperor' });
    const walk = commands.find((c) => c.t === 'movePriest');
    return { walk, outpost: commands.some((c) => c.t === 'build' && c.type === 'outpost') };
  };
  assert.ok(orders().outpost);

  // The enemy's Priest falls where the side can fetch him: by the time he is brought ours is there.
  world.priestOf(1)!.state = 'down';
  Object.assign(world.priestOf(1)!, { x: 150, y: 100 });
  const { walk, outpost } = orders();
  assert.ok(!outpost);
  assert.ok(walk && Math.max(Math.abs(walk.x - altar.x), Math.abs(walk.y - altar.y)) <= altar.fx);

  // A gun by the way keeps him only where he would not live through its fire.
  world.spawnBuilding('sunarcher', 1, 153, 125);
  assert.ok(!orders().walk);
  own.hp = 1000;
  assert.ok(orders().walk);
});
