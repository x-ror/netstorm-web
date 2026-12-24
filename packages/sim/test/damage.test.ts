import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, TPS } from '../src/index.js';
import { ARM_BUILT, discSpin } from '../src/rules/guns.js';
import { REGROW_TICKS } from '../src/rules/construction.js';
import { defs } from './data.js';
import { aimed, mk, seconds, land, run } from './shooting.js';

test('a missile lands after its flight, survives a save and outlives its gun', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 0, 100, 100, 2);
  const cannon = aimed(world.spawnBuilding('suncannon', 1, 40, 40, 1));
  const tower = world.spawnBuilding('sunblocker', 2, 60, 40);
  world.step();
  assert.equal(world.shots.length, 1);
  assert.equal(tower.hp, tower.hpMax);
  const copy = World.fromSnapshot(JSON.parse(JSON.stringify(world.snapshot())));
  assert.equal(copy.hash(), world.hash());
  world.entities.delete(cannon.id);
  copy.entities.delete(cannon.id);
  land(world);
  land(copy);
  assert.equal(world.shots.length, 0);
  // With its gun gone a missile deals 0.6 of the Ice Cannon's rate, whichever gun fired it.
  assert.equal(tower.hpMax - tower.hp, 0.6 * 20);
  assert.equal(copy.hash(), world.hash());
});

test('a hit deals the damage rate times the time since the missile before it landed', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('thundercannon', 1, 40, 40, 1);
  const tower = world.spawnBuilding('sunblocker', 2, 60, 38);
  const falls: number[] = [];
  const times: number[] = [];

  while (falls.length < 4) {
    const before = tower.hp;
    world.step();

    if (tower.hp < before) {
      falls.push(before - tower.hp);
      times.push(world.tick);
    }
  }

  // As seen in the game: the first hit counts from the moment the cannon took up its target, with
  // the 3.5 s it charges and the flight in it, and each one after from the hit before.
  assert.equal(falls[0], 40 * ((times[0]! - 1) / TPS));
  assert.ok(falls[0]! > 40 * 4);
  assert.deepEqual(falls.slice(1), [144, 144, 144]);
});

test('destroying an enemy unit pays a quarter of its cost, once, to the shooter', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 100, 256, 60, 0);
  // Two cannons aimed at the same weak target must not both be paid.
  aimed(world.spawnBuilding('suncannon', 1, 100, 120, 1));
  aimed(world.spawnBuilding('suncannon', 1, 116, 130, 0));
  const victim = world.spawnBuilding('sunarcher', 2, 116, 120);
  victim.hp = 6;
  world.step();
  land(world);
  assert.equal(victim.hp, 0);
  assert.equal(world.players.get(1)!.storm, Math.floor(defs.get('sunarcher')!.cost / 4));
  world.step();
  assert.ok(!world.entities.has(victim.id));
  assert.equal(world.players.get(1)!.storm, Math.floor(defs.get('sunarcher')!.cost / 4));
  assert.equal(world.players.get(2)!.storm, 0);
});

test('salvage refunds a quarter scaled by health and nothing below half health', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 100, 256, 60, 1);
  const cost = defs.get('suncannon')!.cost;
  assert.equal(cost, 400);
  const intact = aimed(world.spawnBuilding('suncannon', 1, 100, 120));
  const dented = aimed(world.spawnBuilding('suncannon', 1, 110, 120));
  const wrecked = aimed(world.spawnBuilding('suncannon', 1, 120, 120));
  dented.hp = (dented.hpMax * 2) / 3; // the help's example: a third gone → 66
  wrecked.hp = wrecked.hpMax / 2 - 1;
  assert.deepEqual(world.execute({ t: 'salvage', player: 2, target: intact.id }), {
    ok: false,
    error: 'bad target',
  });
  assert.deepEqual(world.execute({ t: 'salvage', player: 1, target: intact.id }), { ok: true });
  assert.equal(world.players.get(1)!.storm, 100);
  assert.ok(!world.entities.has(intact.id));
  assert.equal(world.occupant[world.at(101, 121)], 0);
  world.execute({ t: 'salvage', player: 1, target: dented.id });
  assert.equal(world.players.get(1)!.storm, 100 + 66);
  world.execute({ t: 'salvage', player: 1, target: wrecked.id });
  assert.equal(world.players.get(1)!.storm, 100 + 66);
  assert.ok(!world.entities.has(wrecked.id));
});

