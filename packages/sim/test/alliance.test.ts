import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createSkirmish,
  loadDefs,
  parseCommand,
  RUNES,
  TPS,
  World,
  type MultiplayerOptions,
} from '../src/index.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);

/** A battle of multiplayer between three, the third of them played by the computer. */
function battle(multiplayer: MultiplayerOptions = {}): World {
  const world = createSkirmish(
    defs,
    7,
    [
      { id: 1, name: 'One', theme: 'wind', x: 40, y: 40 },
      { id: 2, name: 'Two', theme: 'rain', x: 200, y: 40 },
      { id: 3, name: 'Computer', theme: 'thunder', x: 120, y: 200 },
    ],
    [],
    { multiplayer },
  );
  world.players.get(3)!.ai = true;
  world.drainEvents();
  return world;
}

const alliance = (player: number, to: number, wish = true) =>
  parseCommand({ t: 'alliance', player, to, wish });
const heard = (world: World) =>
  world.drainEvents().flatMap((e) => (e.what.startsWith('alliance') ? [[e.what, e.who]] : []));

test('two players are allies once both wish it, and what is asked for is part of what is saved', () => {
  const world = battle();
  assert.equal(world.apply(alliance(1, 2)), null);
  assert.ok(world.hostile(1, 2));
  assert.deepEqual(heard(world), [['alliance asked', 1]]);
  assert.equal(world.apply(alliance(1, 2)), 'not ready');
  const saved = World.fromSnapshot(JSON.parse(JSON.stringify(world.snapshot())));
  assert.equal(saved.hash(), world.hash());

  for (const one of [world, saved]) {
    assert.equal(one.apply(alliance(2, 1)), null);
    assert.ok(!one.hostile(1, 2) && !one.hostile(2, 1));
    assert.deepEqual(heard(one), [['alliance made', 2]]);
    assert.deepEqual(
      [1, 2].map((id) => one.players.get(id)!.asks),
      [[], []],
    );
    assert.equal(one.apply(alliance(1, 2)), 'bad target');
    // "Normally you cannot break alliances."
    assert.equal(one.apply(alliance(1, 2, false)), 'bad target');
  }

  // Nor does a battle of all allies end by itself.
  world.players.get(1)!.allies.push(3);
  world.players.get(2)!.allies.push(3);
  world.step();
  assert.equal(world.winner, null);
});

test('a refusal clears what was asked for, and one who leaves the battle asks for nothing', () => {
  const world = battle();
  world.apply(alliance(1, 2));
  assert.equal(world.apply(alliance(2, 1, false)), null);
  assert.deepEqual(heard(world), [
    ['alliance asked', 1],
    ['alliance refused', 2],
  ]);
  assert.ok(world.hostile(1, 2));
  assert.equal(world.apply(alliance(1, 2)), null);
  world.apply({ t: 'presence', player: 1, absent: true });
  assert.equal(world.apply(alliance(2, 1)), 'bad target');
  world.apply({ t: 'presence', player: 1, absent: false });
  assert.equal(world.apply(alliance(2, 1)), null);
  assert.ok(world.hostile(1, 2));
});

test('neither the computer nor oneself is asked for an alliance, nor anybody where it is forbidden', () => {
  const world = battle();

  for (const to of [1, 3, 4]) {
    assert.equal(world.apply(alliance(1, to)), 'bad target');
  }

  assert.equal(battle({ alliances: false }).apply(alliance(1, 2)), 'bad target');
  assert.throws(() => parseCommand({ t: 'alliance', player: 1, to: 2 }));
});

test('an alliance is broken by either where that is allowed, those of the teams too', () => {
  const world = battle({ breakable: true });
  world.apply(alliance(1, 2));
  world.apply(alliance(2, 1));
  heard(world);
  assert.equal(world.apply(alliance(1, 2, false)), null);
  assert.deepEqual(heard(world), [['alliance broken', 1]]);
  assert.ok(world.hostile(1, 2));
  assert.equal(world.apply(alliance(1, 2, false)), 'bad target');

  // Named by one of the two alone, as in the missions.
  world.players.get(3)!.allies.push(1);
  assert.ok(!world.hostile(1, 3));
  assert.equal(world.apply(alliance(1, 3, false)), null);
  assert.ok(world.hostile(1, 3));
});

test('the Priest of one who has become an ally goes free when the last rune is warded', () => {
  for (const allied of [true, false]) {
    const world = battle();
    const altar = world.buildingsOf(1).find((b) => world.def(b.type).cls === 'Altar')!;
    const captive = world.priestOf(2)!;
    captive.state = 'chained';
    captive.chainedAt = altar.id;
    [captive.x, captive.y] = [altar.x + 3, altar.y + 3];
    [world.priestOf(1)!.x, world.priestOf(1)!.y] = [altar.x + 3, altar.y + altar.fy];
    world.tick = 120 * TPS;
    captive.runes = RUNES - 1;

    if (allied) {
      world.apply(alliance(1, 2));
      world.apply(alliance(2, 1));
    }

    let warded = false;

    for (let i = 0; i < 40 * TPS && !warded; i++) {
      world.step();
      warded = world.drainEvents().some((e) => e.what === 'rune');
    }

    assert.ok(warded);
    assert.equal(captive.state, allied ? 'normal' : 'chained');
  }
});
