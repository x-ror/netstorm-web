import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type World, TPS } from '../src/index.js';
import { SUN_CANNON_RAISED, sunCannonTurn } from '../src/rules/guns.js';
import { aimed, mk, land } from './shooting.js';

/** Step until a gun has fired, or a second has gone by, and land what is in the air: an Ice Cannon
 * fires 0.08 s into its burst, and a Crossbow turns first. */
const fire = (world: World) => {
  for (let i = 0; i < TPS && world.shots.length === 0; i++) {
    world.step();
  }

  land(world);
};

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

test('a shooter exactly on a diagonal stands north or south of a Wind Tower', () => {
  for (const [back, safe] of [
    [3, false], // west
    [2, true], // south
  ] as const) {
    const world = mk();
    world.addIsland(0, 0, 100, 100, 2);
    const tower = world.spawnBuilding('windblocker', 2, 50, 40, back);
    const thrower = world.spawnBuilding('sunarcher', 1, 46, 44);

    for (let i = 0; i < 100; i++) {
      world.step();
    }

    assert.equal(thrower.target, tower.id);
    assert.equal(tower.hp === tower.hpMax, safe);
  }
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
