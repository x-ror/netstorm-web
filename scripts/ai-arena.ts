/**
 * Headless matches of the computer against itself or an idle side, on maps made from seeds, with a
 * line a minute on how each side fares: the yardstick for any change to the AI.
 *
 *   npm run ai:arena                               # emperor vs emperor, seeds 1 2 3, 20 minutes
 *   SEEDS=7 IDLE=1 MINUTES=30 npm run ai:arena     # an emperor against a side that does nothing
 *   LEVELS=knight,prince npm run ai:arena              # side 1 a knight, side 2 a prince
 *   SPELLS=obelisks npm run ai:arena                   # with the Spells option of the menu
 *   PLACEMENT=none INJECTIONS=60 npm run ai:arena      # Geyser Placement, Resource Injections (s)
 *   SIZE=3 DENSITY=low npm run ai:arena                # Map Size (3 to 6) and Map Density
 *   MAP=duel npm run ai:arena                          # Map Mode: single, duel or divide
 *   SIDES=6 TEAMS=teams npm run ai:arena               # 2 to 8 sides: free, teams or hunted
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AI_ALIGNMENTS,
  alliesOf,
  battleSides,
  MULTIPLAYER_TECH,
  aiAlignment,
  aiMove,
  createAiMemory,
  createMission,
  DIFFICULTY,
  GEYSER_PLACEMENTS,
  INJECTION_VALUES,
  HANDOUTS,
  generateMap,
  loadDefs,
  piecesIn,
  MAP_DENSITIES,
  MAP_MODES,
  MAP_SIZES,
  SPELL_OPTIONS,
  TEAM_MODES,
  TPS,
  type Command,
  type Difficulty,
} from '../packages/sim/src/index.js';
import { atAltar } from '../packages/sim/src/rules/ritual.js';

const THEMES = ['wind', 'rain', 'thunder'] as const;
const STORM = 2000;
const MINUTE = 60 * TPS;
const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../data/units.json', import.meta.url), 'utf8')),
);
const seeds = (process.env.SEEDS ?? '1,2,3').split(',').map(Number);
const minutes = Number(process.env.MINUTES ?? 20);
const levels = (process.env.LEVELS ?? 'emperor,emperor').split(',') as Difficulty[];
const idle = process.env.IDLE === '1';
const size = MAP_SIZES.find((s) => s === Number(process.env.SIZE));
const density = MAP_DENSITIES.find((d) => d === process.env.DENSITY);
const mapMode = MAP_MODES.find((id) => id === process.env.MAP);
const mode = TEAM_MODES.find((t) => t === process.env.TEAMS) ?? 'free';
const places = battleSides(Number(process.env.SIDES ?? 2), mode);
const SIDES = places.map(({ id }) => id);
const themeOf = (id: number) => THEMES[SIDES.indexOf(id) % THEMES.length]!;
const placement = GEYSER_PLACEMENTS.find((p) => p === process.env.PLACEMENT);
const injections = Number(process.env.INJECTIONS ?? 0);
const injection = Number(process.env.INJECTION ?? INJECTION_VALUES[0]);
const spells = SPELL_OPTIONS.find((s) => s === process.env.SPELLS) ?? 'none';

// Several seeds run as one process each, on their own cores; each prints its match whole.
if (seeds.length > 1) {
  const runs = seeds.map(
    (seed) =>
      new Promise<string>((resolve) => {
        execFile(
          process.execPath,
          ['--import', 'tsx', fileURLToPath(import.meta.url)],
          {
            env: { ...process.env, SEEDS: String(seed) },
            maxBuffer: 1 << 24, // 16 MiB of output
          },
          (error, stdout, stderr) => resolve(stdout + stderr + (error ? `\n${error.message}` : '')),
        );
      }),
  );

  for (const run of runs) {
    process.stdout.write(await run);
  }

  process.exit(0);
}

/** What the rank of a side gives it. */
const handout = (side: number) => HANDOUTS[levels[side - 1] ?? levels[0]!];

