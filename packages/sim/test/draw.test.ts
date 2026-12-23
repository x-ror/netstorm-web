import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSkirmish, DRAW, loadDefs, parseCommand, TPS, World } from '../src/index.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);

/** A battle of multiplayer between three, the third of them played by the computer. */
function battle(): World {
  const world = createSkirmish(
    defs,
    7,
    [
      { id: 1, name: 'One', theme: 'wind', x: 40, y: 40 },
      { id: 2, name: 'Two', theme: 'rain', x: 200, y: 40 },
      { id: 3, name: 'Computer', theme: 'thunder', x: 120, y: 200 },
    ],
    [],
  );
  world.multiplayer = true;
  world.players.get(3)!.ai = true;
  return world;
}

const wish = (player: number) => ({ t: 'declareDraw', player }) as const;
const heard = (world: World, what: string) =>
  world.drainEvents().flatMap((e) => (e.what === what ? [e.who] : []));

test('the battle ends in a Draw once every player asked wishes it, the computer not being asked', () => {
  const world = battle();
  world.step([parseCommand({ t: 'declareDraw', player: 1 })]);
  assert.equal(world.winner, null);
  assert.deepEqual(heard(world, 'draw wished'), [1]);
  assert.equal(world.apply(wish(1)), 'not ready');
  assert.equal(world.apply(wish(3)), 'bad target');

  // It is part of what is saved.
  const saved = World.fromSnapshot(JSON.parse(JSON.stringify(world.snapshot())));
  assert.equal(saved.hash(), world.hash());

  for (const one of [world, saved]) {
    one.step([wish(2)]);
    assert.equal(one.winner, DRAW);
    // The last to agree asks nobody.
    assert.deepEqual(
      one.drainEvents().flatMap((e) => (e.what.startsWith('draw') ? [e.what] : [])),
      ['draw'],
    );
    assert.equal(one.apply(wish(1)), 'game over');
  }

  assert.equal(World.fromSnapshot(JSON.parse(JSON.stringify(world.snapshot()))).winner, DRAW);
});

test('a wish for a Draw is off after a minute, which begins anew with each who agrees', () => {
  const world = battle();
  world.players.get(3)!.ai = false;
  world.step([wish(1)]);

  for (let i = 0; i < 40 * TPS; i++) {
    world.step();
  }

  world.step([wish(2)]);
  world.drainEvents();

  for (let i = 0; i < 59 * TPS; i++) {
    world.step();
  }

  assert.deepEqual(heard(world, 'draw refused'), []);

  for (let i = 0; i < TPS; i++) {
    world.step();
  }

  assert.deepEqual(heard(world, 'draw refused'), [1, 2]);
  world.step([wish(3)]);
  assert.equal(world.winner, null, 'the others have to wish it again');
});

test('neither one whose Priest is dead nor one who has left is waited for', () => {
  const world = battle();
  world.step([wish(1)]);
  world.step([parseCommand({ t: 'presence', player: 2, absent: true })]);
  assert.equal(world.winner, DRAW);

  const back = battle();
  back.step([{ t: 'presence', player: 2, absent: true }]);
  back.step([{ t: 'presence', player: 2, absent: false }, wish(1)]);
  assert.equal(back.winner, null, 'he is back and has a say');
  back.players.get(2)!.alive = false;
  assert.equal(back.apply(wish(2)), 'bad target');
  back.step();
  assert.equal(back.winner, DRAW);
});

test('the campaign knows no Draw', () => {
  const world = battle();
  world.multiplayer = false;
  assert.equal(world.apply(wish(1)), 'bad target');
});
