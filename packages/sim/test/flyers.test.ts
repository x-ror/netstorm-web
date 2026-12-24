import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TPS } from '../src/index.js';
import { refuelling } from '../src/rules/flyers.js';
import { markOf } from '../src/rules/reach.js';
import { mk, land, flyerOf, run } from './shooting.js';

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
  // It hovers two and a half cells north of the middle of its base, and that is where it is.
  assert.deepEqual([gig.life, gig.returning], [full, false]);
  assert.deepEqual([gig.px - gig.hx, gig.py - gig.hy], [200, -250]);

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

test('flyers over one target spread out in the order they took it, and close ranks', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const tower = world.spawnBuilding('sunblocker', 2, 40, 40);
  tower.hpMax = 100_000;
  tower.hp = tower.hpMax;
  const gigs = [0, 1, 2].map((n) => {
    run(world, 0.1);
    return world.spawnFlyer('sunflyer', 1, { kind: 'spot', x: 40, y: 44 + n });
  });
  const middle = [4150, 4150];
  const places = () => gigs.map((g) => [g.px - middle[0]!, g.py - middle[1]!]);
  run(world, 10);
  // Two cells east and four north of its middle; the first a cell farther north.
  const first = [200, -500];
  const second = [100, -300];
  assert.deepEqual(places(), [first, second, [300, -300]]);
  assert.deepEqual([gigs[0]!.x, gigs[0]!.y], [43, 36]);
  gigs[0]!.hp = 0;
  run(world, 5);
  assert.deepEqual(places().slice(1), [first, second]);
  // Over a target of a single cell the one flyer keeps to its place.
  const golem = world.spawnTransport('sunwalker', 2, 70, 40);
  const man = world.spawnFlyer('rainflyer', 1, { kind: 'spot', x: 70, y: 41 });
  golem.hpMax = 100_000;
  golem.hp = golem.hpMax;
  run(world, 3);
  assert.deepEqual([man.target, man.px, man.py], [golem.id, 7150, 4050]);
});

test('a Crossbow shoots the Whirligigs over a Tower that itself lies out of its arc', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const bow = world.spawnBuilding('windarcher', 1, 60, 50, 3);
  const tower = world.spawnBuilding('windblocker', 1, 50, 59, 3); // 42° south of west
  const gig = world.spawnFlyer('sunflyer', 2, world.spawnBuilding('sunaviary', 2, 30, 59));
  run(world, 8);
  assert.deepEqual([gig.target, bow.target], [tower.id, gig.id]);
  run(world, 4);
  assert.equal(world.entities.get(gig.id), undefined);
  assert.equal(tower.hp, tower.hpMax);
});

test('an Aerial Transport in flight is hit four cells north of the ground it is over', () => {
  const world = mk();
  world.addIsland(0, 0, 120, 100, 2);
  const balloon = world.spawnTransport('sunballoon', 2, 50, 40);
  const places = () => markOf(world, balloon).y;
  assert.equal(places(), 40);
  balloon.aloft = true;
  balloon.climbing = 10; // of the 20 ticks its climb takes
  assert.equal(places(), 38);
  balloon.climbing = 0;
  assert.equal(places(), 36);
});