test('salvage counts the Upgrades of a Workshop, and an Altar or a growing Ice Tower gives nothing', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 100, 256, 60, 1);
  const workshop = aimed(world.spawnBuilding('windfactory', 1, 100, 120));
  workshop.upgrades = 1;
  const altar = aimed(world.spawnBuilding('altar', 1, 120, 120));
  const tower = aimed(world.spawnBuilding('rainblocker', 1, 140, 120));
  tower.regrow = 1;
  const { storm } = world.players.get(1)!;
  world.execute({ t: 'salvage', player: 1, target: workshop.id });
  assert.equal(world.players.get(1)!.storm - storm, (2 * 800) / 4);
  world.execute({ t: 'salvage', player: 1, target: altar.id });
  world.execute({ t: 'salvage', player: 1, target: tower.id });
  assert.equal(world.players.get(1)!.storm - storm, (2 * 800) / 4);
  assert.equal(world.buildingsOf(1).length, 0);
});

test('shot timing follows the fire animations of the original', () => {
  assert.equal(seconds('suncannon'), 5); // delayBetweenShots alone: it fires on the first frame
  assert.equal(seconds('thunderarcher'), 1);
  assert.equal(seconds('thundercannon'), 3.6); // 3.625 s, on a 0.1 s tick
  assert.equal(seconds('windarcher'), 0.8);
  assert.equal(seconds('raincannon'), 0.2); // 0.24 s, on a 0.1 s tick
  assert.equal(seconds('sunarcher'), 6.5); // on average: a spin takes 5.2 to 8.2 s
  // A Thunder Cannon shot carries the 3.6 s of its 40 per second.
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  const tower = aimed(world.spawnBuilding('suncannon', 2, 60, 39, 1));
  world.spawnBuilding('thundercannon', 1, 48, 41, 1); // it fires two rows over its footprint
  world.step();
  land(world);
  assert.ok(tower.hp < tower.hpMax);
  // The Vander Tower shoots at flyers only: a unit on the ground beside it is left alone.
  const other = mk();
  other.addIsland(0, 0, 100, 100, 2);
  const near = aimed(other.spawnBuilding('suncannon', 2, 54, 39, 1));
  other.spawnBuilding('thunderarcher', 1, 48, 39, 1);
  other.step();
  assert.equal(near.hp, near.hpMax);
});

test('a destroyed shooter hurts everything next to it and can set off a chain', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 1);
  const first = aimed(world.spawnBuilding('suncannon', 1, 40, 40, 1));
  const second = aimed(world.spawnBuilding('suncannon', 1, 43, 40, 1)); // touches the first
  const third = aimed(world.spawnBuilding('suncannon', 1, 46, 40, 1)); // touches only the second
  const apart = aimed(world.spawnBuilding('suncannon', 1, 40, 44, 1)); // a cell of gap below the first
  const walker = world.spawnTransport('sunwalker', 1, 39, 39); // diagonal to the first
  second.hp = 301;
  first.hp = 0;
  first.killer = 2;
  world.step();
  // Half of its 600 hit points plus one, to friend and foe alike.
  assert.ok(!world.entities.has(first.id));
  assert.equal(second.hp, 0);
  assert.equal(second.killer, 2);
  assert.equal(apart.hp, apart.hpMax);
  assert.equal(walker.hp, 0);
  // One link a tick: the second cannon is down but has not gone up yet.
  assert.ok(world.entities.has(second.id));
  assert.equal(third.hp, third.hpMax);
  // Then it goes up in turn and reaches the third, which the first could not.
  world.step();
  assert.ok(!world.entities.has(second.id));
  assert.equal(third.hpMax - third.hp, 301);
});

test('a destroyed Temple deals 400 around it, farther to the west and north, and in the air', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 1);
  const temple = world.spawnBuilding('windvortex', 1, 40, 40, 1);
  const near = aimed(world.spawnBuilding('suncannon', 1, 40 + temple.fx, 40, 1));
  // It stands on 8×8 cells, and five go either way from the fourth: 38 to 48 on both axes.
  assert.deepEqual([temple.fx, temple.fy], [8, 8]);
  const reached = [
    world.spawnTransport('sunwalker', 1, 38, 44),
    world.spawnTransport('sunwalker', 1, 44, 38),
    world.spawnTransport('sunwalker', 1, 44, 48),
    world.spawnTransport('rainballoon', 1, 38, 38), // "every other unit nearby", flying ones too
  ];
  const spared = [
    world.spawnTransport('sunwalker', 1, 37, 44),
    world.spawnTransport('sunwalker', 1, 44, 49),
    world.spawnTransport('sunwalker', 1, 49, 44),
  ];
  temple.hp = 0;
  world.step();
  assert.equal(near.hpMax - near.hp, 400);
  assert.ok(reached.every((unit) => unit.hp < unit.hpMax));
  assert.ok(spared.every((unit) => unit.hp === unit.hpMax));
  // A generator does not explode.
  const battery = world.spawnBuilding('windbattery', 1, 60, 60, 1);
  const beside = aimed(world.spawnBuilding('suncannon', 1, 60 + battery.fx, 60, 1));
  battery.hp = 0;
  world.step();
  assert.equal(beside.hp, beside.hpMax);
});

