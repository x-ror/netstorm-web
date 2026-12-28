import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSkirmish,
  TPS,
  Terrain,
  World,
  type Transport,
  UNIT_REFRESH,
  MAX_UPGRADES,
  UPGRADE_SECONDS,
  energyGivers,
  energyIcons,
  energyNeed,
  siteFaults,
  upgradeCost,
  WORKSHOP_SLOTS,
} from '../src/index.js';
import { HEADINGS } from '../src/state.js';
import { defs } from './data.js';
import { players, mk, bridge } from './skirmish.js';

test('build: needs tech, storm power, energy and own ground', () => {
  const w = mk();
  const p = w.players.get(1)!;
  assert.equal(
    w.apply({ t: 'build', player: 1, type: 'thundercannon', x: 32, y: 36 }),
    'unknown tech',
  );
  assert.equal(
    w.apply({ t: 'build', player: 1, type: 'suncannon', x: 90, y: 90 }),
    'not connected',
  ); // open sky, not off a bridge
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 }), null);
  assert.equal(p.storm, 2000 - 400);
  // Unit Rate: the same unit stays dimmed until its clock, running since the start, comes round.
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 36, y: 44 }), 'not ready');

  for (let i = 0; i < UNIT_REFRESH; i++) {
    w.step();
  }

  assert.deepEqual(p.refresh, []);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 }), 'blocked'); // occupied
});

test('the clock of a unit type runs on whether it is laid or not', () => {
  const w = mk();
  const p = w.players.get(1)!;
  p.storm = 10_000;
  const cannon = { t: 'build', player: 1, type: 'suncannon' } as const;
  const waited = () => {
    let ticks = 0;

    for (; p.refresh.length > 0; ticks++) {
      w.step();
    }

    return ticks;
  };

  // Laid late in the clock's round, it is back almost at once; laid at its start, a whole Unit
  // Rate later.
  while (w.tick < UNIT_REFRESH - 5) {
    w.step();
  }

  assert.equal(w.apply({ ...cannon, x: 32, y: 36 }), null);
  assert.equal(waited(), 5);
  assert.equal(w.apply({ ...cannon, x: 45, y: 43 }), null);
  assert.equal(waited(), UNIT_REFRESH);

  // The clock of a type starts when a Workshop takes it into production, and a second Workshop
  // making the same does not start it again.
  const [shop] = w.buildingsOf(1).filter((b) => w.def(b.type).cls === 'Production');
  const made = shop!.slots.find((id) => w.def(id).cls === 'Shooter')!;
  shop!.slots = [];

  for (let i = 0; i < 7; i++) {
    w.step();
  }

  const since = w.tick;
  assert.equal(w.apply({ t: 'produce', player: 1, workshop: shop!.id, type: made }), null);
  assert.deepEqual(
    p.clocks.filter((clock) => clock.type === made),
    [{ type: made, since }],
  );
  const again = World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.deepEqual(again.players.get(1)!.clocks, p.clocks);
});

test('energy comes from Temples and Generators near the site, letter by letter', () => {
  const w = mk();
  const p = w.players.get(1)!;
  p.tech.add('thundercannon');
  bridge(w, 51, 90);
  w.addIsland(91, 36, 8, 8, 1);
  w.spawnBuilding('thunderfactory', 1, 91, 36).slots.push('thundercannon'); // so only energy can be missing
  const far = { player: 1, x: 70, y: 41 } as const;
  // More than 30 cells from the centre of the Wind Temple: too far for anything.
  assert.equal(w.apply({ t: 'build', type: 'suncannon', ...far }), 'no energy');
  // A Sun Generator gives one Sun Energy: enough for a level 1 Sun unit (`s`), not for a level 2
  // one (Whirlibase, `ss`), nor for a Crossbow (`ws`), whose Wind it cannot stand for.
  w.spawnBuilding('sunbattery', 1, 64, 41);
  assert.equal(w.canBuild({ type: 'suncannon', ...far }), null);
  assert.equal(w.canBuild({ type: 'sunaviary', ...far }), 'no energy');
  assert.equal(w.apply({ t: 'build', type: 'windarcher', ...far }), 'no energy');
  // A Wind Generator gives the Wind; the Sun one fills the Crossbow's "any". Not a Thunder Cannon.
  w.spawnBuilding('windbattery', 1, 64, 36);
  assert.equal(w.canBuild({ type: 'sunaviary', ...far }), null);
  assert.equal(w.apply({ t: 'build', type: 'thundercannon', ...far }), 'no energy');
  assert.equal(w.apply({ t: 'build', type: 'windarcher', ...far }), null);
  // A Temple gives two of its Fury: a level 2 unit beside it needs nothing else, a level 3 one
  // (Devil Maker, `wws`) one more.
  const near = { player: 1, x: 32, y: 34 } as const;
  assert.equal(w.canBuild({ type: 'windblocker', ...near }), null);
  assert.equal(energyNeed(w.def('windaviary')), 'wws');
  assert.equal(energyNeed(w.def('outpost')), 's');
  assert.equal(energyNeed(w.def('altar')), '');
});

