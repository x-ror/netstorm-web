import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORM_TICKS, Terrain, World, loadDefs, streamWay, TPS, type Flyer } from '../src/index.js';
import { ARM_BUILT, SUN_CANNON_RAISED, discSpin, sunCannonTurn } from '../src/rules/guns.js';

import { REGROW_TICKS } from '../src/rules/construction.js';
import { shotInterval } from '../src/rules/combat.js';
import { refuelling } from '../src/rules/flyers.js';
import { footOf, hitBox } from '../src/rules/reach.js';
import { equipWorkshops } from './workshops.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);

/** A Sun Cannon with its barrel already raised to its facing, as the tests before its turning
 * expect: it fires at once. */
function aimed<T extends { type: string; facing: number; barrel: number }>(b: T): T {
  b.barrel = SUN_CANNON_RAISED[b.facing]!;
  return b;
}

const mk = () => new World(defs, 42);
const seconds = (id: string) => shotInterval(defs.get(id)!) / TPS;
/** Step until the missiles already in the air have landed. */
const land = (world: World) => {
  const last = Math.max(world.tick, ...world.shots.map((shot) => shot.land));

  while (world.tick < last) {
    world.step();
  }
};
/** Step until a gun has fired, or a second has gone by, and land what is in the air: an Ice Cannon
 * fires 0.08 s into its burst, and a Crossbow turns first. */
const fire = (world: World) => {
  for (let i = 0; i < TPS && world.shots.length === 0; i++) {
    world.step();
  }

  land(world);
};
const to = (x: number, y: number) => (cell: [number, number]) => cell[0] === x && cell[1] === y;

test('stacked transports keep entity order after an earlier transport moves into their cell', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  const first = world.spawnTransport('sunwalker', 2, 59, 40);
  const second = world.spawnTransport('sunwalker', 2, 60, 40);
  first.path = [[60, 40]];
  first.move = 100;
  aimed(world.spawnBuilding('suncannon', 1, 48, 39, 1));
  world.step();
  assert.equal(first.x, 60);
  land(world);
  assert.ok(first.hp < first.hpMax);
  assert.equal(second.hp, second.hpMax);
});

test('a transport moves out of the firing line before a later cannon updates', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  const target = world.spawnTransport('sunwalker', 2, 60, 40);
  target.path = [[60, 41]];
  target.move = 100;
  aimed(world.spawnBuilding('suncannon', 1, 48, 39, 1));
  world.step();
  assert.equal(target.hp, target.hpMax);
});

test('dead transports cannot hide the next target in the same tick', () => {
  const world = mk();
  aimed(world.spawnBuilding('suncannon', 1, 48, 39, 1));
  aimed(world.spawnBuilding('suncannon', 1, 59, 28, 2));
  const first = world.spawnTransport('sunwalker', 2, 60, 40);
  const second = world.spawnTransport('sunwalker', 2, 60, 40);
  first.hp = 0;
  world.step();
  land(world);
  assert.ok(!world.entities.has(first.id));
  assert.ok(second.hp < second.hpMax);
});

test('tick rebuild includes externally moved, removed and newly spawned transports', () => {
  const world = mk();
  const cannon = aimed(world.spawnBuilding('suncannon', 1, 48, 39, 1));
  const target = world.spawnTransport('sunwalker', 2, 60, 41);
  world.step();
  target.y = 40;
  cannon.cooldown = 0; // it would look again in half a second
  world.step();
  land(world);
  assert.ok(target.hp < target.hpMax);
  world.entities.delete(target.id);
  const replacement = world.spawnTransport('sunwalker', 2, 60, 40);
  cannon.cooldown = 0; // skip the reload so the next tick shows whether the newcomer is seen
  world.step();
  land(world);
  assert.ok(replacement.hp < replacement.hpMax);
});

test('a gun with nobody to shoot at looks again in 0.4 to 0.6 s, not at once', () => {
  const waits = new Set<number>();

  for (let seed = 0; seed < 12; seed++) {
    const world = mk();
    const cannon = aimed(world.spawnBuilding('suncannon', 1, 48, 39, 1));

    for (let i = 0; i < seed; i++) {
      world.rng.int(2);
    }

    world.step();
    assert.equal(cannon.target, null);
    const target = world.spawnTransport('sunwalker', 2, 60, 40);
    let wait = 0;

    while (cannon.target === null && wait < TPS) {
      world.step();
      wait++;
    }

    assert.equal(cannon.target, target.id);
    waits.add(wait);
    // One that has just lost its target finishes its reload and then looks at once.
    world.entities.delete(target.id);
    const reload = cannon.cooldown;
    const next = world.spawnTransport('sunwalker', 2, 60, 40);
    assert.ok(reload > TPS);

    for (let i = 1; i < reload; i++) {
      world.step();
      assert.equal(cannon.target, null);
    }

    world.step();
    assert.equal(cannon.target, next.id);
  }

  assert.deepEqual(
    [...waits].sort((a, b) => a - b),
    [4, 5, 6],
  );
});

/**
 * A battle played in the original (netstorm.game 10.82, 22 December 2026): enemy Golems on every
 * row before a Thunder Cannon and a Sun Cannon that fire east, and about a Disc Thrower. A minute
 * and a half later these stood, and nothing else did. Places as in its map: a building by its
 * south-east cell.
 */