test('a destroyed Ice Tower grows back in 37 seconds, and nothing is paid for it', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 0, 100, 100, 2);
  const tower = world.spawnBuilding('rainblocker', 2, 50, 40);
  const cannon = aimed(world.spawnBuilding('suncannon', 1, 40, 40, 1));
  tower.hp = 1;
  world.step();
  land(world);
  // It is down but still stands there, and the cannon has let go of it.
  assert.ok(world.entities.has(tower.id));
  assert.equal(tower.hp, 0);
  assert.equal(tower.regrow > 0, true);
  assert.deepEqual(
    world.drainEvents().filter((e) => e.what === 'shattered' || e.what === 'destroyed'),
    [{ tick: world.tick, what: 'shattered', who: 2, data: { id: tower.id } }],
  );
  // Thirteen pictures of 40 / 15 s.
  assert.equal(REGROW_TICKS, 347);
  assert.equal(world.players.get(1)!.storm, 0);
  assert.equal(cannon.target, null);

  for (let i = 0; i < REGROW_TICKS - 2; i++) {
    world.step();
  }

  assert.equal(tower.hp, 0);
  // Hold the cannon's fire, or it greets the new tower with a shot at once.
  cannon.cooldown = 10 * TPS;
  world.step();
  world.step();
  assert.equal(tower.regrow, 0);
  assert.equal(tower.hp, tower.hpMax);
});

test('a Meltdown costs the Generator, hurts the enemy beside it and breaks the bridge', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 30, 30, 20, 1);

  for (let x = 30; x < 36; x++) {
    world.terrain[world.at(x, 40)] = 2;
    world.owner[world.at(x, 40)] = 1;
    world.links[world.at(x, 40)] = 10; // east and west
  }

  const generator = world.spawnBuilding('windbattery', 1, 36, 39);
  // Its middle is that of (37, 40): four cells away and half a unit's width.
  const foe = world.spawnBuilding('sunblocker', 2, 41, 39); // 5 cells
  const far = world.spawnBuilding('sunblocker', 2, 42, 43); // 7.2 cells
  const walker = world.spawnTransport('bulf', 2, 34, 43); // 4.2 cells
  const balloon = world.spawnTransport('rainballoon', 2, 41, 37); // the middle of its 2×2, 4.9
  const own = world.spawnBuilding('sunblocker', 1, 36, 42);
  const sun = world.spawnBuilding('sunbattery', 1, 10, 40);
  const melt = (target: number) => world.apply({ t: 'meltdown', player: 1, target });
  // "Sun Generators ... will never Meltdown", nor does a unit of another player or a badly hurt one.
  assert.equal(melt(sun.id), 'bad target');
  assert.equal(world.apply({ t: 'meltdown', player: 2, target: generator.id }), 'bad target');
  generator.hp = generator.hpMax / 2;
  assert.equal(melt(generator.id), 'bad target');
  generator.hp = generator.hpMax;
  assert.equal(melt(generator.id), null);
  assert.ok(!world.entities.has(generator.id));
  assert.ok([foe, walker, balloon].every((e) => e.hpMax - e.hp === 100));
  assert.ok([far, own].every((e) => e.hp === e.hpMax));
  // Bridge falls within 3.5 cells of the middle; the cell 4 cells away lets go of that side.
  const row = [31, 32, 33, 34, 35].map((x) => world.terrain[world.at(x, 40)]);
  assert.deepEqual(row, [2, 2, 2, 0, 0]);
  assert.equal(world.links[world.at(33, 40)], 8); // west alone
});

const lost = (b: { hp: number; hpMax: number }) => b.hpMax - b.hp;