test('a unit takes each Energy from the nearest Temples and Generators, whatever their Fury', () => {
  const w = mk();
  const temple = w.templeOf(1)!;
  const givers = (type: string, x: number, y: number) =>
    energyGivers(w.view(), 1, w.def(type), x, y).map((b) => b.id);
  // Beside the Temple, which gives two: a Devil Maker (`wws`) lacks the third.
  assert.deepEqual(givers('windaviary', 32, 34), [temple.id, temple.id]);
  const near = w.spawnBuilding('sunbattery', 1, 40, 34);
  assert.deepEqual(givers('windaviary', 38, 34), [near.id, temple.id, temple.id]);
  // No more than the unit needs, and none for what the Priest builds or out of all reach.
  assert.deepEqual(givers('suncannon', 38, 34), [near.id]);
  assert.deepEqual(givers('altar', 38, 34), []);
  assert.deepEqual(givers('suncannon', 100, 100), []);
});

test('the picture under the cursor is told which Energy is lacking and which cells are at fault', () => {
  const w = mk();
  const icons = (type: string, x: number, y: number) =>
    energyIcons(w.view(), 1, w.def(type), x, y).map(({ fury, lit }) => `${fury} ${lit}`);
  // Beside the Wind Temple a Devil Maker (`wws`) lacks the third; far from it, all three.
  assert.deepEqual(icons('windaviary', 32, 34), ['wind true', 'wind true', 'sun false']);
  assert.deepEqual(icons('windaviary', 100, 100), ['wind false', 'wind false', 'sun false']);
  assert.deepEqual(icons('altar', 32, 34), []);

  const faults = (type: string, x: number, y: number) => siteFaults(w.view(), 1, w.def(type), x, y);
  const temple = w.templeOf(1)!;
  // A cell taken is at fault by itself; an island of the enemy's is not the player's to build on.
  assert.deepEqual(faults('sunwalker', temple.x, temple.y), {
    cells: [[temple.x, temple.y]],
    foreign: false,
  });
  const enemy = w.templeOf(2)!;
  const theirs = (x: number, y: number) =>
    w.owner[w.at(x, y)] === 2 && !w.occupant[w.at(x, y)] && !w.priestAt(x, y);
  const inland = ([x, y]: readonly [number, number]) =>
    HEADINGS.every(([dx, dy]) => theirs(x + dx, y + dy)) && theirs(x, y);
  const ground = [...Array(400).keys()]
    .map((i) => [enemy.x - 10 + (i % 20), enemy.y - 10 + Math.floor(i / 20)] as const)
    .find(inland)!;
  assert.deepEqual(faults('sunwalker', ...ground), { cells: [[...ground]], foreign: true });
  // In the open sky a Golem has nowhere to stand; what makes an islet of its own is only too far.
  assert.deepEqual(faults('sunwalker', 5, 5), { cells: [[5, 5]], foreign: true });
  assert.deepEqual(faults('windblocker', 5, 5), { cells: [], foreign: false });
});

test('Temple makes Golems and a Workshop of their Fury makes other transports', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const golem = { t: 'build', player: 1, type: 'sunwalker' } as const;
  const transports = () =>
    [...w.entities.values()].filter((e): e is Transport => e.kind === 'transport' && e.owner === 1);
  const before = transports().length;
  // A transport stands on a free cell of the player's own island, never on a bridge or in the sky.
  bridge(w, 51, 60);
  assert.equal(w.apply({ ...golem, x: 52, y: 40 }), 'blocked');
  assert.equal(w.apply({ ...golem, x: 52, y: 44 }), 'blocked');
  assert.equal(w.apply({ ...golem, x: 38, y: 38 }), 'blocked'); // under the Temple
  assert.equal(w.apply({ ...golem, x: 46, y: 46 }), null);
  const made = transports().at(-1)!;
  assert.equal(transports().length, before + 1);
  assert.deepEqual([made.kind, made.type, made.x, made.y], ['transport', 'sunwalker', 46, 46]);
  assert.equal(p.storm, 2000 - 400);
  assert.equal(w.occupant[46 * 256 + 46], 0); // transports do not block cells
  // The Sail Skater (level 2) comes from the Wind Workshop and needs a second energy source.
  w.spawnBuilding('windbattery', 1, 44, 43);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'windwalker', x: 47, y: 46 }), null);
  const workshop = w.buildingsOf(1).find((b) => b.type === 'windfactory')!;
  w.entities.delete(workshop.id);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'windwalker', x: 48, y: 46 }), 'no workshop');
  const temple = w.buildingsOf(1).find((b) => b.type === 'windvortex')!;
  w.entities.delete(temple.id);
  assert.equal(w.apply({ ...golem, x: 48, y: 46 }), 'no temple');
});