test('guns reach what they reached in the original: a circle, and the row of the barrel', () => {
  const world = mk();
  world.addIsland(80, 100, 40, 45, 0);
  world.spawnBuilding('thundercannon', 1, 97, 116, 1);
  aimed(world.spawnBuilding('suncannon', 1, 90, 131, 1));
  world.spawnBuilding('sunarcher', 1, 101, 124);
  const golems: [number, number][] = [
    [94, 125],
    [93, 125],
    [96, 119],
    [95, 119],
    [95, 118],
  ];

  for (let y = 112; y <= 120; y++) {
    golems.push([106, y]);
  }

  for (let y = 128; y <= 135; y++) {
    golems.push([99, y]);
  }

  const stood = golems.map(([x, y]) => world.spawnTransport('sunwalker', 2, x, y));

  for (let i = 0; i < 240 * TPS; i++) {
    world.step();
  }

  assert.deepEqual(
    stood.filter((golem) => world.entities.has(golem.id)).map((golem) => [golem.x, golem.y]),
    [
      [93, 125],
      [95, 119],
      [95, 118],
      [106, 112],
      [106, 113],
      [106, 116],
      [106, 117],
      [99, 135],
    ],
  );
});

test('a gun takes the target whose near side is closest, an Aerial Transport in its turn', () => {
  const world = mk();
  world.addIsland(0, 0, 60, 60, 0);
  const gun = world.spawnBuilding('sunarcher', 1, 20, 20);
  // Five cells off both, a Balloon farther; the one to the south is hit a row over its cell, so it is nearer.
  const east = world.spawnTransport('sunwalker', 2, 26, 21);
  const south = world.spawnTransport('sunwalker', 2, 21, 26);
  world.spawnTransport('windballoon', 2, 12, 21);
  world.step();
  assert.equal(gun.target, south.id);
  south.hp = 0;

  while (gun.target !== east.id) {
    world.step();
    assert.ok(world.tick < 200);
  }

  // Six cells off on either axis is within the range, but not within the circle.
  const corner = world.spawnTransport('sunwalker', 2, 14, 14);
  assert.ok(Math.max(21 - corner.x, 21 - corner.y) <= 8);
  east.hp = 0;

  for (let i = 0; i < 10 * TPS; i++) {
    world.step();
  }

  assert.equal(corner.hp, corner.hpMax);
});

test('shooters fire separate shots, lock on the closest target and the Sun Cannon turns itself', () => {
  const world = mk();
  world.addIsland(0, 100, 256, 60, 0);
  // Fixed orientation: a Thunder Cannon facing east ignores an enemy to its north.
  const thunder = world.spawnBuilding('thundercannon', 1, 100, 120, 1);
  const north = world.spawnBuilding('sunblocker', 2, 100, 110);
  // Self-aiming: a Sun Cannon built facing east turns north to the only enemy in its lines.
  const sun = aimed(world.spawnBuilding('suncannon', 1, 140, 120, 1));
  const far = world.spawnBuilding('sunblocker', 2, 140, 101);
  world.step();
  assert.equal(thunder.target, null);
  assert.equal(north.hp, north.hpMax);
  assert.equal(sun.facing, 0);
  assert.equal(sun.target, far.id);
  // It turns before it fires: its barrel goes down from the east, round and up to the north,
  // eleven frames of 0.2 s (GunAnim.cpp).
  assert.equal(sun.cooldown, (sunCannonTurn(SUN_CANNON_RAISED[1], 0).length - 1) * 2);
  assert.equal(sun.cooldown, 22);

  while (world.shots.length === 0) {
    world.step();
  }

  const fired = world.tick;
  // One shot carries a whole interval of the per-second damage, then the cannon reloads.
  const interval = 5 * TPS;
  assert.equal(sun.cooldown, interval);
  // The missile flies 19 cells, middle to middle, at 20 a second: it lands ten ticks later.
  assert.equal(far.hp, far.hpMax);
  land(world);
  assert.equal(world.tick, fired + 10);
  // The first hit carries the time since the cannon took up its target: 2.2 s of turning and 1 s of
  // flight.
  const first = Math.round(16 * 3.2);
  assert.ok(Math.abs(far.hpMax - far.hp - first) <= 1);
  far.hp = far.hpMax - 16 * 5;

  while (world.tick < fired + interval - 1) {
    world.step();
  }

  assert.equal(far.hp, far.hpMax - 16 * 5);
  // A closer enemy appears in another direction: the lock holds while the first target can be hit.
  const near = world.spawnBuilding('sunblocker', 2, 153, 120);
  world.step();
  land(world);
  assert.equal(far.hp, far.hpMax - 2 * 16 * 5);
  assert.equal(near.hp, near.hpMax);
  assert.equal(sun.target, far.id);
  // A walker that steps into the line of fire does not.
  const walker = world.spawnTransport('sunwalker', 2, 141, 114);
  world.step();
  assert.equal(sun.target, far.id);
  world.entities.delete(walker.id);
  // "Certain defensive units, like Towers, can be interposed to force the attacker to choose a new
  // target": one built in the line of fire takes over the moment it is done.
  const tower = world.spawnBuilding('sunblocker', 2, 140, 110);
  tower.rising = 2;
  world.step();
  assert.equal(sun.target, far.id);
  world.step();
  assert.equal(sun.target, tower.id);
  sun.cooldown = 0;
  world.step();
  land(world);
  assert.equal(sun.target, tower.id);
  assert.ok(tower.hp < tower.hpMax);
  // Once the target is destroyed the cannon picks the closest one, in any of its four directions.
  tower.hp = 0;
  far.hp = 0;
  world.step();
  sun.cooldown = 0;
  world.step();
  assert.equal(sun.target, near.id);
  assert.equal(sun.facing, 1);
});

test('a Tower done between an archer and its target draws the fire, one beside the way does not', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  const thrower = world.spawnBuilding('sunarcher', 1, 40, 40);
  const base = world.spawnBuilding('sunbattery', 2, 48, 40);
  world.step();
  assert.equal(thrower.target, base.id);
  const beside = world.spawnBuilding('sunblocker', 2, 40, 44);
  beside.rising = 1;
  world.step();
  assert.equal(thrower.target, base.id);
  const between = world.spawnBuilding('rainblocker', 2, 44, 40);
  between.rising = 1;
  world.step();
  assert.equal(thrower.target, between.id);
  // Destroyed, the Ice Tower lets the shots through; grown back, it draws them again.
  world.entities.delete(beside.id);
  between.hp = 0;
  world.step();
  assert.ok(between.regrow > 0);
  thrower.cooldown = 0;
  world.step();
  assert.equal(thrower.target, base.id);
  between.regrow = 1;
  world.step();
  assert.equal(thrower.target, between.id);
});

