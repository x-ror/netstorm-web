/**
 * Ten minutes of battle between two computer sides, with a hash of the state every five seconds.
 * golden-replay.ts plays it in Node; engines.mjs plays it in each browser too, moves and all.
 */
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
  playReplay,
  ReplayRecorder,
  TPS,
} from '../packages/sim/src/index.js';

export { playReplay };

const SEED = 7;
const STORM = 2000;
// Enough of a rank to use most of the rules, and quick to think.
const LEVEL = 'duke';
const TICKS = 10 * 60 * TPS;
const SIDES = [
  { id: 1, theme: 'wind' },
  { id: 2, theme: 'rain' },
] as const;

/** Play the battle from the units of the game (`data/units.json`) and return its record. */
export function goldenBattle(units: Parameters<typeof loadDefs>[0]) {
  const defs = loadDefs(units);
  const { storm, income, advantage } = HANDOUTS[LEVEL];
  const world = createMission(
    defs,
    SEED,
    generateMap(SEED, { sides: [...SIDES] }),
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

  return recorder.export();
}
