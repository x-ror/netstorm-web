import {
  createMission,
  createSkirmish,
  DRAW,
  generateMap,
  H,
  AI_ALIGNMENTS,
  HANDOUTS,
  MULTIPLAYER_TECH,
  aiAlignment,
  alliesOf,
  battleSides,
  contenders,
  type Contender,
  type Difficulty,
  type GameType,
  W,
  type DefTable,
  type MissionPlayer,
  type Side,
  type World,
} from '@netstorm/sim';
import type { Seat, Settings } from '@netstorm/net';
import type { Maps, Mission } from './game-data.js';
import { grantedBy } from '../input/hotkeys.js';
import {
  normalizeOptions,
  opponentOf,
  PLAYABLE_THEMES,
  type MatchOptions,
  type PlayableTheme,
} from './options.js';
import { COLOUR_NAMES, colourOf } from '../render/owner-colours.js';
import { loadProfile, type Profile } from './profile.js';
import { lessonsOf, PLENTY_OF_BRIDGE } from './tutorial.js';
import { m } from '../paraglide/messages.js';

export const ME = 1;
export const ENEMY = 2;
// Where the bases stand when there is no map to play on: rectangles at fixed spots (invented).
const HOMES = {
  [ME]: { x: 70, y: 150 },
  [ENEMY]: { x: 150, y: 90 },
} as const;
// A lone geyser midway between the bases for maps without geysers.
const FALLBACK_X = 110;
const FALLBACK_Y = 120;
/** Half-size of the rectangular home islands made by createSkirmish, plus a gap of open sky. */
const HOME_REACH_X = 13;
const HOME_REACH_Y = 11;
const MAP_EDGE = 2;
/** Alignments the lowest ranks draw from: those past the sixteen there are all fall to the Sun. */
const DRAWS: Partial<Record<Difficulty, number>> = { knight: 150, baron: 25 };
// biome-ignore lint/style/noMagicNumbers: Knuth's multiplicative hash and a salt
const [HASH, SIDE_SALT] = [2654435761, 0x9e37];

function inside([x, y]: [number, number]): boolean {
  return x >= MAP_EDGE && y >= MAP_EDGE && x < W - MAP_EDGE && y < H - MAP_EDGE;
}

/**
 * The draw of a computer side's alignment, from the seed: one of 150 for a Knight, of 25 for a
 * Baron, of 16 for the others (FUN_00405d00), so the lowest are likely to know the Sun alone.
 */
function alignmentDraw(seed: number, side: number, difficulty: Difficulty): number {
  const draws = DRAWS[difficulty] ?? AI_ALIGNMENTS.length;
  return 1 + ((Math.imul(seed ^ (side * SIDE_SALT), HASH) >>> 0) % draws);
}

/** A side of a battle on a made-up map. */
interface Fighter extends MissionPlayer {
  id: number;
  theme: PlayableTheme;
}

/** A side as the menu shows it before the battle. */
export interface Entrant extends Side {
  name: string;
  theme: PlayableTheme;
}

/**
 * Who fights in a skirmish. The Fury chosen for the opponent is the first enemy's; the others take
 * the three in turn, the enemies before the allies (invented). A lone opponent is just that; of
 * several each goes by the colour he has on the map.
 */
export function lineUp(options: Pick<MatchOptions, 'sides' | 'teams' | 'theme' | 'enemyTheme'>) {
  const sides = battleSides(options.sides, options.teams);
  const others = sides.filter(({ id }) => id !== ME).sort((a, b) => b.team - a.team || a.id - b.id);
  const first = PLAYABLE_THEMES.indexOf(options.enemyTheme);
  return sides.map(({ id, team }): Entrant => {
    if (id === ME) {
      return { id, team, name: m.player_you(), theme: options.theme };
    }

    const turn = others.findIndex((side) => side.id === id);
    return {
      id,
      team,
      name: sides.length > 2 ? COLOUR_NAMES[colourOf(id)]() : m.player_opponent(),
      theme: PLAYABLE_THEMES[(first + turn) % PLAYABLE_THEMES.length]!,
    };
  });
}