test('a cannon fires over an enemy building that is still going up, and over an Ice Tower that is down', () => {
  for (const state of ['rising', 'regrow'] as const) {
    const world = mk();
    world.addIsland(0, 0, 100, 100, 2);
    const gun = world.spawnBuilding('raincannon', 1, 40, 40, 1);
    world.spawnBuilding('rainblocker', 2, 45, 40)[state] = 100;
    const behind = world.spawnBuilding('sunblocker', 2, 50, 40);
    world.step();
    assert.equal(gun.target, behind.id, state);
  }
});

test('a Priest beaten down to his last point is left alone', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  const gun = aimed(world.spawnBuilding('suncannon', 1, 40, 39, 1));
  const priest = world.addPriest(2, 50, 39);
  priest.state = 'down';
  priest.hp = 1;
  world.step();
  assert.equal(gun.target, null);
  priest.hp = 2;
  gun.cooldown = 0;
  world.step();
  assert.equal(gun.target, priest.id);
});

test('a cannon fires over its own buildings; an enemy one stops the shot even unseen', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('raincannon', 1, 40, 40, 1);
  world.spawnBuilding('sunblocker', 1, 45, 40); // its own, in the line of fire
  const enemy = world.spawnBuilding('sunblocker', 2, 50, 40);
  fire(world);
  assert.ok(enemy.hp < enemy.hpMax);
  // An invisible enemy tower cannot be targeted, but still blocks what is behind it.
  const other = mk();
  other.addIsland(0, 0, 100, 100, 2);
  other.spawnBuilding('raincannon', 1, 40, 40, 1);
  other.spawnBuilding('sunblocker', 2, 45, 40).invisible = 100;
  const behind = other.spawnBuilding('sunblocker', 2, 50, 40);
  other.step();
  land(other);
  assert.equal(behind.hp, behind.hpMax);
});

test('a unit cannot step out of the way: the hit goes to it wherever it stands now', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  aimed(world.spawnBuilding('suncannon', 1, 48, 39, 1));
  const walker = world.spawnTransport('sunwalker', 2, 60, 40);
  world.step();
  assert.equal(world.shots.length, 1);
  // The missile flies to the cell it stood on (Missile.cpp), but the hit is its own.
  assert.deepEqual([world.shots[0]!.x, world.shots[0]!.y], [60, 40]);
  walker.y = 41;
  land(world);
  assert.ok(walker.hp < walker.hpMax);
});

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

test('transports cut across island ground diagonally, but step onto bridge straight', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 0, 20, 20, 1);
  // Three diagonal steps instead of six straight ones.
  assert.deepEqual(world.findPath(1, 2, 2, to(5, 5)), [
    [3, 3],
    [4, 4],
    [5, 5],
  ]);
  // A bridge off the east shore (x = 19) is entered straight on, never across its corner.
  world.terrain[5 * 256 + 20] = 2;
  world.owner[5 * 256 + 20] = 1;
  assert.deepEqual(world.findPath(1, 19, 4, to(20, 5)), [
    [19, 5],
    [20, 5],
  ]);
  // The inside of a building in the way of one of the straight steps closes the diagonal past it;
  // the edge of its footprint does not.
  aimed(world.spawnBuilding('suncannon', 1, 10, 9));
  assert.equal(world.findPath(1, 12, 10, to(11, 9))!.length, 2);
  assert.equal(world.findPath(1, 9, 9, to(10, 8))!.length, 1);
});

test('the Crossbow shoots into an arc of thirty degrees either side of its facing', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  // Facing east from (40..42, 40..42); its centre cell is (41, 41).
  world.spawnBuilding('windarcher', 1, 40, 40, 1);
  const behind = world.spawnBuilding('sunblocker', 2, 30, 40);
  const abeam = world.spawnBuilding('sunblocker', 2, 40, 50);
  const wide = world.spawnBuilding('sunblocker', 2, 46, 47); // 5 east, 6 south: outside 30°
  world.step();
  assert.deepEqual([behind.hp, abeam.hp, wide.hp], [behind.hpMax, abeam.hpMax, wide.hpMax]);
  const ahead = world.spawnBuilding('sunblocker', 2, 50, 43); // 9 east, 2 south: inside
  fire(world);
  assert.ok(ahead.hp < ahead.hpMax);
  assert.deepEqual([behind.hp, abeam.hp, wide.hp], [behind.hpMax, abeam.hpMax, wide.hpMax]);
});

