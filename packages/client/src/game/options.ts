import {
  BRIDGE_SETS,
  BRIDGE_SLOTS,
  DEFAULT_KILL_REWARD,
  DEFAULT_MAP_DENSITY,
  DEFAULT_MAP_SIZE,
  DEFAULT_UNIT_RATE,
  DIFFICULTIES,
  DIFFICULTY,
  GAME_TYPES,
  GENERATOR_RANGES,
  GEYSER_INTERVALS,
  GEYSER_PLACEMENTS,
  GEYSER_RESPAWNS,
  GEYSER_STOCK,
  GEYSER_STOCKS,
  HANDOUTS,
  INJECTION_INTERVALS,
  INJECTION_VALUES,
  HAND_SIZE,
  SIDE_COUNTS,
  SPELL_OPTIONS,
  STARTING_GEYSERS,
  TEAM_MODES,
  KILL_REWARDS,
  MAP_DENSITIES,
  MAP_MODES,
  MAP_SIZES,
  UNIT_RATES,
  type BridgeSet,
  type Difficulty,
  type GameType,
  type GeyserPlacement,
  type MapDensity,
  type MapMode,
  type SpellOption,
  type TeamMode,
  type Theme,
} from '@netstorm/sim';
import type { Settings } from '@netstorm/net';
import type { Mission } from './game-data.js';
import { m } from '../paraglide/messages.js';

/** The options of a skirmish, what the start screen sets and the match reads; no DOM here. */

export type PlayableTheme = Exclude<Theme, 'sun'>;
/** The three files of a chapter of the campaign: Easy, Normal and Hard. */
export const CAMPAIGN_LEVELS = ['easy', 'normal', 'hard'] as const;
export type CampaignLevel = (typeof CAMPAIGN_LEVELS)[number];
/** Who plays the other side: the computer, nobody, or the computer on both sides to watch. */
export type Opponent = 'ai' | 'idle' | 'watch';

export interface MatchOptions {
  /** A mission played as its file sets it up, or a skirmish on its map between the Furies chosen. */
  mode: 'mission' | 'skirmish';
  theme: PlayableTheme;
  enemyTheme: PlayableTheme;
  /** The mission played, or the one whose map's geysers a skirmish is fought among. */
  mission: string;
  /** "Starting Cash" of a skirmish; a mission gives the Storm Power of its file. */
  storm: number;
  seed: number;
  /** Whether the opponent is played by the computer or stands idle. */
  opponent: Opponent;
  /** The sides of a skirmish, the player's among them, and how they stand to each other. */
  sides: number;
  teams: TeamMode;
  /** How the people of a battle over the network stand to each other, or all to the computers. */
  gameType: GameType;
  /** "AI Difficulty" of a skirmish; the campaign's missions set their own computers up. */
  difficulty: Difficulty;
  /** "Map Size" and "Map Density" of a skirmish: how far apart the homes are, and how much of the
   * sky between them is ground. */
  mapSize: number;
  mapDensity: MapDensity;
  /** "Map Mode" of a skirmish: where the homes and the islands between them are. */
  mapMode: MapMode;
  /** "Starting Geysers": what the count of a skirmish's geysers at the start is multiplied by. */
  startGeysers: number;
  /** "Geyser Placement", "Geyser Interval" (seconds) and "Geyser Respawn" of a skirmish. */
  geyserPlacement: GeyserPlacement;
  geyserInterval: number;
  geyserRespawn: number;
  /** "Resource Injections" (seconds, 0 for none) and "Injection Value" of a skirmish. */
  injections: number;
  injection: number;
  /** "Allow Sending Money" of a skirmish: Storm Power from one side to another. */
  sending: Allowed;
  /** "Alliances" and "Alliances Breakable" of a battle over the network: whether its people may
   * make them, and break them again. */
  alliances: Allowed;
  breakable: Allowed;
  /** "Generator Range" of a skirmish: cells a Temple's or Generator's Energy reaches. */
  generatorRange: number;
  /** The difficulty of the campaign: which of each chapter's three files is played. */
  campaignLevel: CampaignLevel;
  /** "Spells" of a skirmish: no Obelisks, Obelisks over the map, or every Spell by prayer. */
  spells: SpellOption;
  /** The "Bridges" battle option: which set of pieces the Temples hand out. */
  bridges: BridgeSet;
  /** The "Bridge Slots" battle option: pieces the Production Window holds. */
  slots: number;
  /** "Unit Rate": seconds before the same unit can be laid again. */
  unitRate: number;
  /** "Kill Reward": per cent of a destroyed enemy unit's cost. */
  killReward: number;
  /** "Money per Geyser": Storm Power a geyser holds. */
  geyserStock: number;
  /** The language of the interface and the missions' texts: Ukrainian, or the original's English. */
  lang: 'uk' | 'en';
}