/**
 * Who fights in a battle over the network: the people in their seats, and the computers opposite
 * them. The computers follow the three Furies in turn (invented) and have no names (`sideName`).
 */
export function netLineUp(
  seats: readonly Pick<Seat, 'id' | 'name' | 'theme'>[],
  type: GameType,
): (Entrant & Contender)[] {
  const people = new Map(seats.map((seat) => [seat.id, seat]));
  let turn = 0;
  return contenders([...people.keys()], type).map((side) => {
    const { name = '', theme = PLAYABLE_THEMES[turn++ % PLAYABLE_THEMES.length]! } =
      people.get(side.id) ?? {};
    return { ...side, name, theme };
  });
}

/** What the rank chosen gives a computer of a battle on a made-up map. It knows what a multiplayer
 * battle starts with and one of the original's alignments. */
function computerSide(options: MatchOptions, id: number) {
  const { storm, income, advantage } = HANDOUTS[options.difficulty];
  const { tech } = aiAlignment(alignmentDraw(options.seed, id, options.difficulty));
  return {
    storm: options.storm + storm,
    income,
    advantage,
    tech: [...MULTIPLAYER_TECH, ...tech],
    altarLevel: 1,
    ai: true,
  };
}

const battleOf = (options: MatchOptions) => ({
  bridges: options.bridges,
  slots: options.slots,
  unitRate: options.unitRate,
  killReward: options.killReward,
  geyserStock: options.geyserStock,
});

/** A battle on a map made up from its seed as a multiplayer battle's is, with its geysers. */
function fight(defs: DefTable, options: MatchOptions, sides: readonly Fighter[]): World {
  const { mapSize: size, mapDensity: density, mapMode: mode } = options;
  const made = generateMap(options.seed, { size, density, mode, sides });
  return createMission(defs, options.seed, made, (id) => sides.find((side) => side.id === id)!, {
    ...battleOf(options),
    generatorRange: options.generatorRange,
    multiplayer: {
      spells: options.spells,
      placement: options.geyserPlacement,
      interval: options.geyserInterval,
      respawn: options.geyserRespawn,
      start: options.startGeysers,
      injections: options.injections,
      injection: options.injection,
      sending: options.sending === 'yes',
      alliances: options.alliances === 'yes',
      breakable: options.breakable === 'yes',
    },
  });
}

/**
 * The world of a battle between people. Each of them builds it for himself, so it has to come out
 * the same for all: nothing in it is the player's own, not even the words of his language.
 */
export function createNetWorld(defs: DefTable, seats: readonly Seat[], settings: Settings): World {
  const options = normalizeOptions(settings, []);
  const entrants = netLineUp(seats, options.gameType);
  const sides = entrants.map(({ id, name, theme, computer }): Fighter => {
    const seat = seats.find((taken) => taken.id === id);
    const known = (seat?.known ?? []).filter((unit) => defs.has(unit));
    return {
      id,
      name,
      theme,
      ...(computer
        ? computerSide(options, id)
        : {
            storm: options.storm,
            tech: [...new Set([...MULTIPLAYER_TECH, ...known])],
            altarLevel: seat!.altarLevel,
            ai: false,
          }),
      allies: alliesOf(entrants, id),
    };
  });
  return fight(defs, options, sides);
}