test('the Wind Tower takes nothing from the side its back is turned to', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  // Two towers in a row, each with a Sun Cannon firing at it from the west.
  const turned = world.spawnBuilding('windblocker', 2, 50, 40, 3); // back to the west
  const open = world.spawnBuilding('windblocker', 2, 50, 50, 1); // back to the east
  aimed(world.spawnBuilding('suncannon', 1, 40, 40, 1));
  aimed(world.spawnBuilding('suncannon', 1, 40, 50, 1));
  world.step();
  land(world);
  assert.equal(turned.hp, turned.hpMax);
  assert.ok(open.hp < open.hpMax);
  // An explosion beside it is no shot from a side: it hurts either way.
  const bomb = aimed(world.spawnBuilding('suncannon', 2, 47, 40, 1));
  bomb.hp = 0;
  world.step();
  assert.equal(turned.hpMax - turned.hp, 301);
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

test('two Arc Spires pulse once a second at every enemy unit in the band between them', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'thunder', 0, []);
  world.addPlayer(2, 'Red', 'rain', 0, []);
  world.addIsland(0, 0, 120, 100, 2);
  const lone = world.spawnBuilding('thunderfence', 1, 20, 80);
  const near = world.spawnTransport('sunwalker', 2, 24, 81);
  world.spawnBuilding('thunderfence', 1, 20, 40);
  world.spawnBuilding('thunderfence', 1, 60, 40);
  const inside = world.spawnTransport('sunwalker', 2, 40, 42); // the band is three cells wide
  const outside = world.spawnTransport('sunwalker', 2, 40, 43);
  const own = world.spawnTransport('sunwalker', 1, 41, 41);
  const temple = world.spawnBuilding('rainvortex', 2, 30, 35); // its bottom row is in the band
  const tower = world.spawnBuilding('rainblocker', 2, 50, 41);
  world.step();
  assert.equal(inside.hpMax - inside.hp, 50);
  assert.equal(tower.hpMax - tower.hp, 50);
  assert.equal(temple.hpMax - temple.hp, 100); // twice as much to a large structure
  assert.equal(outside.hp, outside.hpMax);
  assert.equal(own.hp, own.hpMax);
  // A post alone does nothing, however near the enemy stands.
  assert.equal(near.hp, near.hpMax);
  assert.equal(lone.target, null);

  for (let i = 0; i < TPS - 1; i++) {
    world.step();
  }

  assert.equal(tower.hpMax - tower.hp, 50);
  world.step();
  assert.equal(tower.hpMax - tower.hp, 100);
});

test('Arc Spires join only on one row or column and within their range', () => {
  const world = mk();
  world.addIsland(0, 0, 200, 100, 2);
  world.spawnBuilding('thunderfence', 1, 20, 40);
  world.spawnBuilding('thunderfence', 1, 71, 40); // 51 cells away, range is 50
  world.spawnBuilding('thunderfence', 1, 40, 61); // a row lower than the next one
  world.spawnBuilding('thunderfence', 1, 60, 60);
  const far = world.spawnTransport('sunwalker', 2, 40, 41);
  const skew = world.spawnTransport('sunwalker', 2, 50, 61);
  world.step();
  assert.equal(far.hp, far.hpMax);
  assert.equal(skew.hp, skew.hpMax);
});

test('Acid Barricades dissolve enemy units on the line between them, but not a Priest', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'rain', 0, []);
  world.addPlayer(2, 'Red', 'wind', 0, []);
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('rainfence', 1, 40, 20);
  world.spawnBuilding('rainfence', 1, 40, 50);
  const walker = world.spawnTransport('sunwalker', 2, 41, 35);
  const beside = world.spawnTransport('sunwalker', 2, 42, 35); // the line is one cell wide
  const priest = world.addPriest(2, 41, 40);
  world.step();
  world.step();
  assert.ok(!world.entities.has(walker.id));
  assert.equal(beside.hp, beside.hpMax);
  assert.equal(priest.hp, 1);
});

test('the acid takes guns without a blast and pays for them, not Workshops, Outposts or Altars', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'rain', 0, []);
  world.addPlayer(2, 'Red', 'wind', 0, []);
  world.addIsland(0, 0, 100, 100, 2);
  const cannon = world.spawnBuilding('suncannon', 2, 40, 26);
  const beside = world.spawnTransport('sunwalker', 2, 43, 27); // a blast would reach it
  const hidden = world.spawnTransport('bulf', 2, 41, 30);
  hidden.invisible = 100;
  const tower = world.spawnBuilding('rainblocker', 2, 41, 31, 0);
  const large = [
    world.spawnBuilding('sunfactory', 2, 36, 35),
    world.spawnBuilding('outpost', 2, 38, 44),
    world.spawnBuilding('altar', 2, 38, 49),
    world.spawnBuilding('windvortex', 2, 37, 57),
  ];
  // Aerial Transports are caught in a cell beside the line, a Dust Devil two cells off to the east.
  const floater = world.spawnTransport('sunballoon', 2, 42, 67);
  const past = world.spawnTransport('sunballoon', 2, 43, 67);
  world.spawnBuilding('rainfence', 1, 40, 20);
  world.spawnBuilding('rainfence', 1, 40, 70);
  // No longer than the forty cells of its range: a post in the middle.
  world.spawnBuilding('rainfence', 1, 40, 47);
  world.step();
  const events = world.drainEvents();
  const gone = [cannon, hidden, tower, floater].map((e) => e.id);
  assert.deepEqual(
    events.flatMap((e) => (e.what === 'dissolved' ? [e.data.id] : [])).sort((a, b) => a - b),
    gone.sort((a, b) => a - b),
  );
  assert.ok(gone.every((id) => !world.entities.has(id)));
  assert.ok([beside, past, ...large].every((e) => e.hp === e.hpMax));
  // A quarter of the cannon, the Bulf and the Balloon; an Ice Tower pays nothing.
  assert.equal(world.players.get(1)!.storm, (400 + 400 + 600) / 4);
});

test('the lightning of a Vander Tower passes through a force field', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('sunfence', 2, 50, 20);
  world.spawnBuilding('sunfence', 2, 50, 60);
  world.spawnBuilding('thunderarcher', 1, 44, 40);
  const base = world.spawnBuilding('rainaviary', 2, 54, 40);

  for (let i = 0; i < 5 * TPS; i++) {
    world.step();
  }

  const flyer = flyerOf(world, base);
  assert.ok(!flyer || flyer.hp < flyer.hpMax);
});