test('a Workshop makes what is in its Production Slots, two and one more for each Upgrade', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  const p = w.players.get(1)!;
  p.storm = 9000;
  p.tech.add('windarcher');
  const cannon = { t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 } as const;
  // Sun units come from a Sun Workshop, and nobody starts with one.
  assert.equal(w.canBuild(cannon), 'no workshop');
  const sun = w.spawnBuilding('sunfactory', 1, 43, 41);
  const produce = (workshop: number, type: string) =>
    w.apply({ t: 'produce', player: 1, workshop, type });
  assert.equal(w.canBuild(cannon), 'not in production');
  // A Wind unit goes into no Sun Workshop, nor what the player does not know.
  assert.equal(produce(sun.id, 'windwalker'), 'cannot build');
  assert.equal(produce(sun.id, 'raincannon'), 'cannot build');
  assert.equal(produce(sun.id, 'suncannon'), null);
  assert.equal(produce(sun.id, 'suncannon'), 'bad target');
  assert.equal(w.canBuild(cannon), null);
  // The second slot taken, a Level I Workshop has none left.
  assert.equal(produce(sun.id, 'sunarcher'), null);
  assert.equal(produce(sun.id, 'sunfence'), 'no free slot');

  // An Upgrade adds one, three times at most. It is done 15 s after it is paid for, one at a time,
  // and leaves the Workshop whole.
  for (let i = 0; i < MAX_UPGRADES; i++) {
    assert.equal(w.apply({ t: 'upgradeWorkshop', player: 1, workshop: sun.id }), null);
    assert.equal(w.apply({ t: 'upgradeWorkshop', player: 1, workshop: sun.id }), 'not ready');
    sun.hp = 1;

    for (let t = 1; t < UPGRADE_SECONDS * TPS; t++) {
      w.step();
    }

    assert.equal(sun.upgrades, i);
    w.step();
    assert.deepEqual([sun.upgrades, sun.hp], [i + 1, sun.hpMax]);
  }

  // An Upgrade costs what the Workshop does: 600 for the Sun's.
  assert.equal(p.storm, 9000 - MAX_UPGRADES * upgradeCost(defs.get('sunfactory')!));
  assert.equal(upgradeCost(defs.get('sunfactory')!), 600);
  assert.equal(upgradeCost(defs.get('windfactory')!), 800);
  assert.equal(w.apply({ t: 'upgradeWorkshop', player: 1, workshop: sun.id }), 'fully upgraded');
  assert.equal(produce(sun.id, 'sunfence'), null);
  assert.deepEqual(sun.slots, ['suncannon', 'sunarcher', 'sunfence']);
  assert.ok(sun.slots.length < WORKSHOP_SLOTS + MAX_UPGRADES);
  // The enemy's Workshop is not the player's to fill.
  const enemy = w.buildingsOf(2).find((b) => b.type === 'rainfactory')!;
  assert.equal(
    w.apply({ t: 'produce', player: 1, workshop: enemy.id, type: 'raincannon' }),
    'bad target',
  );
  // A destroyed Workshop takes what it made with it.
  w.entities.delete(sun.id);
  assert.equal(w.canBuild(cannon), 'no workshop');
});

test('Generators take a slot: the Sun Workshop makes those of every Fury, each in one Workshop', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  w.players.get(1)!.storm = 9000;
  const wind = w.buildingsOf(1).find((b) => b.type === 'windfactory')!;
  const sun = w.spawnBuilding('sunfactory', 1, 43, 41);
  const battery = { t: 'build', player: 1, type: 'windbattery', x: 32, y: 36 } as const;
  const produce = (workshop: number, type: string) =>
    w.apply({ t: 'produce', player: 1, workshop, type });
  assert.equal(w.canBuild(battery), 'not in production');
  assert.equal(produce(wind.id, 'sunbattery'), 'cannot build');
  assert.equal(produce(sun.id, 'windbattery'), null);
  assert.equal(w.canBuild(battery), null);
  // What one of his Workshops makes, no other is offered.
  assert.equal(produce(wind.id, 'windbattery'), 'bad target');
  assert.equal(produce(sun.id, 'sunbattery'), null);
  assert.equal(produce(sun.id, 'suncannon'), 'no free slot');
});