/** The values of an option that allows something. */
export const ALLOWED = ['yes', 'no'] as const;
export type Allowed = (typeof ALLOWED)[number];

export const PLAYABLE_THEMES: readonly PlayableTheme[] = ['wind', 'rain', 'thunder'];
export const FURY_LABELS: Record<PlayableTheme, () => string> = {
  wind: m.fury_wind,
  rain: m.fury_rain,
  thunder: m.fury_thunder,
};
export const OPPONENTS: readonly Opponent[] = ['ai', 'idle', 'watch'];

/** Who plays the other sides in the match: chosen on the skirmish screen, while a mission is
 * always the player against the computer. */
export function opponentOf(options: Pick<MatchOptions, 'mode' | 'opponent'>): Opponent {
  return options.mode === 'mission' ? 'ai' : options.opponent;
}
export const TEAM_LABELS: Record<GameType, () => string> = {
  free: m.menu_teams_free,
  teams: m.menu_teams_two,
  hunted: m.menu_teams_hunted,
  vsai: m.menu_teams_vsai,
  compass: m.menu_teams_compass,
};
/** Small, Medium, Large, Extra Large. */
export const MAP_MODE_LABELS: Record<MapMode, () => string> = {
  archipelago: m.menu_mode_archipelago,
  single: m.menu_mode_single,
  duel: m.menu_mode_duel,
  divide: m.menu_mode_divide,
};
/** What each of them is, said under the options. */
export const MAP_MODE_NOTES: Record<MapMode, () => string> = {
  archipelago: m.menu_mode_archipelago_note,
  single: m.menu_mode_single_note,
  duel: m.menu_mode_duel_note,
  divide: m.menu_mode_divide_note,
};
export const MAP_SIZE_LABELS: (() => string)[] = [
  m.menu_size_small,
  m.menu_size_medium,
  m.menu_size_large,
  m.menu_size_extra_large,
];
export const MAP_DENSITY_LABELS: Record<MapDensity, () => string> = {
  low: m.menu_density_low,
  medium: m.menu_density_medium,
  high: m.menu_density_high,
  extreme: m.menu_density_extreme,
  random: m.menu_density_random,
};
export const BRIDGE_LABELS: Record<BridgeSet, () => string> = {
  standard: m.bridges_standard,
  traditional: m.bridges_traditional,
  simplified: m.bridges_simplified,
  crazy: m.bridges_crazy,
};
export const DIFFICULTY_LABELS: Record<Difficulty, () => string> = {
  knight: m.rank_knight,
  baron: m.rank_baron,
  countess: m.rank_countess,
  duke: m.rank_duke,
  prince: m.rank_prince,
  queen: m.rank_queen,
  king: m.rank_king,
  emperor: m.rank_emperor,
  immortal: m.rank_immortal,
};
export const CAMPAIGN_LEVEL_LABELS: Record<CampaignLevel, () => string> = {
  easy: m.menu_easy,
  normal: m.menu_normal,
  hard: m.menu_hard,
};
/** What a player should know of a rank before the battle. */
export function rankNote(rank: Difficulty): string {
  const { captures, sacrifices } = DIFFICULTY[rank];
  let priest = m.rank_leaves_priest();

  if (captures) {
    priest = sacrifices ? m.rank_sacrifices_priest() : m.rank_holds_priest();
  }

  return HANDOUTS[rank].advantage.gain > 1 ? `${priest} ${m.rank_richer()}` : priest;
}
/** The ranks that stand for the three levels there were before: what a browser remembers. */
const FORMER_LEVELS: Record<string, Difficulty> = {
  easy: 'knight',
  normal: 'countess',
  hard: 'prince',
};
export const UNIT_RATE_LABELS: (() => string)[] = [
  m.menu_rate_slow,
  m.menu_rate_medium,
  m.menu_rate_fast,
  m.menu_rate_very_fast,
];
export const STARTING_GEYSER_LABELS: (() => string)[] = [
  m.menu_none,
  m.menu_geysers_fewer,
  m.menu_normal,
  m.menu_geysers_extra,
  m.menu_geysers_insane,
];
/** Short, Normal, Long, Very Long, Extreme. */
export const GENERATOR_RANGE_LABELS: (() => string)[] = [
  m.menu_range_short,
  m.menu_range_normal,
  m.menu_range_long,
  m.menu_range_very_long,
  m.menu_range_extreme,
];
export const SPELL_LABELS: Record<SpellOption, () => string> = {
  none: m.menu_none,
  obelisks: m.menu_spells_obelisks,
  prayer: m.menu_spells_prayer,
};
export const GEYSER_PLACEMENT_LABELS: Record<GeyserPlacement, () => string> = {
  none: m.menu_none,
  traditional: m.menu_placement_traditional,
  balanced: m.menu_placement_balanced,
  synced: m.menu_placement_synced,
  timed: m.menu_placement_timed,
};
export const MAX_STORM = 100_000;
export const MAX_SEED = 0x7fffffff;
const DEFAULT_SEED = 42;
/** "Starting Cash" as the original's options have it at first: 5800, 6400 or 7000. */
const DEFAULT_STORM = 6400;
const STORAGE_KEY = 'netstorm.menu';