test('a Sun Barricade field stops enemy shots and lets its owner fire through', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('sunfence', 2, 50, 20);
  const post = world.spawnBuilding('sunfence', 2, 50, 60);
  aimed(world.spawnBuilding('suncannon', 1, 40, 40, 1));
  const behind = world.spawnBuilding('rainblocker', 2, 60, 40);
  aimed(world.spawnBuilding('suncannon', 2, 60, 50, 3));
  const attacker = world.spawnBuilding('rainblocker', 1, 40, 50);
  world.step();
  land(world);
  assert.equal(behind.hp, behind.hpMax);
  assert.ok(attacker.hp < attacker.hpMax);
  // With one post gone the field is gone too.
  world.entities.delete(post.id);

  for (let i = 0; i <= seconds('suncannon') * TPS; i++) {
    world.step();
  }

  land(world);
  assert.ok(behind.hp < behind.hpMax);
});

test('a hostile Sun Barricade between two posts disables their field', () => {
  const world = mk();
  world.addIsland(0, 0, 100, 100, 2);
  world.spawnBuilding('sunfence', 2, 50, 20);
  world.spawnBuilding('sunfence', 2, 50, 60);
  world.spawnBuilding('sunfence', 1, 50, 30);
  aimed(world.spawnBuilding('suncannon', 1, 40, 40, 1));
  const behind = world.spawnBuilding('rainblocker', 2, 60, 40);
  world.step();
  land(world);
  assert.ok(behind.hp < behind.hpMax);
});

test('a Bulf takes two crystals from a geyser at once', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'thunder', 0, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('thundervortex', 1, 20, 20);
  const bulf = world.spawnTransport('bulf', 1, 30, 30);
  const geyser = world.addGeyser(60, 40);
  const stock = geyser.stock;
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: bulf.id, geyser: geyser.id }),
    null,
  );

  while (bulf.carrying === null) {
    world.step();
  }

  assert.equal(stock - geyser.stock, 400);

  while (bulf.carrying !== null) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 400);
});

test('a Crystal Crab robs an enemy transport on its cell, but not a fellow Crab', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'rain', 0, []);
  world.addPlayer(2, 'Red', 'thunder', 0, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('rainvortex', 1, 20, 20);
  const load = (type: string, x: number, value: number) => {
    const victim = world.spawnTransport(type, 2, x, 50);
    victim.carrying = world.spawnCrystal(victim, value).id;
    victim.path = [[x, 51]];
    return victim;
  };
  const golem = load('sunwalker', 50, 200);
  const bulf = load('bulf', 60, 400);
  const fellow = load('rainwalker', 70, 200);
  const crabs = [50, 60, 70].map((x) => world.spawnTransport('rainwalker', 1, x, 50));
  world.step();
  // The Golem is left with nothing and stands still.
  assert.equal(golem.carrying, null);
  assert.deepEqual([golem.goal, golem.path.length], ['idle', 0]);
  assert.equal(crabs[0]!.goal, 'home');
  assert.deepEqual(
    world.drainEvents().flatMap((e) => (e.what === 'stolen' ? [e.data.crab] : [])),
    [crabs[0]!.id, crabs[1]!.id],
  );
  // A Crab carries one crystal, so the Bulf keeps the other of its two.
  const kept = world.entities.get(bulf.carrying!)!;
  const taken = world.entities.get(crabs[1]!.carrying!)!;
  assert.ok(kept.kind === 'crystal' && taken.kind === 'crystal');
  assert.deepEqual([kept.value, taken.value], [200, 200]);
  assert.notEqual(fellow.carrying, null);
  assert.equal(crabs[2]!.carrying, null);
});

test('a Golem walks off a broken bridge; other transports stop at the gap', () => {
  const world = mk();
  world.addIsland(0, 30, 50, 20, 1);
  const send = (type: string, y: number) => {
    for (let x = 50; x < 56; x++) {
      world.terrain[world.at(x, y)] = 2;
    }

    const t = world.spawnTransport(type, 1, 49, y);
    t.path = [50, 51, 52, 53, 54].map((x) => [x, y] as [number, number]);
    world.terrain[world.at(53, y)] = 0;
    return t;
  };
  const golem = send('sunwalker', 40);
  const bulf = send('bulf', 44);

  for (let i = 0; i < 5 * TPS; i++) {
    world.step();
  }

  assert.ok(!world.entities.has(golem.id));
  assert.deepEqual([bulf.x, bulf.hp], [52, bulf.hpMax]);
});

test('the Priest carries crystals like a transport, and drops his load when he goes down', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 0, 100, 100, 1);
  world.spawnBuilding('windvortex', 1, 20, 20);
  const priest = world.addPriest(1, 30, 30);
  const geyser = world.addGeyser(40, 30);
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: priest.id, geyser: geyser.id }),
    null,
  );

  while (world.players.get(1)!.storm === 0) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 200);
  // He goes back for more, as a transport does.
  assert.equal(priest.goal, 'collect');

  while (priest.carrying === null) {
    world.step();
  }

  const crystal = world.entities.get(priest.carrying!)!;
  priest.hp = 10;
  world.step();
  assert.equal(priest.state, 'down');
  assert.equal(priest.carrying, null);
  assert.ok(crystal.kind === 'crystal' && crystal.carriedBy === null);
  assert.deepEqual([crystal.x, crystal.y], [priest.x, priest.y]);
});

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

const flyerOf = (world: World, base: { id: number }) =>
  [...world.entities.values()].find((e): e is Flyer => e.kind === 'flyer' && e.home === base.id);
const run = (world: World, secondsToRun: number) => {
  for (let i = 0; i < secondsToRun * TPS; i++) {
    world.step();
  }
};