test('an island holds one Temple: none is laid beside an ally’s', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Me', 'wind', 9000, [], { allies: [2] });
  w.addPlayer(2, 'Friend', 'rain', 0, []);
  w.addIsland(20, 20, 40, 30, 2);
  // His ground is open to the player once joined to a Workshop of the player's.
  w.spawnBuilding('windfactory', 1, 24, 40);
  w.addPriest(1, 30, 30);
  const lay = () => w.canBuild({ player: 1, type: 'windvortex', x: 32, y: 32 });
  assert.equal(lay(), null);
  const his = w.spawnBuilding('rainvortex', 2, 50, 40);
  assert.equal(lay(), 'temple here');
  w.entities.delete(his.id);
  // On the next island it does not matter.
  w.addIsland(80, 20, 20, 20, 2);
  w.spawnBuilding('rainvortex', 2, 90, 30);
  assert.equal(lay(), null);
});

test('the Priest raises Workshops of the Furies he knows, and one Temple and one Altar', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  const p = w.players.get(1)!;
  p.storm = 90_000;
  const raise = (type: string) => w.canBuild({ player: 1, type, x: 34, y: 42 });
  // A Generator alone is no Knowledge of its Fury.
  p.tech.add('rainbattery');
  assert.equal(raise('rainfactory'), 'no knowledge');
  p.tech.add('raincannon');
  assert.notEqual(raise('rainfactory'), 'no knowledge');
  assert.equal(raise('rainvortex'), 'one temple');
  assert.equal(raise('altar'), 'one altar');

  // Without them he may raise any Temple, and the island takes its Fury.
  const temple = w.templeOf(1)!;
  const { x, y } = temple;
  assert.equal(w.apply({ t: 'salvage', player: 1, target: temple.id }), null);
  const priest = w.priestOf(1)!;
  const build = { t: 'build', player: 1, type: 'rainvortex', x, y } as const;
  assert.equal(w.apply(build), null);
  assert.equal(raise('thundervortex'), 'one temple');

  for (let t = 0; t < 60 * TPS && w.templeOf(1)?.rising !== 0; t++) {
    w.step();
  }

  assert.equal(w.templeOf(1)?.rising, 0, `the Priest at ${priest.x},${priest.y} raised it`);
  assert.equal(p.theme, 'rain');
});

test('units without rules yet cannot be built', () => {
  const w = mk();
  w.players.get(1)!.storm = 100_000;
  // A flyer comes from its base, not from the Production Window.
  assert.equal(w.apply({ t: 'build', player: 1, type: 'sunflyer', x: 46, y: 46 }), 'cannot build');
  assert.equal(w.apply({ t: 'build', player: 1, type: 'geyser', x: 46, y: 44 }), 'cannot build');

  // Nor what no menu offers and only a command made by hand asks for: the ring of an Altar, a cell
  // of a Force Field, the Workshop of the guilds, a Residence.
  for (const type of ['dais', 'fenceshield', 'guildfactory', 'residence']) {
    assert.equal(w.apply({ t: 'build', player: 1, type, x: 46, y: 44 }), 'cannot build', type);
  }
});

test('a transport and a Workshop go on the inside of an island, a gun and an Altar on its rim too', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Blue', 'sun', 9000, ['sunwalker', 'sunarcher']);
  w.addIsland(20, 20, 30, 30, 1);
  w.spawnBuilding('windvortex', 1, 30, 30);
  w.addPriest(1, 24, 42);
  const at = (type: string, x: number, y: number) => w.canBuild({ player: 1, type, x, y });
  assert.equal(at('sunwalker', 20, 25), 'blocked');
  assert.equal(at('sunwalker', 21, 25), null);
  // The Sun Workshop is seven cells by eight.
  assert.deepEqual([at('sunfactory', 42, 41), at('sunfactory', 43, 41)], [null, 'blocked']);
  assert.deepEqual([at('sunfactory', 42, 42), at('altar', 43, 43)], ['blocked', null]);
  // An Edge Farm takes the place of a rim cell; the ground behind it is inside all the same.
  w.terrain[w.at(20, 25)] = Terrain.EdgeFarm;
  assert.equal(at('sunwalker', 21, 25), null);
  // Every cell of a large Aerial Transport has to be on such ground.
  const ship = defs.get('windballoon')!;
  assert.equal(siteFaults(w.view(), 1, ship, 46, 40).cells.length, 4);
});