export const DEFAULT_OPTIONS: MatchOptions = {
  mode: 'mission',
  theme: 'wind',
  enemyTheme: 'rain',
  mission: 'thewarbegins',
  storm: DEFAULT_STORM,
  seed: DEFAULT_SEED,
  opponent: 'ai',
  sides: 2,
  teams: 'free',
  gameType: 'free',
  difficulty: 'knight',
  mapSize: DEFAULT_MAP_SIZE,
  mapDensity: DEFAULT_MAP_DENSITY,
  mapMode: 'archipelago',
  startGeysers: 1,
  geyserPlacement: 'balanced',
  geyserInterval: 60,
  geyserRespawn: 1,
  injections: 0,
  injection: INJECTION_VALUES[0],
  sending: 'yes',
  alliances: 'yes',
  breakable: 'no',
  spells: 'none',
  campaignLevel: 'normal',
  generatorRange: 30,
  bridges: 'standard',
  slots: HAND_SIZE,
  unitRate: DEFAULT_UNIT_RATE,
  killReward: DEFAULT_KILL_REWARD,
  geyserStock: GEYSER_STOCK,
  lang: 'uk',
};

/** Options made whole and valid: whatever is missing or not one of an option's values falls back
 * to the default, and a mission the game does not have to the first one it has. */
export function normalizeOptions(
  raw: Partial<Record<keyof MatchOptions, unknown>>,
  missions: readonly Mission[],
): MatchOptions {
  const d = DEFAULT_OPTIONS;
  const mission = missions.some((entry) => entry.id === raw.mission)
    ? String(raw.mission)
    : d.mission;
  return {
    mode: raw.mode === 'skirmish' ? 'skirmish' : 'mission',
    theme: isTheme(raw.theme) ? raw.theme : d.theme,
    enemyTheme: isTheme(raw.enemyTheme) ? raw.enemyTheme : d.enemyTheme,
    mission: missions.some((entry) => entry.id === mission)
      ? mission
      : (missions[0]?.id ?? d.mission),
    storm: clamp(given(raw.storm, d.storm), MAX_STORM, d.storm),
    seed: clamp(given(raw.seed, d.seed), MAX_SEED, d.seed),
    opponent: OPPONENTS.find((id) => id === raw.opponent) ?? d.opponent,
    sides: oneOf(SIDE_COUNTS, Number(raw.sides), d.sides),
    teams: TEAM_MODES.find((id) => id === raw.teams) ?? d.teams,
    gameType: GAME_TYPES.find((id) => id === raw.gameType) ?? d.gameType,
    mapSize: oneOf(MAP_SIZES, Number(raw.mapSize), d.mapSize),
    mapDensity: MAP_DENSITIES.find((id) => id === raw.mapDensity) ?? d.mapDensity,
    mapMode: MAP_MODES.find((id) => id === raw.mapMode) ?? d.mapMode,
    startGeysers: oneOf(STARTING_GEYSERS, Number(raw.startGeysers), d.startGeysers),
    geyserPlacement:
      GEYSER_PLACEMENTS.find((id) => id === raw.geyserPlacement) ?? d.geyserPlacement,
    geyserInterval: oneOf(GEYSER_INTERVALS, Number(raw.geyserInterval), d.geyserInterval),
    geyserRespawn: oneOf(GEYSER_RESPAWNS, Number(raw.geyserRespawn), d.geyserRespawn),
    injections: oneOf(INJECTION_INTERVALS, Number(raw.injections), d.injections),
    injection: oneOf(INJECTION_VALUES, Number(raw.injection), d.injection),
    sending: ALLOWED.find((id) => id === raw.sending) ?? d.sending,
    alliances: ALLOWED.find((id) => id === raw.alliances) ?? d.alliances,
    breakable: ALLOWED.find((id) => id === raw.breakable) ?? d.breakable,
    spells: SPELL_OPTIONS.find((id) => id === raw.spells) ?? d.spells,
    campaignLevel: CAMPAIGN_LEVELS.find((id) => id === raw.campaignLevel) ?? d.campaignLevel,
    generatorRange: oneOf(GENERATOR_RANGES, Number(raw.generatorRange), d.generatorRange),
    difficulty:
      DIFFICULTIES.find((id) => id === raw.difficulty)
      ?? FORMER_LEVELS[String(raw.difficulty)]
      ?? d.difficulty,
    lang: raw.lang === 'en' ? 'en' : 'uk',
    bridges: BRIDGE_SETS.find((id) => id === raw.bridges) ?? d.bridges,
    slots: oneOf(BRIDGE_SLOTS, Number(raw.slots), d.slots),
    unitRate: oneOf(UNIT_RATES, Number(raw.unitRate), d.unitRate),
    killReward: oneOf(KILL_REWARDS, Number(raw.killReward), d.killReward),
    geyserStock: oneOf(GEYSER_STOCKS, Number(raw.geyserStock), d.geyserStock),
  };
}