test('a Whirlibase sends up a Whirligig that bombs buildings, never transports, and refuels', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const base = world.spawnBuilding('sunaviary', 1, 20, 40);
  const golem = world.spawnTransport('sunwalker', 2, 25, 41);
  const tower = world.spawnBuilding('sunblocker', 2, 40, 40);
  const far = world.spawnBuilding('sunblocker', 2, 60, 40); // beyond 35 + 1 cells of the base
  run(world, 8.8);
  assert.equal(flyerOf(world, base), undefined);
  world.step();
  world.step();
  const gig = flyerOf(world, base)!;
  // Twenty cells at two cells a second, then a bomb every two seconds for thirty hit points.
  run(world, 13);
  assert.equal(gig.target, tower.id);
  assert.equal(tower.hpMax - tower.hp, 30);
  run(world, 2);
  assert.equal(tower.hpMax - tower.hp, 60);
  assert.equal(golem.hp, golem.hpMax);
  assert.equal(far.hp, far.hpMax);
  // After 75 s in the air it flies home, where it is made whole in six seconds and takes off
  // again. On the way home it has no time left: never less than none, which a snapshot would refuse.
  run(world, 61);
  run(world, 1);
  assert.deepEqual([gig.returning, gig.life], [true, 0]);
  gig.hp = 1;
  run(world, 11);
  assert.deepEqual([refuelling(gig), gig.hp, gig.target], [true, 1, null]);
  run(world, 6);
  assert.deepEqual([gig.returning, gig.hp], [false, gig.hpMax]);
  assert.equal(flyerOf(world, base), gig);
});

test('a Whirligig with nothing to strike burns no fuel, and comes home once its last target is gone', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const base = world.spawnBuilding('sunaviary', 1, 20, 40);
  run(world, 9);
  const gig = flyerOf(world, base)!;
  const full = gig.life;
  run(world, 100);
  assert.deepEqual([gig.life, gig.returning, gig.px, gig.py], [full, false, gig.hx, gig.hy]);

  // It looks around every five seconds.
  const tower = world.spawnBuilding('sunblocker', 2, 30, 40);
  let ticks = 0;

  while (gig.target === null && ticks < 100) {
    world.step();
    ticks++;
  }

  assert.equal(gig.target, tower.id);
  assert.ok(ticks <= 5 * TPS, `${ticks} ticks`);
  run(world, 8);
  assert.ok(tower.hp < tower.hpMax && gig.life < full);

  tower.hp = 0;
  gig.hp = 1;
  run(world, 0.2);
  assert.deepEqual([gig.returning, gig.target], [true, null]);
  run(world, 12);
  assert.deepEqual([gig.returning, gig.life, gig.hp], [false, full, gig.hpMax]);
});

test('no more than three flyers take one building, and one a transport', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const tower = world.spawnBuilding('sunblocker', 2, 40, 40);
  const golem = world.spawnTransport('sunwalker', 2, 40, 60);
  const pools = [0, 1, 2, 3, 4, 5].map((n) => world.spawnBuilding('rainaviary', 1, 20, 30 + n * 6));
  run(world, 4);
  const targets = pools.map((pool) => flyerOf(world, pool)!.target);
  // The Man o' War likes a transport best, but only one may have it.
  assert.equal(targets.filter((id) => id === golem.id).length, 1);
  assert.equal(targets.filter((id) => id === tower.id).length, 3);
  assert.equal(targets.filter((id) => id === null).length, 2);
});

test('a flyer nearer to a full target takes it from one still on its way', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const golem = world.spawnTransport('sunwalker', 2, 40, 40);
  const hover = (x: number) => world.spawnFlyer('rainflyer', 1, { kind: 'spot', x, y: 40 });
  const far = hover(30);
  world.step();
  assert.equal(far.target, golem.id);
  const near = hover(37);
  world.step();
  assert.equal(near.target, golem.id);
  world.step();
  assert.equal(far.target, null);
});

test('a Dust Devil hurts what it passes over, cracks bridge and cannot be shot down', () => {
  const world = mk();
  world.addIsland(0, 30, 30, 20, 1);
  world.addIsland(40, 30, 30, 20, 2);

  for (let x = 30; x < 40; x++) {
    world.terrain[world.at(x, 41)] = 2;
  }

  world.terrain[world.at(36, 41)] = 4; // hard bridge is not spared
  const maker = world.spawnBuilding('windaviary', 1, 20, 40);
  const tower = world.spawnBuilding('sunblocker', 2, 45, 40);
  const thrower = world.spawnBuilding('sunarcher', 2, 50, 40);
  run(world, 7);
  const devil = flyerOf(world, maker)!;
  run(world, 12);
  assert.ok(tower.hp < tower.hpMax);
  assert.deepEqual(
    [35, 36].map((x) => world.terrain[world.at(x, 41)]),
    [3, 3],
  );
  assert.equal(devil.hp, devil.hpMax);
  assert.equal(thrower.target, null);
  // It lives 30 s less the 2 s it spins up, and the base makes another.
  run(world, 16);
  assert.ok(!world.entities.has(devil.id));
});

test("a Man o' War lives a minute and gains fifteen seconds for a kill that is no shooter", () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'rain', 0, []);
  world.addIsland(0, 0, 120, 100, 2);
  const pool = world.spawnBuilding('rainaviary', 1, 20, 40);
  const golem = world.spawnTransport('sunwalker', 2, 24, 41);
  run(world, 3);
  const war = flyerOf(world, pool)!;
  run(world, 1);
  assert.ok(war.life < 60 * TPS - TPS);

  while (golem.hp > 0) {
    world.step();
  }

  // Fifty hit points fall in two strikes of 32; the life cannot pass the full minute.
  assert.equal(war.life, 60 * TPS);
});

