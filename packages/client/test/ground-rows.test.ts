import { test } from 'node:test';
import assert from 'node:assert/strict';
import { H, W, type Player } from '@netstorm/sim';
import { GroundRows, type Ground } from '../src/render/ground-rows.js';

test('only the rows that look otherwise, and those beside them, are drawn anew', () => {
  const player = { id: 1, theme: 'wind' } as unknown as Player;
  const veils = new Map<number, number>();
  const world = {
    terrain: new Uint8Array(W * H),
    owner: new Uint8Array(W * H),
    links: new Uint8Array(W * H),
    veils,
    players: new Map([[1, player]]),
  };
  const rows = new GroundRows();
  const take = (all?: boolean) => rows.take(world as unknown as Ground, all);

  assert.equal(take(true).length, H);
  assert.deepEqual(take(), []);
  world.terrain[40 * W + 7] = 1;
  assert.deepEqual(take(), [39, 40, 41]);
  assert.deepEqual(take(), []);
  // At the edge of the map there is no row beyond.
  world.owner[0] = 1;
  world.links[(H - 1) * W] = 3;
  assert.deepEqual(take(), [0, 1, H - 2, H - 1]);
  // Invisibility comes over a bridge and passes.
  veils.set(90 * W + 1, 500);
  assert.deepEqual(take(), [89, 90, 91]);
  veils.clear();
  assert.deepEqual(take(), [89, 90, 91]);
  // A Temple of another Fury changes all the ground of its side.
  player.theme = 'rain';
  assert.equal(take().length, H);
});