test('an Ice Cannon throws ricochets to the side, missiles of their own that deal 12 each', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'rain', 0, []);
  world.addPlayer(2, 'Red', 'wind', 0, []);
  world.addIsland(0, 0, 120, 100, 1);
  world.spawnBuilding('raincannon', 1, 40, 38, 1);
  const target = world.spawnBuilding('thunderblocker', 2, 50, 39);
  // Five cells to either side of the line of fire, the cannon's own unit among them.
  const beside = [44, 46, 48, 50, 52, 54].flatMap((x) => [
    world.spawnBuilding('sunblocker', x === 50 ? 1 : 2, x, 33),
    world.spawnBuilding('sunblocker', 2, x, 44),
  ]);
  const floater = world.spawnTransport('rainballoon', 2, 50, 44);

  for (let i = 0; i < 20 * TPS; i++) {
    world.step();
  }

  const strayed = beside.reduce((sum, b) => sum + lost(b), 0);
  assert.ok(strayed > 0 && lost(target) > 0);
  assert.equal(floater.hp, floater.hpMax);
  // A ricochet deals 0.6 of the cannon's 20 a second.
  assert.equal(strayed % 12, 0);
});

test('the Thunder Cannon charges 3.5 s before its missile leaves; the Disc Thrower spins first', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  const target = aimed(world.spawnBuilding('suncannon', 2, 60, 39, 1));
  world.spawnBuilding('thundercannon', 1, 48, 41, 1);
  world.step();
  const shot = world.shots[0]!;
  assert.equal(shot.leave - world.tick, 35);
  assert.ok(shot.land > shot.leave);

  // A target due east: the arm throws 2.7 s into a 7.4 s spin (GunAnim.cpp, FUN_0047cfb0).
  const other = mk();
  other.addIsland(0, 0, 100, 100, 2);
  const thrower = other.spawnBuilding('sunarcher', 1, 40, 40);
  other.spawnTransport('sunwalker', 2, 46, 41);
  other.step();
  const disc = other.shots[0]!;
  assert.equal(disc.leave - other.tick, Math.round(discSpin(ARM_BUILT, 0).throw * TPS));
  assert.equal(thrower.cooldown, Math.round(discSpin(ARM_BUILT, 0).end * TPS));
  // The next spin starts from where this one leaves the arm, about south.
  assert.equal(thrower.barrel, discSpin(ARM_BUILT, 0).rest);
  assert.ok(target.hp === target.hpMax);
});

test('an Ice Cannon fires seventeen shots in four seconds, rests six, and the next hit carries the rest', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('raincannon', 1, 40, 40, 1);
  const target = world.spawnBuilding('thunderblocker', 2, 50, 40);
  const fired: number[] = [];
  const amounts: number[] = [];

  for (let i = 0; i < 12 * TPS; i++) {
    const before = target.hp;
    world.step();

    if (target.hp < before) {
      amounts.push(before - target.hp);
    }

    for (const shot of world.shots) {
      if (!shot.ricochet && !fired.includes(shot.leave)) {
        fired.push(shot.leave);
      }
    }
  }

  const start = fired[0]!;
  assert.equal(fired.filter((t) => t < start + 4 * TPS).length, 17);
  assert.equal(fired.filter((t) => t >= start + 4 * TPS && t < start + 10 * TPS).length, 0);
  // Its shots are 0.2 or 0.3 s apart and deal 20 a second; the first after the rest, 6 s more.
  assert.ok(amounts.slice(1, 17).every((a) => a === 4 || a === 6));
  assert.ok(amounts[17]! > 20 * 6);
  assert.ok(target.hp < target.hpMax);
});

test('a Crossbow turns to its target, a bearing in 0.1 s, before it fires', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  const bow = world.spawnBuilding('windarcher', 1, 40, 40, 1);
  world.spawnBuilding('sunblocker', 2, 50, 36); // north of east: the bearing of 71°
  world.step();
  assert.deepEqual([bow.barrel, bow.cooldown], [4, 1]);
  assert.equal(world.shots.length, 0);
  world.step();
  assert.equal(world.shots.length, 1);
});

test('a missile finds its target behind a Tower it went round while the cannon charged', () => {
  const world = mk();
  world.addIsland(0, 0, 160, 100, 2);
  const tower = world.spawnBuilding('windblocker', 1, 60, 47, 1);
  const golem = world.spawnTransport('sunwalker', 1, 63, 48);
  world.spawnBuilding('thundercannon', 2, 100, 50, 3);
  golem.path = [
    [63, 47],
    [62, 46],
    [61, 46],
    [60, 46],
    [59, 47],
    [58, 48],
  ];
  run(world, 6);
  assert.ok(golem.hp <= 0 && golem.x < tower.x);
  assert.equal(tower.hp, tower.hpMax);
  // One that was there before the charge began is safe: the cannon takes the Tower.
  const safe = world.spawnTransport('sunwalker', 1, 57, 48);
  run(world, 20);
  assert.equal(safe.hp, safe.hpMax);
});