test('anti-air: the Vander Tower, the Disc Thrower and the Crossbow hit flyers, a Bulwark shrugs them off', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const base = world.spawnBuilding('sunaviary', 1, 20, 40);
  const bulwark = world.spawnBuilding('thunderblocker', 2, 30, 40);
  run(world, 10);
  const gig = flyerOf(world, base)!;
  run(world, 10);
  assert.equal(bulwark.hp, bulwark.hpMax);
  // A Crossbow facing away from it leaves it be.
  const away = world.spawnBuilding('windarcher', 2, 30, 46, 2);
  run(world, 3);
  assert.equal(away.target, null);
  assert.equal(gig.hp, gig.hpMax);
  const thrower = world.spawnBuilding('sunarcher', 2, 34, 44);
  thrower.cooldown = 0;
  // Its disc would bring the Whirligig down at once.
  gig.hpMax = 1000;
  gig.hp = gig.hpMax;
  world.step();
  const taken = world.tick;
  land(world);
  // The Disc Thrower deals 24 a second to air units, the spin of its arm included.
  assert.ok(Math.abs(gig.hpMax - gig.hp - (24 * (world.tick - taken)) / TPS) < 0.001);
  world.entities.delete(thrower.id);
  const hurt = gig.hpMax - gig.hp;
  const vander = world.spawnBuilding('thunderarcher', 2, 34, 36);
  world.step();
  assert.equal(vander.target, gig.id);
  assert.equal(gig.hpMax - gig.hp, hurt);
  run(world, 1);
  assert.ok(Math.abs(gig.hpMax - gig.hp - hurt - 35) < 0.001);
  const crossbow = world.spawnBuilding('windarcher', 2, 30, 49, 0);
  world.step();
  assert.equal(crossbow.target, gig.id);
});

test('the cell of an Aerial Transport is the far one of its footprint', () => {
  const ship = defs.get('windballoon')!;
  assert.deepEqual(footOf(ship, { x: 50, y: 50 }), { x: 47, y: 47, fx: 4, fy: 4 });
  assert.deepEqual(footOf(defs.get('sunwalker')!, { x: 50, y: 50 }), { x: 50, y: 50 });
  const { x0, x1, y1 } = hitBox(ship, { x: 50, y: 50 });
  assert.deepEqual([x0, x1, y1], [47, 50, 50]);

  // Laid on four cells by four, it stands on them.
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 9000, ['windballoon']);
  world.addIsland(0, 0, 60, 60, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  world.spawnBuilding('windbattery', 1, 20, 10);
  world.spawnBuilding('windbattery', 1, 24, 10);
  const shop = world.spawnBuilding('windfactory', 1, 10, 20);
  shop.upgrades = 3;
  shop.slots = ['windballoon'];
  assert.equal(world.apply({ t: 'build', player: 1, type: 'windballoon', x: 20, y: 20 }), null);
  const laid = [...world.entities.values()].find(({ kind }) => kind === 'transport')!;
  assert.deepEqual([laid.x, laid.y], [23, 23]);
});

test('an Aerial Transport flies over the sky to a geyser and back', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 30, 30, 20, 1);
  world.spawnBuilding('windvortex', 1, 10, 36);
  const balloon = world.spawnTransport('sunballoon', 1, 25, 40);
  const golem = world.spawnTransport('sunwalker', 1, 25, 42);
  const geyser = world.addGeyser(60, 40); // on an islet of its own, no bridge to it
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: geyser.id }),
    'no path',
  );
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: balloon.id, geyser: geyser.id }),
    null,
  );
  run(world, 40);
  assert.ok(world.players.get(1)!.storm >= 200);
  assert.equal(balloon.hp, balloon.hpMax);
  // It flies a straight line, not all its diagonal steps first: no cell is a cell off the line.
  const way = world.wayOf(
    balloon,
    (cell) => cell[0] === balloon.x + 12 && cell[1] === balloon.y + 4,
  )!;
  assert.equal(way.length, 12);

  for (const [index, [x, y]] of way.entries()) {
    assert.equal(x, balloon.x + index + 1);
    assert.ok(Math.abs(y - balloon.y - ((index + 1) * 4) / 12) < 1, `${x},${y}`);
  }
});

test('a cannon hits an Aerial Transport that stands, and none in flight; archers hit both', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const balloon = world.spawnTransport('sunballoon', 1, 48, 39);
  balloon.aloft = true;
  balloon.path = Array.from({ length: 8 }, (_, i) => [49 + i, 39]);
  const cannon = aimed(world.spawnBuilding('suncannon', 2, 40, 39, 1));
  world.spawnBuilding('thunderfence', 2, 30, 39);
  world.spawnBuilding('thunderfence', 2, 60, 39);
  run(world, 3);
  assert.equal(balloon.hp, balloon.hpMax);
  const vander = world.spawnBuilding('thunderarcher', 2, 54, 44);
  world.step();
  assert.equal(vander.target, balloon.id);
  const crossbow = world.spawnBuilding('windarcher', 2, 53, 46, 0);
  world.step();
  assert.equal(crossbow.target, balloon.id);
  assert.equal(cannon.target, null);
  // It has eleven of its forty-four to go, and is out of reach of the cannon till they are done.
  balloon.hp = balloon.hpMax;
  balloon.path = [];
  balloon.aloft = false;
  balloon.climbing = 6;
  world.entities.delete(crossbow.id);
  world.entities.delete(vander.id);
  cannon.cooldown = 0;
  world.step();
  assert.equal(balloon.climbing, 5);
  assert.equal(cannon.target, null);
  cannon.cooldown = 0;
  world.step();
  assert.equal(cannon.target, balloon.id);
});

