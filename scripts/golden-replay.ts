/**
 * Ten minutes of battle between two computer sides, played here in Node and printed as a record
 * with a hash of the state every five seconds. The browser test plays the record back in the built
 * client, so a rule that counts otherwise there fails with the tick where it first did.
 */
import { readFileSync } from 'node:fs';
import {
  AI_ALIGNMENTS,
  MULTIPLAYER_TECH,
  aiMove,
  createAiMemory,
  createMission,
  DIFFICULTY,
  generateMap,
  HANDOUTS,
  loadDefs,
  ReplayRecorder,
  TPS,
} from '../packages/sim/src/index.js';

const SEED = 7;
const STORM = 2000;
// Enough of a rank to use most of the rules, and quick to think.
const LEVEL = 'duke';
const TICKS = 10 * 60 * TPS;
const SIDES = [
  { id: 1, theme: 'wind' },
  { id: 2, theme: 'rain' },
] as const;

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../data/units.json', import.meta.url), 'utf8')),
);
const { storm, income, advantage } = HANDOUTS[LEVEL];
const world = createMission(
  defs,
  SEED,
  generateMap(SEED, { islands: 4, sides: [...SIDES] }),
  (id) => ({
    name: `S${id}`,
    theme: SIDES[id - 1]!.theme,
    storm: STORM + storm,
    income,
    advantage,
    tech: [...MULTIPLAYER_TECH, ...AI_ALIGNMENTS[id]!.tech],
    ai: true,
  }),
  { multiplayer: {} },
);
const memories = new Map(SIDES.map(({ id }) => [id, createAiMemory(SEED + id)]));
const interval = Math.round(DIFFICULTY[LEVEL].moveSeconds * TPS);
const recorder = new ReplayRecorder(world);

while (world.tick < TICKS && world.winner === null) {
  recorder.step(
    SIDES.filter(({ id }) => (world.tick - id) % interval === 0).flatMap(({ id }) =>
      aiMove(world.view(), { player: id, difficulty: LEVEL }, memories.get(id)!),
    ),
  );
  recorder.drainEvents();
}

process.stdout.write(JSON.stringify(recorder.export()));
