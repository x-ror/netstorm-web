/**
 * Who fights in a battle of multiplayer, and in which team. The side of a player also says where
 * his home stands (archipelago.ts): 1 and 2 face each other, and so do 3 and 4, 5 and 6, 7 and 8.
 */
import { MAX_PLAYERS } from './state.js';

/**
 * The game types: everybody for himself ("freeforall"), two teams, or all the others together
 * against the first side, which the original does not have (invented).
 */
export const TEAM_MODES = ['free', 'teams', 'hunted'] as const;
export type TeamMode = (typeof TEAM_MODES)[number];

/** How many sides a battle may have. */
export const SIDE_COUNTS: readonly number[] = Array.from(
  { length: MAX_PLAYERS - 1 },
  (_, i) => i + 2,
);

/* biome-ignore-start lint/style/noMagicNumbers: the tables of the original's game types */
/**
 * The sides of the two teams in the order they are filled. One of each is "1 vs 1" (FUN_00483110),
 * two "2 vs 2", "Red+Purple vs Blue+Yellow" (FUN_004831e0), three "3 vs 3", "North vs South"
 * (FUN_00483250). The west goes with the north and the east with the south where people of both
 * sides have computers opposite them (0x4e8970).
 */
const TEAMS = [
  [1, 6, 7, 4],
  [2, 5, 8, 3],
] as const;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

export interface Side {
  id: number;
  /** 0 is the team of the first side. */
  team: number;
}

/** The team of a side by its place alone: 0 is that of the first. */
export function teamOf(id: number, mode: Exclude<GameType, 'vsai'>): number {
  if (mode === 'free') {
    return id - 1;
  }

  const own: readonly number[] = mode === 'hunted' ? [1] : TEAMS[0];
  return own.includes(id) ? 0 : 1;
}

/** The sides of a battle of so many, in the order of their numbers. Of an odd count in two teams
 * the first side's has one fewer, as in "1 vs 2". */
export function battleSides(count: number, mode: TeamMode): Side[] {
  const seated = (ids: readonly number[]) =>
    ids.map((id) => ({ id, team: teamOf(id, mode) })).sort((a, b) => a.id - b.id);

  if (mode === 'free') {
    return seated(Array.from({ length: count }, (_, i) => i + 1));
  }

  const [own, others] = TEAMS;
  const friends = mode === 'teams' ? count >> 1 : 1;
  // Hunted by all, the first side faces the team opposite before those at its own side of the ring.
  const foes = [...others, ...own.slice(1).reverse()].slice(0, count - friends);
  return seated([...own.slice(0, friends), ...foes]);
}

/** The game types of a battle between people: the same, and the two of "AI Opponents": "Humans vs
 * AI" ("vsai") and "North vs South", where people and computers fight side by side. */
export const GAME_TYPES = [...TEAM_MODES, 'vsai', 'compass'] as const;
export type GameType = (typeof GAME_TYPES)[number];

/** Whether each player has a computer opposite him, unless another player is there. */
export function hasComputers(type: GameType): type is 'vsai' | 'compass' {
  return type === 'vsai' || type === 'compass';
}

/** The side whose home is directly opposite (FUN_00404360). */
export function opposite(id: number): number {
  return id % 2 ? id + 1 : id - 1;
}

export interface Contender extends Side {
  /** Played by the computer, not by a person. */
  computer: boolean;
}

/**
 * Who fights in a battle of the people who have taken these sides, in the order of their numbers.
 * Against the computer all of them are allies, and "each player will have an AI enemy appear
 * directly opposite them" (help); one who has another player there has none (0x4e8905). In "North vs
 * South" those computers are as many, and the teams go by the place.
 */
export function contenders(people: readonly number[], type: GameType): Contender[] {
  const computers = hasComputers(type)
    ? people.map(opposite).filter((id) => !people.includes(id))
    : [];
  const team = (id: number, computer: boolean): number => {
    if (type === 'vsai') {
      return computer ? 1 : 0;
    }

    return teamOf(id, type);
  };
  return [
    ...people.map((id) => ({ id, team: team(id, false), computer: false })),
    ...computers.map((id) => ({ id, team: team(id, true), computer: true })),
  ].sort((a, b) => a.id - b.id);
}

/**
 * Where one who sits opposite another player moves, so that each of them has a computer of his own:
 * the first place with nobody at it or opposite. Of two it is the one with the higher number who
 * moves; null when he stays where he is, for lack of such a place too (invented).
 */
export function seatApart(people: readonly number[], id: number): number | null {
  if (opposite(id) > id || !people.includes(opposite(id))) {
    return null;
  }

  const free = (seat: number) => !people.includes(seat) && !people.includes(opposite(seat));
  return Array.from({ length: MAX_PLAYERS }, (_, i) => i + 1).find(free) ?? null;
}

/** The other sides of a side's team. */
export function alliesOf(sides: readonly Side[], id: number): number[] {
  const team = sides.find((side) => side.id === id)?.team;
  return sides.filter((side) => side.team === team && side.id !== id).map((side) => side.id);
}
