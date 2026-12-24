/** The battle the computer opponents of the tests play. */
import assert from 'node:assert/strict';
import { aiMove, createAiMemory, createSkirmish, TPS, type World } from '../src/index.js';
import { DIFFICULTY } from '../src/ai/params.js';
import type { Move } from '../src/ai/skirmish/move.js';
import { W, H } from '../src/state.js';
import { read, defs } from './data.js';

export const forts = read('forts') as Record<string, { geysers: [number, number][] }>;

// The geysers of The War Begins! that do not fall on the two rectangular home islands.
export const geysers = forts.thewarbegins!.geysers.filter(([x, y]) =>
  [
    [70, 150],
    [150, 90],
  ].every(([hx, hy]) => Math.abs(x - hx!) > 13 || Math.abs(y - hy!) > 11),
);

export const MOVE = 6 * TPS;

export const mk = () =>
  createSkirmish(
    defs,
    42,
    [
      { id: 1, name: 'Idle', theme: 'wind', x: 70, y: 150 },
      { id: 2, name: 'AI', theme: 'rain', x: 150, y: 90 },
    ],
    geysers,
  );

/** Whether the AI's Priest, put down at (x, y), has a way to his Temple within a minute. */
export function fetched(world: World, x: number, y: number): boolean {
  const priest = world.priestOf(2)!;
  const temple = world.templeOf(2)!;
  priest.x = x;
  priest.y = y;
  const home = () =>
    world.findPath(
      2,
      priest.x,
      priest.y,
      ([cx, cy]) => Math.max(Math.abs(cx - temple.x), Math.abs(cy - temple.y)) <= temple.fx,
    );
  assert.ok(!home());
  const memory = createAiMemory();

  for (let i = 0; i < 60 * TPS && !home(); i++) {
    world.step(i % MOVE === 0 ? aiMove(world.view(), { player: 2 }, memory) : []);
  }

  return home() !== null;
}

/** A move of a side with nothing chosen yet and no enemy about. */
export const plainMove = (me: number, budget: number): Move => ({
  me,
  budget,
  planned: new Set(),
  kept: new Set(),
  altarGround: new Set(),
  laid: new Set(),
  commands: [],
  threat: new Int32Array(W * H),
  seen: () => true,
  weight: 0,
  ritual: false,
  params: DIFFICULTY.emperor,
  guns: [],
  actions: 0,
  energized: false,
  usedHands: new Set(),
});