for (const seed of seeds) {
  const map = generateMap(seed, {
    size,
    density,
    mode: mapMode,
    sides: SIDES.map((id) => ({ id, theme: themeOf(id) })),
  });
  // A skirmish as the menu makes one: a multiplayer battle's geysers and start, each computer
  // side knowing the start and one of the original's alignments.
  const world = createMission(
    defs,
    seed,
    map,
    (id) => ({
      name: `S${id}`,
      theme: themeOf(id),
      allies: alliesOf(places, id),
      storm: STORM + handout(id).storm,
      income: handout(id).income,
      advantage: handout(id).advantage,
      tech: [
        ...MULTIPLAYER_TECH,
        ...aiAlignment(1 + ((seed * 7 + id * 3) % AI_ALIGNMENTS.length)).tech,
      ],
      ai: !(idle && id !== 1),
    }),
    { multiplayer: { spells, placement, injections, injection } },
  );
  const memories = new Map(SIDES.map((p) => [p, createAiMemory(seed + p)]));
  const stats = Object.fromEntries(
    SIDES.map((p) => [
      p,
      {
        moves: 0,
        laid: 0,
        /** Moves with a full hand and no piece laid. */
        stuck: 0,
        rejected: 0,
        lost: 0,
        spent: 0,
        /** Ticks a captive lay chained on this side's Altar, and of them the ticks its own Priest
         * stood away from it, which pause the ritual. */
        ritual: 0,
        away: 0,
        built: {} as Record<string, number>,
        /** Spells cast, and the enemy's units that fell the moment they went off. */
        cast: {} as Record<string, number>,
        struck: 0,
      },
    ]),
  );
  const spent: Record<number, number> = Object.fromEntries(SIDES.map((p) => [p, 0]));
  const lastStorm: Record<number, number> = Object.fromEntries(SIDES.map((p) => [p, STORM]));
  /** Milliseconds of the moves and the steps, for what the match costs a browser. */
  const took = { move: 0, longest: 0, step: 0 };
  console.log(`=== seed ${seed}: ${idle ? `${levels[0]} vs idle` : levels.join(' vs ')} ===`);

  for (let t = 0; t < minutes * MINUTE && world.winner === null; t++) {
    const commands: Command[] = [];

    for (const p of SIDES) {
      const level = levels[p - 1] ?? levels[0]!;
      const interval = Math.round(DIFFICULTY[level].moveSeconds * TPS);

      if ((idle && p !== 1) || (world.tick - p) % interval !== 0) {
        continue;
      }

      const player = world.players.get(p)!;
      const full = piecesIn(player.hand) >= world.bridgeSlots;
      const from = performance.now();
      const mine = aiMove(world.view(), { player: p, difficulty: level }, memories.get(p)!);
      const ms = performance.now() - from;
      took.move += ms;
      took.longest = Math.max(took.longest, ms);
      const s = stats[p]!;
      s.moves++;
      const drops = mine.filter((c) => c.t === 'dropPiece').length;
      s.laid += drops;
      s.stuck += full && drops === 0 ? 1 : 0;

      for (const c of mine.filter((command) => command.t === 'build')) {
        s.built[c.type] = (s.built[c.type] ?? 0) + 1;
        spent[p]! += defs.get(c.type)?.cost ?? 0;
      }

      commands.push(...mine);
    }

    const began = performance.now();
    world.step(commands);
    took.step += performance.now() - began;

    const events = world.drainEvents();

    for (const event of events) {
      if (event.what === 'cast') {
        const s = stats[event.who]!;
        s.cast[event.data.spell] = (s.cast[event.data.spell] ?? 0) + 1;
        s.struck += events.filter((e) => e.what === 'destroyed' && e.who !== event.who).length;
      }

      if (event.what === 'rejected') {
        stats[event.who]!.rejected++;
      } else if ((event.what === 'destroyed' || event.what === 'dissolved') && event.who in stats) {
        stats[event.who]!.lost++;
      }
    }

    for (const p of SIDES) {
      const sacrificer = world.priestOf(p);
      const altar = SIDES.map((id) => world.priestOf(id))
        .map((priest) =>
          priest?.state === 'chained' && priest.chainedAt !== null
            ? world.entities.get(priest.chainedAt)
            : undefined,
        )
        .find((held) => held?.kind === 'building' && held.owner === p);

      if (altar?.kind === 'building' && sacrificer) {
        stats[p]!.ritual++;
        stats[p]!.away += atAltar(sacrificer.x, sacrificer.y, altar) ? 0 : 1;
      }
    }

    if (world.tick % MINUTE === 0) {
      const row = SIDES.map((p) => {
        const player = world.players.get(p)!;
        const buildings = world.buildingsOf(p);
        const guns = buildings.filter((b) => world.def(b.type).dps > 0).length;
        const entities = [...world.entities.values()];
        const geysers = entities.filter(
          (e) => e.kind === 'geyser' && e.stock > 0 && world.owner[world.at(e.x, e.y)] === p,
        ).length;
        const transports = entities.filter((e) => e.kind === 'transport' && e.owner === p).length;
        const priest = world.priestOf(p);
        const income = player.storm - lastStorm[p]! + spent[p]!;
        lastStorm[p] = player.storm;
        stats[p]!.spent += spent[p]!;
        const line =
          `S${p} storm ${player.storm} +${income}/min geysers ${geysers} transports `
          + `${transports} guns ${guns} buildings ${buildings.length} priest `
          + `${priest?.state ?? '-'}/${priest?.hp ?? '-'} hand ${player.hand
            .map((h) => h?.piece ?? '-')
            .join(' ')}`;
        spent[p] = 0;
        return line;
      });
      console.log(`${world.tick / MINUTE}m  ${row.join('  |  ')}`);
    }
  }

  if (world.winner !== null) {
    console.log(`WINNER side ${world.winner} at ${(world.tick / MINUTE).toFixed(1)} min`);
  }

  const moves = SIDES.reduce((sum, p) => sum + stats[p]!.moves, 0);
  console.log(
    `ms: a move ${(took.move / Math.max(1, moves)).toFixed(1)}, the longest `
      + `${took.longest.toFixed(1)}, a step ${(took.step / world.tick).toFixed(2)}`,
  );
  console.log(JSON.stringify(stats));
}
