import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadDefs, TPS } from '@netstorm/sim';
import type { AiReply, AiRequest } from '../src/match/ai-worker.js';
import { slimMaps, slimMissions } from '../src/game/game-data.js';
import { DEFAULT_OPTIONS } from '../src/game/options.js';
import { createMatchWorld, ENEMY } from '../src/game/setup.js';

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../data/${name}.json`, import.meta.url), 'utf8'));
const maps = slimMaps(read('maps'));
const missions = slimMissions(read('missions'), maps);

/** The worker's end of the wire, to hand it a request and take its answer. */
const replies: AiReply[] = [];
let ask: (event: { data: AiRequest }) => void = () => assert.fail('the worker does not listen');
Object.assign(globalThis, {
  self: {
    addEventListener: (_type: string, listener: typeof ask) => {
      ask = listener;
    },
    postMessage: (reply: AiReply) => replies.push(reply),
  },
});
await import('../src/match/ai-worker.js');

const DUE = 40;
const request = (world: unknown): { data: AiRequest } => ({
  data: { due: DUE, world, options: { player: ENEMY, original: true, between: 3 }, seed: 1 },
});

test('a computer in debt still makes its move', () => {
  const world = createMatchWorld(loadDefs(read('units')), maps, missions, {
    ...DEFAULT_OPTIONS,
    mode: 'mission',
    mission: 'savetheisland',
  });
  world.players.get(ENEMY)!.storm = -200; // an Upgrade paid for twice
  ask(request(structuredClone(world.handoff())));
  const { due, player, wakeAt } = replies.pop()!;
  assert.deepEqual([due, player], [DUE, ENEMY]);
  assert.notEqual(wakeAt, DUE + TPS); // the move's own hour, not that of one that failed
});

test('a move that fails is passed, for the battle waits for every move it asked for', (t) => {
  const told = t.mock.method(console, 'error', () => {});
  ask(request({}));
  assert.deepEqual(replies.pop(), {
    due: DUE,
    player: ENEMY,
    commands: [],
    wakeAt: DUE + TPS,
    lines: [],
    ms: 0,
  });
  assert.equal(told.mock.callCount(), 1);
});