test('half the shots at a Cloud Floater miss, and it mends while it carries a crystal', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const cloud = world.spawnTransport('rainballoon', 1, 50, 40);
  world.spawnBuilding('thunderarcher', 2, 54, 44);
  cloud.hp = 1000;
  run(world, 10);
  // A strike of 35 each second, and neither all nor none of them land.
  const hits = (1000 - cloud.hp) / 35;
  assert.ok(Number.isInteger(hits) && hits > 0 && hits < 9, `${hits} hits`);
  const fresh = world.spawnTransport('rainballoon', 1, 10, 10);
  fresh.hp = 100;
  fresh.carrying = world.spawnCrystal(fresh, 200).id;
  run(world, 10);
  assert.equal(fresh.hp, 150);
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

test('allies do not fight: guns hold their fire and a Priest cannot be carried off', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, [], { allies: [2] });
  world.addPlayer(2, 'Friend', 'rain', 0, []);
  world.addPlayer(3, 'Foe', 'thunder', 0, []);
  world.addIsland(0, 0, 120, 100, 1);
  world.spawnBuilding('altar', 1, 10, 10);
  aimed(world.spawnBuilding('suncannon', 1, 40, 39, 1));
  const friend = world.spawnBuilding('sunblocker', 2, 50, 39);
  const foe = world.spawnBuilding('sunblocker', 3, 60, 39);
  // One names the other: that is enough for both.
  assert.ok(!world.hostile(1, 2) && !world.hostile(2, 1) && world.hostile(1, 3));
  world.step();
  assert.equal(friend.hp, friend.hpMax);
  // The shot does not pass through the friend's tower either, so the foe behind it is safe.
  assert.equal(foe.hp, foe.hpMax);
  const golem = world.spawnTransport('sunwalker', 1, 30, 60);
  const priest = world.addPriest(2, 31, 60);
  priest.hp = 10;
  world.step();
  assert.equal(
    world.apply({ t: 'capturePriest', player: 1, transport: golem.id, target: priest.id }),
    'bad target',
  );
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

test('where a mission allows it, a transport picks up a friendly Priest and is sent home with him', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, [], { allies: [2] });
  world.addPlayer(2, 'Friend', 'rain', 0, []);
  world.addIsland(0, 0, 120, 100, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const golem = world.spawnTransport('sunwalker', 1, 30, 30);
  const priest = world.addPriest(2, 32, 30);
  const order = { t: 'capturePriest', player: 1, transport: golem.id, target: priest.id } as const;
  assert.equal(world.apply(order), 'bad target');
  world.anyCapture = true;
  assert.equal(world.apply(order), null);
  const events = () => world.drainEvents().map((event) => event.what);
  run(world, 5);
  assert.ok(events().includes('captured'));
  // It waits for the player, who sets him down on his own island.
  assert.deepEqual([priest.state, golem.goal, golem.path.length], ['carried', 'idle', 0]);
  assert.equal(world.apply({ t: 'dropCargo', player: 1, transport: golem.id }), null);
  assert.ok(events().includes('saved'));
  assert.equal(priest.state, 'normal');
  assert.equal(world.players.get(2)!.alive, true);
});

test('a carrier drops its cargo where it stands, and a friend set down on its island is saved', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, [], { allies: [2] });
  world.addPlayer(2, 'Friend', 'rain', 0, []);
  world.addIsland(0, 0, 60, 60, 1);
  world.addIsland(70, 0, 20, 20, 0);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const golem = world.spawnTransport('sunwalker', 1, 30, 30);
  const drop = { t: 'dropCargo', player: 1, transport: golem.id } as const;
  assert.equal(world.apply(drop), 'bad target'); // nothing to drop
  const crystal = world.spawnCrystal(golem, 200);
  golem.carrying = crystal.id;
  golem.goal = 'home';
  golem.path = [[31, 30]];
  assert.equal(world.apply(drop), null);
  assert.deepEqual([golem.carrying, golem.goal, golem.path.length], [null, 'idle', 0]);
  assert.deepEqual([crystal.carriedBy, crystal.x, crystal.y], [null, 30, 30]);

  // A friendly Priest: set down on neutral ground he is merely free, on the carrier's island saved.
  const priest = world.addPriest(2, 75, 5);
  const carry = (x: number, y: number) => {
    world.occupant[world.at(priest.x, priest.y)] = 0;
    priest.state = 'carried';
    priest.carriedBy = golem.id;
    golem.carrying = priest.id;
    golem.x = x;
    golem.y = y;
    world.drainEvents();
    assert.equal(world.apply(drop), null);
    return world.drainEvents().map((event) => event.what);
  };
  assert.deepEqual(carry(76, 6), ['released']);
  assert.deepEqual(carry(30, 30), ['released', 'saved']);
  assert.equal(priest.state, 'normal');
});

test('a geyser spent on an island is gone; one in open sky stays, empty', () => {
  const world = mk();
  world.addPlayer(1, 'Blue', 'wind', 0, []);
  world.addIsland(0, 0, 60, 60, 1);
  world.spawnBuilding('windvortex', 1, 10, 10);
  const inland = world.addGeyser(30, 30, 200, false);
  const golem = world.spawnTransport('sunwalker', 1, 28, 30);
  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: inland.id }),
    null,
  );

  // It takes the last crystal: the geyser is gone and its ground is free, while the Golem carries
  // the crystal home with nowhere to go back to. The state stays sound all the while.
  for (let i = 0; i < 3 * TPS; i++) {
    world.step();
  }

  assert.ok(!world.entities.has(inland.id));
  assert.equal(world.occupant[world.at(30, 30)], 0);
  assert.equal(golem.goal, 'home');
  world.snapshot();

  for (let i = 0; i < 60 * TPS; i++) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 200);
  assert.equal(golem.goal, 'idle');

  // In open sky, on its own islet at the end of a bridge: it stays where it is, spent.
  const adrift = world.addGeyser(70, 30, 200);

  for (let x = 60; x < 69; x++) {
    world.terrain[world.at(x, 30)] = 2;
    world.owner[world.at(x, 30)] = 1;
  }

  assert.equal(
    world.apply({ t: 'collect', player: 1, transport: golem.id, geyser: adrift.id }),
    null,
  );

  for (let i = 0; i < 90 * TPS; i++) {
    world.step();
  }

  assert.equal(world.players.get(1)!.storm, 400);
  assert.deepEqual([world.entities.has(adrift.id), adrift.stock], [true, 0]);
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
