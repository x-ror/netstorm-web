import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadDefs, World, type Command, type Entity } from '@netstorm/sim';
import { cursorOf, orderAt, signAt, type Sign } from '../src/input/orders.js';
import { entityAt } from '../src/input/ui-state.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);
const ME = 1;
const ENEMY = 2;

/** An own island with a Temple, and the sky beyond its edge at x = 80. */
function field() {
  const world = new World(defs, 42);
  world.addPlayer(ME, 'Blue', 'sun', 1000, [...defs.keys()]);
  world.addPlayer(ENEMY, 'Red', 'rain', 1000, [...defs.keys()]);
  world.addIsland(40, 40, 40, 40, ME);
  world.spawnBuilding('rainvortex', ME, 42, 42);
  const sign = (selected: Entity | undefined, x: number, y: number) =>
    signAt(world.view(), ME, selected, x, y, entityAt(world.view(), x, y, ME));
  const order = (selected: Entity, x: number, y: number): Command | undefined =>
    orderAt(world.view(), ME, selected, x, y, entityAt(world.view(), x, y, ME))?.command;
  return { world, sign, order };
}

test('the cursor tells what a click would do, and the click does it', () => {
  const { world, sign, order } = field();
  const golem = world.spawnTransport('sunwalker', ME, 55, 60);
  const tower = world.spawnBuilding('sunblocker', ENEMY, 70, 45);
  const geyser = world.addGeyser(60, 72);
  const obelisk = world.addObelisk(66, 66, 'bombinvisible');
  const bearer = world.spawnTransport('sunwalker', ME, 50, 75);
  const crystal = world.spawnCrystal(bearer, 100);
  bearer.carrying = null;
  crystal.carriedBy = null;
  [crystal.x, crystal.y] = [52, 70];

  // With nothing selected only units are picked.
  assert.equal(sign(undefined, 70, 45), 'pick');
  assert.equal(sign(undefined, 57, 57), null);

  const told: [number, number, Sign][] = [
    [57, 57, 'go'],
    [90, 60, 'never'],
    [golem.x, golem.y, 'never'],
    [tower.x, tower.y, 'pick'],
    [bearer.x, bearer.y, 'pick'],
    [geyser.x, geyser.y, 'into'],
    [obelisk.x, obelisk.y, 'take'],
    [crystal.x, crystal.y, 'take'],
  ];

  for (const [x, y, expected] of told) {
    assert.equal(sign(golem, x, y), expected, `${x},${y}`);
    const command = order(golem, x, y);

    if (expected === 'pick' || expected === 'never') {
      assert.ok(!command || world.apply(command) !== null, `${x},${y}`);
    } else {
      assert.equal(command && world.apply(command), null, `${x},${y}`);
    }
  }

  // "You can use him to acquire and cast Spells or to transport Storm Crystals."
  const priest = world.addPriest(ME, 57, 62);
  assert.equal(sign(priest, obelisk.x, obelisk.y), 'take');
  assert.equal(order(priest, obelisk.x, obelisk.y)?.t, 'takeSpell');

  // The air has no edges, and full hands take nothing more.
  const balloon = world.spawnTransport('sunballoon', ME, 58, 62);
  assert.equal(sign(balloon, 90, 60), 'go');
  golem.carrying = crystal.id;
  crystal.carriedBy = golem.id;
  const other = world.spawnCrystal(bearer, 100);
  bearer.carrying = null;
  other.carriedBy = null;
  [other.x, other.y] = [54, 74];
  assert.equal(sign(golem, other.x, other.y), 'never');
  assert.equal(sign(golem, geyser.x, geyser.y), 'never');
});

test('the cursor over a Priest and an Altar', () => {
  const { world, sign } = field();
  const golem = world.spawnTransport('sunwalker', ME, 55, 60);
  const enemy = world.addPriest(ENEMY, 60, 60);
  const altar = world.spawnBuilding('altar', ME, 66, 60);
  const priest = world.addPriest(ME, 58, 70);
  assert.equal(sign(golem, enemy.x, enemy.y), 'go', 'on his feet he is not taken');
  enemy.state = 'down';
  assert.equal(sign(golem, enemy.x, enemy.y), 'take');
  assert.equal(sign(golem, altar.x + 3, altar.y + 3), 'pick');

  golem.carrying = enemy.id;
  enemy.carriedBy = golem.id;
  enemy.state = 'carried';
  assert.equal(sign(golem, altar.x + 3, altar.y + 3), 'into');

  golem.carrying = null;
  enemy.carriedBy = null;
  enemy.state = 'chained';
  enemy.chainedAt = altar.id;
  assert.equal(sign(priest, altar.x + 3, altar.y + 3), 'ward');
  assert.equal(sign(priest, 57, 57), 'go');
  priest.state = 'down';
  assert.equal(sign(priest, 57, 57), 'never');
});

test('every cursor is shipped', () => {
  for (const sign of ['pick', 'go', 'take', 'into', 'ward', 'never'] as const) {
    const [, file] = /^url\((.*?)\)/.exec(cursorOf(sign))!;
    assert.ok(existsSync(new URL(`../public/${file}`, import.meta.url)), file);
  }

  assert.equal(cursorOf(null), 'default');
});
