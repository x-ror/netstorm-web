import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TPS } from '../src/index.js';
import { aimed, mk, seconds, land, flyerOf } from './shooting.js';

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