test('whoever stands where a building goes up steps aside; the Priest of another bars it', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Blue', 'sun', 9000, ['sunwalker', 'sunarcher']);
  w.addPlayer(2, 'Red', 'rain', 0, []);
  w.addIsland(20, 20, 40, 40, 1);
  w.spawnBuilding('windvortex', 1, 22, 22);
  const priest = w.addPriest(1, 45, 45);
  const golem = w.spawnTransport('sunwalker', 1, 46, 44);
  const rim = w.spawnTransport('sunwalker', 1, 42, 42);
  const holder = w.spawnTransport('sunwalker', 1, 43, 46);
  const crystal = w.spawnCrystal(holder, 200);
  holder.carrying = crystal.id;
  assert.equal(w.apply({ t: 'dropCargo', player: 1, transport: holder.id }), null);
  w.apply({ t: 'moveTransport', player: 1, transport: golem.id, x: 46, y: 30 });
  assert.equal(w.apply({ t: 'build', player: 1, type: 'altar', x: 42, y: 42 }), null);
  // Its inner cells run from 43 to 47: they go south of the building, the one on its rim stays.
  assert.deepEqual([priest.x, priest.y], [45, 49]);
  assert.deepEqual([golem.x, golem.y], [46, 49]);
  assert.deepEqual([rim.x, rim.y], [42, 42]);
  assert.deepEqual([crystal.x, crystal.y], [43, 49]);

  for (let i = 0; i < 30 * TPS; i++) {
    w.step();
  }

  // The Golem went on to where it was sent, and the Priest raised the Altar.
  assert.deepEqual([golem.x, golem.y], [46, 30]);
  assert.equal(w.buildingsOf(1).find((b) => b.type === 'altar')!.rising, 0);
  // An enemy's Priest is not pushed aside.
  w.addPriest(2, 54, 45);
  assert.equal(w.canBuild({ player: 1, type: 'sunfactory', x: 51, y: 42 }), 'blocked');
  assert.equal(w.canBuild({ player: 1, type: 'sunfactory', x: 51, y: 45 }), null);
});

test('a building laid across a way does not cut it: carriers walk through, and nobody halts inside', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Blue', 'wind', 9000, ['windarcher']);
  w.addIsland(10, 10, 60, 40, 1);
  w.spawnBuilding('windvortex', 1, 12, 28);
  const run = (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      w.step();
    }
  };
  const geyser = w.addGeyser(60, 29, 400, false);
  const golem = w.spawnTransport('sunwalker', 1, 30, 29);
  w.apply({ t: 'collect', player: 1, transport: golem.id, geyser: geyser.id });
  // As in the running original: a Crossbow whose middle is on his way is made long before he comes.
  w.spawnBuilding('windarcher', 1, 38, 28);
  let through = false;

  for (let i = 0; i < 60 * TPS && golem.carrying === null; i++) {
    w.step();
    through ||= golem.x === 39 && golem.y === 29;
  }

  assert.ok(through && golem.carrying !== null);
  // The way home is a new one, and goes round the middle.
  assert.ok(!golem.path.some(([x, y]) => x === 39 && y === 29));

  // One whose way ends inside is put beside the building, south of it first.
  const last = w.spawnTransport('sunwalker', 1, 30, 40);
  w.apply({ t: 'moveTransport', player: 1, transport: last.id, x: 40, y: 40 });
  w.spawnBuilding('windfactory', 1, 36, 36);
  run(10 * TPS);
  assert.deepEqual([last.x, last.y, last.path.length], [40, 44, 0]);

  // One who is inside when the work is done is put aside too, and goes on to where he was sent.
  const late = w.spawnTransport('sunwalker', 1, 30, 20);
  w.apply({ t: 'moveTransport', player: 1, transport: late.id, x: 40, y: 20 });
  const site = w.spawnBuilding('windarcher', 1, 31, 19);
  site.rising = 2;
  [late.x, late.y] = [32, 20];
  late.path = late.path.slice(2);
  run(2);
  assert.deepEqual([site.rising, late.x, late.y], [0, 32, 22]);
  run(15 * TPS);
  assert.deepEqual([late.x, late.y], [40, 20]);
});