export function createMatchWorld(
  defs: DefTable,
  maps: Maps,
  missions: Mission[],
  options: MatchOptions,
  profile: Pick<Profile, 'known' | 'altarLevel'> = loadProfile(),
): World {
  const mission =
    options.mode === 'mission' ? missions.find((entry) => entry.id === options.mission) : undefined;
  // The Easy and Hard files play on the map of the Normal one (`loadFort`).
  const map = options.mode === 'mission' ? maps[mission?.map ?? options.mission] : undefined;
  const tutorial = mission?.tutorial;
  const enemy = mission?.enemy || m.player_opponent();
  // Who the computer plays: every side but the player's, and his too when the computer plays both.
  const opponent = opponentOf(options);
  const computer = (id: number) =>
    !tutorial && (opponent === 'watch' || (opponent === 'ai' && id !== ME));
  // The options of the skirmish screen are a skirmish's alone: the campaign is always played with
  // what the original's options are by default, and with the Storm Power of the mission's file.
  const battle =
    options.mode === 'mission'
      ? {
          anyCapture: mission?.anyCapture ?? false,
          moreGeysers: mission?.moreGeysers ?? false,
          // The first tutorial has no geyser until the player has practised laying bridge.
          ...(tutorial?.number === 1 ? { geysersAfter: PLENTY_OF_BRIDGE } : {}),
          tutorial: tutorial !== undefined,
        }
      : battleOf(options);
  const storm = mission ? mission.storm : options.storm;

  // A mission is played on its map as the original stores it: the islands, bridges and units of
  // every side. A side with a Temple on the map follows that Temple's Fury.
  if (options.mode === 'mission' && map?.islands.length) {
    // `aiNoTemple`: the enemy has lost his Temple before the tutorial begins.
    const units = tutorial?.noTemple
      ? map.units.filter(([type, owner]) => owner === ME || defs.get(type)?.cls !== 'Energy')
      : map.units;
    return createMission(
      defs,
      options.seed,
      { ...map, units },
      (id) => {
        const side = mission?.sides[id] ?? {};
        return id === ME
          ? {
              ...side,
              // What a tutorial is to teach he has from the start, out of sight until its step.
              // So he does what the pages of its script give him.
              ...(side.tech
                ? {
                    tech: [
                      ...side.tech,
                      ...(tutorial ? lessonsOf(tutorial.number) : []),
                      ...grantedBy(mission),
                    ],
                  }
                : {}),
              name: m.player_you(),
              theme: options.theme,
              storm,
              ai: computer(id),
            }
          : {
              ...side,
              name: side.name || enemy,
              theme: options.enemyTheme,
              storm: side.storm ?? 0,
              ai: computer(id) && !side.off,
            };
      },
      battle,
    );
  }

  // A skirmish is fought on a map made up from its seed, as a multiplayer battle.
  if (options.mode === 'skirmish') {
    // The player knows what a multiplayer battle starts with and what the Furies have granted him
    // in the battles before; an opponent who stands idle, the start alone.
    const entrants = lineUp(options);
    const { known, altarLevel } = profile;
    const sides = entrants.map(({ id, name, theme }): Fighter => {
      const side = computer(id)
        ? computerSide(options, id)
        : {
            storm: options.storm,
            tech: [...MULTIPLAYER_TECH, ...(id === ME ? known : [])],
            altarLevel: id === ME ? altarLevel : 1,
            ai: false,
          };
      return { id, name, theme, ...side, allies: alliesOf(entrants, id) };
    });
    return fight(defs, options, sides);
  }

  // A mission without a map: both bases are rectangles at fixed spots, each with the Fury the
  // menu gave it, among the map's geysers.
  const geysers = (map?.geysers ?? [])
    .filter(inside)
    .filter(([x, y]) =>
      Object.values(HOMES).every(
        (home) => Math.abs(x - home.x) > HOME_REACH_X || Math.abs(y - home.y) > HOME_REACH_Y,
      ),
    );
  return createSkirmish(
    defs,
    options.seed,
    [
      { id: ME, name: m.player_you(), theme: options.theme, ...HOMES[ME], storm },
      { id: ENEMY, name: enemy, theme: options.enemyTheme, ...HOMES[ENEMY], storm },
    ],
    geysers.length ? geysers : [[FALLBACK_X, FALLBACK_Y]],
    battle,
  );
}

/** How a skirmish stands for the player `me`: won, lost, a draw or still on, as it is while others
 * fight after his Priest is dead. A mission has no verdict of its own: the pages its events bring up
 * decide what comes next. */
export function outcome(
  world: {
    winner: number | null;
    hostile: (a: number, b: number) => boolean;
  },
  me: number,
): 'won' | 'lost' | 'draw' | null {
  if (world.winner === null) {
    return null;
  }

  if (world.winner === DRAW) {
    return 'draw';
  }

  // Allies win together.
  return world.hostile(world.winner, me) ? 'lost' : 'won';
}