/** The options that make a battle what it is, for everybody in it. */
const BATTLE_OPTIONS = [
  'seed',
  'gameType',
  'difficulty',
  'mapMode',
  'mapSize',
  'mapDensity',
  'storm',
  'startGeysers',
  'geyserPlacement',
  'geyserInterval',
  'geyserRespawn',
  'injections',
  'injection',
  'sending',
  'alliances',
  'breakable',
  'spells',
  'generatorRange',
  'bridges',
  'slots',
  'unitRate',
  'killReward',
  'geyserStock',
] as const satisfies readonly (keyof MatchOptions)[];

/** The options of a battle as its players tell them to each other. */
export function settingsOf(options: MatchOptions): Settings {
  return Object.fromEntries(BATTLE_OPTIONS.map((key) => [key, options[key]]));
}

/** Apply another player's battle settings while keeping this player's own Fury, language, and menu
 * choices intact. */
export function applySettings(options: MatchOptions, settings: Settings): MatchOptions {
  const normalized = normalizeOptions({ ...options, ...settings }, []);
  const next = { ...options };

  for (const key of BATTLE_OPTIONS) {
    (next as Record<string, unknown>)[key] = normalized[key];
  }

  return next;
}

/** The language of a first visit. The English page says it by its address; the main one is
 * Ukrainian for a browser that lists Ukrainian among its languages, and English for any other. */
export function firstLanguage(page: string, preferred: readonly string[]): MatchOptions['lang'] {
  const ukrainian = preferred.some((tag) => tag.toLowerCase().split('-')[0] === 'uk');
  return page !== 'en' && ukrainian ? 'uk' : 'en';
}

/** The last options, remembered per browser; storage may be unavailable. `lang` is the language
 * of a first visit. */
export function loadOptions(missions: readonly Mission[], lang?: string): MatchOptions {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');

    if (saved && typeof saved === 'object') {
      return normalizeOptions(saved as Partial<Record<keyof MatchOptions, unknown>>, missions);
    }
  } catch {
    // Private windows and blocked storage fall back to the defaults.
  }

  return normalizeOptions({ lang }, missions);
}

export function saveOptions(options: MatchOptions): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  } catch {
    // Not remembering the choice is harmless.
  }
}

/** A number the player gave: an emptied field (null) is 0, a missing one the default. */
function given(value: unknown, fallback: number): number {
  return value === undefined ? fallback : Number(value ?? 0);
}

function clamp(value: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : fallback;
}

function isTheme(value: unknown): value is PlayableTheme {
  return PLAYABLE_THEMES.includes(value as PlayableTheme);
}

/** The value if the option has it, otherwise the fallback. */
function oneOf(values: readonly number[], value: number, fallback: number): number {
  return values.find((allowed) => allowed === value) ?? fallback;
}
